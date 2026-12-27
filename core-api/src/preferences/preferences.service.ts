import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ChatDigestService } from '../chat/chat-digest.service';

export interface PreferencesUtilisateur {
  eviterPeages: boolean;
  prioriserRoutesSecu: boolean;
  eviterZonesInondables: boolean;
  modeHorsLigneActif: boolean;
  notificationsCommunaute: boolean;
  silenceDebut: string | null;
  silenceFin: string | null;
  modeConduiteActif: boolean;
  modePassagerActif: boolean;
  masquerReputation: boolean;
}

const PREFERENCES_PAR_DEFAUT: PreferencesUtilisateur = {
  eviterPeages: false,
  prioriserRoutesSecu: true,
  eviterZonesInondables: true,
  modeHorsLigneActif: false,
  notificationsCommunaute: true,
  silenceDebut: null,
  silenceFin: null,
  modeConduiteActif: false,
  modePassagerActif: false,
  masquerReputation: false,
};

const QUIET_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function normalizeQuietTime(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

@Injectable()
export class PreferencesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly chatDigest: ChatDigestService,
  ) {}

  private toPreferences(preferences: {
    eviterPeages: boolean;
    prioriserRoutesSecu: boolean;
    eviterZonesInondables: boolean;
    modeHorsLigneActif: boolean;
    notificationsCommunaute: boolean;
    silenceDebut: string | null;
    silenceFin: string | null;
    modeConduiteActif: boolean;
    modePassagerActif: boolean;
    masquerReputation: boolean;
  }): PreferencesUtilisateur {
    return {
      eviterPeages: preferences.eviterPeages,
      prioriserRoutesSecu: preferences.prioriserRoutesSecu,
      eviterZonesInondables: preferences.eviterZonesInondables,
      modeHorsLigneActif: preferences.modeHorsLigneActif,
      notificationsCommunaute: preferences.notificationsCommunaute,
      silenceDebut: preferences.silenceDebut,
      silenceFin: preferences.silenceFin,
      modeConduiteActif: preferences.modeConduiteActif,
      modePassagerActif: preferences.modePassagerActif,
      masquerReputation: preferences.masquerReputation,
    };
  }

  async getPreferences(uid: string): Promise<PreferencesUtilisateur> {
    const preferences = await this.prisma.preferencesUtilisateur.findUnique({
      where: { utilisateurId: uid },
    });

    if (!preferences) {
      return { ...PREFERENCES_PAR_DEFAUT };
    }

    return this.toPreferences(preferences);
  }

  async updatePreferences(
    uid: string,
    updates: Partial<PreferencesUtilisateur>,
  ): Promise<PreferencesUtilisateur> {
    const current = await this.getPreferences(uid);
    const merged: PreferencesUtilisateur = {
      ...current,
      ...updates,
      silenceDebut:
        updates.silenceDebut !== undefined
          ? normalizeQuietTime(updates.silenceDebut)
          : current.silenceDebut,
      silenceFin:
        updates.silenceFin !== undefined
          ? normalizeQuietTime(updates.silenceFin)
          : current.silenceFin,
    };

    const hasStart = merged.silenceDebut !== null;
    const hasEnd = merged.silenceFin !== null;
    if (hasStart !== hasEnd) {
      throw new BadRequestException(
        'Les heures de début et de fin de la plage de silence doivent être fournies ensemble.',
      );
    }
    if (hasStart && !QUIET_TIME_PATTERN.test(merged.silenceDebut ?? '')) {
      throw new BadRequestException(
        'L’heure de début de silence doit être au format HH:mm.',
      );
    }
    if (hasEnd && !QUIET_TIME_PATTERN.test(merged.silenceFin ?? '')) {
      throw new BadRequestException(
        'L’heure de fin de silence doit être au format HH:mm.',
      );
    }
    if (hasStart && hasEnd && merged.silenceDebut === merged.silenceFin) {
      throw new BadRequestException(
        'La plage de silence doit couvrir une durée non nulle.',
      );
    }

    const wasDriving = current.modeConduiteActif && !current.modePassagerActif;
    const nowDriving = merged.modeConduiteActif && !merged.modePassagerActif;

    const preferences = await this.prisma.preferencesUtilisateur.upsert({
      where: { utilisateurId: uid },
      update: {
        eviterPeages: merged.eviterPeages,
        prioriserRoutesSecu: merged.prioriserRoutesSecu,
        eviterZonesInondables: merged.eviterZonesInondables,
        modeHorsLigneActif: merged.modeHorsLigneActif,
        notificationsCommunaute: merged.notificationsCommunaute,
        silenceDebut: merged.silenceDebut,
        silenceFin: merged.silenceFin,
        modeConduiteActif: merged.modeConduiteActif,
        modePassagerActif: merged.modePassagerActif,
        masquerReputation: merged.masquerReputation,
      },
      create: {
        utilisateurId: uid,
        ...merged,
      },
    });

    if (wasDriving && !nowDriving) {
      await this.chatDigest.flushDrivingDigestsForUser(uid).catch(() => 0);
    }

    return this.toPreferences(preferences);
  }
}
