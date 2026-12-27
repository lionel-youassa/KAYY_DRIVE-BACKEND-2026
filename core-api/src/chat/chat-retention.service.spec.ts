import { ChatRetentionService } from './chat-retention.service';

function makePrisma() {
  return {
    chatNotificationDigest: {
      deleteMany: jest.fn().mockResolvedValue({ count: 2 }),
    },
    chatMessage: {
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      count: jest.fn().mockResolvedValue(0),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    chatChannel: {
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({}),
    },
    chatReport: {
      deleteMany: jest.fn().mockResolvedValue({ count: 4 }),
    },
    chatModerationAction: {
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
}

function makeStorage() {
  return {
    isManagedUrl: jest.fn().mockReturnValue(true),
    deleteFile: jest.fn().mockResolvedValue(undefined),
  };
}

function makeDigest() {
  return {
    purgeOldDigests: jest.fn().mockResolvedValue(2),
  };
}

describe('ChatRetentionService', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let storage: ReturnType<typeof makeStorage>;
  let digest: ReturnType<typeof makeDigest>;
  let service: ChatRetentionService;

  beforeEach(() => {
    prisma = makePrisma();
    storage = makeStorage();
    digest = makeDigest();
    service = new ChatRetentionService(
      prisma as any,
      storage as any,
      digest as any,
    );
  });

  it('purge les messages de zone expirés et leurs pièces jointes', async () => {
    prisma.chatMessage.findMany
      .mockResolvedValueOnce([
        {
          id: 'msg-old',
          channelId: 'zone-1',
          attachments: [{ url: 'https://cdn.test/chat/u/old.jpg' }],
        },
      ])
      .mockResolvedValue([]);

    const result = await service.runRetention(new Date('2026-12-25T00:00:00Z'));

    expect(result.zoneMessagesDeleted).toBe(1);
    expect(prisma.chatMessage.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['msg-old'] } },
    });
    expect(storage.deleteFile).toHaveBeenCalledWith(
      'https://cdn.test/chat/u/old.jpg',
    );
    expect(prisma.chatChannel.update).toHaveBeenCalledWith({
      where: { id: 'zone-1' },
      data: { messageCount: 0, lastMessageAt: null },
    });
    expect(result.reportsDeleted).toBe(4);
    expect(result.actionsDeleted).toBe(1);
  });

  it('purge les demandes d’entraide expirées et les archive', async () => {
    prisma.chatChannel.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'help-1' }]);
    prisma.chatMessage.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'help-msg-1',
          channelId: 'help-1',
          attachments: [],
        },
      ])
      .mockResolvedValue([]);

    const result = await service.runRetention(new Date('2026-12-25T00:00:00Z'));

    expect(result.helpRequestsPurged).toBe(1);
    expect(result.helpMessagesDeleted).toBe(1);
    expect(prisma.chatChannel.update).toHaveBeenCalledWith({
      where: { id: 'help-1' },
      data: {
        status: 'ARCHIVED',
        archivedAt: new Date('2026-12-25T00:00:00Z'),
        messageCount: 0,
        lastMessageAt: null,
      },
    });
  });
});
