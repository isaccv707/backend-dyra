import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SafeguardSignatureService } from './safeguard-signature.service';

describe('SafeguardSignatureService', () => {
  const ID = '11111111-1111-4111-8111-111111111111';
  const OTHER = '22222222-2222-4222-8222-222222222222';
  const user = { id: 'u1', branches: [] };

  let prisma: { $transaction: jest.Mock };
  let cloudinary: { getSignedDownloadUrl: jest.Mock };
  let records: { findOne: jest.Mock };
  let service: SafeguardSignatureService;

  beforeEach(() => {
    prisma = { $transaction: jest.fn().mockResolvedValue({ id: ID }) };
    cloudinary = { getSignedDownloadUrl: jest.fn().mockReturnValue({}) };
    records = {
      findOne: jest.fn().mockResolvedValue({
        id: ID,
        supersededAt: null,
        employeeId: 'e1',
        signedDocumentPublicId: null,
      }),
    };
    service = new SafeguardSignatureService(
      prisma as never,
      cloudinary as never,
      records as never,
    );
  });

  it('rejects a document issued for another safeguard', async () => {
    await expect(
      service.sign(
        ID,
        { signedDocumentPublicId: `safeguards/device-${OTHER}-1` },
        user,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('accepts the document issued for this safeguard', async () => {
    await service.sign(
      ID,
      { signedDocumentPublicId: `safeguards/device-${ID}-123` },
      user,
    );
    expect(prisma.$transaction).toHaveBeenCalled();
  });

  it('never signs a download URL for a foreign stored document', async () => {
    records.findOne.mockResolvedValue({
      id: ID,
      signedDocumentPublicId: `safeguards/device-${OTHER}-1`,
    });
    await expect(service.getSignedDocumentUrl(ID, user)).rejects.toThrow(
      NotFoundException,
    );
    expect(cloudinary.getSignedDownloadUrl).not.toHaveBeenCalled();
  });
});
