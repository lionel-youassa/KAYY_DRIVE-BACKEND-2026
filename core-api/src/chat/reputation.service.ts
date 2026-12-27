import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ChatActor } from './chat-actor';
import { computeBadges } from './chat.mappers';

export const CHAT_REPUTATION_POINTS = {
  USEFUL_REACTION: 2,
  ACCEPTED_HELP: 10,
} as const;

export const CHAT_REPUTATION_DAILY_CAP = 20;
export const CHAT_REPUTATION_ACTOR_DAILY_AWARDS = 5;

export type ChatReputationAwardReason =
  'ALREADY_AWARDED' | 'SELF_REWARD' | 'ACTOR_DAILY_LIMIT' | 'DAILY_CAP';

export interface ChatReputationAwardResult {
  awarded: boolean;
  points: number;
  userId: string;
  reason?: ChatReputationAwardReason;
}

export interface ChatCommunityProfile {
  userId: string;
  pseudo: string;
  photoUrl: string | null;
  role: string;
  reputation: number;
  masquerReputation: boolean;
  badges: string[];
  confirmationsIncident: number;
  estAmbassadeurLocal: boolean;
}

function startOfUtcDay(date = new Date()): Date {
  const start = new Date(date);
  start.setUTCHours(0, 0, 0, 0);
  return start;
}

@Injectable()
export class ChatReputationService {
  constructor(private readonly prisma: PrismaService) {}

  private async award(input: {
    userId: string;
    actorId?: string | null;
    kind: 'USEFUL_REACTION' | 'ACCEPTED_HELP';
    sourceId: string;
    points: number;
  }): Promise<ChatReputationAwardResult> {
    const { userId, actorId, kind, sourceId, points } = input;

    if (actorId && actorId === userId) {
      return { awarded: false, points: 0, userId, reason: 'SELF_REWARD' };
    }

    const existing = await this.prisma.chatReputationEvent.findUnique({
      where: { kind_sourceId: { kind, sourceId } },
      select: { id: true },
    });
    if (existing) {
      return { awarded: false, points: 0, userId, reason: 'ALREADY_AWARDED' };
    }

    const dayStart = startOfUtcDay();

    if (actorId) {
      const actorAwards = await this.prisma.chatReputationEvent.count({
        where: {
          actorId,
          points: { gt: 0 },
          createdAt: { gte: dayStart },
        },
      });
      if (actorAwards >= CHAT_REPUTATION_ACTOR_DAILY_AWARDS) {
        return {
          awarded: false,
          points: 0,
          userId,
          reason: 'ACTOR_DAILY_LIMIT',
        };
      }
    }

    const dailyTotal = await this.prisma.chatReputationEvent.aggregate({
      where: { userId, createdAt: { gte: dayStart } },
      _sum: { points: true },
    });
    const alreadyEarned = dailyTotal._sum.points ?? 0;
    const remaining = Math.max(0, CHAT_REPUTATION_DAILY_CAP - alreadyEarned);
    if (remaining === 0) {
      return { awarded: false, points: 0, userId, reason: 'DAILY_CAP' };
    }

    const awardedPoints = Math.min(points, remaining);

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.chatReputationEvent.create({
          data: {
            userId,
            actorId: actorId ?? null,
            kind,
            sourceId,
            points: awardedPoints,
          },
        });
        await tx.utilisateur.update({
          where: { id: userId },
          data: { scoreReputation: { increment: awardedPoints } },
        });
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return { awarded: false, points: 0, userId, reason: 'ALREADY_AWARDED' };
      }
      throw error;
    }

    return { awarded: true, points: awardedPoints, userId };
  }

  awardUsefulReaction(input: {
    messageId: string;
    authorId: string;
    actorId: string;
  }): Promise<ChatReputationAwardResult> {
    return this.award({
      userId: input.authorId,
      actorId: input.actorId,
      kind: 'USEFUL_REACTION',
      sourceId: input.messageId,
      points: CHAT_REPUTATION_POINTS.USEFUL_REACTION,
    });
  }

  awardAcceptedHelp(input: {
    channelId: string;
    helperId: string;
    resolvedById: string;
  }): Promise<ChatReputationAwardResult> {
    return this.award({
      userId: input.helperId,
      actorId: input.resolvedById,
      kind: 'ACCEPTED_HELP',
      sourceId: input.channelId,
      points: CHAT_REPUTATION_POINTS.ACCEPTED_HELP,
    });
  }

  async getProfile(userId: string): Promise<ChatCommunityProfile> {
    const user = await this.prisma.utilisateur.findUnique({
      where: { id: userId },
      select: {
        id: true,
        pseudo: true,
        photoUrl: true,
        role: true,
        scoreReputation: true,
        dateCreation: true,
        confirmationsIncident: true,
        estAmbassadeurLocal: true,
        preferences: { select: { masquerReputation: true } },
      },
    });
    if (!user) {
      throw new NotFoundException('Profil introuvable.');
    }

    return {
      userId: user.id,
      pseudo: user.pseudo,
      photoUrl: user.photoUrl ?? null,
      role: user.role,
      reputation: user.scoreReputation,
      masquerReputation: user.preferences?.masquerReputation ?? false,
      badges: computeBadges(user),
      confirmationsIncident: user.confirmationsIncident,
      estAmbassadeurLocal: user.estAmbassadeurLocal,
    };
  }

  async setAmbassador(
    actor: ChatActor,
    userId: string,
    enabled: boolean,
  ): Promise<ChatCommunityProfile> {
    if (actor.role !== 'admin') {
      throw new ForbiddenException(
        'Seul un administrateur peut nommer un ambassadeur local.',
      );
    }

    const target = await this.prisma.utilisateur.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!target) {
      throw new NotFoundException('Utilisateur introuvable.');
    }

    await this.prisma.utilisateur.update({
      where: { id: userId },
      data: { estAmbassadeurLocal: enabled },
    });

    return this.getProfile(userId);
  }
}
