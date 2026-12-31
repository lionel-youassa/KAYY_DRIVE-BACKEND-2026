import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsGateway } from './notifications.gateway';

export type TypeNotification =
  | 'incident_proche'
  | 'incident_confirme'
  | 'raccourci_valide'
  | 'embouteillage_predit'
  | 'recompense'
  | 'systeme'
  | 'chat';

export interface NotificationData {
  id?: string;
  id_utilisateur: string;
  type: TypeNotification;
  titre: string;
  corps: string;
  data?: Record<string, string>;
  lu: boolean;
  dateCreation: string;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: NotificationsGateway,
  ) {}

  async envoyerNotification(input: {
    id_utilisateur: string;
    type: TypeNotification;
    titre: string;
    corps: string;
    data?: Record<string, string>;
  }): Promise<NotificationData> {
    const notification = await this.prisma.notification.create({
      data: {
        utilisateurId: input.id_utilisateur,
        type: input.type,
        titre: input.titre,
        corps: input.corps,
        data: input.data || {},
        lu: false,
        dateCreation: new Date(),
      },
    });

    const notificationResult: NotificationData = {
      id: notification.id,
      id_utilisateur: notification.utilisateurId,
      type: notification.type as TypeNotification,
      titre: notification.titre,
      corps: notification.corps,
      data: notification.data as Record<string, string>,
      lu: notification.lu,
      dateCreation: notification.dateCreation.toISOString(),
    };

    // Émettre via WebSocket en temps réel
    try {
      this.gateway.sendToUser(
        input.id_utilisateur,
        'notification:new',
        notificationResult,
      );
    } catch (wsError) {
      this.logger.warn(`WebSocket emit failed: ${wsError}`);
    }

    return notificationResult;
  }

  async notifierUtilisateursProches(
    latitude: number,
    longitude: number,
    rayonMetres: number,
    notif: {
      type: TypeNotification;
      titre: string;
      corps: string;
      data?: Record<string, string>;
    },
    excludeUserIds: string[] = [],
    options: { positionMaxAgeHours?: number } = {},
  ): Promise<number> {
    const excludedIds = [
      ...new Set(
        excludeUserIds
          .map((id) => id?.trim())
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const excluded = new Set(excludedIds);
    const where: {
      utilisateurId?: { notIn: string[] };
      derniereMiseAJour?: { gte: Date };
    } = {};
    if (excludedIds.length > 0) {
      where.utilisateurId = { notIn: excludedIds };
    }
    if (options.positionMaxAgeHours) {
      where.derniereMiseAJour = {
        gte: new Date(
          Date.now() - options.positionMaxAgeHours * 60 * 60 * 1000,
        ),
      };
    }
    const positions = Object.keys(where).length
      ? await this.prisma.positionUtilisateur.findMany({ where })
      : await this.prisma.positionUtilisateur.findMany();

    function distanceEnMetres(
      lat1: number,
      lon1: number,
      lat2: number,
      lon2: number,
    ) {
      const R = 6371000;
      const toRad = (d: number) => (d * Math.PI) / 180;
      const dLat = toRad(lat2 - lat1);
      const dLon = toRad(lon2 - lon1);
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
      return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    let nombreNotifies = 0;

    for (const pos of positions) {
      if (excluded.has(pos.utilisateurId)) continue;
      if (
        distanceEnMetres(latitude, longitude, pos.latitude, pos.longitude) <=
        rayonMetres
      ) {
        await this.envoyerNotification({
          id_utilisateur: pos.utilisateurId,
          ...notif,
        });
        nombreNotifies++;
      }
    }

    return nombreNotifies;
  }

  async getNotificationsUtilisateur(uid: string): Promise<NotificationData[]> {
    const notifications = await this.prisma.notification.findMany({
      where: { utilisateurId: uid },
      orderBy: { dateCreation: 'desc' },
      take: 50,
    });

    return notifications.map((notif) => ({
      id: notif.id,
      id_utilisateur: notif.utilisateurId,
      type: notif.type as TypeNotification,
      titre: notif.titre,
      corps: notif.corps,
      data: notif.data as Record<string, string>,
      lu: notif.lu,
      dateCreation: notif.dateCreation.toISOString(),
    }));
  }

  /**
   * Marque une notification comme lue.
   * Le filtre sur utilisateurId empêche de modifier la notification d'un autre.
   */
  async marquerCommeLue(notificationId: string, uid: string): Promise<void> {
    const result = await this.prisma.notification.updateMany({
      where: { id: notificationId, utilisateurId: uid },
      data: { lu: true },
    });

    if (result.count === 0) {
      throw new NotFoundException('Notification introuvable');
    }
  }

  // -------------------------------------------------------------------------
  // Métriques
  // -------------------------------------------------------------------------

  /** Nombre d'utilisateurs uniques connectés en WebSocket (pour le dashboard) */
  async getConnectedUsersCount(): Promise<number> {
    return this.gateway.getConnectedUsersCount();
  }

  // -------------------------------------------------------------------------
  // Notifications broadcast WebSocket
  // -------------------------------------------------------------------------

  /** Notifier tous les admins via WebSocket (ex: nouvel incident signalé) */
  notifyAdmins(event: string, data: any) {
    try {
      this.gateway.sendToAdmins(event, data);
    } catch (e) {
      this.logger.warn(`WebSocket admin broadcast failed: ${e}`);
    }
  }

  /** Broadcast à tous les utilisateurs connectés (ex: nouvelle récompense) */
  notifyAll(event: string, data: any) {
    try {
      this.gateway.broadcastToAll(event, data);
    } catch (e) {
      this.logger.warn(`WebSocket global broadcast failed: ${e}`);
    }
  }
}
