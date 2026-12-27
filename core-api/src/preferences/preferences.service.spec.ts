import { BadRequestException } from '@nestjs/common';
import { PreferencesService } from './preferences.service';

function makePrisma() {
  return {
    preferencesUtilisateur: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
    },
  };
}

describe('PreferencesService', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let digest: { flushDrivingDigestsForUser: jest.Mock };
  let service: PreferencesService;

  beforeEach(() => {
    prisma = makePrisma();
    digest = { flushDrivingDigestsForUser: jest.fn().mockResolvedValue(1) };
    service = new PreferencesService(prisma as any, digest as any);
  });

  it('retourne les préférences de chat par défaut', async () => {
    prisma.preferencesUtilisateur.findUnique.mockResolvedValue(null);
    const preferences = await service.getPreferences('user-1');
    expect(preferences).toEqual(
      expect.objectContaining({
        notificationsCommunaute: true,
        silenceDebut: null,
        silenceFin: null,
        modeConduiteActif: false,
        modePassagerActif: false,
        masquerReputation: false,
      }),
    );
  });

  it('refuse une plage de silence incomplète ou invalide', async () => {
    prisma.preferencesUtilisateur.findUnique.mockResolvedValue(null);

    await expect(
      service.updatePreferences('user-1', { silenceDebut: '22:00' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.updatePreferences('user-1', {
        silenceDebut: '25:00',
        silenceFin: '06:00',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('enregistre une plage de silence et vide les résumés à la fin du guidage', async () => {
    prisma.preferencesUtilisateur.findUnique.mockResolvedValue({
      eviterPeages: false,
      prioriserRoutesSecu: true,
      eviterZonesInondables: true,
      modeHorsLigneActif: false,
      notificationsCommunaute: true,
      silenceDebut: null,
      silenceFin: null,
      modeConduiteActif: true,
      modePassagerActif: false,
      masquerReputation: false,
    });
    prisma.preferencesUtilisateur.upsert.mockImplementation(
      async ({ update }: any) => update,
    );

    const result = await service.updatePreferences('user-1', {
      silenceDebut: '22:00',
      silenceFin: '06:00',
      modeConduiteActif: false,
      masquerReputation: true,
    });

    expect(result.silenceDebut).toBe('22:00');
    expect(result.silenceFin).toBe('06:00');
    expect(result.modeConduiteActif).toBe(false);
    expect(result.masquerReputation).toBe(true);
    expect(digest.flushDrivingDigestsForUser).toHaveBeenCalledWith('user-1');
  });
});
