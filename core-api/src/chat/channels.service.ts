import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import type {
  Prisma,
  ChatChannel,
  ChatMember,
  ChatChannelStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ChatActor } from './chat-actor';
import {
  CHAT_HELP_ARCHIVE_DELAY_DAYS,
  CHAT_HELP_LABELS,
  CHAT_INCIDENT_ARCHIVE_DAYS,
  CHAT_INCIDENT_CLOSE_WRITE_HOURS,
  CHAT_INCIDENT_WRITE_RADIUS_METERS,
  DEFAULT_CHAT_ZONES,
  ChatHelpType,
} from './chat.constants';
import { ChatModerationService } from './moderation.service';
import { ChatReputationService } from './reputation.service';
import { chatMessageInclude, serializeMessage } from './chat.mappers';
import { CreateHelpDto, ListChannelsQueryDto } from './dto/chat.dto';

const RESOLVED_INCIDENT_STATUSES = ['resolu', 'résolu', 'expire'];
const DAY_MS = 24 * 60 * 60 * 1000;

const channelPreviewInclude = {
  members: {
    where: { userId: '' },
    take: 1,
  },
  messages: {
    where: { status: { not: 'DELETED' } },
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    select: {
      id: true,
      body: true,
      type: true,
      status: true,
      createdAt: true,
      author: { select: { id: true, pseudo: true } },
    },
  },
};

function asMetadata(value: Prisma.JsonValue | null | undefined): any {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value;
  }
  return {};
}

@Injectable()
export class ChannelsService implements OnModuleInit {
  private readonly logger = new Logger(ChannelsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly moderation: ChatModerationService,
    private readonly reputation: ChatReputationService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.ensureDefaultChannels();
    } catch (error) {
      this.logger.warn(
        `Initialisation des salons de zone reportée: ${String(error)}`,
      );
    }
  }

  async ensureDefaultChannels(): Promise<void> {
    for (const zone of DEFAULT_CHAT_ZONES) {
      const existing = await this.prisma.chatChannel.findFirst({
        where: {
          type: 'ZONE',
          city: zone.city,
          quartier: zone.quartier,
        },
        select: { id: true, title: true },
      });
      if (existing) {
        const legacyTitle = `${zone.quartier} — ${zone.city}`;
        const title = `${zone.city} — ${zone.quartier}`;
        if (existing.title === legacyTitle && title !== legacyTitle) {
          await this.prisma.chatChannel.update({
            where: { id: existing.id },
            data: { title },
          });
        }
        continue;
      }

      await this.prisma.chatChannel.create({
        data: {
          type: 'ZONE',
          status: 'ACTIVE',
          title: `${zone.city} — ${zone.quartier}`,
          description: `Salon de quartier ${zone.quartier}, ${zone.city}.`,
          city: zone.city,
          quartier: zone.quartier,
          centerLat: zone.latitude,
          centerLng: zone.longitude,
          radiusMeters: 10000,
          metadata: { zone: true },
        },
      });
    }
  }

  distanceMeters(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number,
  ): number {
    const R = 6371000;
    const toRad = (value: number) => (value * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  async getBlockedIds(userId: string): Promise<string[]> {
    const blocks = await this.prisma.chatBlock.findMany({
      where: { blockerId: userId },
      select: { blockedId: true },
    });
    return blocks.map((block) => block.blockedId);
  }

  private async applyIncidentLifecycle(
    channel: ChatChannel,
  ): Promise<ChatChannel> {
    if (channel.type !== 'INCIDENT' || !channel.incidentId) return channel;
    if (channel.status === 'LOCKED' || channel.status === 'ARCHIVED') {
      return channel;
    }

    const incident = await this.prisma.incident.findUnique({
      where: { id: channel.incidentId },
      select: {
        statut: true,
        idRapporteur: true,
        confirmePar: true,
        latitude: true,
        longitude: true,
      },
    });
    if (!incident) return channel;

    const now = new Date();
    const resolved = RESOLVED_INCIDENT_STATUSES.includes(
      (incident.statut || '').toLowerCase(),
    );

    if (resolved) {
      let expiresAt = channel.expiresAt;
      if (!expiresAt) {
        expiresAt = new Date(
          now.getTime() + CHAT_INCIDENT_CLOSE_WRITE_HOURS * 60 * 60 * 1000,
        );
      }
      let status: ChatChannelStatus = channel.status;
      if (
        now.getTime() >
        expiresAt.getTime() + CHAT_INCIDENT_ARCHIVE_DAYS * DAY_MS
      ) {
        status = 'ARCHIVED';
      } else if (now.getTime() > expiresAt.getTime()) {
        status = 'READ_ONLY';
      } else {
        status = 'ACTIVE';
      }

      const archivedAt =
        status === 'ARCHIVED' ? (channel.archivedAt ?? now) : null;
      if (
        status !== channel.status ||
        !channel.expiresAt ||
        archivedAt?.getTime() !== channel.archivedAt?.getTime()
      ) {
        return this.prisma.chatChannel.update({
          where: { id: channel.id },
          data: { status, expiresAt, archivedAt },
        });
      }
      return channel;
    }

    if (channel.status === 'READ_ONLY' || channel.expiresAt) {
      return this.prisma.chatChannel.update({
        where: { id: channel.id },
        data: { status: 'ACTIVE', expiresAt: null },
      });
    }
    return channel;
  }

  private async applyHelpLifecycle(channel: ChatChannel): Promise<ChatChannel> {
    if (channel.type !== 'HELP' || channel.status === 'LOCKED') return channel;
    const now = Date.now();
    const metadata = asMetadata(channel.metadata);

    if (channel.expiresAt && now > new Date(channel.expiresAt).getTime()) {
      if (channel.status !== 'ARCHIVED') {
        return this.prisma.chatChannel.update({
          where: { id: channel.id },
          data: {
            status: 'ARCHIVED',
            archivedAt: channel.archivedAt ?? new Date(),
          },
        });
      }
      return channel;
    }
    if (metadata.resolved && channel.status === 'ACTIVE') {
      return this.prisma.chatChannel.update({
        where: { id: channel.id },
        data: { status: 'READ_ONLY' },
      });
    }
    return channel;
  }

  private async applyLifecycle(channel: ChatChannel): Promise<ChatChannel> {
    if (channel.type === 'INCIDENT') {
      return this.applyIncidentLifecycle(channel);
    }
    if (channel.type === 'HELP') {
      return this.applyHelpLifecycle(channel);
    }
    return channel;
  }

  private incidentTypeLabel(type: string): string {
    const labels: Record<string, string> = {
      accident: 'Accident',
      embouteillage: 'Embouteillage',
      inondation: 'Inondation',
      nid_de_poule: 'Nid-de-poule',
      travaux: 'Travaux',
      controle_police: 'Contrôle de police',
      panne: 'Panne',
      autre: 'Incident',
    };
    return labels[type] || type.replace(/_/g, ' ');
  }

  async ensureIncidentChannel(
    actor: ChatActor,
    incidentId: string,
  ): Promise<ChatChannel> {
    return this.ensureIncidentChannelRecord(incidentId, actor.id);
  }

  async ensureIncidentChannelForReporter(
    incidentId: string,
    reporterId: string,
  ): Promise<ChatChannel> {
    return this.ensureIncidentChannelRecord(incidentId, reporterId);
  }

  private async ensureIncidentChannelRecord(
    incidentId: string,
    createdById: string,
  ): Promise<ChatChannel> {
    const incident = await this.prisma.incident.findUnique({
      where: { id: incidentId },
    });
    if (!incident) {
      throw new NotFoundException('Incident introuvable.');
    }

    const existing = await this.prisma.chatChannel.findUnique({
      where: { incidentId },
    });
    if (existing) {
      return this.applyIncidentLifecycle(existing);
    }

    const location =
      incident.quartier || incident.ville || incident.region || 'Zone';
    try {
      const created = await this.prisma.chatChannel.create({
        data: {
          type: 'INCIDENT',
          status: 'ACTIVE',
          title: `${this.incidentTypeLabel(incident.type)} — ${location}`,
          description: incident.description
            ? incident.description.slice(0, 300)
            : null,
          incidentId: incident.id,
          city: incident.ville ?? null,
          quartier: incident.quartier ?? null,
          centerLat: incident.latitude ?? null,
          centerLng: incident.longitude ?? null,
          radiusMeters: CHAT_INCIDENT_WRITE_RADIUS_METERS,
          createdById,
          metadata: {
            incidentType: incident.type,
            incidentStatut: incident.statut,
          },
        },
      });
      return this.applyIncidentLifecycle(created);
    } catch (error) {
      if ((error as { code?: string })?.code === 'P2002') {
        const concurrent = await this.prisma.chatChannel.findUnique({
          where: { incidentId },
        });
        if (concurrent) {
          return this.applyIncidentLifecycle(concurrent);
        }
      }
      throw error;
    }
  }

  async canWriteIncident(
    actor: ChatActor,
    channel: ChatChannel,
    incident?: any,
  ): Promise<boolean> {
    if (channel.status !== 'ACTIVE') return false;
    if (!channel.incidentId) return false;

    const incidentData =
      incident ??
      (await this.prisma.incident.findUnique({
        where: { id: channel.incidentId },
        select: {
          statut: true,
          idRapporteur: true,
          confirmePar: true,
          latitude: true,
          longitude: true,
        },
      }));
    if (!incidentData) return false;
    if (incidentData.idRapporteur === actor.id) return true;
    if (
      Array.isArray(incidentData.confirmePar) &&
      incidentData.confirmePar.includes(actor.id)
    ) {
      return true;
    }

    if (incidentData.latitude == null || incidentData.longitude == null) {
      return false;
    }
    const position = await this.prisma.positionUtilisateur.findUnique({
      where: { utilisateurId: actor.id },
      select: { latitude: true, longitude: true },
    });
    if (!position) return false;
    return (
      this.distanceMeters(
        position.latitude,
        position.longitude,
        incidentData.latitude,
        incidentData.longitude,
      ) <= CHAT_INCIDENT_WRITE_RADIUS_METERS
    );
  }

  async canWriteChannel(
    actor: ChatActor,
    channel: ChatChannel,
    membership: ChatMember | null,
  ): Promise<boolean> {
    if (channel.status !== 'ACTIVE') return false;
    if (channel.type === 'INCIDENT') {
      return this.canWriteIncident(actor, channel);
    }
    if (channel.type === 'ZONE' || channel.type === 'HELP') {
      return Boolean(membership);
    }
    if (channel.type === 'CONVOY' || channel.type === 'DIRECT') {
      return Boolean(membership);
    }
    return false;
  }

  private async countUnread(
    actorId: string,
    channelId: string,
    membership: ChatMember | null,
    blockedIds: string[],
  ): Promise<number> {
    if (!membership) return 0;
    const since = membership.lastReadAt ?? membership.joinedAt;
    const andFilters: Prisma.ChatMessageWhereInput[] = [
      { authorId: { not: actorId } },
      { status: 'VISIBLE' },
    ];
    if (blockedIds.length > 0) {
      andFilters.push({ authorId: { notIn: blockedIds } });
    }
    return this.prisma.chatMessage.count({
      where: {
        channelId,
        createdAt: { gt: since },
        AND: andFilters,
      },
    });
  }

  private async serializeChannel(
    actor: ChatActor,
    channel: ChatChannel & {
      members?: ChatMember[];
      messages?: Array<{
        id: string;
        body: string | null;
        type: string;
        status: string;
        createdAt: Date;
        author: { id: string; pseudo: string };
      }>;
    },
    membership: ChatMember | null,
    blockedIds: string[],
    unreadCount?: number,
  ) {
    const unread =
      unreadCount ??
      (await this.countUnread(actor.id, channel.id, membership, blockedIds));
    const now = Date.now();
    const isMuted = Boolean(
      membership?.mutedUntil && new Date(membership.mutedUntil).getTime() > now,
    );
    const canWrite = await this.canWriteChannel(actor, channel, membership);
    const preview = channel.messages?.[0];
    const metadata = asMetadata(channel.metadata);

    return {
      id: channel.id,
      type: channel.type,
      status: channel.status,
      title: channel.title,
      description: channel.description ?? null,
      incidentId: channel.incidentId ?? null,
      city: channel.city ?? null,
      quartier: channel.quartier ?? null,
      centerLat: channel.centerLat ?? null,
      centerLng: channel.centerLng ?? null,
      radiusMeters: channel.radiusMeters,
      createdById: channel.createdById ?? null,
      createdAt: channel.createdAt.toISOString(),
      updatedAt: channel.updatedAt.toISOString(),
      lastMessageAt: channel.lastMessageAt
        ? channel.lastMessageAt.toISOString()
        : null,
      expiresAt: channel.expiresAt ? channel.expiresAt.toISOString() : null,
      metadata,
      messageCount: channel.messageCount,
      memberCount: channel.memberCount,
      isMember: Boolean(membership),
      memberRole: membership?.role ?? null,
      isMuted,
      notificationsEnabled: membership?.notificationsEnabled ?? true,
      unreadCount: unread,
      canWrite,
      canJoin:
        !membership &&
        channel.status !== 'ARCHIVED' &&
        channel.type !== 'DIRECT',
      canModerate: actor.role === 'admin' || actor.role === 'moderator',
      resolved: channel.type === 'HELP' ? Boolean(metadata.resolved) : null,
      helpType: channel.type === 'HELP' ? (metadata.helpType ?? null) : null,
      lastMessage: preview
        ? {
            id: preview.id,
            body: preview.status === 'HIDDEN' ? null : preview.body,
            type: preview.type,
            status: preview.status,
            authorPseudo: preview.author.pseudo,
            createdAt: preview.createdAt.toISOString(),
          }
        : null,
    };
  }

  async listChannels(actor: ChatActor, query: ListChannelsQueryDto = {}) {
    const hasLat = query.latitude !== undefined;
    const hasLng = query.longitude !== undefined;
    if (hasLat !== hasLng) {
      throw new BadRequestException(
        'latitude et longitude doivent être fournies ensemble.',
      );
    }

    const includeArchived = ['true', '1'].includes(
      String(query.includeArchived || '').toLowerCase(),
    );
    const where: Prisma.ChatChannelWhereInput = {};
    if (query.type) {
      where.type = query.type;
    } else {
      where.type = { in: ['ZONE', 'HELP', 'INCIDENT'] };
    }
    if (!includeArchived) {
      where.status = { not: 'ARCHIVED' };
    }
    if (query.city) {
      where.city = { contains: query.city.trim(), mode: 'insensitive' };
    }
    if (query.quartier) {
      where.quartier = {
        contains: query.quartier.trim(),
        mode: 'insensitive',
      };
    }
    if (query.type === 'DIRECT' || query.type === 'CONVOY') {
      where.members = { some: { userId: actor.id } };
    }

    const channels = await this.prisma.chatChannel.findMany({
      where,
      orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }],
      take: 100,
      include: {
        members: { where: { userId: actor.id }, take: 1 },
        messages: channelPreviewInclude.messages,
      },
    });

    const blockedIds = await this.getBlockedIds(actor.id);
    const radius = query.rayon ?? 10000;
    const result: any[] = [];

    for (const rawChannel of channels) {
      const channel = await this.applyLifecycle(rawChannel);
      if (!includeArchived && channel.status === 'ARCHIVED') continue;

      if (hasLat && hasLng) {
        if (channel.centerLat != null && channel.centerLng != null) {
          const distance = this.distanceMeters(
            query.latitude as number,
            query.longitude as number,
            channel.centerLat,
            channel.centerLng,
          );
          if (distance > radius) continue;
        }
      }

      const membership = (rawChannel.members || [])[0] ?? null;
      result.push(
        await this.serializeChannel(
          actor,
          { ...rawChannel, ...channel, members: rawChannel.members },
          membership,
          blockedIds,
        ),
      );
    }

    return result;
  }

  async getChannel(actor: ChatActor, channelId: string) {
    const rawChannel = await this.prisma.chatChannel.findUnique({
      where: { id: channelId },
      include: {
        members: { where: { userId: actor.id }, take: 1 },
        messages: channelPreviewInclude.messages,
      },
    });
    if (!rawChannel) {
      throw new NotFoundException('Salon introuvable.');
    }
    const channel = await this.applyLifecycle(rawChannel);
    if (
      channel.status === 'ARCHIVED' &&
      actor.role !== 'admin' &&
      actor.role !== 'moderator'
    ) {
      throw new ForbiddenException('Ce salon est archivé.');
    }
    const membership = (rawChannel.members || [])[0] ?? null;
    if (
      (channel.type === 'DIRECT' || channel.type === 'CONVOY') &&
      !membership
    ) {
      throw new ForbiddenException('Vous n’avez pas accès à ce salon.');
    }
    const blockedIds = await this.getBlockedIds(actor.id);
    return this.serializeChannel(
      actor,
      { ...rawChannel, ...channel, members: rawChannel.members },
      membership,
      blockedIds,
    );
  }

  async getChannelRaw(channelId: string): Promise<ChatChannel> {
    const channel = await this.prisma.chatChannel.findUnique({
      where: { id: channelId },
    });
    if (!channel) {
      throw new NotFoundException('Salon introuvable.');
    }
    return this.applyLifecycle(channel);
  }

  async getIncidentChannel(actor: ChatActor, incidentId: string) {
    const channel = await this.ensureIncidentChannel(actor, incidentId);
    const rawChannel = await this.prisma.chatChannel.findUnique({
      where: { id: channel.id },
      include: {
        members: { where: { userId: actor.id }, take: 1 },
        messages: channelPreviewInclude.messages,
      },
    });
    if (!rawChannel) {
      throw new NotFoundException('Salon introuvable.');
    }
    const membership = (rawChannel.members || [])[0] ?? null;
    const blockedIds = await this.getBlockedIds(actor.id);
    const dto = await this.serializeChannel(
      actor,
      { ...rawChannel, ...channel, members: rawChannel.members },
      membership,
      blockedIds,
    );
    return {
      ...dto,
      canWrite: await this.canWriteIncident(actor, channel),
      writeRadiusMeters: CHAT_INCIDENT_WRITE_RADIUS_METERS,
    };
  }

  async joinChannel(actor: ChatActor, channelId: string) {
    await this.moderation.assertCharterAccepted(actor.id);
    const channel = await this.getChannelRaw(channelId);
    if (channel.status === 'ARCHIVED') {
      throw new BadRequestException('Ce salon est archivé.');
    }
    if (channel.type === 'DIRECT' || channel.type === 'CONVOY') {
      throw new ForbiddenException(
        'Les conversations privées et les convois ne sont pas disponibles dans cette version.',
      );
    }

    const key = { channelId_userId: { channelId, userId: actor.id } };
    const existing = await this.prisma.chatMember.findUnique({ where: key });
    if (!existing) {
      await this.prisma.chatMember.create({
        data: {
          channelId,
          userId: actor.id,
          role:
            channel.type === 'HELP' && channel.createdById === actor.id
              ? 'OWNER'
              : 'MEMBER',
          joinedAt: new Date(),
          lastReadAt: new Date(),
          notificationsEnabled: channel.type !== 'ZONE',
        },
      });
      await this.prisma.chatChannel.update({
        where: { id: channelId },
        data: { memberCount: { increment: 1 } },
      });
    }
    return this.getChannel(actor, channelId);
  }

  async leaveChannel(actor: ChatActor, channelId: string) {
    const existing = await this.prisma.chatMember.findUnique({
      where: { channelId_userId: { channelId, userId: actor.id } },
    });
    if (existing) {
      await this.prisma.chatMember.delete({
        where: { channelId_userId: { channelId, userId: actor.id } },
      });
      const channel = await this.prisma.chatChannel.findUnique({
        where: { id: channelId },
        select: { memberCount: true },
      });
      if (channel && channel.memberCount > 0) {
        await this.prisma.chatChannel.update({
          where: { id: channelId },
          data: { memberCount: { decrement: 1 } },
        });
      }
    }
    return { left: Boolean(existing), channelId };
  }

  async markRead(actor: ChatActor, channelId: string, messageId?: string) {
    const channel = await this.getChannel(actor, channelId);
    let lastReadAt = new Date();
    if (messageId) {
      const message = await this.prisma.chatMessage.findFirst({
        where: { id: messageId, channelId },
        select: { createdAt: true },
      });
      if (message) {
        lastReadAt = message.createdAt;
      }
    }
    const existing = await this.prisma.chatMember.findUnique({
      where: { channelId_userId: { channelId, userId: actor.id } },
    });
    if (!existing) {
      await this.prisma.chatMember.create({
        data: {
          channelId,
          userId: actor.id,
          joinedAt: new Date(),
          lastReadAt,
          notificationsEnabled: channel.type !== 'ZONE',
        },
      });
      await this.prisma.chatChannel.update({
        where: { id: channelId },
        data: { memberCount: { increment: 1 } },
      });
    } else {
      await this.prisma.chatMember.update({
        where: { channelId_userId: { channelId, userId: actor.id } },
        data: { lastReadAt },
      });
    }
    return {
      channelId,
      unreadCount: 0,
      summary: await this.getUnreadSummary(actor.id),
    };
  }

  async muteChannel(
    actor: ChatActor,
    channelId: string,
    muted: boolean,
    until?: string,
  ) {
    await this.getChannelRaw(channelId);
    const existing = await this.prisma.chatMember.findUnique({
      where: { channelId_userId: { channelId, userId: actor.id } },
    });
    if (!existing) {
      throw new BadRequestException(
        'Rejoignez le salon avant de modifier les notifications.',
      );
    }

    let mutedUntil: Date | null = null;
    if (muted) {
      if (until) {
        const parsed = new Date(until);
        if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
          throw new BadRequestException('Date de fin de sourdine invalide.');
        }
        mutedUntil = parsed;
      } else {
        mutedUntil = new Date(Date.now() + 365 * DAY_MS);
      }
    }

    const membership = await this.prisma.chatMember.update({
      where: { channelId_userId: { channelId, userId: actor.id } },
      data: { mutedUntil, notificationsEnabled: !muted },
    });
    return {
      channelId,
      muted,
      notificationsEnabled: !muted,
      mutedUntil: mutedUntil ? mutedUntil.toISOString() : null,
      membership,
    };
  }

  async getChannelMemberIds(channelId: string): Promise<string[]> {
    const members = await this.prisma.chatMember.findMany({
      where: { channelId },
      select: { userId: true },
      take: 200,
    });
    return members.map((member) => member.userId);
  }

  async getUnreadSummary(userId: string) {
    const memberships = await this.prisma.chatMember.findMany({
      where: {
        userId,
        channel: { status: { not: 'ARCHIVED' } },
      },
      include: {
        channel: true,
      },
    });
    const blockedIds = await this.getBlockedIds(userId);
    const byChannel: Record<string, number> = {};
    let total = 0;
    for (const membership of memberships) {
      const count = await this.countUnread(
        userId,
        membership.channelId,
        membership,
        blockedIds,
      );
      if (count > 0) {
        byChannel[membership.channelId] = count;
        total += count;
      }
    }
    return { total, byChannel };
  }

  async createHelpRequest(actor: ChatActor, dto: CreateHelpDto) {
    await this.moderation.assertNotSuspended(actor.id);
    await this.moderation.assertCharterAccepted(actor.id);
    if ((dto.latitude === undefined) !== (dto.longitude === undefined)) {
      throw new BadRequestException(
        'latitude et longitude doivent être fournies ensemble.',
      );
    }
    const description = this.moderation.assertContentAllowed(
      actor,
      dto.description,
    );
    const since = new Date(Date.now() - DAY_MS);
    const dailyCount = await this.prisma.chatChannel.count({
      where: {
        type: 'HELP',
        createdById: actor.id,
        createdAt: { gte: since },
      },
    });
    if (dailyCount >= 3) {
      throw new HttpException(
        'Limite de 3 demandes d’entraide par jour atteinte.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const helpType = dto.type as ChatHelpType;
    const label = CHAT_HELP_LABELS[helpType] || 'Entraide';
    const location = dto.quartier || dto.city || 'Zone';

    let latitude = dto.latitude ?? null;
    let longitude = dto.longitude ?? null;
    if (latitude == null || longitude == null) {
      const zone = await this.prisma.chatChannel.findFirst({
        where: {
          type: 'ZONE',
          ...(dto.city
            ? { city: { equals: dto.city, mode: 'insensitive' } }
            : {}),
          ...(dto.quartier
            ? { quartier: { equals: dto.quartier, mode: 'insensitive' } }
            : {}),
          centerLat: { not: null },
          centerLng: { not: null },
        },
        select: { centerLat: true, centerLng: true },
      });
      if (zone?.centerLat != null && zone.centerLng != null) {
        latitude = zone.centerLat;
        longitude = zone.centerLng;
      } else {
        const position = await this.prisma.positionUtilisateur.findUnique({
          where: { utilisateurId: actor.id },
          select: { latitude: true, longitude: true },
        });
        if (position) {
          latitude = position.latitude;
          longitude = position.longitude;
        }
      }
    }

    const channel = await this.prisma.chatChannel.create({
      data: {
        type: 'HELP',
        status: 'ACTIVE',
        title: `${label} — ${location}`,
        description,
        city: dto.city ?? null,
        quartier: dto.quartier ?? null,
        centerLat: latitude,
        centerLng: longitude,
        radiusMeters: 10000,
        createdById: actor.id,
        metadata: { helpType, resolved: false },
        memberCount: 1,
        members: {
          create: {
            userId: actor.id,
            role: 'OWNER',
            joinedAt: new Date(),
            lastReadAt: new Date(),
            notificationsEnabled: true,
          },
        },
      },
    });
    await this.moderation.notifyNearbyHelp(actor, channel);
    return this.getChannel(actor, channel.id);
  }

  async resolveHelp(actor: ChatActor, channelId: string) {
    const channel = await this.getChannelRaw(channelId);
    if (channel.type !== 'HELP') {
      throw new BadRequestException(
        'Seules les demandes d’entraide peuvent être résolues.',
      );
    }
    const canResolve =
      channel.createdById === actor.id ||
      actor.role === 'admin' ||
      actor.role === 'moderator';
    if (!canResolve) {
      throw new ForbiddenException(
        'Seul l’auteur de la demande ou un modérateur peut la clôturer.',
      );
    }

    const metadata = asMetadata(channel.metadata);
    if (metadata.resolved) {
      return {
        channel: await this.getChannel(actor, channelId),
        systemMessage: null,
      };
    }

    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + CHAT_HELP_ARCHIVE_DELAY_DAYS * DAY_MS,
    );
    const updated = await this.prisma.chatChannel.update({
      where: { id: channelId },
      data: {
        status: 'READ_ONLY',
        expiresAt,
        metadata: {
          ...metadata,
          resolved: true,
          resolvedBy: actor.id,
          resolvedAt: now.toISOString(),
        },
      },
    });

    const rawSystemMessage = await this.prisma.chatMessage.create({
      data: {
        channelId,
        authorId: actor.id,
        type: 'SYSTEM',
        body: 'Demande d’entraide marquée comme résolue.',
        metadata: { action: 'RESOLVED' },
        createdAt: now,
      },
      include: chatMessageInclude,
    });
    await this.prisma.chatChannel.update({
      where: { id: channelId },
      data: { messageCount: { increment: 1 }, lastMessageAt: now },
    });

    const helperMessage = await this.prisma.chatMessage.findFirst({
      where: {
        channelId,
        status: 'VISIBLE',
        type: { not: 'SYSTEM' },
        authorId: { not: actor.id },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, authorId: true },
    });
    if (helperMessage) {
      await this.reputation
        .awardAcceptedHelp({
          channelId,
          helperId: helperMessage.authorId,
          resolvedById: actor.id,
        })
        .catch(() => undefined);
    }

    return {
      channel: await this.getChannel(actor, updated.id),
      systemMessage: serializeMessage(rawSystemMessage, actor.id),
    };
  }

  async blockUser(actor: ChatActor, targetUserId: string) {
    if (!targetUserId) {
      throw new BadRequestException('Utilisateur cible manquant.');
    }
    if (actor.id === targetUserId) {
      throw new BadRequestException('Vous ne pouvez pas vous bloquer.');
    }
    const target = await this.prisma.utilisateur.findUnique({
      where: { id: targetUserId },
      select: { id: true },
    });
    if (!target) {
      throw new NotFoundException('Utilisateur introuvable.');
    }
    await this.prisma.chatBlock.upsert({
      where: {
        blockerId_blockedId: {
          blockerId: actor.id,
          blockedId: targetUserId,
        },
      },
      create: { blockerId: actor.id, blockedId: targetUserId },
      update: {},
    });
    return { blocked: true, userId: targetUserId };
  }

  async unblockUser(actor: ChatActor, targetUserId: string) {
    await this.prisma.chatBlock.deleteMany({
      where: { blockerId: actor.id, blockedId: targetUserId },
    });
    return { blocked: false, userId: targetUserId };
  }

  async getBlockedUsers(actor: ChatActor) {
    const blocks = await this.prisma.chatBlock.findMany({
      where: { blockerId: actor.id },
      orderBy: { createdAt: 'desc' },
      include: {
        blocked: {
          select: { id: true, pseudo: true, photoUrl: true },
        },
      },
    });
    return blocks.map((block) => ({
      userId: block.blocked.id,
      pseudo: block.blocked.pseudo,
      photoUrl: block.blocked.photoUrl ?? null,
      blockedAt: block.createdAt.toISOString(),
    }));
  }
}
