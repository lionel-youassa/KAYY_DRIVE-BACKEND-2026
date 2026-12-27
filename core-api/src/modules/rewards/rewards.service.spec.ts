import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { RewardsService } from './rewards.service';

describe('RewardsService', () => {
  const now = Date.now();
  const activeReward = {
    id: 'reward-1',
    titre: 'Bon partenaire',
    description: '10% de réduction',
    points: 100,
    type: 'discount',
    dateDebut: new Date(now - 24 * 60 * 60 * 1000),
    dateFin: new Date(now + 24 * 60 * 60 * 1000),
    actif: true,
    imageUrl: null,
    participationMin: 2,
    createdAt: new Date(now),
    updatedAt: new Date(now),
  };

  const mockPrisma = {
    recompense: {
      findUnique: jest.fn(),
    },
    recompenseUtilisateur: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
    },
    incident: {
      count: jest.fn(),
      findMany: jest.fn(),
    },
  };

  const mockNotifications = {
    envoyerNotification: jest.fn().mockResolvedValue({}),
  };

  let service: RewardsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new RewardsService(
      mockPrisma as never,
      mockNotifications as never,
    );
  });

  it('retourne les coupons de l’utilisateur', async () => {
    const coupons = [{ id: 'coupon-1' }];
    mockPrisma.recompenseUtilisateur.findMany.mockResolvedValue(coupons);

    await expect(service.getMyRewards('user-1')).resolves.toEqual(coupons);
    expect(mockPrisma.recompenseUtilisateur.findMany).toHaveBeenCalledWith({
      where: { utilisateurId: 'user-1' },
      include: { recompense: true },
      orderBy: { dateObtention: 'desc' },
    });
  });

  it('crée un coupon quand le score est suffisant', async () => {
    mockPrisma.recompense.findUnique.mockResolvedValue(activeReward);
    mockPrisma.incident.count.mockResolvedValue(1);
    mockPrisma.incident.findMany.mockResolvedValue([
      { confirmePar: ['user-1'] },
    ]);
    mockPrisma.recompenseUtilisateur.findUnique.mockResolvedValue(null);
    mockPrisma.recompenseUtilisateur.create.mockImplementation(
      ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          id: 'coupon-1',
          ...data,
          recompense: activeReward,
        }),
    );

    const coupon = await service.claimReward('user-1', 'reward-1');

    expect(coupon.codePromo).toMatch(/^KAYY-[A-F0-9]{8}$/);
    expect(coupon.dateExpiration).toBe(activeReward.dateFin);
    expect(mockPrisma.recompenseUtilisateur.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        utilisateurId: 'user-1',
        recompenseId: 'reward-1',
        dateExpiration: activeReward.dateFin,
      }),
      include: { recompense: true },
    });
    expect(mockNotifications.envoyerNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        id_utilisateur: 'user-1',
        type: 'recompense',
      }),
    );
  });

  it('refuse une récompense déjà réclamée', async () => {
    mockPrisma.recompense.findUnique.mockResolvedValue(activeReward);
    mockPrisma.incident.count.mockResolvedValue(2);
    mockPrisma.incident.findMany.mockResolvedValue([]);
    mockPrisma.recompenseUtilisateur.findUnique.mockResolvedValue({
      id: 'coupon-1',
    });

    await expect(
      service.claimReward('user-1', 'reward-1'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuse un score de participation insuffisant', async () => {
    mockPrisma.recompense.findUnique.mockResolvedValue(activeReward);
    mockPrisma.incident.count.mockResolvedValue(0);
    mockPrisma.incident.findMany.mockResolvedValue([]);

    await expect(
      service.claimReward('user-1', 'reward-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuse une récompense expirée', async () => {
    mockPrisma.recompense.findUnique.mockResolvedValue({
      ...activeReward,
      dateFin: new Date(now - 24 * 60 * 60 * 1000),
    });

    await expect(
      service.claimReward('user-1', 'reward-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuse une récompense inactive', async () => {
    mockPrisma.recompense.findUnique.mockResolvedValue({
      ...activeReward,
      actif: false,
    });

    await expect(
      service.claimReward('user-1', 'reward-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuse une récompense introuvable', async () => {
    mockPrisma.recompense.findUnique.mockResolvedValue(null);

    await expect(
      service.claimReward('user-1', 'reward-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
