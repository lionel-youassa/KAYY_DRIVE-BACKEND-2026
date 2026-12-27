-- AlterTable
ALTER TABLE "Utilisateur" ADD COLUMN "confirmationsIncident" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "estAmbassadeurLocal" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PreferencesUtilisateur" ADD COLUMN "masquerReputation" BOOLEAN NOT NULL DEFAULT false;

-- Backfill existing incident confirmations
UPDATE "Utilisateur" u
SET "confirmationsIncident" = COALESCE((
    SELECT COUNT(*)
    FROM "Incident" i, unnest(i."confirmePar") AS confirmed_by
    WHERE confirmed_by = u.id
), 0);

-- CreateTable
CREATE TABLE "ChatReputationEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "actorId" TEXT,
    "kind" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "points" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatReputationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ChatReputationEvent_kind_sourceId_key" ON "ChatReputationEvent"("kind", "sourceId");

-- CreateIndex
CREATE INDEX "ChatReputationEvent_userId_createdAt_idx" ON "ChatReputationEvent"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ChatReputationEvent_actorId_kind_createdAt_idx" ON "ChatReputationEvent"("actorId", "kind", "createdAt");
