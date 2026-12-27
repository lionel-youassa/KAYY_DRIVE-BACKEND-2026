-- CreateTable
CREATE TABLE "RecompenseUtilisateur" (
    "id" TEXT NOT NULL,
    "utilisateurId" TEXT NOT NULL,
    "recompenseId" TEXT NOT NULL,
    "codePromo" TEXT NOT NULL,
    "estUtilise" BOOLEAN NOT NULL DEFAULT false,
    "dateObtention" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dateExpiration" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecompenseUtilisateur_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RecompenseUtilisateur_codePromo_key" ON "RecompenseUtilisateur"("codePromo");

-- CreateIndex
CREATE UNIQUE INDEX "RecompenseUtilisateur_utilisateurId_recompenseId_key" ON "RecompenseUtilisateur"("utilisateurId", "recompenseId");

-- CreateIndex
CREATE INDEX "RecompenseUtilisateur_utilisateurId_idx" ON "RecompenseUtilisateur"("utilisateurId");

-- CreateIndex
CREATE INDEX "RecompenseUtilisateur_recompenseId_idx" ON "RecompenseUtilisateur"("recompenseId");

-- AddForeignKey
ALTER TABLE "RecompenseUtilisateur" ADD CONSTRAINT "RecompenseUtilisateur_utilisateurId_fkey" FOREIGN KEY ("utilisateurId") REFERENCES "Utilisateur"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecompenseUtilisateur" ADD CONSTRAINT "RecompenseUtilisateur_recompenseId_fkey" FOREIGN KEY ("recompenseId") REFERENCES "Recompense"("id") ON DELETE CASCADE ON UPDATE CASCADE;
