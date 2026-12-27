import { SafeDriveService } from './safe-drive.service';

describe('SafeDriveService', () => {
  const mockQueue = {
    add: jest.fn(),
  };
  const mockPrisma = {
    secousseData: {
      findMany: jest.fn(),
    },
  };

  let service: SafeDriveService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new SafeDriveService(mockQueue as never, mockPrisma as never);
  });

  it('met les secousses en file sans attendre le traitement', async () => {
    const data = {
      id_utilisateur: 'user-1',
      latitude: 4.05,
      longitude: 9.75,
      intensite: 18,
      timestamp: new Date().toISOString(),
    };

    await service.ajouterSecousse(data);

    expect(mockQueue.add).toHaveBeenCalledWith(
      'nouvelle-secousse',
      data,
      expect.objectContaining({ attempts: 3 }),
    );
  });

  it('retourne un score inconnu sans secousse sur la période', async () => {
    mockPrisma.secousseData.findMany.mockResolvedValue([]);

    const result = await service.getScore('user-1');

    expect(result).toEqual({
      score: null,
      niveau: 'inconnu',
      nombreSecousses: 0,
      intensiteMoyenne: 0,
      periodeJours: 7,
      recommandation: expect.stringContaining('Pas encore assez'),
    });
    expect(mockPrisma.secousseData.findMany).toHaveBeenCalledWith({
      where: {
        id_utilisateur: 'user-1',
        timestamp: { gte: expect.any(Date) },
      },
      select: { intensite: true },
    });
  });

  it('calcule un score de confort à partir des secousses', async () => {
    mockPrisma.secousseData.findMany.mockResolvedValue([
      { intensite: 15 },
      { intensite: 20 },
    ]);

    const result = await service.getScore('user-1', 7);

    expect(result.score).toBe(85);
    expect(result.niveau).toBe('excellent');
    expect(result.nombreSecousses).toBe(2);
    expect(result.intensiteMoyenne).toBe(17.5);
    expect(result.recommandation).toContain('Conduite souple');
  });

  it('classe les secousses fortes dans un niveau inférieur', async () => {
    mockPrisma.secousseData.findMany.mockResolvedValue([
      { intensite: 30 },
      { intensite: 30 },
    ]);

    const result = await service.getScore('user-1');

    expect(result.score).toBe(60);
    expect(result.niveau).toBe('bon');
  });

  it('plafonne la pénalité à 100 et le score à 0', async () => {
    mockPrisma.secousseData.findMany.mockResolvedValue(
      Array.from({ length: 25 }, () => ({ intensite: 15 })),
    );

    const result = await service.getScore('user-1');

    expect(result.score).toBe(0);
    expect(result.niveau).toBe('mauvais');
  });

  it('borne la période demandée entre 1 et 30 jours', async () => {
    mockPrisma.secousseData.findMany.mockResolvedValue([]);

    const court = await service.getScore('user-1', 0);
    const long = await service.getScore('user-1', 100);

    expect(court.periodeJours).toBe(1);
    expect(long.periodeJours).toBe(30);
  });
});
