import { BadRequestException } from '@nestjs/common';
import { TraficController } from './trafic.controller';
import { TraficService } from './trafic.service';

describe('TraficController', () => {
  const mockService = {
    getTraficActuel: jest.fn(),
  };

  let controller: TraficController;

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new TraficController(mockService as unknown as TraficService);
  });

  it('retourne un niveau inconnu sans relevé', async () => {
    mockService.getTraficActuel.mockResolvedValue({
      niveau: 'fluide',
      vitesseMoyenne: 0,
      nombreReleves: 0,
      points: [],
    });

    const result = await controller.getTrafic('4.05', '9.7');

    expect(result.niveau).toBe('inconnu');
    expect(result.vitesseMoyenne).toBeNull();
    expect(result.points).toEqual([]);
    expect(result.segments[0].congestionLevel).toBe('unknown');
    expect(result.segments[0]).not.toHaveProperty('geometry');
  });

  it('retourne l’agrégat réel des relevés', async () => {
    const points = [
      {
        latitude: 4.051,
        longitude: 9.701,
        vitesseMoyenne: 20,
        niveau: 'dense' as const,
        timestamp: '2026-12-07T10:00:00.000Z',
      },
    ];
    mockService.getTraficActuel.mockResolvedValue({
      niveau: 'dense',
      vitesseMoyenne: 20,
      nombreReleves: 3,
      points,
    });

    const result = await controller.getTrafic('4.05', '9.7', '1500');

    expect(mockService.getTraficActuel).toHaveBeenCalledWith(4.05, 9.7, 1500);
    expect(result.niveau).toBe('dense');
    expect(result.vitesseMoyenne).toBe(20);
    expect(result.nombreReleves).toBe(3);
    expect(result.points).toEqual(points);
    expect(result.segments[0].congestionLevel).toBe('moderate');
    expect(result.segments[0].averageSpeed).toBe(20);
  });

  it('rejette des coordonnées invalides', async () => {
    await expect(controller.getTrafic('invalid', '9.7')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejette un rayon invalide', async () => {
    await expect(
      controller.getTrafic('4.05', '9.7', '-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
