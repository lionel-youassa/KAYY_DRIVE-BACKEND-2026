import { Prisma } from '@prisma/client';
import {
  CHAT_EDIT_WINDOW_MINUTES,
  CHAT_VERIFIER_CONFIRMATIONS_THRESHOLD,
} from './chat.constants';

export const chatMessageInclude = {
  author: {
    select: {
      id: true,
      pseudo: true,
      photoUrl: true,
      role: true,
      scoreReputation: true,
      confirmationsIncident: true,
      estAmbassadeurLocal: true,
      dateCreation: true,
      preferences: { select: { masquerReputation: true } },
    },
  },
  attachments: true,
  reactions: {
    select: { userId: true, emoji: true },
  },
  replyTo: {
    select: {
      id: true,
      body: true,
      type: true,
      status: true,
      author: {
        select: {
          id: true,
          pseudo: true,
        },
      },
    },
  },
} satisfies Prisma.ChatMessageInclude;

export type ChatMessageWithRelations = Prisma.ChatMessageGetPayload<{
  include: typeof chatMessageInclude;
}>;

export interface ChatAuthorDto {
  id: string;
  pseudo: string;
  photoUrl: string | null;
  role: string;
  badges: string[];
  reputation: number | null;
}

export interface ChatReactionSummaryDto {
  emoji: string;
  count: number;
  reactedByMe: boolean;
}

export interface ChatMessageDto {
  id: string;
  channelId: string;
  clientMessageId: string | null;
  type: string;
  body: string | null;
  status: string;
  metadata: unknown;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
  author: ChatAuthorDto;
  replyTo: {
    id: string;
    body: string | null;
    type: string;
    author: { id: string; pseudo: string };
  } | null;
  attachments: Array<{
    id: string;
    type: string;
    url: string;
    mimeType: string | null;
    width: number | null;
    height: number | null;
    size: number | null;
  }>;
  reactions: ChatReactionSummaryDto[];
  isMine: boolean;
  masked: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

export function computeBadges(author: {
  role?: string | null;
  scoreReputation?: number | null;
  confirmationsIncident?: number | null;
  estAmbassadeurLocal?: boolean | null;
  dateCreation?: Date | string | null;
}): string[] {
  const badges: string[] = [];
  if (author.role === 'admin' || author.role === 'moderator') {
    badges.push('moderateur');
  }
  if (
    typeof author.scoreReputation === 'number' &&
    author.scoreReputation >= 20
  ) {
    badges.push('contributeur');
  }
  if (
    typeof author.confirmationsIncident === 'number' &&
    author.confirmationsIncident >= CHAT_VERIFIER_CONFIRMATIONS_THRESHOLD
  ) {
    badges.push('verificateur');
  }
  if (author.estAmbassadeurLocal) {
    badges.push('ambassadeur_local');
  }
  if (author.dateCreation) {
    const ageMs = Date.now() - new Date(author.dateCreation).getTime();
    if (ageMs >= 0 && ageMs < 7 * 24 * 60 * 60 * 1000) {
      badges.push('nouveau');
    }
  }
  return badges;
}

function visibleReputation(
  author: {
    id: string;
    scoreReputation?: number | null;
    preferences?: { masquerReputation: boolean } | null;
  },
  actorId: string,
): number | null {
  if (author.preferences?.masquerReputation && author.id !== actorId) {
    return null;
  }
  return author.scoreReputation ?? 0;
}

export function serializeAuthor(
  author: {
    id: string;
    pseudo: string;
    photoUrl?: string | null;
    role?: string | null;
    scoreReputation?: number | null;
    confirmationsIncident?: number | null;
    estAmbassadeurLocal?: boolean | null;
    dateCreation?: Date | string | null;
    preferences?: { masquerReputation: boolean } | null;
  },
  actorId: string,
): ChatAuthorDto {
  return {
    id: author.id,
    pseudo: author.pseudo,
    photoUrl: author.photoUrl ?? null,
    role: author.role ?? 'user',
    badges: computeBadges(author),
    reputation: visibleReputation(author, actorId),
  };
}

export function serializeMessage(
  message: ChatMessageWithRelations,
  actorId: string,
  maskedIds?: Set<string>,
): ChatMessageDto {
  const maskedByReport = maskedIds?.has(message.id) ?? false;
  const hidden = message.status === 'HIDDEN';
  const masked = maskedByReport || hidden;

  const createdAt = new Date(message.createdAt);
  const isMine = message.authorId === actorId;
  const withinEditWindow =
    Date.now() - createdAt.getTime() <= CHAT_EDIT_WINDOW_MINUTES * 60 * 1000;
  const canEdit =
    isMine &&
    message.status === 'VISIBLE' &&
    message.type !== 'SYSTEM' &&
    withinEditWindow;
  const canDelete =
    isMine && message.status === 'VISIBLE' && message.type !== 'SYSTEM';

  const reactionMap = new Map<string, ChatReactionSummaryDto>();
  for (const reaction of message.reactions || []) {
    const existing = reactionMap.get(reaction.emoji) || {
      emoji: reaction.emoji,
      count: 0,
      reactedByMe: false,
    };
    existing.count += 1;
    if (reaction.userId === actorId) {
      existing.reactedByMe = true;
    }
    reactionMap.set(reaction.emoji, existing);
  }

  const replyToRaw = message.replyTo;
  const replyHidden =
    replyToRaw?.status === 'HIDDEN' || replyToRaw?.status === 'DELETED';

  return {
    id: message.id,
    channelId: message.channelId,
    clientMessageId: message.clientMessageId ?? null,
    type: message.type,
    body: masked ? null : message.body,
    status: message.status,
    metadata: message.metadata ?? null,
    createdAt: createdAt.toISOString(),
    editedAt: message.editedAt ? message.editedAt.toISOString() : null,
    deletedAt: message.deletedAt ? message.deletedAt.toISOString() : null,
    author: serializeAuthor(message.author, actorId),
    replyTo: replyToRaw
      ? {
          id: replyToRaw.id,
          body: replyHidden ? null : replyToRaw.body,
          type: replyToRaw.type,
          author: {
            id: replyToRaw.author.id,
            pseudo: replyToRaw.author.pseudo,
          },
        }
      : null,
    attachments: masked
      ? []
      : (message.attachments || []).map((attachment) => ({
          id: attachment.id,
          type: attachment.type,
          url: attachment.url,
          mimeType: attachment.mimeType ?? null,
          width: attachment.width ?? null,
          height: attachment.height ?? null,
          size: attachment.size ?? null,
        })),
    reactions: Array.from(reactionMap.values()),
    isMine,
    masked: maskedByReport,
    canEdit,
    canDelete,
  };
}
