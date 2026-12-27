import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  CHAT_DIGEST_RETENTION_DAYS,
  CHAT_QUIET_TIMEZONE_OFFSET_MINUTES,
} from './chat.constants';

export type ChatDigestKind = 'ZONE' | 'DRIVING';

export interface ChatNotificationPreferences {
  notificationsCommunaute: boolean;
  silenceDebut: string | null;
  silenceFin: string | null;
  modeConduiteActif: boolean;
  modePassagerActif: boolean;
}

const DEFAULT_NOTIFICATION_PREFERENCES: ChatNotificationPreferences = {
  notificationsCommunaute: true,
  silenceDebut: null,
  silenceFin: null,
  modeConduiteActif: false,
  modePassagerActif: false,
};

function parseTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function excerptOf(value: string | null | undefined): string | null {
  const text = (value || '').trim();
  if (!text) return null;
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

@Injectable()
export class ChatDigestService {
  private readonly logger = new Logger(ChatDigestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async getPreferencesForUsers(
    userIds: string[],
  ): Promise<Map<string, ChatNotificationPreferences>> {
    const result = new Map<string, ChatNotificationPreferences>();
    for (const id of userIds) {
      result.set(id, { ...DEFAULT_NOTIFICATION_PREFERENCES });
    }
    if (userIds.length === 0) return result;

    const rows = await this.prisma.preferencesUtilisateur.findMany({
      where: { utilisateurId: { in: userIds } },
    });
    for (const row of rows) {
      result.set(row.utilisateurId, {
        notificationsCommunaute: row.notificationsCommunaute,
        silenceDebut: row.silenceDebut,
        silenceFin: row.silenceFin,
        modeConduiteActif: row.modeConduiteActif,
        modePassagerActif: row.modePassagerActif,
      });
    }
    return result;
  }

  isQuietAt(
    preferences: Pick<
      ChatNotificationPreferences,
      'silenceDebut' | 'silenceFin'
    >,
    now: Date = new Date(),
  ): boolean {
    const start = parseTime(preferences.silenceDebut);
    const end = parseTime(preferences.silenceFin);
    if (start === null || end === null || start === end) return false;

    const configured = Number(
      process.env.CHAT_QUIET_TIMEZONE_OFFSET_MINUTES ??
        CHAT_QUIET_TIMEZONE_OFFSET_MINUTES,
    );
    const offset = Number.isFinite(configured) ? configured : 0;
    const localMinutes =
      (((now.getUTCHours() * 60 + now.getUTCMinutes() + offset) % 1440) +
        1440) %
      1440;

    if (start < end) return localMinutes >= start && localMinutes < end;
    return localMinutes >= start || localMinutes < end;
  }

  isDrivingWithoutPassenger(
    preferences: Pick<
      ChatNotificationPreferences,
      'modeConduiteActif' | 'modePassagerActif'
    >,
  ): boolean {
    return preferences.modeConduiteActif && !preferences.modePassagerActif;
  }

  async incrementDigest(params: {
    userId: string;
    channelId: string;
    kind: ChatDigestKind;
    messageId?: string | null;
    authorPseudo?: string | null;
    body?: string | null;
  }): Promise<void> {
    const now = new Date();
    const excerpt = excerptOf(params.body);
    await this.prisma.chatNotificationDigest.upsert({
      where: {
        userId_channelId_kind: {
          userId: params.userId,
          channelId: params.channelId,
          kind: params.kind,
        },
      },
      create: {
        userId: params.userId,
        channelId: params.channelId,
        kind: params.kind,
        unreadCount: 1,
        latestMessageId: params.messageId ?? null,
        latestAuthorPseudo: params.authorPseudo ?? null,
        latestExcerpt: excerpt,
        firstMessageAt: now,
        lastMessageAt: now,
      },
      update: {
        unreadCount: { increment: 1 },
        latestMessageId: params.messageId ?? null,
        latestAuthorPseudo: params.authorPseudo ?? null,
        latestExcerpt: excerpt,
        lastMessageAt: now,
      },
    });
  }

  async getPendingForUser(userId: string) {
    const rows = await this.prisma.chatNotificationDigest.findMany({
      where: { userId },
      orderBy: { lastMessageAt: 'desc' },
      take: 50,
    });
    const channelIds = Array.from(new Set(rows.map((row) => row.channelId)));
    const channels = channelIds.length
      ? await this.prisma.chatChannel.findMany({
          where: { id: { in: channelIds } },
          select: { id: true, title: true, type: true },
        })
      : [];
    const titles = new Map(channels.map((channel) => [channel.id, channel]));
    return rows.map((row) => {
      const channel = titles.get(row.channelId);
      return {
        id: row.id,
        kind: row.kind,
        channelId: row.channelId,
        channelTitle: channel?.title ?? 'Salon',
        channelType: channel?.type ?? null,
        unreadCount: row.unreadCount,
        latestMessageId: row.latestMessageId,
        latestAuthorPseudo: row.latestAuthorPseudo,
        latestExcerpt: row.latestExcerpt,
        firstMessageAt: row.firstMessageAt.toISOString(),
        lastMessageAt: row.lastMessageAt.toISOString(),
      };
    });
  }

  async flushZoneDigests(): Promise<number> {
    return this.flushDigests('ZONE');
  }

  async flushDrivingDigestsForUser(userId: string): Promise<number> {
    return this.flushDigests('DRIVING', userId);
  }

  async flushDigests(kind: ChatDigestKind, userId?: string): Promise<number> {
    const rows = await this.prisma.chatNotificationDigest.findMany({
      where: { kind, ...(userId ? { userId } : {}) },
      orderBy: { lastMessageAt: 'asc' },
      take: 500,
    });
    if (rows.length === 0) return 0;

    const prefsByUser = await this.getPreferencesForUsers(
      Array.from(new Set(rows.map((row) => row.userId))),
    );
    let sent = 0;

    for (const row of rows) {
      if (kind === 'ZONE') {
        const prefs = prefsByUser.get(row.userId);
        if (prefs && !prefs.notificationsCommunaute) {
          await this.deleteDigestSafely(row.id);
          continue;
        }
      }
      const channel = await this.prisma.chatChannel.findUnique({
        where: { id: row.channelId },
        select: { id: true, title: true, type: true, status: true },
      });
      if (!channel || channel.status === 'ARCHIVED') {
        await this.deleteDigestSafely(row.id);
        continue;
      }

      const title =
        kind === 'DRIVING'
          ? 'Messages reçus pendant votre trajet'
          : `Résumé du salon ${channel.title}`;
      const latest = [
        row.latestAuthorPseudo ? `${row.latestAuthorPseudo}` : null,
        row.latestExcerpt,
      ]
        .filter(Boolean)
        .join(' : ');
      const body = `${row.unreadCount} nouveau${row.unreadCount > 1 ? 'x' : ''} message${row.unreadCount > 1 ? 's' : ''} dans « ${channel.title} »${latest ? ` — ${latest}` : ''}.`;

      try {
        await this.notifications.envoyerNotification({
          id_utilisateur: row.userId,
          type: 'chat',
          titre: title,
          corps: body,
          data: {
            type:
              kind === 'DRIVING' ? 'chat_digest_driving' : 'chat_digest_zone',
            channelId: channel.id,
            count: String(row.unreadCount),
            latestMessageId: row.latestMessageId ?? '',
          },
        });
        await this.deleteDigestSafely(row.id);
        sent++;
      } catch (error) {
        this.logger.warn(`Résumé de chat non envoyé: ${String(error)}`);
      }
    }
    return sent;
  }

  async purgeOldDigests(now: Date = new Date()): Promise<number> {
    const cutoff = new Date(
      now.getTime() - CHAT_DIGEST_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    );
    const result = await this.prisma.chatNotificationDigest.deleteMany({
      where: { lastMessageAt: { lt: cutoff } },
    });
    return result.count;
  }

  private async deleteDigestSafely(id: string): Promise<void> {
    try {
      await this.prisma.chatNotificationDigest.delete({ where: { id } });
    } catch (error) {
      this.logger.debug(`Digest déjà supprimé (${id}): ${String(error)}`);
    }
  }
}
