import {
  BadRequestException,
  ForbiddenException,
  HttpException,
} from '@nestjs/common';
import { ChatActor } from './chat-actor';
import { ChatModerationService } from './moderation.service';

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

function makePrisma() {
  return {
    utilisateur: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    chatModerationAction: {
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      update: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
    },
    chatAppeal: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      update: jest.fn(),
    },
    chatMessage: {
      count: jest.fn().mockResolvedValue(0),
      groupBy: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    chatAttachment: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    chatReport: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    chatChannel: {
      count: jest.fn().mockResolvedValue(0),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    chatMessageCreate: jest.fn(),
  };
}

describe('ChatModerationService', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let notifications: {
    envoyerNotification: jest.Mock;
    notifyAdmins: jest.Mock;
    notifierUtilisateursProches: jest.Mock;
  };
  let storage: {
    isManagedUrl: jest.Mock;
    deleteFile: jest.Mock;
  };
  let service: ChatModerationService;

  beforeEach(() => {
    prisma = makePrisma();
    notifications = {
      envoyerNotification: jest.fn().mockResolvedValue({}),
      notifyAdmins: jest.fn(),
      notifierUtilisateursProches: jest.fn().mockResolvedValue(0),
    };
    storage = {
      isManagedUrl: jest.fn().mockReturnValue(true),
      deleteFile: jest.fn().mockResolvedValue(undefined),
    };
    service = new ChatModerationService(
      prisma as any,
      notifications as any,
      storage as any,
    );
  });

  it('refuse les liens pour un compte de moins de 7 jours', () => {
    const actor = makeActor({
      dateCreation: new Date(Date.now() - 2 * 86400000),
    });
    expect(() =>
      service.assertContentAllowed(actor, 'Voir https://example.com'),
    ).toThrow(ForbiddenException);
  });

  it('refuse les coordonnées personnelles et les insultes', () => {
    const actor = makeActor();
    expect(() =>
      service.assertContentAllowed(actor, 'Contacte moi au 699112233'),
    ).toThrow(BadRequestException);
    expect(() =>
      service.assertContentAllowed(actor, 'ecris a test@example.com'),
    ).toThrow(BadRequestException);
    expect(() =>
      service.assertContentAllowed(actor, 'espèce de connard'),
    ).toThrow(BadRequestException);
  });

  it('nettoie et accepte un message normal', () => {
    const actor = makeActor();
    expect(
      service.assertContentAllowed(actor, '  Route bloquée à Akwa  '),
    ).toBe('Route bloquée à Akwa');
  });

  it('identifie les comptes limités', () => {
    expect(service.isLimitedAccount(makeActor())).toBe(false);
    expect(service.isLimitedAccount(makeActor({ emailVerified: false }))).toBe(
      true,
    );
    expect(
      service.isLimitedAccount(
        makeActor({ dateCreation: new Date(Date.now() - 3600000) }),
      ),
    ).toBe(true);
  });

  it('bloque un utilisateur banni', async () => {
    prisma.chatModerationAction.findFirst.mockResolvedValueOnce({
      id: 'act-1',
      action: 'BAN',
    });
    await expect(service.assertNotSuspended('user-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('bloque un utilisateur en suspension active', async () => {
    prisma.chatModerationAction.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'act-2',
        action: 'SUSPEND_24H',
        expiresAt: new Date(Date.now() + 3600000),
      });
    await expect(service.assertNotSuspended('user-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('applique les limites de débit des comptes vérifiés', async () => {
    prisma.chatMessage.count
      .mockResolvedValueOnce(10)
      .mockResolvedValueOnce(10);
    await expect(service.assertRateLimit(makeActor())).rejects.toBeInstanceOf(
      HttpException,
    );
  });

  it('applique les limites renforcées aux comptes récents', async () => {
    prisma.chatMessage.count.mockResolvedValueOnce(3).mockResolvedValueOnce(3);
    const actor = makeActor({
      dateCreation: new Date(Date.now() - 3600000),
    });
    await expect(service.assertRateLimit(actor)).rejects.toBeInstanceOf(
      HttpException,
    );
  });

  it('refuse le spam de messages identiques', async () => {
    prisma.chatMessage.count.mockResolvedValueOnce(3);
    await expect(
      service.assertNotSpam('user-1', 'Même message'),
    ).rejects.toBeInstanceOf(HttpException);
  });

  it('limite les signalements quotidiens', async () => {
    prisma.chatReport.count.mockResolvedValueOnce(5);
    await expect(service.assertReportLimit('user-1')).rejects.toBeInstanceOf(
      HttpException,
    );
  });

  it('masque le message lors du traitement d’un signalement hide', async () => {
    prisma.chatReport.findUnique
      .mockResolvedValueOnce({
        id: 'report-1',
        channelId: 'chan-1',
        messageId: 'msg-1',
        reason: 'spam',
        message: {
          id: 'msg-1',
          channelId: 'chan-1',
          authorId: 'user-2',
          body: 'spam',
          status: 'VISIBLE',
        },
      })
      .mockResolvedValueOnce({
        id: 'report-1',
        channelId: 'chan-1',
        status: 'RESOLVED',
      });
    prisma.chatReport.updateMany.mockResolvedValue({ count: 1 });
    prisma.chatModerationAction.create.mockResolvedValue({
      id: 'act-1',
      action: 'HIDE',
    });

    const result = await service.resolveReport(
      makeActor({ role: 'admin' }),
      'report-1',
      'hide',
      'Contenu inapproprié',
    );

    expect(prisma.chatMessage.updateMany).toHaveBeenCalledWith({
      where: { id: 'msg-1' },
      data: { status: 'HIDDEN' },
    });
    expect(prisma.chatModerationAction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'HIDE',
          targetUserId: 'user-2',
        }),
      }),
    );
    expect(result.messageUpdate).toEqual({
      id: 'msg-1',
      channelId: 'chan-1',
      status: 'HIDDEN',
    });
    expect(notifications.envoyerNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        id_utilisateur: 'user-2',
        type: 'chat',
      }),
    );
  });

  it('réserve les actions de modération aux modérateurs', () => {
    expect(() => service.assertCanModerate(makeActor())).toThrow(
      ForbiddenException,
    );
    expect(() =>
      service.assertCanModerate(makeActor({ role: 'admin' })),
    ).not.toThrow();
    expect(() =>
      service.assertCanModerate(makeActor({ role: 'moderator' })),
    ).not.toThrow();
  });

  it('exige l’acceptation de la version courante de la charte', async () => {
    prisma.utilisateur.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.assertCharterAccepted('user-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    prisma.utilisateur.findUnique.mockResolvedValueOnce({
      chatCharterVersion: '1.0',
    });
    await expect(
      service.assertCharterAccepted('user-1'),
    ).resolves.toBeUndefined();
  });

  it('retourne et enregistre l’acceptation de la charte', async () => {
    prisma.utilisateur.findUnique.mockResolvedValue({
      chatCharterVersion: null,
      chatCharterAcceptedAt: null,
    });
    const status = await service.getCharterStatus('user-1');
    expect(status.accepted).toBe(false);
    expect(status.version).toBe('1.0');
    expect(status.rules.length).toBeGreaterThan(0);

    prisma.utilisateur.findUnique
      .mockReset()
      .mockResolvedValueOnce({
        chatCharterVersion: null,
        chatCharterAcceptedAt: null,
      })
      .mockResolvedValueOnce({
        chatCharterVersion: '1.0',
        chatCharterAcceptedAt: new Date(),
      });
    prisma.utilisateur.update.mockResolvedValue({});

    const accepted = await service.acceptCharter('user-1', '1.0');
    expect(prisma.utilisateur.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user-1' },
        data: expect.objectContaining({ chatCharterVersion: '1.0' }),
      }),
    );
    expect(accepted.accepted).toBe(true);
  });

  it('classe les signalements graves en priorité et calcule l’échéance SLA', async () => {
    const report = (id: string, reason: string) => ({
      id,
      channelId: 'chan-1',
      messageId: 'msg-1',
      reason,
      details: null,
      status: 'PENDING',
      reviewedById: null,
      reviewedAt: null,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      channel: {
        id: 'chan-1',
        title: 'Douala — Akwa',
        type: 'ZONE',
        city: 'Douala',
        quartier: 'Akwa',
        incidentId: null,
        status: 'ACTIVE',
      },
      reporter: {
        id: 'user-1',
        pseudo: 'Awa',
        role: 'user',
        scoreReputation: 0,
      },
      message: null,
    });
    prisma.chatReport.findMany
      .mockResolvedValueOnce([report('urgent', 'haine')])
      .mockResolvedValueOnce([report('normal', 'spam')]);

    const result = await service.getReports(makeActor({ role: 'moderator' }));

    expect(result.map((r) => r.id)).toEqual(['urgent', 'normal']);
    expect(result[0].priority).toBe('haute');
    expect(result[0].slaDeadline).toBe('2026-01-01T02:00:00.000Z');
    expect(result[1].priority).toBe('normale');
    expect(result[1].slaDeadline).toBe('2026-01-02T00:00:00.000Z');
  });

  it('supprime un message et ses pièces jointes pour la modération', async () => {
    prisma.chatMessage.findUnique.mockResolvedValue({
      id: 'msg-1',
      channelId: 'chan-1',
      authorId: 'user-2',
      status: 'VISIBLE',
      attachments: [{ url: 'https://cdn.test/chat/user-2/a.jpg' }],
    });
    prisma.chatMessage.update.mockResolvedValue({});
    prisma.chatModerationAction.create.mockResolvedValue({
      id: 'act-1',
      action: 'DELETE',
      reason: 'Contenu interdit',
    });

    const result = await service.removeMessage(
      makeActor({ role: 'moderator' }),
      'msg-1',
      'Contenu interdit',
    );

    expect(prisma.chatMessage.update).toHaveBeenCalledWith({
      where: { id: 'msg-1' },
      data: expect.objectContaining({ status: 'DELETED', body: null }),
    });
    expect(prisma.chatAttachment.deleteMany).toHaveBeenCalledWith({
      where: { messageId: 'msg-1' },
    });
    expect(storage.deleteFile).toHaveBeenCalledWith(
      'https://cdn.test/chat/user-2/a.jpg',
    );
    expect(prisma.chatReport.updateMany).toHaveBeenCalled();
    expect(result.messageUpdate.status).toBe('DELETED');
  });

  it('exporte les actions de modération en CSV sécurisé', async () => {
    prisma.chatModerationAction.findMany.mockResolvedValue([
      {
        id: 'act-1',
        createdAt: new Date('2026-01-01T00:00:00Z'),
        action: 'WARN',
        reason: '=cmd',
        moderatorId: 'mod-1',
        moderator: { id: 'mod-1', pseudo: 'Mod' },
        targetUserId: 'user-2',
        channelId: null,
        messageId: null,
        expiresAt: null,
        metadata: { reportId: 'report-1', reason: 'spam' },
      },
    ]);
    prisma.utilisateur.findMany.mockResolvedValue([
      { id: 'user-2', pseudo: 'Bob' },
    ]);

    const csv = await service.exportActions(makeActor({ role: 'moderator' }), {
      from: '2026-01-01T00:00:00Z',
      limit: 100,
    });

    expect(csv).toContain('"moderatorPseudo"');
    expect(csv).toContain('"Bob"');
    expect(csv).toContain('"\'=cmd"');
    expect(csv).toContain('"report-1"');
  });

  it('calcule les statistiques de modération du dashboard', async () => {
    prisma.chatMessage.count.mockResolvedValue(10);
    prisma.chatMessage.groupBy.mockResolvedValue([
      { authorId: 'user-1' },
      { authorId: 'user-2' },
    ]);
    prisma.chatReport.count.mockResolvedValue(3);
    prisma.chatReport.findMany.mockResolvedValue([
      {
        createdAt: new Date('2026-01-01T00:00:00Z'),
        reviewedAt: new Date('2026-01-01T02:00:00Z'),
      },
    ]);
    prisma.chatModerationAction.findMany.mockResolvedValue([
      { targetUserId: 'user-9' },
    ]);
    prisma.chatChannel.count.mockResolvedValue(4);

    const stats = await service.getStats(makeActor({ role: 'admin' }));

    expect(stats.activeAuthors7d).toBe(2);
    expect(stats.averageResolutionHours).toBe(2);
    expect(stats.suspendedAccounts).toBe(1);
    expect(stats.activeChannels).toBe(4);
    expect(stats.reportRatePercent).toBe(30);
  });

  it('expose les modèles de réponse et la FAQ', () => {
    const templates = service.getResponseTemplates(
      makeActor({ role: 'moderator' }),
    );
    expect(templates.templates.length).toBeGreaterThan(0);
    expect(templates.templates[0]).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        body: expect.any(String),
      }),
    );
    expect(service.getFaq().items.length).toBeGreaterThan(0);
  });

  it('traite des signalements en lot avec un bilan par élément', async () => {
    jest
      .spyOn(service, 'resolveReport')
      .mockResolvedValueOnce({ decision: 'hide' } as any)
      .mockRejectedValueOnce(new Error('Signalement introuvable.'));

    const result = await service.bulkResolveReports(
      makeActor({ role: 'moderator' }),
      { reportIds: ['r-1', 'r-2'], action: 'hide', reason: 'Spam' },
    );

    expect(result.processed).toBe(2);
    expect(result.succeeded).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.results[1].error).toContain('introuvable');
  });

  it('permet de déposer un recours et de le faire accepter', async () => {
    prisma.chatModerationAction.findUnique.mockResolvedValue({
      id: 'act-ban',
      targetUserId: 'user-1',
      action: 'BAN',
      reason: 'Contenu grave',
      expiresAt: null,
      metadata: {},
      createdAt: new Date('2026-01-01T00:00:00Z'),
    });
    prisma.chatAppeal.findUnique.mockResolvedValue(null);
    prisma.chatAppeal.create.mockResolvedValue({
      id: 'appeal-1',
      userId: 'user-1',
      actionId: 'act-ban',
      message: 'Je conteste cette sanction.',
      status: 'PENDING',
      reviewedById: null,
      reviewedAt: null,
      decisionReason: null,
      createdAt: new Date('2026-01-02T00:00:00Z'),
    });

    const created = await service.createAppeal(
      makeActor(),
      'act-ban',
      'Je conteste cette sanction.',
    );
    expect(created.id).toBe('appeal-1');

    prisma.chatAppeal.findUnique.mockResolvedValue({
      id: 'appeal-1',
      userId: 'user-1',
      actionId: 'act-ban',
      message: 'Je conteste cette sanction.',
      status: 'PENDING',
      reviewedById: null,
      reviewedAt: null,
      decisionReason: null,
      createdAt: new Date('2026-01-02T00:00:00Z'),
    });
    prisma.chatAppeal.update.mockResolvedValue({
      id: 'appeal-1',
      userId: 'user-1',
      actionId: 'act-ban',
      message: 'Je conteste cette sanction.',
      status: 'ACCEPTED',
      reviewedById: 'admin-1',
      reviewedAt: new Date(),
      decisionReason: 'Erreur de modération',
      createdAt: new Date('2026-01-02T00:00:00Z'),
    });

    const resolved = await service.resolveAppeal(
      makeActor({ id: 'admin-1', role: 'admin' }),
      'appeal-1',
      'accept',
      'Erreur de modération',
    );

    expect(prisma.chatModerationAction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'UNBAN',
          targetUserId: 'user-1',
        }),
      }),
    );
    expect(resolved.status).toBe('ACCEPTED');
  });

  it('lève un bannissement après acceptation du recours', async () => {
    prisma.chatModerationAction.findFirst.mockImplementation(
      ({ where }: any) => {
        if (where.action === 'BAN') {
          return Promise.resolve({
            id: 'ban-1',
            action: 'BAN',
            createdAt: new Date('2026-01-01T00:00:00Z'),
          });
        }
        if (where.action === 'UNBAN') {
          return Promise.resolve({
            id: 'unban-1',
            action: 'UNBAN',
            createdAt: new Date('2026-01-02T00:00:00Z'),
          });
        }
        return Promise.resolve(null);
      },
    );

    await expect(service.assertNotSuspended('user-1')).resolves.toBeUndefined();
  });
});
