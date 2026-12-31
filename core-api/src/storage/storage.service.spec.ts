import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StorageService } from './storage.service';

function createService(config: Record<string, string | undefined>) {
  const configService = {
    get: (key: string) => config[key],
  } as unknown as ConfigService;

  return new StorageService(configService);
}

describe('StorageService', () => {
  it('génère et extrait les URLs publiques R2 sans bucket', () => {
    const service = createService({
      S3_ENDPOINT: 'account.r2.cloudflarestorage.com',
      S3_PORT: '443',
      S3_USE_SSL: 'true',
      S3_REGION: 'auto',
      S3_BUCKET: 'kayydrive',
      S3_PUBLIC_BASE_URL: 'https://pub-123.r2.dev',
    });

    expect(service.getFileUrl('profiles/photo.jpg')).toBe(
      'https://pub-123.r2.dev/profiles/photo.jpg',
    );
    expect(
      service.extractObjectName('https://pub-123.r2.dev/profiles/photo.jpg'),
    ).toBe('profiles/photo.jpg');
  });

  it('conserve la sémantique bucket de MINIO_PUBLIC_URL', () => {
    const service = createService({
      MINIO_ENDPOINT: 'minio',
      MINIO_PORT: '9000',
      MINIO_USE_SSL: 'false',
      MINIO_BUCKET: 'kayydrive',
      MINIO_PUBLIC_URL: 'http://localhost:9000',
    });

    expect(service.getFileUrl('profiles/photo.jpg')).toBe(
      'http://localhost:9000/kayydrive/profiles/photo.jpg',
    );
  });

  it("utilise localhost comme fallback public pour l'hôte minio", () => {
    const service = createService({
      S3_ENDPOINT: 'minio',
      S3_PORT: '9000',
      S3_USE_SSL: 'false',
      S3_BUCKET: 'kayydrive',
    });

    expect(service.getFileUrl('photo.jpg')).toBe(
      'http://localhost:9000/kayydrive/photo.jpg',
    );
  });

  it('normalise un endpoint fourni avec son schéma', () => {
    const service = createService({
      S3_ENDPOINT: 'https://account.r2.cloudflarestorage.com',
      S3_BUCKET: 'kayydrive',
      S3_PUBLIC_BASE_URL: '',
    });

    expect(service.getFileUrl('photo.jpg')).toBe(
      'https://account.r2.cloudflarestorage.com/kayydrive/photo.jpg',
    );
  });

  it('envoie le fichier via PutObject et renvoie son URL publique', async () => {
    const service = createService({
      S3_ENDPOINT: 'account.r2.cloudflarestorage.com',
      S3_PORT: '443',
      S3_USE_SSL: 'true',
      S3_REGION: 'auto',
      S3_BUCKET: 'kayydrive',
      S3_PUBLIC_BASE_URL: 'https://pub-123.r2.dev',
    });
    const send = jest.fn().mockResolvedValue({});
    (service as unknown as { client: { send: typeof send } }).client = {
      send,
    };

    const file = {
      originalname: 'photo.jpg',
      mimetype: 'image/jpeg',
      buffer: Buffer.from('image'),
    } as Express.Multer.File;

    const url = await service.uploadFile(file, 'profiles');

    expect(url).toMatch(
      /^https:\/\/pub-123\.r2\.dev\/profiles\/\d+-photo\.jpg$/,
    );
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('refuse les uploads quand le stockage est désactivé', async () => {
    const service = createService({});

    await expect(
      service.uploadFile({} as Express.Multer.File),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('refuse localhost sur Render', async () => {
    const previousRender = process.env.RENDER;
    process.env.RENDER = 'true';

    try {
      const service = createService({
        S3_ENDPOINT: 'localhost',
        S3_PORT: '9000',
        S3_BUCKET: 'kayydrive',
      });

      await expect(
        service.uploadFile({} as Express.Multer.File),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    } finally {
      if (previousRender === undefined) {
        delete process.env.RENDER;
      } else {
        process.env.RENDER = previousRender;
      }
    }
  });

  it('signe les uploads MinIO avec un endpoint public accessible au navigateur', async () => {
    const service = createService({
      S3_ENDPOINT: 'minio',
      S3_PORT: '9000',
      S3_USE_SSL: 'false',
      S3_ACCESS_KEY: 'test-key',
      S3_SECRET_KEY: 'test-secret',
      S3_BUCKET: 'kayydrive',
      S3_PUBLIC_BASE_URL: 'http://localhost:9000/kayydrive',
    });

    const presigned = await service.createPresignedUpload(
      'chat/user/photo.png',
      'image/png',
    );
    const uploadUrl = new URL(presigned.uploadUrl);

    expect(uploadUrl.origin).toBe('http://localhost:9000');
    expect(uploadUrl.pathname).toBe('/kayydrive/chat/user/photo.png');
    expect(presigned.uploadUrl).not.toContain('//minio:9000');
    expect(presigned.method).toBe('PUT');
    expect(presigned.headers).toEqual({ 'Content-Type': 'image/png' });
  });

  it('utilise S3_PUBLIC_ENDPOINT pour le presign quand il est defini', async () => {
    const service = createService({
      S3_ENDPOINT: 'minio',
      S3_PORT: '9000',
      S3_USE_SSL: 'false',
      S3_PUBLIC_ENDPOINT: 'https://uploads.example.com',
      S3_ACCESS_KEY: 'test-key',
      S3_SECRET_KEY: 'test-secret',
      S3_BUCKET: 'kayydrive',
    });

    const presigned = await service.createPresignedUpload(
      'chat/user/photo.png',
      'image/png',
    );

    expect(new URL(presigned.uploadUrl).origin).toBe(
      'https://uploads.example.com',
    );
  });

  it('conserve l endpoint S3 pour le presign R2 malgre le domaine public', async () => {
    const service = createService({
      S3_ENDPOINT: 'account.r2.cloudflarestorage.com',
      S3_PORT: '443',
      S3_USE_SSL: 'true',
      S3_REGION: 'auto',
      S3_ACCESS_KEY: 'test-key',
      S3_SECRET_KEY: 'test-secret',
      S3_BUCKET: 'kayydrive',
      S3_PUBLIC_BASE_URL: 'https://pub-123.r2.dev',
    });

    const presigned = await service.createPresignedUpload(
      'chat/user/photo.jpg',
      'image/jpeg',
    );
    const uploadUrl = new URL(presigned.uploadUrl);

    expect(uploadUrl.host).toBe('account.r2.cloudflarestorage.com');
    expect(uploadUrl.origin).not.toContain('pub-123.r2.dev');
  });
});
