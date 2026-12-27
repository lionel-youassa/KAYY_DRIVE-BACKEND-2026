-- AlterTable
ALTER TABLE "PreferencesUtilisateur"
ADD COLUMN "notificationsCommunaute" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "silenceDebut" TEXT,
ADD COLUMN "silenceFin" TEXT,
ADD COLUMN "modeConduiteActif" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "modePassagerActif" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "ChatChannel"
ADD COLUMN "archivedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ChatNotificationDigest" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'ZONE',
    "unreadCount" INTEGER NOT NULL DEFAULT 1,
    "latestMessageId" TEXT,
    "latestAuthorPseudo" TEXT,
    "latestExcerpt" TEXT,
    "firstMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatNotificationDigest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatAppeal" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "actionId" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "decisionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatAppeal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ChatNotificationDigest_userId_channelId_kind_key" ON "ChatNotificationDigest"("userId", "channelId", "kind");
CREATE INDEX "ChatNotificationDigest_kind_lastMessageAt_idx" ON "ChatNotificationDigest"("kind", "lastMessageAt");
CREATE INDEX "ChatNotificationDigest_userId_idx" ON "ChatNotificationDigest"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatAppeal_actionId_key" ON "ChatAppeal"("actionId");
CREATE INDEX "ChatAppeal_status_createdAt_idx" ON "ChatAppeal"("status", "createdAt");
CREATE INDEX "ChatAppeal_userId_idx" ON "ChatAppeal"("userId");
