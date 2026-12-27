import { TraficService, niveauDepuisVitesse } from './trafic.service';

describe('TraficService', () => {
  const mockPrisma = {
    releveTrafic: {
      create: jest.fn(),
      findMany: jest.fn(),
    },
  };

  let service: TraficService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new TraficService(mockPrisma as never);
  });

  it('classe la vitesse selon les seuils attendus', () => {
    expect(niveauDepuisVitesse(30)).toBe('fluide');
    expect(niveauDepuisVitesse(29)).toBe('dense');
    expect(niveauDepuisVitesse(10)).toBe('dense');
    expect(niveauDepuisVitesse(9)).toBe('bouchon');
  });

  it('agrège les relevés proches et récents', async () => {
    mockPrisma.releveTrafic.findMany.mockResolvedValue([
      {
        latitude: 4.05,
        longitude: 9.7,
        vitesseMoyenne: 40,
        niveau: 'fluide',
        timestamp: new Date('2026-12-07T10:00:00Z'),
      },
      {
        latitude: 4.051,
        longitude: 9.701,
        vitesseMoyenne: 20,
        niveau: 'dense',
        timestamp: new Date('2026-12-07T10:01:00Z'),
      },
    ]);

    const result = await service.getTraficActuel(4.05, 9.7, 1000);

    expect(result.nombreReleves).toBe(2);
    expect(result.vitesseMoyenne).toBe(30);
    expect(result.niveau).toBe('fluide');
    expect(result.points).toEqual([
      {
        latitude: 4.05,
        longitude: 9.7,
        vitesseMoyenne: 40,
        niveau: 'fluide',
        timestamp: '2026-12-07T10:00:00.000Z',
      },
      {
        latitude: 4.051,
        longitude: 9.701,
        vitesseMoyenne: 20,
        niveau: 'dense',
        timestamp: '2026-12-07T10:01:00.000Z',
      },
    ]);
  });

  it('ignore les relevés hors du rayon', async () => {
    mockPrisma.releveTrafic.findMany.mockResolvedValue([
      {
        latitude: 4.05,
        longitude: 9.7,
        vitesseMoyenne: 40,
        niveau: 'fluide',
        timestamp: new Date('2026-12-07T10:00:00Z'),
      },
      {
        latitude: 4.2,
        longitude: 9.9,
        vitesseMoyenne: 5,
        niveau: 'bouchon',
        timestamp: new Date('2026-12-07T10:00:00Z'),
      },
    ]);

    const result = await service.getTraficActuel(4.05, 9.7, 1000);

    expect(result.nombreReleves).toBe(1);
    expect(result.vitesseMoyenne).toBe(40);
    expect(result.niveau).toBe('fluide');
    expect(result.points).toHaveLength(1);
    expect(result.points[0].latitude).toBe(4.05);
  });

  it('retourne un résultat vide sans relevé', async () => {
    mockPrisma.releveTrafic.findMany.mockResolvedValue([]);

    const result = await service.getTraficActuel(4.05, 9.7);

    expect(result).toEqual({
      niveau: 'fluide',
      vitesseMoyenne: 0,
      nombreReleves: 0,
      points: [],
    });
  });

  it('enregistre un relevé avec le niveau calculé', async () => {
    mockPrisma.releveTrafic.create.mockResolvedValue({
      id: 'releve-1',
      latitude: 4.05,
      longitude: 9.7,
      vitesseMoyenne: 8,
      niveau: 'bouchon',
      id_utilisateur: 'user-1',
      timestamp: new Date('2026-12-07T10:00:00Z'),
    });

    const result = await service.enregistrerRelevé({
      latitude: 4.05,
      longitude: 9.7,
      vitesseMoyenne: 8,
      id_utilisateur: 'user-1',
    });

    expect(mockPrisma.releveTrafic.create).toHaveBeenCalledWith({
      data: {
        latitude: 4.05,
        longitude: 9.7,
        vitesseMoyenne: 8,
        niveau: 'bouchon',
        id_utilisateur: 'user-1',
      },
    });
    expect(result.niveau).toBe('bouchon');
    expect(result.timestamp).toBe('2026-12-07T10:00:00.000Z');
  });
});
