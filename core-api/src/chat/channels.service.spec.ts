import { ForbiddenException } from '@nestjs/common';
import { ChatActor } from './chat-actor';
import { ChannelsService } from './channels.service';
import { DEFAULT_CHAT_ZONES } from './chat.constants';

function makeActor(overrides: Partial<ChatActor> = {}): ChatActor {
  return {
    id: 'user-1',
    role: 'user',
    pseudo: 'Awa',
    photoUrl: null,
    emailVerified: true,
    dateCreation: new Date('2025-01-01T00:00:00Z'),
    ...overrides,
  };
}

function makeChannel(overrides: Record<string, any> = {}) {
  const now = new Date();
  return {
    id: 'chan-1',
    type: 'ZONE',
    status: 'ACTIVE',
    title: 'Douala — Akwa',
    description: null,
    incidentId: null,
    city: 'Douala',
    quartier: 'Akwa',
    centerLat: 4.0483,
    centerLng: 9.7043,
    radiusMeters: 10000,
    createdById: null,
    createdAt: now,
    updatedAt: now,
    lastMessageAt: null,
    expiresAt: null,
    metadata: {},
    messageCount: 0,
    memberCount: 0,
    members: [],
    messages: [],
    ...overrides,
  };
}

function makePrisma() {
  return {
    chatChannel: {
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      update: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
    },
    chatMember: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    chatMessage: {
      create: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
    },
    chatBlock: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    chatBlockDelete: jest.fn(),
    incident: {
      findUnique: jest.fn(),
    },
    positionUtilisateur: {
      findUnique: jest.fn(),
    },
    utilisateur: {
      findUnique: jest.fn(),
    },
  };
}

describe('ChannelsService', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let moderation: {
    assertNotSuspended: jest.Mock;
    assertContentAllowed: jest.Mock;
    assertCharterAccepted: jest.Mock;
    notifyNearbyHelp: jest.Mock;
  };
  let reputation: { awardAcceptedHelp: jest.Mock };
  let service: ChannelsService;

  beforeEach(() => {
    prisma = makePrisma();
    moderation = {
      assertNotSuspended: jest.fn().mockResolvedValue(undefined),
      assertContentAllowed: jest.fn((_actor, body: string) => body.trim()),
      assertCharterAccepted: jest.fn().mockResolvedValue(undefined),
      notifyNearbyHelp: jest.fn().mockResolvedValue(undefined),
    };
    reputation = {
      awardAcceptedHelp: jest.fn().mockResolvedValue({
        awarded: true,
        points: 10,
        userId: 'helper-1',
      }),
    };
    service = new ChannelsService(
      prisma as any,
      moderation as any,
      reputation as any,
    );
  });

  it('calcule la distance entre deux points', () => {
    const distance = service.distanceMeters(4.0483, 9.7043, 4.0483, 9.7043);
    expect(distance).toBeCloseTo(0, 5);
    const akwaToBonapriso = service.distanceMeters(
      4.0483,
      9.7043,
      4.0319,
      9.7072,
    );
    expect(akwaToBonapriso).toBeGreaterThan(1500);
    expect(akwaToBonapriso).toBeLessThan(2500);
  });

  it('exige une adhésion pour écrire dans un salon de zone', async () => {
    const channel = makeChannel();
    const membership = { id: 'm1' } as any;
    expect(
      await service.canWriteChannel(makeActor(), channel as any, membership),
    ).toBe(true);
    expect(
      await service.canWriteChannel(makeActor(), channel as any, null),
    ).toBe(false);
    expect(
      await service.canWriteChannel(
        makeActor(),
        makeChannel({ status: 'READ_ONLY' }) as any,
        membership,
      ),
    ).toBe(false);
  });

  it('autorise l’écriture d’un incident dans le rayon de 10 km', async () => {
    prisma.incident.findUnique.mockResolvedValue({
      statut: 'confirme',
      idRapporteur: 'other-user',
      confirmePar: [],
      latitude: 4.05,
      longitude: 9.7,
    });
    prisma.positionUtilisateur.findUnique.mockResolvedValue({
      latitude: 4.051,
      longitude: 9.701,
    });

    const allowed = await service.canWriteIncident(
      makeActor(),
      makeChannel({
        type: 'INCIDENT',
        incidentId: 'inc-1',
      }) as any,
    );
    expect(allowed).toBe(true);
  });

  it('refuse l’écriture d’un incident hors rayon sans confirmation', async () => {
    prisma.incident.findUnique.mockResolvedValue({
      statut: 'confirme',
      idRapporteur: 'other-user',
      confirmePar: [],
      latitude: 4.05,
      longitude: 9.7,
    });
    prisma.positionUtilisateur.findUnique.mockResolvedValue({
      latitude: 3.86,
      longitude: 11.51,
    });

    const allowed = await service.canWriteIncident(
      makeActor(),
      makeChannel({
        type: 'INCIDENT',
        incidentId: 'inc-1',
      }) as any,
    );
    expect(allowed).toBe(false);
  });

  it('autorise l’auteur ou un confirmer même sans position', async () => {
    prisma.incident.findUnique.mockResolvedValue({
      statut: 'confirme',
      idRapporteur: 'other-user',
      confirmePar: ['user-1'],
      latitude: 4.05,
      longitude: 9.7,
    });
    const allowed = await service.canWriteIncident(
      makeActor(),
      makeChannel({
        type: 'INCIDENT',
        incidentId: 'inc-1',
      }) as any,
    );
    expect(allowed).toBe(true);
    expect(prisma.positionUtilisateur.findUnique).not.toHaveBeenCalled();
  });

  it('crée un salon contextuel pour un incident', async () => {
    prisma.incident.findUnique.mockResolvedValue({
      id: 'inc-1',
      type: 'accident',
      description: 'Accident à Akwa',
      statut: 'confirme',
      idRapporteur: 'user-1',
      confirmePar: [],
      latitude: 4.05,
      longitude: 9.7,
      quartier: 'Akwa',
      ville: 'Douala',
      region: null,
    });
    prisma.chatChannel.findUnique.mockResolvedValue(null);
    const created = makeChannel({
      id: 'incident-chan',
      type: 'INCIDENT',
      incidentId: 'inc-1',
      title: 'Accident — Akwa',
    });
    prisma.chatChannel.create.mockResolvedValue(created);

    const channel = await service.ensureIncidentChannel(makeActor(), 'inc-1');

    expect(prisma.chatChannel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'INCIDENT',
          incidentId: 'inc-1',
          title: 'Accident — Akwa',
          centerLat: 4.05,
          centerLng: 9.7,
        }),
      }),
    );
    expect(channel.id).toBe('incident-chan');
  });

  it('crée le salon d’incident avec le rapporteur comme créateur', async () => {
    prisma.incident.findUnique.mockResolvedValue({
      id: 'inc-1',
      type: 'inondation',
      description: 'Eau sur la chaussée',
      statut: 'non_confirme',
      idRapporteur: 'reporter-1',
      confirmePar: ['reporter-1'],
      latitude: 4.05,
      longitude: 9.7,
      quartier: 'Akwa',
      ville: 'Douala',
      region: null,
    });
    prisma.chatChannel.findUnique.mockResolvedValue(null);
    const created = makeChannel({
      id: 'incident-chan',
      type: 'INCIDENT',
      incidentId: 'inc-1',
      createdById: 'reporter-1',
    });
    prisma.chatChannel.create.mockResolvedValue(created);

    const channel = await service.ensureIncidentChannelForReporter(
      'inc-1',
      'reporter-1',
    );

    expect(prisma.chatChannel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          incidentId: 'inc-1',
          createdById: 'reporter-1',
        }),
      }),
    );
    expect(channel.id).toBe('incident-chan');
  });

  it('restitue le salon existant en cas de création concurrente', async () => {
    prisma.incident.findUnique.mockResolvedValue({
      id: 'inc-1',
      type: 'accident',
      description: null,
      statut: 'confirme',
      idRapporteur: 'reporter-1',
      confirmePar: [],
      latitude: 4.05,
      longitude: 9.7,
      quartier: 'Akwa',
      ville: 'Douala',
      region: null,
    });
    const concurrent = makeChannel({
      id: 'incident-chan-concurrent',
      type: 'INCIDENT',
      incidentId: 'inc-1',
    });
    prisma.chatChannel.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(concurrent);
    prisma.chatChannel.create.mockRejectedValueOnce({ code: 'P2002' });

    const channel = await service.ensureIncidentChannelForReporter(
      'inc-1',
      'reporter-1',
    );

    expect(channel.id).toBe('incident-chan-concurrent');
  });

  it('archive un salon d’incident résolu depuis plus de 7 jours', async () => {
    const oldExpiry = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    const raw = makeChannel({
      type: 'INCIDENT',
      incidentId: 'inc-1',
      status: 'ACTIVE',
      expiresAt: oldExpiry,
    });
    prisma.chatChannel.findUnique.mockResolvedValue(raw);
    prisma.incident.findUnique.mockResolvedValue({
      statut: 'resolu',
      idRapporteur: 'user-1',
      confirmePar: [],
      latitude: 4.05,
      longitude: 9.7,
    });
    prisma.chatChannel.update.mockResolvedValue({
      ...raw,
      status: 'ARCHIVED',
    });

    const result = await service.getChannel(
      makeActor({ role: 'admin' }),
      'chan-1',
    );

    expect(prisma.chatChannel.update).toHaveBeenCalledWith({
      where: { id: 'chan-1' },
      data: {
        status: 'ARCHIVED',
        expiresAt: oldExpiry,
        archivedAt: expect.any(Date),
      },
    });
    expect(result.status).toBe('ARCHIVED');
    expect(result.canWrite).toBe(false);
  });

  it('crée les salons de zone par défaut manquants', async () => {
    prisma.chatChannel.findFirst.mockResolvedValue(null);
    prisma.chatChannel.create.mockResolvedValue(makeChannel());

    await service.ensureDefaultChannels();

    expect(prisma.chatChannel.create).toHaveBeenCalledTimes(
      DEFAULT_CHAT_ZONES.length,
    );
    expect(prisma.chatChannel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'ZONE',
          status: 'ACTIVE',
          city: 'Douala',
          quartier: 'Akwa',
        }),
      }),
    );
  });

  it('refuse le salon à un utilisateur non autorisé lors de la résolution d’entraide', async () => {
    prisma.chatChannel.findUnique.mockResolvedValue(
      makeChannel({
        type: 'HELP',
        status: 'ACTIVE',
        createdById: 'other-user',
        metadata: { helpType: 'panne', resolved: false },
      }),
    );
    await expect(
      service.resolveHelp(makeActor(), 'chan-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('récompense le dernier helper lors de la résolution d’une entraide', async () => {
    const channel = makeChannel({
      type: 'HELP',
      status: 'ACTIVE',
      createdById: 'user-1',
      metadata: { helpType: 'panne', resolved: false },
    });
    prisma.chatChannel.findUnique.mockResolvedValue(channel);
    prisma.chatChannel.update.mockResolvedValue({
      ...channel,
      status: 'READ_ONLY',
      metadata: { ...channel.metadata, resolved: true },
    });
    prisma.chatMessage.findFirst.mockResolvedValue({
      id: 'msg-helper',
      authorId: 'helper-1',
    });
    prisma.chatMessage.create.mockResolvedValue({
      id: 'msg-system',
      channelId: 'chan-1',
      authorId: 'user-1',
      type: 'SYSTEM',
      body: 'Demande d’entraide marquée comme résolue.',
      status: 'VISIBLE',
      createdAt: new Date(),
      metadata: { action: 'RESOLVED' },
      author: {
        id: 'user-1',
        pseudo: 'Awa',
        photoUrl: null,
        role: 'user',
        scoreReputation: 0,
        confirmationsIncident: 0,
        estAmbassadeurLocal: false,
        dateCreation: new Date('2025-01-01T00:00:00Z'),
        preferences: { masquerReputation: false },
      },
      attachments: [],
      reactions: [],
      replyTo: null,
    });
    jest.spyOn(service, 'getChannel').mockResolvedValue({
      id: 'chan-1',
      status: 'READ_ONLY',
    } as any);

    const result = await service.resolveHelp(makeActor(), 'chan-1');

    expect(result.systemMessage).toEqual(
      expect.objectContaining({ type: 'SYSTEM' }),
    );
    expect(reputation.awardAcceptedHelp).toHaveBeenCalledWith({
      channelId: 'chan-1',
      helperId: 'helper-1',
      resolvedById: 'user-1',
    });
  });
});
