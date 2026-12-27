import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';

export interface SecousseData {
  id_utilisateur: string;
  latitude: number;
  longitude: number;
  intensite: number;
  timestamp: string;
}

export type SafeDriveLevel =
  'excellent' | 'bon' | 'moyen' | 'mauvais' | 'inconnu';

export interface SafeDriveScore {
  score: number | null;
  niveau: SafeDriveLevel;
  nombreSecousses: number;
  intensiteMoyenne: number;
  periodeJours: number;
  recommandation: string;
}

export const SAFE_DRIVE_QUEUE = 'safe-drive-secousses';

const SEUIL_SECOUSSE = 15;
const PENALITE_PAR_SECOUSSE = 5;
const PENALITE_PAR_INTENSITE = 2;

@Injectable()
export class SafeDriveService {
  constructor(
    @InjectQueue(SAFE_DRIVE_QUEUE) private readonly queue: Queue<SecousseData>,
    private readonly prisma: PrismaService,
  ) {}

  // Ajoute une lecture accéléromètre à la queue. Le traitement réel se fait
  // dans SafeDriveProcessor (voir safe-drive.processor.ts), de façon
  // asynchrone, pour ne jamais ralentir la réponse HTTP.
  async ajouterSecousse(data: SecousseData): Promise<void> {
    await this.queue.add('nouvelle-secousse', data, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    });
  }

  async getScore(
    id_utilisateur: string,
    periodeJours = 7,
  ): Promise<SafeDriveScore> {
    const jours = Number.isFinite(periodeJours)
      ? Math.min(30, Math.max(1, Math.trunc(periodeJours)))
      : 7;
    const depuis = new Date(Date.now() - jours * 24 * 60 * 60 * 1000);

    const secousses = await this.prisma.secousseData.findMany({
      where: {
        id_utilisateur,
        timestamp: { gte: depuis },
      },
      select: { intensite: true },
    });

    if (secousses.length === 0) {
      return {
        score: null,
        niveau: 'inconnu',
        nombreSecousses: 0,
        intensiteMoyenne: 0,
        periodeJours: jours,
        recommandation:
          'Pas encore assez de trajets analysés. Continuez à rouler avec KayyDrive pour obtenir un score.',
      };
    }

    const nombreSecousses = secousses.length;
    const intensiteMoyenne =
      secousses.reduce((total, secousse) => total + secousse.intensite, 0) /
      nombreSecousses;
    const excesMoyen =
      secousses.reduce(
        (total, secousse) =>
          total + Math.max(0, secousse.intensite - SEUIL_SECOUSSE),
        0,
      ) / nombreSecousses;
    const penalite = Math.min(
      100,
      nombreSecousses * PENALITE_PAR_SECOUSSE +
        excesMoyen * PENALITE_PAR_INTENSITE,
    );
    const score = Math.max(0, Math.round(100 - penalite));
    const niveau = this.niveauPourScore(score);

    return {
      score,
      niveau,
      nombreSecousses,
      intensiteMoyenne: this.arrondir(intensiteMoyenne),
      periodeJours: jours,
      recommandation: this.recommandationPourNiveau(niveau),
    };
  }

  private niveauPourScore(score: number): SafeDriveLevel {
    if (score >= 80) return 'excellent';
    if (score >= 60) return 'bon';
    if (score >= 40) return 'moyen';
    return 'mauvais';
  }

  private recommandationPourNiveau(niveau: SafeDriveLevel): string {
    switch (niveau) {
      case 'excellent':
        return 'Conduite souple : continuez ainsi.';
      case 'bon':
        return 'Quelques secousses détectées : gardez une conduite régulière.';
      case 'moyen':
        return 'Trop de secousses : ralentissez sur les zones dégradées.';
      case 'mauvais':
        return 'Conduite à risque : réduisez la vitesse et évitez les nids-de-poule.';
      default:
        return 'Pas encore assez de données pour calculer un score.';
    }
  }

  private arrondir(value: number): number {
    return Math.round(value * 100) / 100;
  }
}
