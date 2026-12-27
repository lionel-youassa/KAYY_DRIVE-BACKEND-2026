import {
  Injectable,
  HttpException,
  HttpStatus,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';

@Injectable()
export class RewardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  // 1. Créer une récompense dans PostgreSQL
  async createReward(data: any) {
    try {
      // Extraire uniquement les champs valides du modèle Prisma Recompense
      const now = new Date();
      const defaultEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000); // +30 jours

      const parsedDateDebut =
        data.dateDebut && data.dateDebut !== ''
          ? new Date(data.dateDebut)
          : now;
      const parsedDateFin =
        data.dateFin && data.dateFin !== ''
          ? new Date(data.dateFin)
          : defaultEnd;

      const formattedData = {
        titre: data.titre || 'Sans titre',
        description: data.description || null,
        points: data.points ? parseInt(data.points, 10) : 0,
        participationMin: data.participationMin
          ? parseInt(data.participationMin, 10)
          : 0,
        type: data.type || 'discount',
        dateDebut: isNaN(parsedDateDebut.getTime()) ? now : parsedDateDebut,
        dateFin: isNaN(parsedDateFin.getTime()) ? defaultEnd : parsedDateFin,
        actif: true,
        imageUrl: data.imageUrl || null,
      };

      const reward = await this.prisma.recompense.create({
        data: formattedData,
      });

      // Notifier en temps réel tous les clients connectés via WS
      this.notificationsService.notifyAll('reward:published', reward);

      // Créer une notification persistante dans la DB pour tous les utilisateurs
      this.prisma.utilisateur
        .findMany({ select: { id: true } })
        .then((users) => {
          for (const u of users) {
            this.notificationsService
              .envoyerNotification({
                id_utilisateur: u.id,
                type: 'recompense',
                titre: 'Nouvelle récompense publiée ! 🎁',
                corps: `Profitez de la récompense : "${reward.titre}".`,
                data: { rewardId: reward.id.toString() },
              })
              .catch(() => {});
          }
        })
        .catch((err) =>
          console.error('Erreur fetch users for reward notification:', err),
        );

      return reward;
    } catch (error) {
      console.error(
        'Erreur lors de la création de la récompense Prisma :',
        error,
      );
      throw new HttpException(
        'Impossible de créer la récompense',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  // 2. Récupérer toutes les récompenses enrichies avec le statut de l'utilisateur
  async getAllRewardsWithUserStatus(userId: string) {
    try {
      const rewards = await this.prisma.recompense.findMany();
      if (!rewards || rewards.length === 0) return [];

      const enrichedRewards = await Promise.all(
        rewards.map(async (reward) => {
          const score = await this.getParticipationScoreForPeriod(
            userId,
            reward.dateDebut,
            reward.dateFin,
          );
          return {
            ...reward,
            userParticipationScore: score,
            isEligible: score >= reward.participationMin,
          };
        }),
      );

      return enrichedRewards;
    } catch (error) {
      console.error(
        'Erreur lors de la récupération des récompenses Prisma :',
        error,
      );
      return [];
    }
  }

  // 2b. Calculer le score de participation d'un utilisateur pour une période donnée (dateDebut à dateFin)
  async getParticipationScoreForPeriod(
    userId: string,
    startDate: Date,
    endDate: Date,
  ): Promise<number> {
    try {
      // 1. Incidents signalés par l'utilisateur pendant la période de la récompense
      const signalesCount = await this.prisma.incident.count({
        where: {
          idRapporteur: userId,
          horodatage: {
            gte: startDate,
            lte: endDate,
          },
        },
      });

      // 2. Incidents signalés par d'autres mais confirmés par l'utilisateur pendant la période
      const confirmedIncidents = await this.prisma.incident.findMany({
        where: {
          idRapporteur: { not: userId },
          horodatage: {
            gte: startDate,
            lte: endDate,
          },
        },
        select: {
          confirmePar: true,
        },
      });

      const confirmationsCount = confirmedIncidents.filter((inc) =>
        inc.confirmePar.includes(userId),
      ).length;

      return signalesCount + confirmationsCount;
    } catch (error) {
      console.error('Erreur calcul score participation pour période:', error);
      return 0;
    }
  }

  // 3. Supprimer une récompense par son ID
  async deleteReward(id: string) {
    try {
      return await this.prisma.recompense.delete({
        where: { id },
      });
    } catch (error) {
      console.error(
        'Erreur lors de la suppression de la récompense Prisma :',
        error,
      );
      throw new HttpException(
        'Impossible de supprimer la récompense',
        HttpStatus.NOT_FOUND,
      );
    }
  }

  async getMyRewards(userId: string) {
    return this.prisma.recompenseUtilisateur.findMany({
      where: { utilisateurId: userId },
      include: { recompense: true },
      orderBy: { dateObtention: 'desc' },
    });
  }

  async claimReward(userId: string, rewardId: string) {
    const reward = await this.prisma.recompense.findUnique({
      where: { id: rewardId },
    });

    if (!reward) {
      throw new NotFoundException('Récompense introuvable');
    }
    if (!reward.actif) {
      throw new BadRequestException('Récompense inactive');
    }

    const now = new Date();
    if (now < reward.dateDebut || now > reward.dateFin) {
      throw new BadRequestException('Récompense expirée');
    }

    const participationScore = await this.getParticipationScoreForPeriod(
      userId,
      reward.dateDebut,
      reward.dateFin,
    );
    if (participationScore < reward.participationMin) {
      throw new BadRequestException('Score de participation insuffisant');
    }

    const existing = await this.prisma.recompenseUtilisateur.findUnique({
      where: {
        utilisateurId_recompenseId: {
          utilisateurId: userId,
          recompenseId: rewardId,
        },
      },
    });
    if (existing) {
      throw new ConflictException('Récompense déjà réclamée');
    }

    const codePromo = `KAYY-${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;

    const coupon = await this.prisma.recompenseUtilisateur.create({
      data: {
        utilisateurId: userId,
        recompenseId: rewardId,
        codePromo,
        dateExpiration: reward.dateFin,
      },
      include: { recompense: true },
    });

    this.notificationsService
      .envoyerNotification({
        id_utilisateur: userId,
        type: 'recompense',
        titre: 'Récompense obtenue',
        corps: `Votre coupon pour "${reward.titre}" est disponible.`,
        data: { rewardId: reward.id, couponId: coupon.id },
      })
      .catch(() => {});

    return coupon;
  }

  // 4. Calculer le score de participation d'un utilisateur
  // Participation = nombre d'incidents signalés + nombre de confirmations effectuées
  async getParticipationScore(userId: string): Promise<number> {
    try {
      // Incidents signalés par l'utilisateur
      const signalesCount = await this.prisma.incident.count({
        where: { idRapporteur: userId },
      });

      // Incidents confirmés par l'utilisateur (dans le tableau confirmePar)
      const confirmedIncidents = await this.prisma.incident.findMany({
        select: { confirmePar: true },
      });
      const confirmationsCount = confirmedIncidents.filter((inc) =>
        inc.confirmePar.includes(userId),
      ).length;

      return signalesCount + confirmationsCount;
    } catch (error) {
      console.error('Erreur calcul score participation:', error);
      return 0;
    }
  }

  // 5. Vérifier l'éligibilité d'un utilisateur aux récompenses
  async getEligibility(userId: string) {
    try {
      const participationScore = await this.getParticipationScore(userId);
      const allRewards = await this.prisma.recompense.findMany({
        where: { actif: true },
      });

      const eligibleRewards = allRewards.filter(
        (r) => participationScore >= r.participationMin,
      );

      return {
        participationScore,
        eligibleRewards,
        totalRewards: allRewards.length,
      };
    } catch (error) {
      console.error('Erreur vérification éligibilité:', error);
      return { participationScore: 0, eligibleRewards: [], totalRewards: 0 };
    }
  }
}
