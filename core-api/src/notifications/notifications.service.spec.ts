import { NotificationsService } from './notifications.service';

describe('NotificationsService.notifierUtilisateursProches', () => {
  function setup(positions: any[]) {
    const prisma = {
      positionUtilisateur: {
        findMany: jest.fn().mockResolvedValue(positions),
      },
    };
    const gateway = { sendToUser: jest.fn() };
    const service = new NotificationsService(prisma as any, gateway as any);
    const envoyer = jest
      .spyOn(service, 'envoyerNotification')
      .mockResolvedValue({} as any);
    return { prisma, service, envoyer };
  }

  it('notifie uniquement les utilisateurs proches hors rapporteur', async () => {
    const { prisma, service, envoyer } = setup([
      { utilisateurId: 'reporter', latitude: 4.05, longitude: 9.7 },
      { utilisateurId: 'proche', latitude: 4.0502, longitude: 9.7001 },
      { utilisateurId: 'loin', latitude: 4.15, longitude: 9.8 },
    ]);

    const count = await service.notifierUtilisateursProches(
      4.05,
      9.7,
      500,
      {
        type: 'incident_proche',
        titre: 'Incident à confirmer : Inondation',
        corps: 'Confirmez pour progresser vers des récompenses.',
        data: { incidentId: 'inc-1', action: 'confirm_incident' },
      },
      ['reporter'],
    );

    expect(prisma.positionUtilisateur.findMany).toHaveBeenCalledWith({
      where: { utilisateurId: { notIn: ['reporter'] } },
    });
    expect(count).toBe(1);
    expect(envoyer).toHaveBeenCalledTimes(1);
    expect(envoyer).not.toHaveBeenCalledWith(
      expect.objectContaining({ id_utilisateur: 'reporter' }),
    );
    expect(envoyer).toHaveBeenCalledWith(
      expect.objectContaining({
        id_utilisateur: 'proche',
        type: 'incident_proche',
        data: expect.objectContaining({
          incidentId: 'inc-1',
          action: 'confirm_incident',
        }),
      }),
    );
  });

  it('exclut et normalise les identifiants dès la requête Prisma', async () => {
    const { prisma, service, envoyer } = setup([]);

    await service.notifierUtilisateursProches(
      4.05,
      9.7,
      500,
      {
        type: 'incident_proche',
        titre: 'Incident à confirmer',
        corps: 'Confirmez cet incident.',
      },
      [' reporter ', 'reporter', 'createur', '  '],
      { positionMaxAgeHours: 24 },
    );

    expect(prisma.positionUtilisateur.findMany).toHaveBeenCalledWith({
      where: {
        utilisateurId: { notIn: ['reporter', 'createur'] },
        derniereMiseAJour: { gte: expect.any(Date) },
      },
    });
    expect(envoyer).not.toHaveBeenCalled();
  });

  it('filtre les positions trop anciennes quand une fraîcheur est demandée', async () => {
    const now = Date.now();
    const { prisma, service } = setup([]);

    await service.notifierUtilisateursProches(
      4.05,
      9.7,
      500,
      {
        type: 'incident_proche',
        titre: 'Incident à confirmer',
        corps: 'Confirmez cet incident.',
      },
      [],
      { positionMaxAgeHours: 24 },
    );

    expect(prisma.positionUtilisateur.findMany).toHaveBeenCalledWith({
      where: {
        derniereMiseAJour: {
          gte: expect.any(Date),
        },
      },
    });
    const where = prisma.positionUtilisateur.findMany.mock.calls[0][0].where;
    const cutoff = where.derniereMiseAJour.gte.getTime();
    expect(cutoff).toBeGreaterThanOrEqual(now - 24 * 60 * 60 * 1000 - 1000);
    expect(cutoff).toBeLessThanOrEqual(Date.now() - 24 * 60 * 60 * 1000 + 1000);
  });
});
