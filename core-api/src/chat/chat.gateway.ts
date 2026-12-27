import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';
import { getAllowedOrigins } from '../config/cors';
import { AuthService } from '../auth/auth.service';
import { ChatActor, actorFromProfile } from './chat-actor';
import {
  CHAT_REACTIONS,
  CHAT_TYPING_MAX_CHANNEL_MEMBERS,
} from './chat.constants';
import { ChannelsService } from './channels.service';
import { MessagesService } from './messages.service';
import { SendMessageDto } from './dto/chat.dto';

interface JwtPayload {
  sub: string;
  role?: string;
}

interface ChatSocketData {
  userId?: string;
  actor?: ChatActor;
  joinedChannels?: Set<string>;
}

const allowedOrigins = getAllowedOrigins();

function errorMessage(error: unknown): string {
  if (error instanceof WsException) {
    return error.message;
  }
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (Array.isArray(message)) return message.join(', ');
    if (typeof message === 'string') return message;
  }
  return 'Erreur temps réel.';
}

@WebSocketGateway({
  cors: {
    origin: allowedOrigins,
  },
  namespace: '/chat',
})
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(ChatGateway.name);
  private readonly presence = new Map<string, Map<string, number>>();

  constructor(
    private readonly jwtService: JwtService,
    private readonly authService: AuthService,
    private readonly channels: ChannelsService,
    private readonly messages: MessagesService,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    try {
      const authToken = client.handshake.auth?.token as string | undefined;
      const headerToken = client.handshake.headers?.authorization?.replace(
        'Bearer ',
        '',
      );
      const token = authToken || headerToken;
      if (!token) {
        client.disconnect();
        return;
      }
      const payload = this.jwtService.verify<JwtPayload>(token);
      if (!payload?.sub) {
        client.disconnect();
        return;
      }
      const profile = await this.authService.getUserProfile(payload.sub);
      const actor = actorFromProfile(profile);
      const data = client.data as ChatSocketData;
      data.userId = actor.id;
      data.actor = actor;
      data.joinedChannels = new Set<string>();

      await client.join(`user:${actor.id}`);
      if (actor.role === 'admin' || actor.role === 'moderator') {
        await client.join('moderators');
      }
      client.emit('connected', { userId: actor.id });
    } catch (error) {
      this.logger.warn(
        `Connexion chat rejetée (${client.id}): ${errorMessage(error)}`,
      );
      client.disconnect();
    }
  }

  handleDisconnect(client: Socket): void {
    const data = client.data as ChatSocketData;
    if (!data?.joinedChannels) return;
    const channelIds = Array.from(data.joinedChannels);
    for (const channelId of channelIds) {
      this.removePresence(channelId, data.userId);
    }
    data.joinedChannels.clear();
    for (const channelId of channelIds) {
      this.emitPresence(channelId);
    }
  }

  private getActor(client: Socket): ChatActor {
    const data = client.data as ChatSocketData;
    if (!data?.actor) {
      throw new WsException('Authentification requise.');
    }
    return data.actor;
  }

  private addPresence(channelId: string, userId: string): number {
    let channelPresence = this.presence.get(channelId);
    if (!channelPresence) {
      channelPresence = new Map<string, number>();
      this.presence.set(channelId, channelPresence);
    }
    channelPresence.set(userId, (channelPresence.get(userId) || 0) + 1);
    return channelPresence.size;
  }

  private removePresence(channelId: string, userId?: string): number {
    if (!userId) return this.presence.get(channelId)?.size || 0;
    const channelPresence = this.presence.get(channelId);
    if (!channelPresence) return 0;
    const count = (channelPresence.get(userId) || 0) - 1;
    if (count <= 0) {
      channelPresence.delete(userId);
    } else {
      channelPresence.set(userId, count);
    }
    if (channelPresence.size === 0) {
      this.presence.delete(channelId);
      return 0;
    }
    return channelPresence.size;
  }

  private emitPresence(channelId: string): number {
    const online = this.presence.get(channelId)?.size || 0;
    if (this.server) {
      this.server.to(`channel:${channelId}`).emit('presence', {
        channelId,
        online,
      });
    }
    return online;
  }

  @SubscribeMessage('channel:join')
  async joinChannel(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: any,
  ) {
    try {
      const actor = this.getActor(client);
      const channelId =
        typeof payload === 'string' ? payload : payload?.channelId;
      if (!channelId || typeof channelId !== 'string') {
        throw new WsException('Identifiant de salon manquant.');
      }
      const channel = await this.channels.getChannel(actor, channelId);
      await client.join(`channel:${channelId}`);
      const data = client.data as ChatSocketData;
      if (data.joinedChannels) {
        data.joinedChannels.add(channelId);
      }
      const online = this.addPresence(channelId, actor.id);
      this.emitPresence(channelId);
      return { ok: true, channel, presence: { channelId, online } };
    } catch (error) {
      throw new WsException(errorMessage(error));
    }
  }

  @SubscribeMessage('channel:leave')
  async leaveChannel(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: any,
  ) {
    const actor = this.getActor(client);
    const channelId =
      typeof payload === 'string' ? payload : payload?.channelId;
    if (!channelId || typeof channelId !== 'string') {
      throw new WsException('Identifiant de salon manquant.');
    }
    await client.leave(`channel:${channelId}`);
    const data = client.data as ChatSocketData;
    data.joinedChannels?.delete(channelId);
    this.removePresence(channelId, actor.id);
    this.emitPresence(channelId);
    return { ok: true, channelId };
  }

  @SubscribeMessage('message:send')
  async sendMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: any,
  ) {
    try {
      const actor = this.getActor(client);
      const channelId = payload?.channelId;
      if (!channelId || typeof channelId !== 'string') {
        throw new WsException('Identifiant de salon manquant.');
      }
      const dto: SendMessageDto = {};
      if (payload.clientMessageId != null) {
        if (typeof payload.clientMessageId !== 'string') {
          throw new WsException('clientMessageId invalide.');
        }
        dto.clientMessageId = payload.clientMessageId;
      }
      if (payload.body != null) {
        if (typeof payload.body !== 'string') {
          throw new WsException('Le message doit être un texte.');
        }
        dto.body = payload.body;
      }
      if (payload.replyToId != null) {
        if (typeof payload.replyToId !== 'string') {
          throw new WsException('replyToId invalide.');
        }
        dto.replyToId = payload.replyToId;
      }
      if (payload.attachmentUrl != null) {
        if (typeof payload.attachmentUrl !== 'string') {
          throw new WsException('Pièce jointe invalide.');
        }
        dto.attachmentUrl = payload.attachmentUrl;
        if (typeof payload.attachmentMimeType === 'string') {
          dto.attachmentMimeType = payload.attachmentMimeType;
        }
        if (
          payload.attachmentWidth != null &&
          Number.isFinite(Number(payload.attachmentWidth))
        ) {
          dto.attachmentWidth = Number(payload.attachmentWidth);
        }
        if (
          payload.attachmentHeight != null &&
          Number.isFinite(Number(payload.attachmentHeight))
        ) {
          dto.attachmentHeight = Number(payload.attachmentHeight);
        }
        if (
          payload.attachmentSize != null &&
          Number.isFinite(Number(payload.attachmentSize))
        ) {
          dto.attachmentSize = Number(payload.attachmentSize);
        }
      }

      const message = await this.messages.sendMessage(actor, channelId, dto);
      if (!message.duplicate) {
        this.broadcastNewMessage(message);
        void this.broadcastUnreadForChannel(channelId);
      }
      return { ok: true, message };
    } catch (error) {
      throw new WsException(errorMessage(error));
    }
  }

  @SubscribeMessage('message:typing')
  async typing(@ConnectedSocket() client: Socket, @MessageBody() payload: any) {
    try {
      const actor = this.getActor(client);
      const channelId = payload?.channelId;
      if (!channelId || typeof channelId !== 'string') {
        throw new WsException('Identifiant de salon manquant.');
      }
      const channel = await this.channels.getChannel(actor, channelId);
      if (!channel.canWrite) {
        throw new WsException('Vous ne pouvez pas écrire dans ce salon.');
      }
      if (channel.memberCount >= CHAT_TYPING_MAX_CHANNEL_MEMBERS) {
        return {
          ok: true,
          emitted: false,
          reason: 'channel_too_large',
        };
      }
      client.to(`channel:${channelId}`).emit('typing', {
        channelId,
        userId: actor.id,
        pseudo: actor.pseudo,
        isTyping: payload?.isTyping !== false,
      });
      return { ok: true, emitted: true };
    } catch (error) {
      throw new WsException(errorMessage(error));
    }
  }

  @SubscribeMessage('message:read')
  async markRead(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: any,
  ) {
    try {
      const actor = this.getActor(client);
      const channelId = payload?.channelId;
      if (!channelId || typeof channelId !== 'string') {
        throw new WsException('Identifiant de salon manquant.');
      }
      const result = await this.channels.markRead(
        actor,
        channelId,
        typeof payload?.messageId === 'string' ? payload.messageId : undefined,
      );
      this.emitUnread(actor.id, result.summary);
      return { ok: true, ...result };
    } catch (error) {
      throw new WsException(errorMessage(error));
    }
  }

  @SubscribeMessage('reaction:toggle')
  async toggleReaction(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: any,
  ) {
    try {
      const actor = this.getActor(client);
      const messageId = payload?.messageId;
      const emoji = payload?.emoji;
      if (!messageId || typeof messageId !== 'string') {
        throw new WsException('Message manquant.');
      }
      if (typeof emoji !== 'string' || !CHAT_REACTIONS.includes(emoji as any)) {
        throw new WsException('Réaction non autorisée.');
      }
      const result = await this.messages.toggleReaction(
        actor,
        messageId,
        emoji,
      );
      if (this.server) {
        this.server.to(`channel:${result.channelId}`).emit('message:updated', {
          id: result.messageId,
          channelId: result.channelId,
          reaction: {
            emoji: result.emoji,
            count: result.count,
            added: result.added,
            userId: actor.id,
          },
        });
      }
      return { ok: true, ...result };
    } catch (error) {
      throw new WsException(errorMessage(error));
    }
  }

  broadcastNewMessage(message: any): void {
    if (!this.server) return;
    this.server.to(`channel:${message.channelId}`).emit('message:new', message);
  }

  broadcastMessageUpdated(payload: any): void {
    if (!this.server || !payload?.channelId) return;
    this.server
      .to(`channel:${payload.channelId}`)
      .emit('message:updated', payload);
  }

  broadcastMessageDeleted(payload: any): void {
    if (!this.server || !payload?.channelId) return;
    this.server
      .to(`channel:${payload.channelId}`)
      .emit('message:deleted', payload);
  }

  broadcastChannelUpdated(channel: any): void {
    if (!this.server || !channel?.id) return;
    this.server.to(`channel:${channel.id}`).emit('channel:updated', channel);
  }

  broadcastModerationAction(channelId: string, payload: any): void {
    if (!this.server) return;
    this.server.to(`channel:${channelId}`).emit('moderation:action', payload);
    this.server.to('moderators').emit('moderation:action', payload);
  }

  emitUnread(
    userId: string,
    summary: { total: number; byChannel: Record<string, number> },
  ): void {
    if (!this.server) return;
    this.server.to(`user:${userId}`).emit('unread:count', {
      ...summary,
      channels: summary.byChannel,
    });
  }

  async broadcastUnreadForChannel(channelId: string): Promise<void> {
    try {
      const userIds = await this.channels.getChannelMemberIds(channelId);
      for (const userId of userIds) {
        const summary = await this.channels.getUnreadSummary(userId);
        this.emitUnread(userId, summary);
      }
    } catch (error) {
      this.logger.warn(
        `Mise à jour des compteurs impossible: ${String(error)}`,
      );
    }
  }
}
