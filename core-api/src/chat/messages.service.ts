import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { ChatChannel, ChatMember, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { ChatActor } from './chat-actor';
import {
  CHAT_ATTACHMENT_MAX_BYTES,
  CHAT_ATTACHMENT_MIME_TYPES,
  CHAT_ATTACHMENT_PRESIGN_EXPIRES_SECONDS,
  CHAT_EDIT_WINDOW_MINUTES,
  CHAT_IMAGE_DAILY_LIMIT,
  CHAT_MESSAGE_MAX_LENGTH,
  CHAT_REACTIONS,
  CHAT_REPORT_REASONS,
  CHAT_USEFUL_REACTION,
  ChatReportReason,
} from './chat.constants';
import { ChannelsService } from './channels.service';
import {
  chatMessageInclude,
  serializeMessage,
  ChatMessageDto,
} from './chat.mappers';
import { ChatModerationService } from './moderation.service';
import { ChatDigestService } from './chat-digest.service';
import { ChatReputationService } from './reputation.service';
import {
  EditMessageDto,
  ListMessagesQueryDto,
  PresignAttachmentDto,
  ReportMessageDto,
  SendMessageDto,
} from './dto/chat.dto';

const MENTION_REGEX = /@([\p{L}\p{N}_.-]{2,32})/gu;
const ATTACHMENT_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

@Injectable()
export class MessagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelsService,
    private readonly moderation: ChatModerationService,
    private readonly storage: StorageService,
    private readonly digest: ChatDigestService,
    private readonly reputation: ChatReputationService,
  ) {}

  private async assertReadable(
    actor: ChatActor,
    channelId: string,
  ): Promise<ChatChannel> {
    const channel = await this.channels.getChannelRaw(channelId);
    if (
      channel.status === 'ARCHIVED' &&
      actor.role !== 'admin' &&
      actor.role !== 'moderator'
    ) {
      throw new ForbiddenException('Ce salon est archivé.');
    }
    if (channel.type === 'DIRECT' || channel.type === 'CONVOY') {
      const membership = await this.prisma.chatMember.findUnique({
        where: { channelId_userId: { channelId, userId: actor.id } },
        select: { id: true },
      });
      if (!membership) {
        throw new ForbiddenException('Vous n’avez pas accès à ce salon.');
      }
    }
    return channel;
  }

  private async assertWritable(
    actor: ChatActor,
    channelId: string,
  ): Promise<{ channel: ChatChannel; membership: ChatMember | null }> {
    const channel = await this.channels.getChannelRaw(channelId);
    if (channel.status === 'ARCHIVED') {
      throw new ForbiddenException('Ce salon est archivé.');
    }
    if (channel.status === 'LOCKED') {
      throw new ForbiddenException(
        'Ce salon est verrouillé par la modération.',
      );
    }
    if (channel.status !== 'ACTIVE') {
      throw new ForbiddenException('Ce salon est en lecture seule.');
    }
    const membership = await this.prisma.chatMember.findUnique({
      where: { channelId_userId: { channelId, userId: actor.id } },
    });
    const allowed = await this.channels.canWriteChannel(
      actor,
      channel,
      membership,
    );
    if (!allowed) {
      if (channel.type === 'INCIDENT') {
        throw new ForbiddenException(
          'Seuls les utilisateurs situés à moins de 10 km ou ayant confirmé l’incident peuvent écrire dans ce fil.',
        );
      }
      throw new ForbiddenException(
        'Rejoignez le salon pour envoyer un message.',
      );
    }
    return { channel, membership };
  }

  async getMessage(actor: ChatActor, messageId: string) {
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      include: chatMessageInclude,
    });
    if (!message) {
      throw new NotFoundException('Message introuvable.');
    }
    await this.assertReadable(actor, message.channelId);
    return serializeMessage(message, actor.id);
  }

  async getMessages(
    actor: ChatActor,
    channelId: string,
    query: ListMessagesQueryDto = {},
  ) {
    await this.assertReadable(actor, channelId);
    const limit = Math.min(100, Math.max(1, query.limit ?? 30));
    const blockedIds = await this.channels.getBlockedIds(actor.id);

    let cursorCreatedAt: Date | null = null;
    if (query.cursor) {
      const cursorMessage = await this.prisma.chatMessage.findFirst({
        where: { id: query.cursor, channelId },
        select: { createdAt: true },
      });
      if (cursorMessage) {
        cursorCreatedAt = cursorMessage.createdAt;
      }
    }

    const where: Prisma.ChatMessageWhereInput = {
      channelId,
      status: { not: 'DELETED' },
      ...(blockedIds.length > 0 ? { authorId: { notIn: blockedIds } } : {}),
      ...(cursorCreatedAt ? { createdAt: { lt: cursorCreatedAt } } : {}),
    };

    const rows = await this.prisma.chatMessage.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: chatMessageInclude,
    });

    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const nextCursor = hasMore ? page[page.length - 1].id : null;
    page.reverse();

    let maskedIds = new Set<string>();
    if (page.length > 0) {
      const reports = await this.prisma.chatReport.findMany({
        where: {
          reporterId: actor.id,
          messageId: { in: page.map((m) => m.id) },
          status: 'PENDING',
        },
        select: { messageId: true },
      });
      maskedIds = new Set(
        reports
          .map((report) => report.messageId)
          .filter((id): id is string => Boolean(id)),
      );
    }

    return {
      messages: page.map((message) =>
        serializeMessage(message, actor.id, maskedIds),
      ),
      nextCursor,
      hasMore,
    };
  }

  async assertImageQuota(actorId: string): Promise<void> {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const count = await this.prisma.chatMessage.count({
      where: {
        authorId: actorId,
        createdAt: { gte: since },
        attachments: { some: {} },
      },
    });
    if (count >= CHAT_IMAGE_DAILY_LIMIT) {
      throw new HttpException(
        `Limite de ${CHAT_IMAGE_DAILY_LIMIT} images par jour atteinte.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async presignAttachment(actor: ChatActor, dto: PresignAttachmentDto) {
    if (!CHAT_ATTACHMENT_MIME_TYPES.includes(dto.mimeType)) {
      throw new BadRequestException(
        'Format d’image non autorisé (jpeg, png ou webp).',
      );
    }
    if (dto.size > CHAT_ATTACHMENT_MAX_BYTES) {
      throw new BadRequestException('L’image ne doit pas dépasser 5 Mo.');
    }
    if (!dto.fileName.trim()) {
      throw new BadRequestException('Nom de fichier manquant.');
    }
    await this.moderation.assertCharterAccepted(actor.id);
    await this.assertImageQuota(actor.id);

    const objectKey = `chat/${actor.id}/${randomUUID()}.${ATTACHMENT_EXTENSIONS[dto.mimeType]}`;
    const presigned = await this.storage.createPresignedUpload(
      objectKey,
      dto.mimeType,
      CHAT_ATTACHMENT_PRESIGN_EXPIRES_SECONDS,
    );
    const attachmentUrl = this.storage.getFileUrl(objectKey);
    if (!attachmentUrl) {
      throw new BadRequestException(
        'URL publique du stockage indisponible pour le chat.',
      );
    }
    return {
      ...presigned,
      objectKey,
      attachmentUrl,
      mimeType: dto.mimeType,
      size: dto.size,
      maxBytes: CHAT_ATTACHMENT_MAX_BYTES,
    };
  }

  private assertAttachmentAllowed(actor: ChatActor, dto: SendMessageDto): void {
    if (!dto.attachmentUrl) return;
    const url = dto.attachmentUrl.trim();
    if (
      !/^https?:\/\//i.test(url) ||
      url.length > 1000 ||
      !this.storage.isManagedUrl(url)
    ) {
      throw new BadRequestException(
        'La pièce jointe doit provenir du stockage sécurisé KayyDrive.',
      );
    }
    const objectKey = this.storage.extractObjectName(url);
    if (
      !objectKey.startsWith(`chat/${actor.id}/`) ||
      objectKey.includes('..')
    ) {
      throw new ForbiddenException(
        'Cette pièce jointe ne vous appartient pas.',
      );
    }
    if (
      !dto.attachmentMimeType ||
      !CHAT_ATTACHMENT_MIME_TYPES.includes(dto.attachmentMimeType)
    ) {
      throw new BadRequestException(
        'Format d’image non autorisé (jpeg, png ou webp).',
      );
    }
    if (
      dto.attachmentSize === undefined ||
      dto.attachmentSize <= 0 ||
      dto.attachmentSize > CHAT_ATTACHMENT_MAX_BYTES
    ) {
      throw new BadRequestException('L’image ne doit pas dépasser 5 Mo.');
    }
  }

  async sendMessage(
    actor: ChatActor,
    channelId: string,
    dto: SendMessageDto,
  ): Promise<ChatMessageDto & { duplicate?: boolean }> {
    await this.moderation.assertNotSuspended(actor.id);
    await this.moderation.assertCharterAccepted(actor.id);
    const prefs = await this.digest.getPreferencesForUsers([actor.id]);
    const ownPrefs = prefs.get(actor.id);
    if (ownPrefs && this.digest.isDrivingWithoutPassenger(ownPrefs)) {
      throw new ForbiddenException(
        'Pour votre sécurité, l’envoi de messages est désactivé pendant le guidage actif. Activez le mode passager à l’arrêt pour écrire.',
      );
    }
    const { channel } = await this.assertWritable(actor, channelId);

    if (dto.clientMessageId) {
      const existing = await this.prisma.chatMessage.findUnique({
        where: {
          channelId_clientMessageId: {
            channelId,
            clientMessageId: dto.clientMessageId,
          },
        },
        include: chatMessageInclude,
      });
      if (existing) {
        return {
          ...serializeMessage(existing, actor.id),
          duplicate: true,
        };
      }
    }

    const rawBody = (dto.body ?? '').trim();
    const hasAttachment = Boolean(dto.attachmentUrl);
    if (!rawBody && !hasAttachment) {
      throw new BadRequestException(
        'Le message doit contenir un texte ou une image.',
      );
    }

    let normalizedBody: string | null = null;
    if (rawBody) {
      normalizedBody = this.moderation.assertContentAllowed(actor, rawBody);
      if (normalizedBody.length > CHAT_MESSAGE_MAX_LENGTH) {
        throw new BadRequestException('Message trop long.');
      }
    }

    if (dto.attachmentUrl) {
      this.assertAttachmentAllowed(actor, dto);
      await this.assertImageQuota(actor.id);
    }

    let replyToId: string | null = null;
    if (dto.replyToId) {
      const replyTarget = await this.prisma.chatMessage.findUnique({
        where: { id: dto.replyToId },
        select: {
          id: true,
          channelId: true,
          status: true,
          createdAt: true,
        },
      });
      if (
        !replyTarget ||
        replyTarget.channelId !== channelId ||
        replyTarget.status === 'DELETED'
      ) {
        throw new BadRequestException(
          'Le message auquel vous répondez est introuvable.',
        );
      }
      if (replyTarget.status === 'HIDDEN') {
        throw new BadRequestException(
          'Impossible de répondre à un message masqué.',
        );
      }
      replyToId = replyTarget.id;
    }

    await this.moderation.assertRateLimit(actor);
    if (normalizedBody) {
      await this.moderation.assertNotSpam(actor.id, normalizedBody);
    }

    let rawMessage;
    try {
      rawMessage = await this.prisma.chatMessage.create({
        data: {
          channelId,
          authorId: actor.id,
          clientMessageId: dto.clientMessageId ?? null,
          type: 'TEXT',
          body: normalizedBody,
          replyToId,
          status: 'VISIBLE',
          ...(dto.attachmentUrl
            ? {
                attachments: {
                  create: {
                    type: 'IMAGE',
                    url: dto.attachmentUrl.trim(),
                    mimeType: dto.attachmentMimeType ?? null,
                    width: dto.attachmentWidth ?? null,
                    height: dto.attachmentHeight ?? null,
                    size: dto.attachmentSize ?? null,
                  },
                },
              }
            : {}),
        },
        include: chatMessageInclude,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' &&
        dto.clientMessageId
      ) {
        const existing = await this.prisma.chatMessage.findUnique({
          where: {
            channelId_clientMessageId: {
              channelId,
              clientMessageId: dto.clientMessageId,
            },
          },
          include: chatMessageInclude,
        });
        if (existing) {
          return {
            ...serializeMessage(existing, actor.id),
            duplicate: true,
          };
        }
      }
      throw error;
    }

    await this.prisma.chatChannel.update({
      where: { id: channelId },
      data: {
        messageCount: { increment: 1 },
        lastMessageAt: rawMessage.createdAt,
      },
    });

    await this.notifyMessageRecipients(
      actor,
      channel,
      rawMessage,
      normalizedBody,
    );

    return serializeMessage(rawMessage, actor.id);
  }

  private async notifyMessageRecipients(
    actor: ChatActor,
    channel: ChatChannel,
    message: any,
    body: string | null,
  ): Promise<void> {
    const explicitIds = new Set<string>();
    if (message.replyTo?.author?.id) {
      explicitIds.add(message.replyTo.author.id);
    }

    const mentionedPseudo = new Set<string>();
    if (body) {
      let match: RegExpExecArray | null;
      MENTION_REGEX.lastIndex = 0;
      while ((match = MENTION_REGEX.exec(body)) !== null) {
        mentionedPseudo.add(match[1]);
      }
    }
    const mentionedUserIds = new Set<string>();
    if (mentionedPseudo.size > 0) {
      const mentionedUsers = await this.prisma.utilisateur.findMany({
        where: { pseudo: { in: Array.from(mentionedPseudo) } },
        select: { id: true },
      });
      for (const user of mentionedUsers) {
        mentionedUserIds.add(user.id);
        explicitIds.add(user.id);
      }
    }

    const now = Date.now();
    const mutedIds = new Set<string>();
    const memberRecipientIds = new Set<string>();
    const pushChannelTypes = ['INCIDENT', 'HELP', 'ZONE'];
    if (pushChannelTypes.includes(channel.type)) {
      const members = await this.prisma.chatMember.findMany({
        where: {
          channelId: channel.id,
          userId: { not: actor.id },
          notificationsEnabled: true,
        },
        select: { userId: true, mutedUntil: true },
        take: 200,
      });
      for (const member of members) {
        if (member.mutedUntil && new Date(member.mutedUntil).getTime() > now) {
          mutedIds.add(member.userId);
        } else {
          memberRecipientIds.add(member.userId);
        }
      }
    }

    if (explicitIds.size > 0) {
      const explicitMemberships = await this.prisma.chatMember.findMany({
        where: {
          channelId: channel.id,
          userId: { in: Array.from(explicitIds) },
        },
        select: { userId: true, mutedUntil: true },
      });
      for (const membership of explicitMemberships) {
        if (
          membership.mutedUntil &&
          new Date(membership.mutedUntil).getTime() > now
        ) {
          mutedIds.add(membership.userId);
        }
      }
    }

    const recipientIds = new Set<string>([
      ...explicitIds,
      ...memberRecipientIds,
    ]);
    recipientIds.delete(actor.id);
    for (const mutedId of mutedIds) recipientIds.delete(mutedId);
    if (recipientIds.size === 0) return;

    const ids = Array.from(recipientIds);
    const blocks = await this.prisma.chatBlock.findMany({
      where: {
        OR: [
          { blockerId: actor.id, blockedId: { in: ids } },
          { blockerId: { in: ids }, blockedId: actor.id },
        ],
      },
      select: { blockerId: true, blockedId: true },
    });
    const excluded = new Set<string>();
    for (const block of blocks) {
      if (block.blockerId === actor.id) excluded.add(block.blockedId);
      else if (block.blockedId === actor.id) excluded.add(block.blockerId);
    }

    const prefsByUser = await this.digest.getPreferencesForUsers(ids);
    const excerpt = body
      ? body.length > 120
        ? `${body.slice(0, 117)}...`
        : body
      : '📷 Image';
    const isReply = Boolean(message.replyTo?.author?.id);

    for (const userId of ids) {
      if (excluded.has(userId)) continue;
      const prefs = prefsByUser.get(userId);
      if (!prefs) continue;
      const isExplicit = explicitIds.has(userId);
      if (!isExplicit && !prefs.notificationsCommunaute) continue;
      if (this.digest.isQuietAt(prefs, new Date(now))) continue;

      const isZoneMemberOnly = channel.type === 'ZONE' && !isExplicit;
      if (this.digest.isDrivingWithoutPassenger(prefs)) {
        await this.digest.incrementDigest({
          userId,
          channelId: channel.id,
          kind: 'DRIVING',
          messageId: message.id,
          authorPseudo: actor.pseudo,
          body: excerpt,
        });
        continue;
      }

      if (isZoneMemberOnly) {
        await this.digest.incrementDigest({
          userId,
          channelId: channel.id,
          kind: 'ZONE',
          messageId: message.id,
          authorPseudo: actor.pseudo,
          body: excerpt,
        });
        continue;
      }

      let title = `Nouveau message dans ${channel.title}`;
      let corps = `${actor.pseudo} : ${excerpt}`;
      if (isReply && message.replyTo?.author?.id === userId) {
        title = `Nouvelle réponse dans ${channel.title}`;
        corps = `${actor.pseudo} a répondu à votre message : ${excerpt}`;
      } else if (mentionedUserIds.has(userId)) {
        title = `Vous avez été mentionné dans ${channel.title}`;
        corps = `${actor.pseudo} : ${excerpt}`;
      }
      await this.moderation.notifyUser(userId, title, corps, {
        type: 'chat_message',
        channelId: channel.id,
        messageId: message.id,
        channelType: channel.type,
      });
    }
  }

  async editMessage(actor: ChatActor, messageId: string, dto: EditMessageDto) {
    await this.moderation.assertCharterAccepted(actor.id);
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
    });
    if (!message) {
      throw new NotFoundException('Message introuvable.');
    }
    if (message.authorId !== actor.id) {
      throw new ForbiddenException(
        'Vous ne pouvez modifier que vos propres messages.',
      );
    }
    if (message.type === 'SYSTEM') {
      throw new BadRequestException(
        'Un message système ne peut pas être modifié.',
      );
    }
    if (message.status !== 'VISIBLE') {
      throw new BadRequestException('Ce message n’est plus modifiable.');
    }
    const elapsed = Date.now() - new Date(message.createdAt).getTime();
    if (elapsed > CHAT_EDIT_WINDOW_MINUTES * 60 * 1000) {
      throw new ForbiddenException(
        `La modification n’est possible que pendant ${CHAT_EDIT_WINDOW_MINUTES} minutes.`,
      );
    }

    await this.assertWritable(actor, message.channelId);
    const body = this.moderation.assertContentAllowed(actor, dto.body);

    const updated = await this.prisma.chatMessage.update({
      where: { id: messageId },
      data: { body, editedAt: new Date() },
      include: chatMessageInclude,
    });
    return serializeMessage(updated, actor.id);
  }

  async deleteMessage(actor: ChatActor, messageId: string) {
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      include: {
        channel: { select: { id: true, messageCount: true, type: true } },
        attachments: { select: { url: true } },
      },
    });
    if (!message) {
      throw new NotFoundException('Message introuvable.');
    }
    if (message.authorId !== actor.id) {
      throw new ForbiddenException(
        'Vous ne pouvez supprimer que vos propres messages.',
      );
    }
    if (message.status === 'DELETED') {
      return {
        id: message.id,
        channelId: message.channelId,
        deleted: true,
        deletedAt: message.deletedAt?.toISOString() ?? null,
      };
    }
    const channel = await this.channels.getChannelRaw(message.channelId);
    if (channel.status === 'ARCHIVED') {
      throw new ForbiddenException('Ce salon est archivé.');
    }
    const now = new Date();
    await this.prisma.chatMessage.update({
      where: { id: messageId },
      data: { status: 'DELETED', body: null, deletedAt: now },
    });
    if (message.channel.messageCount > 0) {
      await this.prisma.chatChannel.update({
        where: { id: message.channelId },
        data: { messageCount: { decrement: 1 } },
      });
    }
    for (const attachment of message.attachments || []) {
      if (this.storage.isManagedUrl(attachment.url)) {
        await this.storage.deleteFile(attachment.url);
      }
    }
    return {
      id: message.id,
      channelId: message.channelId,
      deleted: true,
      deletedAt: now.toISOString(),
    };
  }

  private assertReactionEmoji(emoji: string): void {
    if (!CHAT_REACTIONS.includes(emoji as any)) {
      throw new BadRequestException('Réaction non autorisée.');
    }
  }

  async toggleReaction(actor: ChatActor, messageId: string, emoji: string) {
    this.assertReactionEmoji(emoji);
    await this.moderation.assertCharterAccepted(actor.id);
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      select: { id: true, channelId: true, status: true, authorId: true },
    });
    if (!message) {
      throw new NotFoundException('Message introuvable.');
    }
    if (message.status !== 'VISIBLE') {
      throw new BadRequestException('Ce message ne peut pas être réagi.');
    }
    await this.assertWritable(actor, message.channelId);

    const key = {
      messageId_userId_emoji: {
        messageId,
        userId: actor.id,
        emoji,
      },
    };
    const existing = await this.prisma.chatReaction.findUnique({
      where: key,
    });
    let added: boolean;
    if (existing) {
      await this.prisma.chatReaction.delete({ where: key });
      added = false;
    } else {
      await this.prisma.chatReaction.create({
        data: { messageId, userId: actor.id, emoji },
      });
      added = true;
    }
    if (added && emoji === CHAT_USEFUL_REACTION) {
      await this.reputation
        .awardUsefulReaction({
          messageId,
          authorId: message.authorId,
          actorId: actor.id,
        })
        .catch(() => undefined);
    }
    const count = await this.prisma.chatReaction.count({
      where: { messageId, emoji },
    });
    return {
      messageId,
      channelId: message.channelId,
      emoji,
      added,
      toggled: added,
      count,
    };
  }

  async addReaction(actor: ChatActor, messageId: string, emoji: string) {
    this.assertReactionEmoji(emoji);
    await this.moderation.assertCharterAccepted(actor.id);
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      select: { id: true, channelId: true, status: true, authorId: true },
    });
    if (!message) {
      throw new NotFoundException('Message introuvable.');
    }
    if (message.status !== 'VISIBLE') {
      throw new BadRequestException('Ce message ne peut pas être réagi.');
    }
    await this.assertWritable(actor, message.channelId);

    const key = {
      messageId_userId_emoji: {
        messageId,
        userId: actor.id,
        emoji,
      },
    };
    const existing = await this.prisma.chatReaction.findUnique({
      where: key,
    });
    if (!existing) {
      await this.prisma.chatReaction.create({
        data: { messageId, userId: actor.id, emoji },
      });
      if (emoji === CHAT_USEFUL_REACTION) {
        await this.reputation
          .awardUsefulReaction({
            messageId,
            authorId: message.authorId,
            actorId: actor.id,
          })
          .catch(() => undefined);
      }
    }
    const count = await this.prisma.chatReaction.count({
      where: { messageId, emoji },
    });
    return {
      messageId,
      channelId: message.channelId,
      emoji,
      added: !existing,
      count,
    };
  }

  async removeReaction(actor: ChatActor, messageId: string, emoji: string) {
    this.assertReactionEmoji(emoji);
    await this.moderation.assertCharterAccepted(actor.id);
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      select: { id: true, channelId: true, status: true },
    });
    if (!message) {
      throw new NotFoundException('Message introuvable.');
    }
    await this.assertWritable(actor, message.channelId);

    const result = await this.prisma.chatReaction.deleteMany({
      where: { messageId, userId: actor.id, emoji },
    });
    const count = await this.prisma.chatReaction.count({
      where: { messageId, emoji },
    });
    return {
      messageId,
      channelId: message.channelId,
      emoji,
      removed: result.count > 0,
      count,
    };
  }

  async reportMessage(
    actor: ChatActor,
    messageId: string,
    dto: ReportMessageDto,
  ) {
    if (!CHAT_REPORT_REASONS.includes(dto.reason as ChatReportReason)) {
      throw new BadRequestException('Motif de signalement invalide.');
    }
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      include: {
        author: { select: { id: true, pseudo: true } },
        channel: { select: { id: true, title: true, type: true } },
      },
    });
    if (!message) {
      throw new NotFoundException('Message introuvable.');
    }
    if (message.authorId === actor.id) {
      throw new BadRequestException(
        'Vous ne pouvez pas signaler votre propre message.',
      );
    }
    if (message.status === 'DELETED') {
      throw new BadRequestException('Ce message a déjà été supprimé.');
    }
    await this.assertReadable(actor, message.channelId);

    const existing = await this.prisma.chatReport.findFirst({
      where: {
        messageId,
        reporterId: actor.id,
        status: 'PENDING',
      },
    });
    if (existing) {
      throw new ConflictException('Vous avez déjà signalé ce message.');
    }
    await this.moderation.assertReportLimit(actor.id);

    const report = await this.prisma.chatReport.create({
      data: {
        channelId: message.channelId,
        messageId: message.id,
        reporterId: actor.id,
        reason: dto.reason,
        details: dto.details?.trim() || null,
        status: 'PENDING',
      },
    });
    const urgent = this.moderation.isUrgentReport(dto.reason);

    await this.moderation.notifyModerators(
      urgent
        ? 'Signalement urgent Communauté'
        : 'Nouveau signalement Communauté',
      `${actor.pseudo} a signalé un message dans « ${message.channel.title} » (${dto.reason}).`,
      {
        type: 'chat_report',
        reportId: report.id,
        channelId: message.channelId,
        messageId: message.id,
        reason: dto.reason,
        priority: urgent ? 'haute' : 'normale',
      },
      actor.id,
    );

    return {
      id: report.id,
      channelId: report.channelId,
      messageId: report.messageId,
      reason: report.reason,
      details: report.details,
      status: report.status,
      priority: urgent ? 'haute' : 'normale',
      createdAt: report.createdAt.toISOString(),
    };
  }

  async getReportStatus(actor: ChatActor, reportId: string) {
    const report = await this.prisma.chatReport.findUnique({
      where: { id: reportId },
      include: {
        message: { select: { id: true, status: true } },
      },
    });
    if (!report) {
      throw new NotFoundException('Signalement introuvable.');
    }
    const canView =
      report.reporterId === actor.id ||
      actor.role === 'admin' ||
      actor.role === 'moderator';
    if (!canView) {
      throw new ForbiddenException(
        'Vous ne pouvez pas consulter ce signalement.',
      );
    }
    return {
      id: report.id,
      channelId: report.channelId,
      messageId: report.messageId,
      reason: report.reason,
      details: report.details ?? null,
      status: report.status,
      messageStatus: report.message?.status ?? null,
      reviewedAt: report.reviewedAt ? report.reviewedAt.toISOString() : null,
      createdAt: report.createdAt.toISOString(),
    };
  }
}
