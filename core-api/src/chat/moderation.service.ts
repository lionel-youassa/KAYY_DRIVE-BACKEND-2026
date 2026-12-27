import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StorageService } from '../storage/storage.service';
import {
  CHAT_APPEAL_SLA_HOURS,
  CHAT_CHARTER_RULES,
  CHAT_CHARTER_TITLE,
  CHAT_CHARTER_VERSION,
  CHAT_FAQ,
  CHAT_MODERATION_DECISIONS,
  CHAT_MODERATION_TEMPLATES,
  CHAT_MESSAGE_MAX_LENGTH,
  CHAT_REPORT_DAILY_LIMIT,
  CHAT_URGENT_REPORT_REASONS,
  CHAT_VERIFIED_RATE_LIMITS,
  ChatModerationDecision,
} from './chat.constants';
import { ChatActor } from './chat-actor';
import {
  AdminAppealsQueryDto,
  AdminAuditQueryDto,
  AdminReportsQueryDto,
  BulkResolveReportsDto,
} from './dto/chat.dto';
import {
  chatMessageInclude,
  serializeAuthor,
  serializeMessage,
} from './chat.mappers';

const URL_REGEX = /(https?:\/\/|www\.)\S+/i;
const EMAIL_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_REGEX = /(?:\+?237[\s.-]?)?6(?:[\s.-]?\d){8}\b/;
const BANNED_WORDS_REGEX = new RegExp(
  [
    '\\bconnard\\b',
    '\\bconnasse\\b',
    '\\bsalope\\b',
    '\\bpute\\b',
    '\\bfdp\\b',
    '\\bencul[eé]\\b',
    '\\bn[eè]gre\\b',
    '\\bsale (noir|arabe|juif)\\b',
    '\\btue[- ]toi\\b',
  ].join('|'),
  'i',
);

function exportCsvCell(value: unknown): string {
  let cell = '';
  if (typeof value === 'string') {
    cell = value;
  } else if (typeof value === 'number' || typeof value === 'boolean') {
    cell = String(value);
  } else if (typeof value === 'object' && value !== null) {
    cell = JSON.stringify(value);
  }
  if (/^[=+\-@]/.test(cell)) {
    cell = `'${cell}`;
  }
  return `"${cell.replace(/"/g, '""')}"`;
}

@Injectable()
export class ChatModerationService {
  private readonly logger = new Logger(ChatModerationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly storage: StorageService,
  ) {}

  isRecentAccount(actor: ChatActor): boolean {
    const ageMs = Date.now() - actor.dateCreation.getTime();
    return ageMs < 24 * 60 * 60 * 1000;
  }

  isLimitedAccount(actor: ChatActor): boolean {
    return !actor.emailVerified || this.isRecentAccount(actor);
  }

  assertContentAllowed(actor: ChatActor, rawBody: string): string {
    const body = (rawBody || '').trim();

    if (!body) {
      throw new BadRequestException('Le message ne peut pas être vide.');
    }
    if (body.length > CHAT_MESSAGE_MAX_LENGTH) {
      throw new BadRequestException(
        `Le message dépasse ${CHAT_MESSAGE_MAX_LENGTH} caractères.`,
      );
    }

    const ageDays = (Date.now() - actor.dateCreation.getTime()) / 86400000;
    const hasLink = URL_REGEX.test(body);
    const hasEmail = EMAIL_REGEX.test(body);
    const hasPhone = PHONE_REGEX.test(body);

    if (ageDays < 7 && hasLink) {
      throw new ForbiddenException(
        'Les liens sont interdits pour les comptes de moins de 7 jours.',
      );
    }
    if (hasEmail || hasPhone) {
      throw new BadRequestException(
        'Les adresses e-mail et numéros de téléphone ne sont pas autorisés dans les messages publics.',
      );
    }
    if (BANNED_WORDS_REGEX.test(body)) {
      throw new BadRequestException(
        'Message refusé par la modération automatique.',
      );
    }

    return body;
  }

  async getCharterStatus(userId: string) {
    const user = await this.prisma.utilisateur.findUnique({
      where: { id: userId },
      select: { chatCharterVersion: true, chatCharterAcceptedAt: true },
    });
    const acceptedVersion = user?.chatCharterVersion ?? null;
    return {
      version: CHAT_CHARTER_VERSION,
      title: CHAT_CHARTER_TITLE,
      rules: CHAT_CHARTER_RULES,
      accepted: acceptedVersion === CHAT_CHARTER_VERSION,
      acceptedVersion,
      acceptedAt: user?.chatCharterAcceptedAt
        ? user.chatCharterAcceptedAt.toISOString()
        : null,
    };
  }

  async acceptCharter(userId: string, version?: string) {
    if (version && version !== CHAT_CHARTER_VERSION) {
      throw new BadRequestException(
        'Cette version de la charte communautaire n’est plus à jour.',
      );
    }
    const user = await this.prisma.utilisateur.findUnique({
      where: { id: userId },
      select: { chatCharterVersion: true, chatCharterAcceptedAt: true },
    });
    if (!user) {
      throw new NotFoundException('Utilisateur introuvable.');
    }
    if (user.chatCharterVersion !== CHAT_CHARTER_VERSION) {
      await this.prisma.utilisateur.update({
        where: { id: userId },
        data: {
          chatCharterVersion: CHAT_CHARTER_VERSION,
          chatCharterAcceptedAt: new Date(),
        },
      });
    }
    return this.getCharterStatus(userId);
  }

  getFaq() {
    return {
      items: CHAT_FAQ.map((item) => ({ ...item })),
    };
  }

  getResponseTemplates(actor: ChatActor) {
    this.assertCanModerate(actor);
    return {
      templates: CHAT_MODERATION_TEMPLATES.map((template) => ({ ...template })),
    };
  }

  async assertCharterAccepted(userId: string): Promise<void> {
    const user = await this.prisma.utilisateur.findUnique({
      where: { id: userId },
      select: { chatCharterVersion: true },
    });
    if (user?.chatCharterVersion !== CHAT_CHARTER_VERSION) {
      throw new ForbiddenException(
        'Vous devez accepter la charte communautaire avant de participer.',
      );
    }
  }

  isUrgentReport(reason: string): boolean {
    return CHAT_URGENT_REPORT_REASONS.includes(reason as any);
  }

  async assertNotSuspended(actorId: string): Promise<void> {
    const [ban, unban] = await Promise.all([
      this.prisma.chatModerationAction.findFirst({
        where: { targetUserId: actorId, action: 'BAN' },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.chatModerationAction.findFirst({
        where: { targetUserId: actorId, action: 'UNBAN' },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    if (ban && (!unban || unban.createdAt < ban.createdAt)) {
      throw new ForbiddenException(
        'Votre accès à la communauté a été suspendu.',
      );
    }

    const suspension = await this.prisma.chatModerationAction.findFirst({
      where: {
        targetUserId: actorId,
        action: { in: ['SUSPEND_24H', 'SUSPEND_7D'] },
        expiresAt: { gt: new Date() },
      },
      orderBy: { expiresAt: 'desc' },
    });
    if (suspension) {
      throw new ForbiddenException(
        `Votre compte est temporairement suspendu jusqu'au ${suspension.expiresAt?.toISOString() ?? ''}.`,
      );
    }
  }

  async assertRateLimit(actor: ChatActor): Promise<void> {
    const limited = this.isLimitedAccount(actor);
    const perMinute = limited
      ? CHAT_VERIFIED_RATE_LIMITS.newAccountPerMinute
      : CHAT_VERIFIED_RATE_LIMITS.perMinute;
    const perDay = limited
      ? CHAT_VERIFIED_RATE_LIMITS.newAccountPerDay
      : CHAT_VERIFIED_RATE_LIMITS.perDay;

    const now = Date.now();
    const oneMinuteAgo = new Date(now - 60 * 1000);
    const oneDayAgo = new Date(now - 24 * 60 * 60 * 1000);

    const [minuteCount, dayCount] = await Promise.all([
      this.prisma.chatMessage.count({
        where: { authorId: actor.id, createdAt: { gte: oneMinuteAgo } },
      }),
      this.prisma.chatMessage.count({
        where: { authorId: actor.id, createdAt: { gte: oneDayAgo } },
      }),
    ]);

    if (minuteCount >= perMinute) {
      throw new HttpException(
        `Limite de ${perMinute} messages par minute atteinte. Réessayez dans un instant.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (dayCount >= perDay) {
      throw new HttpException(
        `Limite de ${perDay} messages par jour atteinte pour votre compte.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async assertNotSpam(actorId: string, body: string): Promise<void> {
    const normalized = body.trim();
    if (normalized.length < 4) return;

    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
    const duplicates = await this.prisma.chatMessage.count({
      where: {
        authorId: actorId,
        body: normalized,
        createdAt: { gte: tenMinutesAgo },
      },
    });

    if (duplicates >= 3) {
      throw new HttpException(
        'Message similaire envoyé plusieurs fois : merci de ne pas spammer.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  assertCanModerate(actor: ChatActor): void {
    if (actor.role !== 'admin' && actor.role !== 'moderator') {
      throw new ForbiddenException(
        'Action de modération réservée aux modérateurs.',
      );
    }
  }

  async assertReportLimit(actorId: string): Promise<void> {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const count = await this.prisma.chatReport.count({
      where: { reporterId: actorId, createdAt: { gte: since } },
    });
    if (count >= CHAT_REPORT_DAILY_LIMIT) {
      throw new HttpException(
        `Limite de ${CHAT_REPORT_DAILY_LIMIT} signalements par jour atteinte.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async notifyModerators(
    titre: string,
    corps: string,
    data: Record<string, string>,
    excludeUserId?: string,
  ): Promise<void> {
    try {
      const moderators = await this.prisma.utilisateur.findMany({
        where: { role: { in: ['admin', 'moderator'] } },
        select: { id: true },
      });
      for (const moderator of moderators) {
        if (moderator.id === excludeUserId) continue;
        await this.notifications.envoyerNotification({
          id_utilisateur: moderator.id,
          type: 'chat',
          titre,
          corps,
          data,
        });
      }
      this.notifications.notifyAdmins('chat:report:new', data);
    } catch (error) {
      this.logger.warn(`Notification modérateurs impossible: ${String(error)}`);
    }
  }

  async notifyNearbyHelp(
    actor: ChatActor,
    channel: {
      id: string;
      title: string;
      city?: string | null;
      quartier?: string | null;
      centerLat?: number | null;
      centerLng?: number | null;
    },
  ): Promise<void> {
    if (channel.centerLat == null || channel.centerLng == null) return;
    try {
      await this.notifications.notifierUtilisateursProches(
        channel.centerLat,
        channel.centerLng,
        10000,
        {
          type: 'chat',
          titre: 'Demande d’entraide proche',
          corps: `${actor.pseudo} a besoin d’aide : ${channel.title}.`,
          data: {
            type: 'chat_help',
            channelId: channel.id,
            city: channel.city ?? '',
            quartier: channel.quartier ?? '',
          },
        },
        [actor.id],
      );
    } catch (error) {
      this.logger.warn(
        `Notification d’entraide proche impossible: ${String(error)}`,
      );
    }
  }

  async notifyUser(
    userId: string,
    titre: string,
    corps: string,
    data: Record<string, string>,
  ): Promise<void> {
    try {
      await this.notifications.envoyerNotification({
        id_utilisateur: userId,
        type: 'chat',
        titre,
        corps,
        data,
      });
    } catch (error) {
      this.logger.warn(`Notification utilisateur impossible: ${String(error)}`);
    }
  }

  async getReports(
    actor: ChatActor,
    query: string | AdminReportsQueryDto = {},
  ) {
    this.assertCanModerate(actor);
    const filters: AdminReportsQueryDto =
      typeof query === 'string' ? { status: query } : query || {};
    const wantedStatus = (filters.status || 'PENDING').toUpperCase();
    if (!['PENDING', 'RESOLVED', 'REJECTED'].includes(wantedStatus)) {
      throw new BadRequestException('Statut de signalement invalide.');
    }

    const andFilters: Prisma.ChatReportWhereInput[] = [];
    if (filters.reporterId) {
      andFilters.push({ reporterId: filters.reporterId });
    }
    if (filters.channelId || filters.incidentId) {
      andFilters.push({
        channel: {
          is: {
            ...(filters.channelId ? { id: filters.channelId } : {}),
            ...(filters.incidentId ? { incidentId: filters.incidentId } : {}),
          },
        },
      });
    }
    const term = (filters.search || '').trim();
    if (term) {
      const contains = {
        contains: term,
        mode: 'insensitive' as const,
      };
      andFilters.push({
        OR: [
          { id: term },
          { details: contains },
          {
            reporter: {
              is: {
                OR: [{ id: term }, { pseudo: contains }, { email: contains }],
              },
            },
          },
          {
            message: {
              is: {
                OR: [
                  { id: term },
                  { body: contains },
                  {
                    author: {
                      is: {
                        OR: [
                          { id: term },
                          { pseudo: contains },
                          { email: contains },
                        ],
                      },
                    },
                  },
                ],
              },
            },
          },
          {
            channel: {
              is: {
                OR: [
                  { id: term },
                  { title: contains },
                  { city: contains },
                  { quartier: contains },
                  { incidentId: contains },
                ],
              },
            },
          },
        ],
      });
    }

    const baseWhere: Prisma.ChatReportWhereInput = {
      status: wantedStatus,
      ...(filters.reason ? { reason: filters.reason } : {}),
      ...(andFilters.length ? { AND: andFilters } : {}),
    };
    const take = Math.min(100, Math.max(1, filters.limit ?? 100));
    const include = {
      channel: {
        select: {
          id: true,
          title: true,
          type: true,
          city: true,
          quartier: true,
          incidentId: true,
          status: true,
        },
      },
      reporter: {
        select: { id: true, pseudo: true, role: true, scoreReputation: true },
      },
      message: {
        include: {
          author: {
            select: {
              id: true,
              pseudo: true,
              photoUrl: true,
              role: true,
              scoreReputation: true,
              confirmationsIncident: true,
              estAmbassadeurLocal: true,
              dateCreation: true,
              preferences: { select: { masquerReputation: true } },
            },
          },
          attachments: true,
        },
      },
    } satisfies Prisma.ChatReportInclude;

    const urgentReasons = [...CHAT_URGENT_REPORT_REASONS];
    let reports: Prisma.ChatReportGetPayload<{ include: typeof include }>[];
    if (filters.reason) {
      reports = await this.prisma.chatReport.findMany({
        where: baseWhere,
        orderBy: { createdAt: 'asc' },
        take,
        include,
      });
    } else {
      const [urgent, normal] = await Promise.all([
        this.prisma.chatReport.findMany({
          where: { ...baseWhere, reason: { in: urgentReasons } },
          orderBy: { createdAt: 'asc' },
          take,
          include,
        }),
        this.prisma.chatReport.findMany({
          where: { ...baseWhere, reason: { notIn: urgentReasons } },
          orderBy: { createdAt: 'asc' },
          take,
          include,
        }),
      ]);
      reports = [...urgent, ...normal].slice(0, take);
    }

    const now = Date.now();
    return reports.map((report) => {
      const priority = this.isUrgentReport(report.reason) ? 'haute' : 'normale';
      const slaHours = priority === 'haute' ? 2 : 24;
      return {
        id: report.id,
        channelId: report.channelId,
        channel: report.channel,
        messageId: report.messageId,
        message: report.message
          ? {
              id: report.message.id,
              body: report.message.body,
              type: report.message.type,
              status: report.message.status,
              createdAt: report.message.createdAt.toISOString(),
              author: serializeAuthor(report.message.author, actor.id),
              attachments: report.message.attachments.map((attachment) => ({
                id: attachment.id,
                type: attachment.type,
                url: attachment.url,
                mimeType: attachment.mimeType ?? null,
              })),
            }
          : null,
        reporter: {
          id: report.reporter.id,
          pseudo: report.reporter.pseudo,
          role: report.reporter.role,
        },
        reason: report.reason,
        priority,
        details: report.details ?? null,
        status: report.status,
        slaDeadline: new Date(
          report.createdAt.getTime() + slaHours * 60 * 60 * 1000,
        ).toISOString(),
        overdue:
          report.status === 'PENDING' &&
          now > report.createdAt.getTime() + slaHours * 60 * 60 * 1000,
        reviewedById: report.reviewedById ?? null,
        reviewedAt: report.reviewedAt ? report.reviewedAt.toISOString() : null,
        createdAt: report.createdAt.toISOString(),
      };
    });
  }

  async search(actor: ChatActor, rawQuery: string) {
    this.assertCanModerate(actor);
    const term = (rawQuery || '').trim();
    if (term.length < 2) {
      throw new BadRequestException(
        'La recherche doit contenir au moins 2 caractères.',
      );
    }
    const contains = { contains: term, mode: 'insensitive' as const };
    const [users, channels, messages] = await Promise.all([
      this.prisma.utilisateur.findMany({
        where: {
          OR: [{ id: term }, { pseudo: contains }, { email: contains }],
        },
        select: {
          id: true,
          pseudo: true,
          role: true,
          emailVerified: true,
          chatCharterVersion: true,
          dateCreation: true,
        },
        orderBy: { pseudo: 'asc' },
        take: 10,
      }),
      this.prisma.chatChannel.findMany({
        where: {
          OR: [
            { id: term },
            { title: contains },
            { city: contains },
            { quartier: contains },
            { incidentId: contains },
          ],
        },
        select: {
          id: true,
          type: true,
          status: true,
          title: true,
          city: true,
          quartier: true,
          incidentId: true,
          memberCount: true,
          messageCount: true,
          updatedAt: true,
        },
        orderBy: { updatedAt: 'desc' },
        take: 10,
      }),
      this.prisma.chatMessage.findMany({
        where: {
          OR: [
            { id: term },
            { body: contains },
            {
              author: {
                is: {
                  OR: [{ id: term }, { pseudo: contains }],
                },
              },
            },
          ],
        },
        select: {
          id: true,
          channelId: true,
          body: true,
          status: true,
          type: true,
          createdAt: true,
          author: { select: { id: true, pseudo: true, role: true } },
          channel: {
            select: { id: true, title: true, type: true, status: true },
          },
          _count: { select: { reports: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    ]);

    return {
      query: term,
      users: users.map((user) => ({
        ...user,
        dateCreation: user.dateCreation.toISOString(),
      })),
      channels: channels.map((channel) => ({
        ...channel,
        updatedAt: channel.updatedAt.toISOString(),
      })),
      messages: messages.map((message) => ({
        id: message.id,
        channelId: message.channelId,
        channel: message.channel,
        author: message.author,
        type: message.type,
        status: message.status,
        preview:
          message.status === 'DELETED' || !message.body
            ? null
            : message.body.slice(0, 200),
        reportsCount: message._count.reports,
        createdAt: message.createdAt.toISOString(),
      })),
    };
  }

  private async buildAuditWhere(
    query: AdminAuditQueryDto = {},
  ): Promise<Prisma.ChatModerationActionWhereInput> {
    const where: Prisma.ChatModerationActionWhereInput = {};
    let from: Date | undefined;
    let to: Date | undefined;
    if (query.from) {
      from = new Date(query.from);
      if (Number.isNaN(from.getTime())) {
        throw new BadRequestException('Date de début invalide.');
      }
    }
    if (query.to) {
      to = new Date(query.to);
      if (Number.isNaN(to.getTime())) {
        throw new BadRequestException('Date de fin invalide.');
      }
    }
    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException(
        'La date de début doit précéder la date de fin.',
      );
    }
    if (from || to) {
      where.createdAt = {
        ...(from ? { gte: from } : {}),
        ...(to ? { lte: to } : {}),
      };
    }
    if (query.action?.trim()) {
      where.action = query.action.trim().toUpperCase();
    }
    if (query.targetUserId?.trim()) {
      where.targetUserId = query.targetUserId.trim();
    }
    if (query.moderatorId?.trim()) {
      where.moderatorId = query.moderatorId.trim();
    }
    if (query.channelId?.trim()) {
      where.channelId = query.channelId.trim();
    }

    const term = (query.search || '').trim();
    if (term) {
      const contains = { contains: term, mode: 'insensitive' as const };
      const users = await this.prisma.utilisateur.findMany({
        where: {
          OR: [{ id: term }, { pseudo: contains }, { email: contains }],
        },
        select: { id: true },
        take: 100,
      });
      where.OR = [
        { id: term },
        { reason: contains },
        { messageId: term },
        { channelId: term },
        { targetUserId: { in: users.map((user) => user.id) } },
        {
          moderator: {
            is: {
              OR: [{ id: term }, { pseudo: contains }, { email: contains }],
            },
          },
        },
      ];
    }
    return where;
  }

  private async resolveTargetPseudos(
    actions: Array<{ targetUserId: string | null }>,
  ): Promise<Map<string, string>> {
    const targetIds = Array.from(
      new Set(
        actions
          .map((action) => action.targetUserId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    if (targetIds.length === 0) return new Map();
    const targets = await this.prisma.utilisateur.findMany({
      where: { id: { in: targetIds } },
      select: { id: true, pseudo: true },
    });
    return new Map(targets.map((target) => [target.id, target.pseudo]));
  }

  async getAuditActions(actor: ChatActor, query: AdminAuditQueryDto = {}) {
    this.assertCanModerate(actor);
    const where = await this.buildAuditWhere(query);
    const limit = Math.min(100, Math.max(1, query.limit ?? 50));
    const actions = await this.prisma.chatModerationAction.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        moderator: { select: { id: true, pseudo: true } },
      },
    });
    const targetMap = await this.resolveTargetPseudos(actions);
    return {
      actions: actions.map((action) => {
        const metadata = (action.metadata ?? {}) as Record<string, unknown>;
        return {
          id: action.id,
          action: action.action,
          reason: action.reason,
          channelId: action.channelId,
          messageId: action.messageId,
          targetUserId: action.targetUserId,
          targetUserPseudo: action.targetUserId
            ? (targetMap.get(action.targetUserId) ?? null)
            : null,
          moderatorId: action.moderatorId,
          moderatorPseudo: action.moderator?.pseudo ?? null,
          expiresAt: action.expiresAt ? action.expiresAt.toISOString() : null,
          reportId: metadata.reportId ?? null,
          reportReason: metadata.reason ?? null,
          metadata,
          createdAt: action.createdAt.toISOString(),
        };
      }),
    };
  }

  async exportActions(
    actor: ChatActor,
    query: AdminAuditQueryDto = {},
  ): Promise<string> {
    this.assertCanModerate(actor);
    const where = await this.buildAuditWhere(query);
    const limit = Math.min(10000, Math.max(1, query.limit ?? 5000));
    const actions = await this.prisma.chatModerationAction.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        moderator: { select: { id: true, pseudo: true } },
      },
    });
    const targetMap = await this.resolveTargetPseudos(actions);
    const header = [
      'id',
      'createdAt',
      'action',
      'reason',
      'moderatorId',
      'moderatorPseudo',
      'targetUserId',
      'targetUserPseudo',
      'channelId',
      'messageId',
      'expiresAt',
      'reportId',
      'reportReason',
    ];
    const rows = actions.map((action) => {
      const metadata = (action.metadata ?? {}) as Record<string, unknown>;
      return [
        action.id,
        action.createdAt.toISOString(),
        action.action,
        action.reason,
        action.moderatorId,
        action.moderator?.pseudo ?? '',
        action.targetUserId ?? '',
        action.targetUserId ? (targetMap.get(action.targetUserId) ?? '') : '',
        action.channelId ?? '',
        action.messageId ?? '',
        action.expiresAt ? action.expiresAt.toISOString() : '',
        metadata.reportId ?? '',
        metadata.reason ?? '',
      ].map(exportCsvCell);
    });
    return [
      header.map(exportCsvCell).join(','),
      ...rows.map((row) => row.join(',')),
    ].join('\n');
  }

  async bulkResolveReports(actor: ChatActor, dto: BulkResolveReportsDto) {
    this.assertCanModerate(actor);
    const ids = Array.from(new Set(dto.reportIds || []));
    if (ids.length === 0) {
      throw new BadRequestException('Aucun signalement sélectionné.');
    }
    if (ids.length > 50) {
      throw new BadRequestException(
        'Vous pouvez traiter au maximum 50 signalements à la fois.',
      );
    }
    if (
      !CHAT_MODERATION_DECISIONS.includes(dto.action as ChatModerationDecision)
    ) {
      throw new BadRequestException('Décision de modération invalide.');
    }

    const results: Array<{
      reportId: string;
      success: boolean;
      result?: any;
      error?: string;
    }> = [];
    for (const reportId of ids) {
      try {
        const result = await this.resolveReport(
          actor,
          reportId,
          dto.action,
          dto.reason,
        );
        results.push({ reportId, success: true, result });
      } catch (error) {
        results.push({
          reportId,
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    const succeeded = results.filter((entry) => entry.success).length;
    return {
      processed: results.length,
      succeeded,
      failed: results.length - succeeded,
      results,
    };
  }

  async createAppeal(actor: ChatActor, actionId: string, message: string) {
    const trimmed = (message || '').trim();
    if (trimmed.length < 10) {
      throw new BadRequestException(
        'Le motif du recours doit contenir au moins 10 caractères.',
      );
    }
    const action = await this.prisma.chatModerationAction.findUnique({
      where: { id: actionId },
    });
    if (!action || action.targetUserId !== actor.id) {
      throw new NotFoundException('Sanction introuvable.');
    }
    if (!['WARN', 'SUSPEND_24H', 'SUSPEND_7D', 'BAN'].includes(action.action)) {
      throw new BadRequestException(
        'Cette action de modération ne peut pas faire l’objet d’un recours.',
      );
    }
    const existing = await this.prisma.chatAppeal.findUnique({
      where: { actionId },
    });
    if (existing) {
      throw new BadRequestException(
        'Un recours a déjà été déposé pour cette sanction.',
      );
    }
    const appeal = await this.prisma.chatAppeal.create({
      data: { userId: actor.id, actionId, message: trimmed },
    });
    await this.notifyModerators(
      'Nouveau recours Communauté',
      `${actor.pseudo} conteste une sanction (${action.action}).`,
      {
        type: 'chat_appeal',
        appealId: appeal.id,
        actionId: action.id,
      },
      actor.id,
    );
    return this.serializeAppeal(appeal);
  }

  private serializeAppeal(appeal: {
    id: string;
    userId: string;
    actionId: string;
    message: string;
    status: string;
    reviewedById: string | null;
    reviewedAt: Date | null;
    decisionReason: string | null;
    createdAt: Date;
  }) {
    const deadline = new Date(
      appeal.createdAt.getTime() + CHAT_APPEAL_SLA_HOURS * 60 * 60 * 1000,
    );
    return {
      id: appeal.id,
      userId: appeal.userId,
      actionId: appeal.actionId,
      message: appeal.message,
      status: appeal.status,
      reviewedById: appeal.reviewedById,
      reviewedAt: appeal.reviewedAt ? appeal.reviewedAt.toISOString() : null,
      decisionReason: appeal.decisionReason,
      slaDeadline: deadline.toISOString(),
      overdue: appeal.status === 'PENDING' && Date.now() > deadline.getTime(),
      createdAt: appeal.createdAt.toISOString(),
    };
  }

  async getUserAppeals(actor: ChatActor) {
    const appeals = await this.prisma.chatAppeal.findMany({
      where: { userId: actor.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return { appeals: appeals.map((appeal) => this.serializeAppeal(appeal)) };
  }

  async getAppeals(actor: ChatActor, query: AdminAppealsQueryDto = {}) {
    this.assertCanModerate(actor);
    const status = (query.status || 'PENDING').toUpperCase();
    const limit = Math.min(100, Math.max(1, query.limit ?? 50));
    const appeals = await this.prisma.chatAppeal.findMany({
      where: { status },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
    const userIds = Array.from(new Set(appeals.map((appeal) => appeal.userId)));
    const actionIds = Array.from(
      new Set(appeals.map((appeal) => appeal.actionId)),
    );
    const users = userIds.length
      ? await this.prisma.utilisateur.findMany({
          where: { id: { in: userIds } },
          select: { id: true, pseudo: true, email: true },
        })
      : [];
    const actions = actionIds.length
      ? await this.prisma.chatModerationAction.findMany({
          where: { id: { in: actionIds } },
        })
      : [];
    const userMap = new Map(users.map((user) => [user.id, user]));
    const actionMap = new Map(actions.map((action) => [action.id, action]));
    return {
      appeals: appeals.map((appeal) => {
        const action = actionMap.get(appeal.actionId);
        return {
          ...this.serializeAppeal(appeal),
          user: userMap.get(appeal.userId) ?? null,
          action: action
            ? {
                id: action.id,
                action: action.action,
                reason: action.reason,
                expiresAt: action.expiresAt
                  ? action.expiresAt.toISOString()
                  : null,
                createdAt: action.createdAt.toISOString(),
              }
            : null,
        };
      }),
    };
  }

  async resolveAppeal(
    actor: ChatActor,
    appealId: string,
    decision: string,
    reason?: string,
  ) {
    this.assertCanModerate(actor);
    if (!['accept', 'reject'].includes(decision)) {
      throw new BadRequestException('Décision de recours invalide.');
    }
    const appeal = await this.prisma.chatAppeal.findUnique({
      where: { id: appealId },
    });
    if (!appeal) {
      throw new NotFoundException('Recours introuvable.');
    }
    if (appeal.status !== 'PENDING') {
      throw new BadRequestException('Ce recours a déjà été traité.');
    }
    const action = await this.prisma.chatModerationAction.findUnique({
      where: { id: appeal.actionId },
    });
    if (!action) {
      throw new NotFoundException('Sanction d’origine introuvable.');
    }

    const now = new Date();
    const normalizedReason = (reason || '').trim();
    if (decision === 'accept') {
      if (action.action === 'BAN') {
        await this.prisma.chatModerationAction.create({
          data: {
            targetUserId: action.targetUserId,
            moderatorId: actor.id,
            action: 'UNBAN',
            reason: normalizedReason || 'Recours accepté : bannissement levé.',
            metadata: { appealId: appeal.id, originalActionId: action.id },
            createdAt: now,
          },
        });
      } else if (
        action.action === 'SUSPEND_24H' ||
        action.action === 'SUSPEND_7D'
      ) {
        await this.prisma.chatModerationAction.update({
          where: { id: action.id },
          data: {
            expiresAt: now,
            metadata: {
              ...((action.metadata as Record<string, unknown> | null) ?? {}),
              appealId: appeal.id,
              revokedAt: now.toISOString(),
            },
          },
        });
      }
    }

    const updated = await this.prisma.chatAppeal.update({
      where: { id: appeal.id },
      data: {
        status: decision === 'accept' ? 'ACCEPTED' : 'REJECTED',
        reviewedById: actor.id,
        reviewedAt: now,
        decisionReason: normalizedReason || null,
      },
    });
    await this.notifyUser(
      appeal.userId,
      'Suivi de votre recours',
      decision === 'accept'
        ? 'Votre recours a été accepté. La sanction est levée.'
        : 'Votre recours a été examiné et rejeté.',
      {
        type: 'moderation_appeal',
        appealId: appeal.id,
        actionId: action.id,
        status: updated.status,
      },
    );
    return this.serializeAppeal(updated);
  }
  async resolveReport(
    actor: ChatActor,
    reportId: string,
    decision: string,
    reason?: string,
  ) {
    this.assertCanModerate(actor);
    if (
      !CHAT_MODERATION_DECISIONS.includes(decision as ChatModerationDecision)
    ) {
      throw new BadRequestException('Décision de modération invalide.');
    }

    const report = await this.prisma.chatReport.findUnique({
      where: { id: reportId },
      include: {
        message: {
          select: {
            id: true,
            channelId: true,
            authorId: true,
            body: true,
            status: true,
            attachments: { select: { id: true, url: true } },
          },
        },
      },
    });
    if (!report) {
      throw new NotFoundException('Signalement introuvable.');
    }

    const now = new Date();
    const normalizedReason = (reason || '').trim();
    let messageUpdate: {
      id: string;
      channelId: string;
      status: string;
    } | null = null;
    let channelUpdate: any = null;
    let systemMessage: any = null;

    if (decision === 'lock_channel' || decision === 'unlock_channel') {
      const locked = decision === 'lock_channel';
      const result = await this.lockChannel(
        actor,
        report.channelId,
        locked,
        normalizedReason ||
          (locked ? 'Salon verrouillé après signalement.' : 'Salon rouvert.'),
      );
      channelUpdate = result.channel;
      systemMessage = result.systemMessage;
    } else if (
      (decision === 'hide' || decision === 'delete') &&
      report.messageId
    ) {
      if (decision === 'delete') {
        await this.prisma.chatMessage.updateMany({
          where: { id: report.messageId },
          data: { status: 'DELETED', body: null, deletedAt: now },
        });
        await this.prisma.chatAttachment.deleteMany({
          where: { messageId: report.messageId },
        });
        if (report.message?.attachments?.length) {
          for (const attachment of report.message.attachments) {
            if (this.storage.isManagedUrl(attachment.url)) {
              await this.storage.deleteFile(attachment.url);
            }
          }
        }
        await this.prisma.chatChannel.updateMany({
          where: { id: report.channelId, messageCount: { gt: 0 } },
          data: { messageCount: { decrement: 1 } },
        });
      } else {
        await this.prisma.chatMessage.updateMany({
          where: { id: report.messageId },
          data: { status: 'HIDDEN' },
        });
      }
      messageUpdate = {
        id: report.messageId,
        channelId: report.channelId,
        status: decision === 'delete' ? 'DELETED' : 'HIDDEN',
      };
    }

    const actionName = decision.toUpperCase();
    let expiresAt: Date | null = null;
    if (decision === 'suspend_24h') {
      expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    } else if (decision === 'suspend_7d') {
      expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    }

    let updatedReport: any;
    if (decision === 'dismiss') {
      updatedReport = await this.prisma.chatReport.update({
        where: { id: report.id },
        data: {
          status: 'REJECTED',
          reviewedById: actor.id,
          reviewedAt: now,
        },
      });
    } else if (
      (decision === 'hide' || decision === 'delete') &&
      report.messageId
    ) {
      await this.prisma.chatReport.updateMany({
        where: { messageId: report.messageId, status: 'PENDING' },
        data: {
          status: 'RESOLVED',
          reviewedById: actor.id,
          reviewedAt: now,
        },
      });
      updatedReport = await this.prisma.chatReport.findUnique({
        where: { id: report.id },
      });
    } else {
      updatedReport = await this.prisma.chatReport.update({
        where: { id: report.id },
        data: {
          status: 'RESOLVED',
          reviewedById: actor.id,
          reviewedAt: now,
        },
      });
    }

    if (decision !== 'lock_channel' && decision !== 'unlock_channel') {
      await this.prisma.chatModerationAction.create({
        data: {
          channelId: report.channelId,
          messageId: report.messageId ?? undefined,
          targetUserId: report.message?.authorId ?? undefined,
          moderatorId: actor.id,
          action: actionName,
          reason: normalizedReason || 'Signalement traité',
          expiresAt,
          metadata: { reportId: report.id, reason: report.reason },
        },
      });
    }

    if (
      report.message?.authorId &&
      ['hide', 'delete', 'warn', 'suspend_24h', 'suspend_7d', 'ban'].includes(
        decision,
      )
    ) {
      const labels: Record<string, string> = {
        hide: 'Votre message a été masqué par la modération.',
        delete: 'Votre message a été supprimé par la modération.',
        warn: 'Avertissement de modération : merci de respecter la charte.',
        suspend_24h: 'Votre compte est suspendu pendant 24 heures.',
        suspend_7d: 'Votre compte est suspendu pendant 7 jours.',
        ban: 'Votre accès à la communauté a été suspendu.',
      };
      await this.notifyUser(
        report.message.authorId,
        'Modération Communauté Kayy',
        labels[decision],
        {
          type: 'moderation',
          reportId: report.id,
          channelId: report.channelId,
        },
      );
    }

    if (report.reporterId) {
      const reporterLabels: Record<string, string> = {
        dismiss:
          'Votre signalement a été examiné. Aucune infraction n’a été retenue.',
        hide: 'Votre signalement a été traité : le message a été masqué.',
        delete: 'Votre signalement a été traité : le message a été supprimé.',
        warn: 'Votre signalement a été traité : l’auteur a été averti.',
        suspend_24h:
          'Votre signalement a été traité : l’auteur est suspendu 24 heures.',
        suspend_7d:
          'Votre signalement a été traité : l’auteur est suspendu 7 jours.',
        ban: 'Votre signalement a été traité : l’accès de l’auteur a été suspendu.',
        lock_channel:
          'Votre signalement a été traité : le salon a été verrouillé.',
        unlock_channel:
          'Votre signalement a été traité : le salon a été rouvert.',
      };
      await this.notifyUser(
        report.reporterId,
        'Suivi de votre signalement',
        reporterLabels[decision] ||
          'Votre signalement a été traité par la modération.',
        {
          type: 'moderation_report',
          reportId: report.id,
          channelId: report.channelId,
          status: updatedReport?.status ?? 'RESOLVED',
          decision,
        },
      );
    }

    return {
      report: updatedReport,
      decision,
      messageUpdate,
      channelUpdate,
      systemMessage,
    };
  }

  async hideMessage(actor: ChatActor, messageId: string, reason?: string) {
    this.assertCanModerate(actor);
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      include: {
        author: { select: { id: true, pseudo: true } },
      },
    });
    if (!message) {
      throw new NotFoundException('Message introuvable.');
    }

    const now = new Date();
    await this.prisma.chatMessage.update({
      where: { id: messageId },
      data: { status: 'HIDDEN' },
    });
    await this.prisma.chatReport.updateMany({
      where: { messageId, status: 'PENDING' },
      data: {
        status: 'RESOLVED',
        reviewedById: actor.id,
        reviewedAt: now,
      },
    });
    const action = await this.prisma.chatModerationAction.create({
      data: {
        channelId: message.channelId,
        messageId: message.id,
        targetUserId: message.authorId,
        moderatorId: actor.id,
        action: 'HIDE',
        reason: (reason || '').trim() || 'Message masqué par la modération',
      },
    });
    await this.notifyUser(
      message.authorId,
      'Modération Communauté Kayy',
      'Votre message a été masqué par la modération.',
      {
        type: 'moderation',
        channelId: message.channelId,
        messageId: message.id,
      },
    );

    return {
      action,
      messageUpdate: {
        id: message.id,
        channelId: message.channelId,
        status: 'HIDDEN',
      },
    };
  }

  async removeMessage(actor: ChatActor, messageId: string, reason?: string) {
    this.assertCanModerate(actor);
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      include: {
        author: { select: { id: true, pseudo: true } },
        attachments: { select: { url: true } },
      },
    });
    if (!message) {
      throw new NotFoundException('Message introuvable.');
    }

    const now = new Date();
    if (message.status !== 'DELETED') {
      await this.prisma.chatMessage.update({
        where: { id: messageId },
        data: { status: 'DELETED', body: null, deletedAt: now },
      });
      await this.prisma.chatChannel.updateMany({
        where: { id: message.channelId, messageCount: { gt: 0 } },
        data: { messageCount: { decrement: 1 } },
      });
    }
    await this.prisma.chatAttachment.deleteMany({
      where: { messageId },
    });
    for (const attachment of message.attachments || []) {
      if (this.storage.isManagedUrl(attachment.url)) {
        await this.storage.deleteFile(attachment.url);
      }
    }
    await this.prisma.chatReport.updateMany({
      where: { messageId, status: 'PENDING' },
      data: {
        status: 'RESOLVED',
        reviewedById: actor.id,
        reviewedAt: now,
      },
    });
    const action = await this.prisma.chatModerationAction.create({
      data: {
        channelId: message.channelId,
        messageId: message.id,
        targetUserId: message.authorId,
        moderatorId: actor.id,
        action: 'DELETE',
        reason: (reason || '').trim() || 'Message supprimé par la modération',
      },
    });
    await this.notifyUser(
      message.authorId,
      'Modération Communauté Kayy',
      'Votre message a été supprimé par la modération.',
      {
        type: 'moderation',
        channelId: message.channelId,
        messageId: message.id,
      },
    );

    return {
      action,
      messageUpdate: {
        id: message.id,
        channelId: message.channelId,
        status: 'DELETED',
        deletedAt: now.toISOString(),
      },
    };
  }

  async lockChannel(
    actor: ChatActor,
    channelId: string,
    locked: boolean,
    reason?: string,
  ) {
    this.assertCanModerate(actor);
    const channel = await this.prisma.chatChannel.findUnique({
      where: { id: channelId },
    });
    if (!channel) {
      throw new NotFoundException('Salon introuvable.');
    }
    if (!locked && channel.status === 'ARCHIVED') {
      throw new BadRequestException(
        'Un salon archivé ne peut pas être rouvert.',
      );
    }

    const newStatus = locked ? 'LOCKED' : 'ACTIVE';
    const updatedChannel = await this.prisma.chatChannel.update({
      where: { id: channelId },
      data: { status: newStatus },
    });
    const action = await this.prisma.chatModerationAction.create({
      data: {
        channelId,
        moderatorId: actor.id,
        action: locked ? 'LOCK_CHANNEL' : 'UNLOCK_CHANNEL',
        reason:
          (reason || '').trim() ||
          (locked ? 'Salon verrouillé' : 'Salon rouvert'),
      },
    });

    const now = new Date();
    const systemBody = locked
      ? `Salon verrouillé par la modération${reason ? ` : ${reason.trim()}` : '.'}`
      : 'Salon rouvert par la modération.';
    const rawSystemMessage = await this.prisma.chatMessage.create({
      data: {
        channelId,
        authorId: actor.id,
        type: 'SYSTEM',
        body: systemBody,
        metadata: {
          action: locked ? 'LOCK' : 'UNLOCK',
          reason: reason || null,
        },
        createdAt: now,
      },
      include: chatMessageInclude,
    });
    await this.prisma.chatChannel.update({
      where: { id: channelId },
      data: {
        messageCount: { increment: 1 },
        lastMessageAt: now,
      },
    });

    return {
      action,
      channel: updatedChannel,
      systemMessage: serializeMessage(rawSystemMessage, actor.id),
    };
  }

  async applyUserSanction(
    actor: ChatActor,
    targetUserId: string,
    decision: string,
    reason?: string,
  ) {
    this.assertCanModerate(actor);
    const allowed = ['warn', 'suspend_24h', 'suspend_7d', 'ban'];
    if (!allowed.includes(decision)) {
      throw new BadRequestException('Sanction invalide.');
    }
    if (actor.id === targetUserId) {
      throw new BadRequestException('Vous ne pouvez pas vous sanctionner.');
    }
    const target = await this.prisma.utilisateur.findUnique({
      where: { id: targetUserId },
      select: { id: true, pseudo: true },
    });
    if (!target) {
      throw new NotFoundException('Utilisateur introuvable.');
    }

    const now = new Date();
    let expiresAt: Date | null = null;
    if (decision === 'suspend_24h') {
      expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    } else if (decision === 'suspend_7d') {
      expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    }
    const actionName = decision.toUpperCase();
    const normalizedReason =
      (reason || '').trim() ||
      (decision === 'warn'
        ? 'Avertissement de modération'
        : 'Sanction de modération');

    const action = await this.prisma.chatModerationAction.create({
      data: {
        targetUserId,
        moderatorId: actor.id,
        action: actionName,
        reason: normalizedReason,
        expiresAt,
      },
    });

    const messages: Record<string, string> = {
      warn: 'Avertissement de modération : merci de respecter la charte.',
      suspend_24h: 'Votre compte est suspendu pendant 24 heures.',
      suspend_7d: 'Votre compte est suspendu pendant 7 jours.',
      ban: 'Votre accès à la communauté a été suspendu.',
    };
    await this.notifyUser(
      targetUserId,
      'Modération Communauté Kayy',
      messages[decision],
      { type: 'moderation', sanction: decision },
    );

    return {
      userId: targetUserId,
      pseudo: target.pseudo,
      action: action.action,
      reason: action.reason,
      expiresAt: action.expiresAt ? action.expiresAt.toISOString() : null,
      createdAt: action.createdAt.toISOString(),
    };
  }

  async getStats(actor: ChatActor) {
    this.assertCanModerate(actor);
    const now = new Date();
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const urgentReasons = [...CHAT_URGENT_REPORT_REASONS];

    const [
      pendingReports,
      resolvedReports,
      rejectedReports,
      urgentPendingReports,
      messagesToday,
      messages7d,
      activeAuthors7d,
      actionsToday,
      reportsToday,
      activeChannels,
      activeSanctions,
      recentResolvedReports,
    ] = await Promise.all([
      this.prisma.chatReport.count({ where: { status: 'PENDING' } }),
      this.prisma.chatReport.count({ where: { status: 'RESOLVED' } }),
      this.prisma.chatReport.count({ where: { status: 'REJECTED' } }),
      this.prisma.chatReport.count({
        where: { status: 'PENDING', reason: { in: urgentReasons } },
      }),
      this.prisma.chatMessage.count({
        where: {
          createdAt: { gte: startOfDay },
          status: { not: 'DELETED' },
        },
      }),
      this.prisma.chatMessage.count({
        where: {
          createdAt: { gte: sevenDaysAgo },
          status: { not: 'DELETED' },
        },
      }),
      this.prisma.chatMessage.groupBy({
        by: ['authorId'],
        where: {
          createdAt: { gte: sevenDaysAgo },
          status: { not: 'DELETED' },
        },
      }),
      this.prisma.chatModerationAction.count({
        where: { createdAt: { gte: startOfDay } },
      }),
      this.prisma.chatReport.count({
        where: { createdAt: { gte: startOfDay } },
      }),
      this.prisma.chatChannel.count({ where: { status: 'ACTIVE' } }),
      this.prisma.chatModerationAction.findMany({
        where: {
          OR: [
            { action: 'BAN' },
            {
              action: { in: ['SUSPEND_24H', 'SUSPEND_7D'] },
              expiresAt: { gt: now },
            },
          ],
        },
        select: { targetUserId: true },
        distinct: ['targetUserId'],
      }),
      this.prisma.chatReport.findMany({
        where: { status: 'RESOLVED', reviewedAt: { not: null } },
        orderBy: { reviewedAt: 'desc' },
        take: 500,
        select: { createdAt: true, reviewedAt: true },
      }),
    ]);

    const averageResolutionHours = recentResolvedReports.length
      ? Math.round(
          (recentResolvedReports.reduce((total, report) => {
            const reviewedAt =
              report.reviewedAt?.getTime() ?? report.createdAt.getTime();
            return total + Math.max(0, reviewedAt - report.createdAt.getTime());
          }, 0) /
            recentResolvedReports.length /
            (60 * 60 * 1000)) *
            100,
        ) / 100
      : null;
    const reportRatePercent =
      messagesToday > 0
        ? Math.round((reportsToday / messagesToday) * 10000) / 100
        : 0;

    return {
      pendingReports,
      resolvedReports,
      rejectedReports,
      urgentPendingReports,
      messagesToday,
      messages7d,
      activeAuthors7d: activeAuthors7d.length,
      reportsToday,
      reportRatePercent,
      averageResolutionHours,
      actionsToday,
      activeChannels,
      suspendedAccounts: activeSanctions.length,
    };
  }
}
