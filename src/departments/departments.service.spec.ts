import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from 'prisma/prisma/prisma.service';
import { DepartmentsService } from './departments.service';

const user = { branches: [{ id: 'branch-a' }] };
const row = {
  id: 'dep-1',
  name: 'Recursos Humanos',
  isActive: true,
  branchId: 'branch-a',
  _count: { members: 3 },
};

describe('DepartmentsService', () => {
  let service: DepartmentsService;
  let prisma: {
    $transaction: jest.Mock;
    $executeRaw: jest.Mock;
    user: { count: jest.Mock };
    department: {
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
  };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
      $executeRaw: jest.fn().mockResolvedValue(1),
      user: { count: jest.fn().mockResolvedValue(0) },
      department: {
        findUnique: jest.fn().mockResolvedValue({ branchId: 'branch-a' }),
        create: jest.fn().mockResolvedValue(row),
        update: jest.fn().mockResolvedValue(row),
      },
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        DepartmentsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = moduleRef.get(DepartmentsService);
  });

  it('stores a case-insensitive key and returns the members count', async () => {
    const created = await service.create(
      { name: 'Recursos Humanos', branchId: 'branch-a' },
      user,
    );
    expect(prisma.department.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          name: 'Recursos Humanos',
          nameKey: 'recursos humanos',
          branchId: 'branch-a',
        },
      }),
    );
    expect(created).toMatchObject({ membersCount: 3 });
  });

  it('forbids creating or editing in a foreign branch', async () => {
    await expect(
      service.create({ name: 'TI', branchId: 'branch-b' }, user),
    ).rejects.toBeInstanceOf(ForbiddenException);

    prisma.department.findUnique.mockResolvedValue({ branchId: 'branch-b' });
    await expect(
      service.update('dep-1', { name: 'TI' }, user),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.department.update).not.toHaveBeenCalled();
  });

  it('returns 404 for an unknown department', async () => {
    prisma.department.findUnique.mockResolvedValue(null);
    await expect(
      service.update('ghost', { name: 'TI' }, user),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('does not deactivate a department with active people', async () => {
    prisma.user.count.mockResolvedValue(2);
    await expect(
      service.update('dep-1', { isActive: false }, user),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.department.update).not.toHaveBeenCalled();
  });
});
