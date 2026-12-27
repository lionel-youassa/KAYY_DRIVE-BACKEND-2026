import {
  BadRequestException,
  ForbiddenException,
  HttpException,
} from '@nestjs/common';
import { ChatActor } from './chat-actor';
import { MessagesService } from './messages.service';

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

function makeRawMessage(overrides: Record<string, any> = {}) {
  return {
    id: 'msg-1',
    channelId: 'chan-1',
    authorId: 'user-1',
    clientMessageId: null,
    type: 'TEXT',
    body: 'Bonjour',
    replyToId: null,
    status: 'VISIBLE',
    metadata: null,
    createdAt: new Date(),
    editedAt: null,
    deletedAt: null,
    author: {
      id: 'user-1',
      pseudo: 'Awa',
      photoUrl: null,
      role: 'user',
      scoreReputation: 0,
      dateCreation: new Date('2025-01-01T00:00:00Z'),
    },
    attachments: [],
    reactions: [],
    replyTo: null,
    ...overrides,
  };
}

function makePrisma() {
  return {
    chatChannel: {
      update: jest.fn().mockResolvedValue({}),
    },
    chatMember: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    chatMessage: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    chatReaction: {
      findUnique: jest.fn(),
      create: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
    },
    chatReport: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
    },
    chatBlock: {
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
}

function makeChannels() {
  const channel = {
    id: 'chan-1',
    type: 'ZONE',
    status: 'ACTIVE',
    title: 'Akwa — Douala',
    city: 'Douala',
    quartier: 'Akwa',
    createdById: null,
    messageCount: 0,
    metadata: {},
  };
  return {
    getChannelRaw: jest.fn().mockResolvedValue(channel),
    canWriteChannel: jest.fn().mockResolvedValue(true),
    getBlockedIds: jest.fn().mockResolvedValue([]),
  };
}

function makeModeration() {
  return {
    assertNotSuspended: jest.fn().mockResolvedValue(undefined),
    assertRateLimit: jest.fn().mockResolvedValue(undefined),
    assertNotSpam: jest.fn().mockResolvedValue(undefined),
    assertContentAllowed: jest.fn((_actor, body: string) => body.trim()),
    assertReportLimit: jest.fn().mockResolvedValue(undefined),
    assertCharterAccepted: jest.fn().mockResolvedValue(undefined),
    isUrgentReport: jest.fn((reason: string) =>
      ['harcelement', 'haine', 'illegal', 'donnees_personnelles'].includes(
        reason,
      ),
    ),
    notifyUser: jest.fn().mockResolvedValue(undefined),
    notifyModerators: jest.fn().mockResolvedValue(undefined),
  };
}

function makeDigest() {
  return {
    getPreferencesForUsers: jest.fn(async (ids: string[]) => {
      const map = new Map<string, any>();
      for (const id of ids) {
        map.set(id, {
          notificationsCommunaute: true,
          silenceDebut: null,
          silenceFin: null,
          modeConduiteActif: false,
          modePassagerActif: false,
        });
      }
      return map;
    }),
    isQuietAt: jest.fn().mockReturnValue(false),
    isDrivingWithoutPassenger: jest.fn(
      (prefs: any) => prefs.modeConduiteActif && !prefs.modePassagerActif,
    ),
    incrementDigest: jest.fn().mockResolvedValue(undefined),
  };
}
function makeStorage() {
  return {
    createPresignedUpload: jest.fn().mockResolvedValue({
      uploadUrl: 'https://s3.test/presigned',
      method: 'PUT',
      headers: { 'Content-Type': 'image/jpeg' },
      expiresAt: '2026-01-01T00:05:00.000Z',
    }),
    getFileUrl: jest.fn((key: string) => `https://cdn.test/${key}`),
    isManagedUrl: jest.fn().mockReturnValue(true),
    extractObjectName: jest.fn((url: string) =>
      url.replace('https://cdn.test/', ''),
    ),
    deleteFile: jest.fn().mockResolvedValue(undefined),
  };
}

describe('MessagesService', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let channels: ReturnType<typeof makeChannels>;
  let moderation: ReturnType<typeof makeModeration>;
  let storage: ReturnType<typeof makeStorage>;
  let digest: ReturnType<typeof makeDigest>;
  let reputation: { awardUsefulReaction: jest.Mock };
  let service: MessagesService;

  beforeEach(() => {
    prisma = makePrisma();
    channels = makeChannels();
    moderation = makeModeration();
    storage = makeStorage();
    digest = makeDigest();
    reputation = {
      awardUsefulReaction: jest.fn().mockResolvedValue({
        awarded: true,
        points: 2,
        userId: 'user-2',
      }),
    };
    prisma.chatMember.findUnique.mockResolvedValue({
      id: 'member-1',
      channelId: 'chan-1',
      userId: 'user-1',
      role: 'MEMBER',
      joinedAt: new Date(),
      lastReadAt: null,
      mutedUntil: null,
      notificationsEnabled: true,
    });
    service = new MessagesService(
      prisma as any,
      channels as any,
      moderation as any,
      storage as any,
      digest as any,
      reputation as any,
    );
  });

  it('envoie un message dans un salon de zone', async () => {
    const raw = makeRawMessage();
    prisma.chatMessage.create.mockResolvedValue(raw);

    const result = await service.sendMessage(makeActor(), 'chan-1', {
      body: '  Bonjour  ',
    });

    expect(moderation.assertRateLimit).toHaveBeenCalled();
    expect(prisma.chatMessage.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          channelId: 'chan-1',
          authorId: 'user-1',
          body: 'Bonjour',
          type: 'TEXT',
        }),
      }),
    );
    expect(prisma.chatChannel.update).toHaveBeenCalledWith({
      where: { id: 'chan-1' },
      data: expect.objectContaining({
        messageCount: { increment: 1 },
        lastMessageAt: raw.createdAt,
      }),
    });
    expect(result.body).toBe('Bonjour');
    expect(result.duplicate).toBeUndefined();
  });

  it('est idempotent sur clientMessageId', async () => {
    const existing = makeRawMessage({ clientMessageId: 'client-1' });
    prisma.chatMessage.findUnique.mockResolvedValue(existing);

    const result = await service.sendMessage(makeActor(), 'chan-1', {
      clientMessageId: 'client-1',
      body: 'Bonjour',
    });

    expect(result.duplicate).toBe(true);
    expect(prisma.chatMessage.create).not.toHaveBeenCalled();
  });

  it('refuse un message vide sans pièce jointe', async () => {
    await expect(
      service.sendMessage(makeActor(), 'chan-1', { body: '   ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuse un salon verrouillé', async () => {
    channels.getChannelRaw.mockResolvedValue({
      id: 'chan-1',
      type: 'ZONE',
      status: 'LOCKED',
    });
    await expect(
      service.sendMessage(makeActor(), 'chan-1', { body: 'Bonjour' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('exclut les auteurs bloqués et masque les messages signalés', async () => {
    channels.getBlockedIds.mockResolvedValue(['blocked-1']);
    const raw = makeRawMessage({
      authorId: 'user-2',
      author: {
        ...makeRawMessage().author,
        id: 'user-2',
        pseudo: 'Boris',
      },
    });
    prisma.chatMessage.findMany.mockResolvedValue([raw]);
    prisma.chatReport.findMany.mockResolvedValue([{ messageId: 'msg-1' }]);

    const result = await service.getMessages(makeActor(), 'chan-1');

    expect(prisma.chatMessage.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          authorId: { notIn: ['blocked-1'] },
        }),
      }),
    );
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0].masked).toBe(true);
    expect(result.messages[0].body).toBeNull();
    expect(result.hasMore).toBe(false);
  });

  it('interdit la modification après cinq minutes', async () => {
    prisma.chatMessage.findUnique.mockResolvedValue({
      id: 'msg-1',
      channelId: 'chan-1',
      authorId: 'user-1',
      type: 'TEXT',
      status: 'VISIBLE',
      createdAt: new Date(Date.now() - 6 * 60 * 1000),
    });

    await expect(
      service.editMessage(makeActor(), 'msg-1', { body: 'Modifié' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(moderation.assertContentAllowed).not.toHaveBeenCalled();
  });

  it('modifie un message dans la fenêtre autorisée', async () => {
    prisma.chatMessage.findUnique.mockResolvedValue({
      id: 'msg-1',
      channelId: 'chan-1',
      authorId: 'user-1',
      type: 'TEXT',
      status: 'VISIBLE',
      createdAt: new Date(),
    });
    prisma.chatMessage.update.mockResolvedValue(
      makeRawMessage({ body: 'Modifié', editedAt: new Date() }),
    );

    const result = await service.editMessage(makeActor(), 'msg-1', {
      body: ' Modifié ',
    });

    expect(prisma.chatMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ body: 'Modifié' }),
      }),
    );
    expect(result.body).toBe('Modifié');
    expect(result.editedAt).not.toBeNull();
  });

  it('refuse de signaler son propre message', async () => {
    prisma.chatMessage.findUnique.mockResolvedValue({
      id: 'msg-1',
      channelId: 'chan-1',
      authorId: 'user-1',
      status: 'VISIBLE',
      author: { id: 'user-1', pseudo: 'Awa' },
      channel: { id: 'chan-1', title: 'Akwa', type: 'ZONE' },
    });

    await expect(
      service.reportMessage(makeActor(), 'msg-1', { reason: 'spam' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.chatReport.create).not.toHaveBeenCalled();
  });

  it('bascule une réaction et retourne le compteur', async () => {
    prisma.chatMessage.findUnique.mockResolvedValue({
      id: 'msg-1',
      channelId: 'chan-1',
      status: 'VISIBLE',
      authorId: 'user-2',
    });
    prisma.chatReaction.findUnique.mockResolvedValue(null);
    prisma.chatReaction.create.mockResolvedValue({ id: 'react-1' });
    prisma.chatReaction.count.mockResolvedValue(1);

    const result = await service.toggleReaction(makeActor(), 'msg-1', '👍');

    expect(prisma.chatReaction.create).toHaveBeenCalledWith({
      data: { messageId: 'msg-1', userId: 'user-1', emoji: '👍' },
    });
    expect(result).toEqual(
      expect.objectContaining({
        messageId: 'msg-1',
        emoji: '👍',
        added: true,
        toggled: true,
        count: 1,
      }),
    );
    expect(reputation.awardUsefulReaction).toHaveBeenCalledWith({
      messageId: 'msg-1',
      authorId: 'user-2',
      actorId: 'user-1',
    });
  });

  it('n’attribue une réputation que pour une réaction utile ajoutée', async () => {
    prisma.chatMessage.findUnique.mockResolvedValue({
      id: 'msg-1',
      channelId: 'chan-1',
      status: 'VISIBLE',
      authorId: 'user-2',
    });
    prisma.chatReaction.findUnique.mockResolvedValue(null);
    prisma.chatReaction.create.mockResolvedValue({ id: 'react-1' });
    prisma.chatReaction.count.mockResolvedValue(1);

    await service.addReaction(makeActor(), 'msg-1', '🙏');
    expect(reputation.awardUsefulReaction).not.toHaveBeenCalled();

    await service.addReaction(makeActor(), 'msg-1', '👍');
    expect(reputation.awardUsefulReaction).toHaveBeenCalledTimes(1);
    expect(reputation.awardUsefulReaction).toHaveBeenCalledWith({
      messageId: 'msg-1',
      authorId: 'user-2',
      actorId: 'user-1',
    });
  });

  it('refuse une réaction non autorisée', async () => {
    await expect(
      service.toggleReaction(makeActor(), 'msg-1', '🔥'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('génère un presign limité au dossier de l’utilisateur', async () => {
    prisma.chatMessage.count.mockResolvedValue(0);

    const result = await service.presignAttachment(makeActor(), {
      mimeType: 'image/jpeg',
      size: 1024,
      fileName: 'photo.jpg',
    });

    expect(moderation.assertCharterAccepted).toHaveBeenCalledWith('user-1');
    expect(storage.createPresignedUpload).toHaveBeenCalledWith(
      expect.stringMatching(/^chat\/user-1\/[0-9a-f-]+\.jpg$/),
      'image/jpeg',
      300,
    );
    expect(result.objectKey).toMatch(/^chat\/user-1\//);
    expect(result.attachmentUrl).toContain('https://cdn.test/chat/user-1/');
    expect(result.uploadUrl).toBe('https://s3.test/presigned');
    expect(result.maxBytes).toBeGreaterThan(0);
  });

  it('limite les images à cinq par jour', async () => {
    prisma.chatMessage.count.mockResolvedValue(5);

    await expect(
      service.presignAttachment(makeActor(), {
        mimeType: 'image/png',
        size: 1024,
        fileName: 'photo.png',
      } as any),
    ).rejects.toBeInstanceOf(HttpException);
  });

  it('signale un motif grave en priorité haute', async () => {
    prisma.chatMessage.findUnique.mockResolvedValue({
      id: 'msg-1',
      channelId: 'chan-1',
      authorId: 'user-2',
      status: 'VISIBLE',
      author: { id: 'user-2', pseudo: 'Boris' },
      channel: { id: 'chan-1', title: 'Douala — Akwa', type: 'ZONE' },
    });
    prisma.chatReport.findFirst.mockResolvedValue(null);
    prisma.chatReport.create.mockResolvedValue({
      id: 'report-1',
      channelId: 'chan-1',
      messageId: 'msg-1',
      reason: 'haine',
      details: null,
      status: 'PENDING',
      createdAt: new Date('2026-01-01T00:00:00Z'),
    });

    const result = await service.reportMessage(makeActor(), 'msg-1', {
      reason: 'haine',
    });

    expect(result.priority).toBe('haute');
    expect(moderation.notifyModerators).toHaveBeenCalledWith(
      'Signalement urgent Communauté',
      expect.stringContaining('haine'),
      expect.objectContaining({ priority: 'haute' }),
      'user-1',
    );
  });

  it('réserve le suivi d’un signalement à son auteur ou à la modération', async () => {
    prisma.chatReport.findUnique.mockResolvedValue({
      id: 'report-1',
      reporterId: 'other-user',
      channelId: 'chan-1',
      messageId: 'msg-1',
      reason: 'spam',
      details: null,
      status: 'PENDING',
      message: { id: 'msg-1', status: 'VISIBLE' },
      reviewedAt: null,
      createdAt: new Date('2026-01-01T00:00:00Z'),
    });

    await expect(
      service.getReportStatus(makeActor(), 'report-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    prisma.chatReport.findUnique.mockResolvedValue({
      id: 'report-1',
      reporterId: 'user-1',
      channelId: 'chan-1',
      messageId: 'msg-1',
      reason: 'spam',
      details: null,
      status: 'RESOLVED',
      message: { id: 'msg-1', status: 'HIDDEN' },
      reviewedAt: new Date('2026-01-01T01:00:00Z'),
      createdAt: new Date('2026-01-01T00:00:00Z'),
    });
    const status = await service.getReportStatus(makeActor(), 'report-1');
    expect(status.status).toBe('RESOLVED');
    expect(status.messageStatus).toBe('HIDDEN');
  });

  it('bloque l’envoi pendant le guidage actif sans mode passager', async () => {
    digest.getPreferencesForUsers.mockResolvedValueOnce(
      new Map([
        [
          'user-1',
          {
            notificationsCommunaute: true,
            silenceDebut: null,
            silenceFin: null,
            modeConduiteActif: true,
            modePassagerActif: false,
          },
        ],
      ]),
    );

    await expect(
      service.sendMessage(makeActor(), 'chan-1', { body: 'Bonjour' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.chatMessage.create).not.toHaveBeenCalled();
  });

  it('regroupe les messages de zone en digest au lieu d’une notification par message', async () => {
    prisma.chatMessage.create.mockResolvedValue(makeRawMessage());
    prisma.chatMember.findMany.mockResolvedValue([
      { userId: 'user-2', mutedUntil: null },
    ]);

    await service.sendMessage(makeActor(), 'chan-1', { body: 'Bonjour' });

    expect(digest.incrementDigest).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-2',
        channelId: 'chan-1',
        kind: 'ZONE',
      }),
    );
    expect(moderation.notifyUser).not.toHaveBeenCalled();
  });

  it('envoie immédiatement une réponse explicite en salon de zone', async () => {
    prisma.chatMessage.findUnique.mockResolvedValueOnce({
      id: 'msg-0',
      channelId: 'chan-1',
      status: 'VISIBLE',
      createdAt: new Date(),
    });
    prisma.chatMessage.create.mockResolvedValue(
      makeRawMessage({
        replyTo: { author: { id: 'user-2', pseudo: 'Bob' } },
      }),
    );

    await service.sendMessage(makeActor(), 'chan-1', {
      body: 'Réponse',
      replyToId: 'msg-0',
    });

    expect(digest.incrementDigest).not.toHaveBeenCalled();
    expect(moderation.notifyUser).toHaveBeenCalledWith(
      'user-2',
      'Nouvelle réponse dans Akwa — Douala',
      expect.stringContaining('Awa a répondu à votre message'),
      expect.objectContaining({ type: 'chat_message', channelId: 'chan-1' }),
    );
  });
});
