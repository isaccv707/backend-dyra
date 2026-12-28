import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { v2 as cloudinary } from 'cloudinary';
import { CloudinaryService, PUBLIC_IMAGE_FORMATS } from './cloudinary.service';

describe('CloudinaryService.generateSignedImageUploadParams', () => {
  const env = process.env;

  beforeEach(() => {
    process.env = {
      ...env,
      CLOUDINARY_CLOUD_NAME: 'demo',
      CLOUDINARY_API_KEY: 'key',
      CLOUDINARY_API_SECRET: 'secret',
    };
  });

  afterAll(() => {
    process.env = env;
  });

  it('signs a public image upload under the folder with a random id', () => {
    const service = new CloudinaryService();
    const params = service.generateSignedImageUploadParams('banners');

    expect(params).toMatchObject({
      cloudName: 'demo',
      apiKey: 'key',
      type: 'upload',
      resourceType: 'image',
      allowedFormats: PUBLIC_IMAGE_FORMATS,
    });
    expect(params.publicId).toMatch(/^banners\/[0-9a-f-]{36}$/);
    expect(params.signature).toBe(
      cloudinary.utils.api_sign_request(
        {
          timestamp: params.timestamp,
          public_id: params.publicId,
          type: 'upload',
          allowed_formats: PUBLIC_IMAGE_FORMATS,
        },
        'secret',
      ),
    );
  });

  it('never returns the API secret', () => {
    const params = new CloudinaryService().generateSignedImageUploadParams(
      'services',
    );
    expect(JSON.stringify(params)).not.toContain('secret');
  });
});

describe('CloudinaryService private images', () => {
  const env = process.env;

  beforeEach(() => {
    process.env = {
      ...env,
      CLOUDINARY_CLOUD_NAME: 'demo',
      CLOUDINARY_API_KEY: 'key',
      CLOUDINARY_API_SECRET: 'secret',
    };
  });

  afterAll(() => {
    process.env = env;
  });

  it('signs an authenticated image upload with the given id and formats', () => {
    const service = new CloudinaryService();
    const params =
      service.generateSignedPrivateImageUploadParams('attendance/u/abc');
    expect(params).toMatchObject({
      publicId: 'attendance/u/abc',
      type: 'authenticated',
      resourceType: 'image',
      allowedFormats: PUBLIC_IMAGE_FORMATS,
    });
    expect(params.signature).toBe(
      cloudinary.utils.api_sign_request(
        {
          timestamp: params.timestamp,
          public_id: 'attendance/u/abc',
          type: 'authenticated',
          allowed_formats: PUBLIC_IMAGE_FORMATS,
        },
        'secret',
      ),
    );
    expect(JSON.stringify(params)).not.toContain('secret');
  });

  it('builds a short-lived private image URL', () => {
    const service = new CloudinaryService();
    const { url, expiresAt } = service.getSignedImageUrl('attendance/u/abc');
    expect(url).toContain('/image/download');
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
  });
});

describe('CloudinaryService.privateImageExists', () => {
  const explicit = jest.spyOn(cloudinary.uploader, 'explicit');
  beforeEach(() => jest.spyOn(Logger.prototype, 'error').mockImplementation());
  afterAll(() => jest.restoreAllMocks());

  it('is true only for an uploaded private image', async () => {
    const service = new CloudinaryService();
    explicit.mockResolvedValueOnce({} as never);
    await expect(service.privateImageExists('a/b')).resolves.toBe(true);
    expect(explicit).toHaveBeenCalledWith(
      'a/b',
      expect.objectContaining({
        type: 'authenticated',
        resource_type: 'image',
      }),
    );
    explicit.mockRejectedValueOnce({ http_code: 404 });
    await expect(service.privateImageExists('a/b')).resolves.toBe(false);
  });

  it('answers 503 when Cloudinary fails, never "exists"', async () => {
    explicit.mockRejectedValueOnce({ http_code: 500, message: 'down' });
    await expect(
      new CloudinaryService().privateImageExists('a/b'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
