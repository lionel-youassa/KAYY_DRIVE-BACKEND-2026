import { computeBadges, serializeMessage } from './chat.mappers';

function makeMessage(overrides: Record<string, any> = {}) {
  const createdAt = new Date();
  return {
    id: 'msg-1',
    channelId: 'chan-1',
    authorId: 'user-1',
    clientMessageId: null,
    type: 'TEXT',
    body: 'Bonjour la communauté',
    replyToId: null,
    status: 'VISIBLE',
    metadata: null,
    createdAt,
    editedAt: null,
    deletedAt: null,
    author: {
      id: 'user-1',
      pseudo: 'Awa',
      photoUrl: null,
      role: 'user',
      scoreReputation: 25,
      confirmationsIncident: 0,
      estAmbassadeurLocal: false,
      dateCreation: new Date('2025-01-01T00:00:00Z'),
      preferences: { masquerReputation: false },
    },
    attachments: [
      {
        id: 'att-1',
        type: 'IMAGE',
        url: 'https://cdn.example.test/photo.jpg',
        mimeType: 'image/jpeg',
        width: 800,
        height: 600,
        size: 12345,
      },
    ],
    reactions: [
      { userId: 'user-1', emoji: '👍' },
      { userId: 'user-2', emoji: '👍' },
      { userId: 'user-2', emoji: '🙏' },
    ],
    replyTo: null,
    ...overrides,
  } as any;
}

describe('Chat mappers', () => {
  it('agrège les réactions et calcule les badges auteur', () => {
    const dto = serializeMessage(makeMessage(), 'user-1');

    expect(dto.isMine).toBe(true);
    expect(dto.reactions).toEqual([
      { emoji: '👍', count: 2, reactedByMe: true },
      { emoji: '🙏', count: 1, reactedByMe: false },
    ]);
    expect(dto.author.badges).toEqual(['contributeur']);
    expect(dto.author.reputation).toBe(25);
    expect(dto.canEdit).toBe(true);
    expect(dto.canDelete).toBe(true);
    expect(dto.body).toBe('Bonjour la communauté');
    expect(dto.attachments).toHaveLength(1);
  });

  it('masque le contenu d’un message caché ou signalé', () => {
    const hidden = serializeMessage(
      makeMessage({ status: 'HIDDEN' }),
      'user-2',
    );
    expect(hidden.body).toBeNull();
    expect(hidden.attachments).toEqual([]);
    expect(hidden.masked).toBe(false);

    const reported = serializeMessage(
      makeMessage(),
      'user-2',
      new Set(['msg-1']),
    );
    expect(reported.body).toBeNull();
    expect(reported.attachments).toEqual([]);
    expect(reported.masked).toBe(true);
  });

  it('désactive la modification après cinq minutes', () => {
    const old = new Date(Date.now() - 6 * 60 * 1000);
    const dto = serializeMessage(makeMessage({ createdAt: old }), 'user-1');
    expect(dto.canEdit).toBe(false);
    expect(dto.canDelete).toBe(true);
  });

  it('attribue les badges prévus par la spécification sans badge pilier', () => {
    expect(
      computeBadges({
        role: 'moderator',
        scoreReputation: 150,
        confirmationsIncident: 3,
        estAmbassadeurLocal: true,
        dateCreation: new Date('2020-01-01T00:00:00Z'),
      }),
    ).toEqual([
      'moderateur',
      'contributeur',
      'verificateur',
      'ambassadeur_local',
    ]);

    expect(
      computeBadges({
        role: 'user',
        scoreReputation: 0,
        confirmationsIncident: 2,
        estAmbassadeurLocal: false,
        dateCreation: new Date(),
      }),
    ).toEqual(['nouveau']);
  });

  it('masque la réputation des autres mais pas celle de son propriétaire', () => {
    const hiddenAuthor = {
      id: 'user-2',
      pseudo: 'Boris',
      photoUrl: null,
      role: 'user',
      scoreReputation: 30,
      confirmationsIncident: 0,
      estAmbassadeurLocal: false,
      dateCreation: new Date('2025-01-01T00:00:00Z'),
      preferences: { masquerReputation: true },
    };
    const message = makeMessage({ authorId: 'user-2', author: hiddenAuthor });

    expect(serializeMessage(message, 'user-1').author.reputation).toBeNull();
    expect(serializeMessage(message, 'user-2').author.reputation).toBe(30);
  });
});
