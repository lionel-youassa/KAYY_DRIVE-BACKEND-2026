import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ChatActor } from './chat-actor';
import {
  CHAT_REPUTATION_ACTOR_DAILY_AWARDS,
  CHAT_REPUTATION_DAILY_CAP,
  ChatReputationService,
} from './reputation.service';

function makeActor(overrides: Partial<ChatActor> = {}): ChatActor {
  return {
    id: 'mod-1',
    role: 'admin',
    pseudo: 'Admin',
    photoUrl: null,
    emailVerified: true,
    dateCreation: new Date('2025-01-01T00:00:00Z'),
    ...overrides,
  };
}

function makePrisma() {
  const prisma: any = {
    chatReputationEvent: {
      findUnique: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      aggregate: jest.fn().mockResolvedValue({ _sum: { points: 0 } }),
      create: jest.fn().mockResolvedValue({ id: 'event-1' }),
    },
    utilisateur: {
      update: jest.fn().mockResolvedValue({}),
      findUnique: jest.fn(),
    },
  };
  prisma.$transaction = jest.fn(async (callback: (tx: any) => unknown) =>
    callback(prisma),
  );
  return prisma;
}

describe('ChatReputationService', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let service: ChatReputationService;

  beforeEach(() => {
    prisma = makePrisma();
    service = new ChatReputationService(prisma as any);
  });

  it('attribue deux points pour une réaction utile', async () => {
    const result = await service.awardUsefulReaction({
      messageId: 'msg-1',
      authorId: 'user-2',
      actorId: 'user-1',
    });

    expect(result).toEqual({ awarded: true, points: 2, userId: 'user-2' });
    expect(prisma.chatReputationEvent.create).toHaveBeenCalledWith({
      data: {
        userId: 'user-2',
        actorId: 'user-1',
        kind: 'USEFUL_REACTION',
        sourceId: 'msg-1',
        points: 2,
      },
    });
    expect(prisma.utilisateur.update).toHaveBeenCalledWith({
      where: { id: 'user-2' },
      data: { scoreReputation: { increment: 2 } },
    });
  });

  it('attribue dix points pour une entraide acceptée', async () => {
    const result = await service.awardAcceptedHelp({
      channelId: 'chan-1',
      helperId: 'helper-1',
      resolvedById: 'user-1',
    });

    expect(result).toEqual({
      awarded: true,
      points: 10,
      userId: 'helper-1',
    });
    expect(prisma.chatReputationEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'ACCEPTED_HELP',
        sourceId: 'chan-1',
        points: 10,
      }),
    });
  });

  it('refuse les auto-récompenses et les doublons', async () => {
    const self = await service.awardUsefulReaction({
      messageId: 'msg-1',
      authorId: 'user-1',
      actorId: 'user-1',
    });
    expect(self).toEqual(
      expect.objectContaining({ awarded: false, reason: 'SELF_REWARD' }),
    );

    prisma.chatReputationEvent.findUnique.mockResolvedValue({ id: 'event-1' });
    const duplicate = await service.awardUsefulReaction({
      messageId: 'msg-1',
      authorId: 'user-2',
      actorId: 'user-1',
    });
    expect(duplicate).toEqual(
      expect.objectContaining({ awarded: false, reason: 'ALREADY_AWARDED' }),
    );
    expect(prisma.chatReputationEvent.create).not.toHaveBeenCalled();
  });

  it('plafonne les points quotidiens par utilisateur', async () => {
    prisma.chatReputationEvent.aggregate.mockResolvedValue({
      _sum: { points: CHAT_REPUTATION_DAILY_CAP - 1 },
    });
    const partial = await service.awardUsefulReaction({
      messageId: 'msg-1',
      authorId: 'user-2',
      actorId: 'user-1',
    });
    expect(partial.points).toBe(1);
    expect(partial.awarded).toBe(true);

    prisma.chatReputationEvent.aggregate.mockResolvedValue({
      _sum: { points: CHAT_REPUTATION_DAILY_CAP },
    });
    const capped = await service.awardAcceptedHelp({
      channelId: 'chan-1',
      helperId: 'user-2',
      resolvedById: 'user-1',
    });
    expect(capped).toEqual(
      expect.objectContaining({ awarded: false, reason: 'DAILY_CAP' }),
    );
  });

  it('limite le nombre de récompenses attribuées par acteur et par jour', async () => {
    prisma.chatReputationEvent.count.mockResolvedValue(
      CHAT_REPUTATION_ACTOR_DAILY_AWARDS,
    );

    const result = await service.awardUsefulReaction({
      messageId: 'msg-1',
      authorId: 'user-2',
      actorId: 'user-1',
    });

    expect(result).toEqual(
      expect.objectContaining({ awarded: false, reason: 'ACTOR_DAILY_LIMIT' }),
    );
    expect(prisma.chatReputationEvent.create).not.toHaveBeenCalled();
  });

  it('retourne le profil communautaire avec badges et préférence de masquage', async () => {
    prisma.utilisateur.findUnique.mockResolvedValue({
      id: 'user-1',
      pseudo: 'Awa',
      photoUrl: null,
      role: 'moderator',
      scoreReputation: 25,
      dateCreation: new Date('2025-01-01T00:00:00Z'),
      confirmationsIncident: 3,
      estAmbassadeurLocal: true,
      preferences: { masquerReputation: true },
    });

    const profile = await service.getProfile('user-1');

    expect(profile).toEqual({
      userId: 'user-1',
      pseudo: 'Awa',
      photoUrl: null,
      role: 'moderator',
      reputation: 25,
      masquerReputation: true,
      badges: [
        'moderateur',
        'contributeur',
        'verificateur',
        'ambassadeur_local',
      ],
      confirmationsIncident: 3,
      estAmbassadeurLocal: true,
    });
  });

  it('réserve la nomination des ambassadeurs aux administrateurs', async () => {
    await expect(
      service.setAmbassador(makeActor({ role: 'moderator' }), 'user-2', true),
    ).rejects.toBeInstanceOf(ForbiddenException);

    prisma.utilisateur.findUnique.mockResolvedValue(null);
    await expect(
      service.setAmbassador(makeActor(), 'missing', true),
    ).rejects.toBeInstanceOf(NotFoundException);

    prisma.utilisateur.findUnique
      .mockResolvedValueOnce({ id: 'user-2' })
      .mockResolvedValueOnce({
        id: 'user-2',
        pseudo: 'Boris',
        photoUrl: null,
        role: 'user',
        scoreReputation: 10,
        dateCreation: new Date('2025-01-01T00:00:00Z'),
        confirmationsIncident: 0,
        estAmbassadeurLocal: true,
        preferences: null,
      });
    const profile = await service.setAmbassador(makeActor(), 'user-2', true);
    expect(prisma.utilisateur.update).toHaveBeenCalledWith({
      where: { id: 'user-2' },
      data: { estAmbassadeurLocal: true },
    });
    expect(profile.badges).toContain('ambassadeur_local');
  });
});
