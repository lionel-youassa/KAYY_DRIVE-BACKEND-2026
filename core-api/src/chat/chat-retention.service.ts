import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { ChatDigestService } from './chat-digest.service';
import {
  CHAT_ACTION_RETENTION_DAYS,
  CHAT_INCIDENT_RETENTION_DAYS,
  CHAT_REPORT_RETENTION_DAYS,
  CHAT_ZONE_RETENTION_DAYS,
} from './chat.constants';

const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

@Injectable()
export class ChatRetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ChatRetentionService.name);
  private digestTimer?: NodeJS.Timeout;
  private retentionTimer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly digest: ChatDigestService,
  ) {}

  onModuleInit(): void {
    if (
      process.env.NODE_ENV === 'test' ||
      process.env.CHAT_SCHEDULER_DISABLED === 'true'
    ) {
      return;
    }
    const digestInterval = Math.max(
      10000,
      Number(process.env.CHAT_DIGEST_FLUSH_INTERVAL_MS ?? 2 * 60 * 1000) ||
        2 * 60 * 1000,
    );
    const retentionInterval = Math.max(
      60000,
      Number(process.env.CHAT_RETENTION_INTERVAL_MS ?? 30 * 60 * 1000) ||
        30 * 60 * 1000,
    );
    this.digestTimer = setInterval(() => {
      void this.flushDigests();
    }, digestInterval);
    this.retentionTimer = setInterval(() => {
      void this.runRetention();
    }, retentionInterval);
    this.digestTimer.unref?.();
    this.retentionTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.digestTimer) clearInterval(this.digestTimer);
    if (this.retentionTimer) clearInterval(this.retentionTimer);
  }

  async flushDigests(): Promise<number> {
    try {
      return await this.digest.flushZoneDigests();
    } catch (error) {
      this.logger.warn(
        `Flush des résumés de zone impossible: ${String(error)}`,
      );
      return 0;
    }
  }

  async runRetention(now: Date = new Date()) {
    try {
      const digestsDeleted = await this.digest.purgeOldDigests(now);
      const zone = await this.purgeExpiredZoneMessages(now);
      const incident = await this.purgeExpiredIncidentThreads(now);
      const help = await this.purgeExpiredHelpRequests(now);
      const reportsDeleted = await this.purgeOldReports(now);
      const actionsDeleted = await this.purgeOldActions(now);
      return {
        ranAt: now.toISOString(),
        digestsDeleted,
        zoneMessagesDeleted: zone.messagesDeleted,
        incidentThreadsPurged: incident.threadsPurged,
        incidentMessagesDeleted: incident.messagesDeleted,
        helpRequestsPurged: help.requestsPurged,
        helpMessagesDeleted: help.messagesDeleted,
        reportsDeleted,
        actionsDeleted,
      };
    } catch (error) {
      this.logger.error(`Purge de rétention échouée: ${String(error)}`);
      throw error;
    }
  }

  private async purgeMessagesWhere(
    where: Prisma.ChatMessageWhereInput,
  ): Promise<{ count: number; channelIds: Set<string> }> {
    let count = 0;
    const channelIds = new Set<string>();
    while (true) {
      const batch = await this.prisma.chatMessage.findMany({
        where,
        select: {
          id: true,
          channelId: true,
          attachments: { select: { url: true } },
        },
        take: 200,
      });
      if (batch.length === 0) break;

      for (const message of batch) channelIds.add(message.channelId);
      const urls = batch.flatMap((message) =>
        message.attachments.map((attachment) => attachment.url),
      );
      await this.prisma.chatMessage.deleteMany({
        where: { id: { in: batch.map((message) => message.id) } },
      });
      for (const url of urls) {
        if (!this.storage.isManagedUrl(url)) continue;
        try {
          await this.storage.deleteFile(url);
        } catch (error) {
          this.logger.warn(
            `Pièce jointe expirée non supprimée (${url}): ${String(error)}`,
          );
        }
      }
      count += batch.length;
    }
    return { count, channelIds };
  }

  private async recomputeChannelCounts(channelIds: Set<string>): Promise<void> {
    for (const channelId of channelIds) {
      const [messageCount, lastMessage] = await Promise.all([
        this.prisma.chatMessage.count({
          where: { channelId, status: { not: 'DELETED' } },
        }),
        this.prisma.chatMessage.findFirst({
          where: { channelId, status: { not: 'DELETED' } },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true },
        }),
      ]);
      await this.prisma.chatChannel.update({
        where: { id: channelId },
        data: {
          messageCount,
          lastMessageAt: lastMessage?.createdAt ?? null,
        },
      });
    }
  }

  private async purgeExpiredZoneMessages(now: Date) {
    const cutoff = daysAgo(now, CHAT_ZONE_RETENTION_DAYS);
    const result = await this.purgeMessagesWhere({
      channel: { type: 'ZONE' },
      createdAt: { lt: cutoff },
    });
    await this.recomputeChannelCounts(result.channelIds);
    return { messagesDeleted: result.count };
  }

  private async purgeExpiredIncidentThreads(now: Date) {
    const cutoff = daysAgo(now, CHAT_INCIDENT_RETENTION_DAYS);
    const channels = await this.prisma.chatChannel.findMany({
      where: {
        type: 'INCIDENT',
        OR: [
          { archivedAt: { lte: cutoff } },
          { archivedAt: null, status: 'ARCHIVED', updatedAt: { lte: cutoff } },
        ],
      },
      select: { id: true },
    });
    let messagesDeleted = 0;
    for (const channel of channels) {
      const result = await this.purgeMessagesWhere({ channelId: channel.id });
      messagesDeleted += result.count;
      await this.prisma.chatChannel.update({
        where: { id: channel.id },
        data: { messageCount: 0, lastMessageAt: null },
      });
    }
    return { threadsPurged: channels.length, messagesDeleted };
  }

  private async purgeExpiredHelpRequests(now: Date) {
    const channels = await this.prisma.chatChannel.findMany({
      where: {
        type: 'HELP',
        expiresAt: { lte: now },
      },
      select: { id: true },
    });
    let messagesDeleted = 0;
    for (const channel of channels) {
      const result = await this.purgeMessagesWhere({ channelId: channel.id });
      messagesDeleted += result.count;
      await this.prisma.chatChannel.update({
        where: { id: channel.id },
        data: {
          status: 'ARCHIVED',
          archivedAt: now,
          messageCount: 0,
          lastMessageAt: null,
        },
      });
    }
    return { requestsPurged: channels.length, messagesDeleted };
  }

  private async purgeOldReports(now: Date): Promise<number> {
    const cutoff = daysAgo(now, CHAT_REPORT_RETENTION_DAYS);
    const result = await this.prisma.chatReport.deleteMany({
      where: {
        createdAt: { lt: cutoff },
        status: { not: 'PENDING' },
      },
    });
    return result.count;
  }

  private async purgeOldActions(now: Date): Promise<number> {
    const cutoff = daysAgo(now, CHAT_ACTION_RETENTION_DAYS);
    const result = await this.prisma.chatModerationAction.deleteMany({
      where: {
        createdAt: { lt: cutoff },
        NOT: [
          { action: 'BAN' },
          {
            action: { in: ['SUSPEND_24H', 'SUSPEND_7D'] },
            expiresAt: { gt: now },
          },
        ],
      },
    });
    return result.count;
  }
}
