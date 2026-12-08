import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateQuotationDto } from '../dto/create-quotation.dto';
import { QuotationCreateService } from './quotation-create.service';

const UUID = '11111111-1111-4111-8111-111111111111';

const baseDto = (overrides: Partial<CreateQuotationDto> = {}) =>
  ({
    clientType: 'Particular',
    name: 'Ana',
    lastName: '',
    phoneNumber: '3121234567',
    email: '',
    studies: [{ id: UUID, name: 'Glucosa', price: 100, quantity: 1 }],
    branchId: UUID,
    priceSheetId: UUID,
    ...overrides,
  }) as CreateQuotationDto;

describe('QuotationCreateService (public)', () => {
  let prisma: { branch: { findUnique: jest.Mock } };
  let service: QuotationCreateService;

  beforeEach(() => {
    prisma = { branch: { findUnique: jest.fn() } };
    service = new QuotationCreateService(prisma as never);
  });

  it('rejects custom items (client-priced) on the public route', async () => {
    await expect(
      service.create(
        baseDto({ studies: [{ name: 'Libre', price: 1, quantity: 1 }] }),
      ),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.branch.findUnique).not.toHaveBeenCalled();
  });

  it('rejects a filled honeypot', async () => {
    await expect(
      service.create(baseDto({ website: 'http://spam' })),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('CreateQuotationDto limits', () => {
  const errorsFor = async (overrides: Record<string, unknown>) =>
    validate(
      plainToInstance(CreateQuotationDto, { ...baseDto(), ...overrides }),
    );

  it('accepts a normal payload with an empty email', async () => {
    expect(await errorsFor({})).toHaveLength(0);
  });

  it.each([
    ['too many studies', { studies: Array(101).fill(baseDto().studies[0]) }],
    ['no studies', { studies: [] }],
    ['negative price', { studies: [{ name: 'x', price: -5, quantity: 1 }] }],
    [
      'huge quantity',
      { studies: [{ id: UUID, name: 'x', price: 1, quantity: 1000 }] },
    ],
    ['invalid email', { email: 'not-an-email' }],
    ['oversized name', { name: 'a'.repeat(101) }],
  ])('rejects %s', async (_, overrides) => {
    expect((await errorsFor(overrides)).length).toBeGreaterThan(0);
  });
});
