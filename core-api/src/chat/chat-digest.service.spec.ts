import { ChatDigestService } from './chat-digest.service';

function makePrisma() {
  return {
    preferencesUtilisateur: { findMany: jest.fn().mockResolvedValue([]) },
    chatNotificationDigest: {
      upsert: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
      delete: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    chatChannel: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
    },
  };
}

describe('ChatDigestService', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let notifications: { envoyerNotification: jest.Mock };
  let service: ChatDigestService;

  beforeEach(() => {
    prisma = makePrisma();
    notifications = {
      envoyerNotification: jest.fn().mockResolvedValue({}),
    };
    service = new ChatDigestService(prisma as any, notifications as any);
  });

  it('gère une plage de silence journalière et nocturne', () => {
    expect(
      service.isQuietAt(
        { silenceDebut: '22:00', silenceFin: '06:00' },
        new Date('2026-01-01T21:30:00Z'),
      ),
    ).toBe(true);
    expect(
      service.isQuietAt(
        { silenceDebut: '22:00', silenceFin: '06:00' },
        new Date('2026-01-02T04:30:00Z'),
      ),
    ).toBe(true);
    expect(
      service.isQuietAt(
        { silenceDebut: '22:00', silenceFin: '06:00' },
        new Date('2026-01-02T11:00:00Z'),
      ),
    ).toBe(false);
    expect(
      service.isQuietAt(
        { silenceDebut: '09:00', silenceFin: '17:00' },
        new Date('2026-01-02T08:30:00Z'),
      ),
    ).toBe(true);
    expect(
      service.isQuietAt(
        { silenceDebut: '09:00', silenceFin: '17:00' },
        new Date('2026-01-02T16:30:00Z'),
      ),
    ).toBe(false);
  });

  it('crée et incrémente un résumé par utilisateur et salon', async () => {
    await service.incrementDigest({
      userId: 'user-1',
      channelId: 'chan-1',
      kind: 'ZONE',
      messageId: 'msg-1',
      authorPseudo: 'Awa',
      body: 'x'.repeat(200),
    });

    expect(prisma.chatNotificationDigest.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId_channelId_kind: {
            userId: 'user-1',
            channelId: 'chan-1',
            kind: 'ZONE',
          },
        },
        create: expect.objectContaining({
          unreadCount: 1,
          latestExcerpt: expect.stringMatching(/\.\.\.$/),
        }),
        update: expect.objectContaining({
          unreadCount: { increment: 1 },
        }),
      }),
    );
  });

  it('envoie un résumé unique de zone puis supprime le digest', async () => {
    prisma.chatNotificationDigest.findMany.mockResolvedValue([
      {
        id: 'dig-1',
        userId: 'user-1',
        channelId: 'chan-1',
        kind: 'ZONE',
        unreadCount: 3,
        latestMessageId: 'msg-3',
        latestAuthorPseudo: 'Awa',
        latestExcerpt: 'Route bloquée',
        firstMessageAt: new Date('2026-01-01T10:00:00Z'),
        lastMessageAt: new Date('2026-01-01T10:05:00Z'),
      },
    ]);
    prisma.chatChannel.findUnique.mockResolvedValue({
      id: 'chan-1',
      title: 'Douala — Akwa',
      type: 'ZONE',
      status: 'ACTIVE',
    });

    const sent = await service.flushDigests('ZONE');

    expect(sent).toBe(1);
    expect(notifications.envoyerNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        id_utilisateur: 'user-1',
        type: 'chat',
        titre: 'Résumé du salon Douala — Akwa',
        corps: expect.stringContaining('3 nouveaux messages'),
        data: expect.objectContaining({
          type: 'chat_digest_zone',
          channelId: 'chan-1',
          count: '3',
        }),
      }),
    );
    expect(prisma.chatNotificationDigest.delete).toHaveBeenCalledWith({
      where: { id: 'dig-1' },
    });
  });

  it('n’envoie pas de résumé de zone si la préférence est désactivée', async () => {
    prisma.chatNotificationDigest.findMany.mockResolvedValue([
      {
        id: 'dig-2',
        userId: 'user-1',
        channelId: 'chan-1',
        kind: 'ZONE',
        unreadCount: 2,
        latestMessageId: 'msg-2',
        latestAuthorPseudo: 'Awa',
        latestExcerpt: 'Bonjour',
        firstMessageAt: new Date(),
        lastMessageAt: new Date(),
      },
    ]);
    prisma.preferencesUtilisateur.findMany.mockResolvedValue([
      {
        utilisateurId: 'user-1',
        notificationsCommunaute: false,
        silenceDebut: null,
        silenceFin: null,
        modeConduiteActif: false,
        modePassagerActif: false,
      },
    ]);

    const sent = await service.flushDigests('ZONE');

    expect(sent).toBe(0);
    expect(notifications.envoyerNotification).not.toHaveBeenCalled();
    expect(prisma.chatNotificationDigest.delete).toHaveBeenCalledWith({
      where: { id: 'dig-2' },
    });
  });
});
