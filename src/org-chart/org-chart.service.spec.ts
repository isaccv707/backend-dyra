import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from 'prisma/prisma/prisma.service';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';
import { OrgChartService } from './org-chart.service';

const A = { id: 'branch-a', name: 'A' };
const B = { id: 'branch-b', name: 'B' };
const ROOT_EMAIL = 'root@dyra.com';

const actor = (overrides: Partial<RequestUser> = {}): RequestUser => ({
  id: 'hr-1',
  email: 'rh@dyra.com',
  name: 'RH',
  isActive: true,
  branches: [A],
  role: { id: 'r', name: 'RH', permissions: ['org-chart:update'] },
  ...overrides,
});

const member = (overrides: Record<string, unknown> = {}) => ({
  id: 'user-1',
  primaryBranchId: A.id,
  department: { id: 'dep-a', branchId: A.id },
  branches: [{ id: A.id }],
  ...overrides,
});

describe('OrgChartService', () => {
  let service: OrgChartService;
  let prisma: {
    $transaction: jest.Mock;
    $executeRaw: jest.Mock;
    $queryRaw: jest.Mock;
    user: { findMany: jest.Mock; findUnique: jest.Mock; update: jest.Mock };
    department: { findUnique: jest.Mock };
  };
  const originalAdminEmail = process.env.ADMIN_EMAIL;

  const savedData = () =>
    (prisma.user.update.mock.calls[0] as [{ data: Record<string, unknown> }])[0]
      .data;

  beforeEach(async () => {
    process.env.ADMIN_EMAIL = ROOT_EMAIL;
    prisma = {
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([]),
      user: {
        findMany: jest.fn().mockResolvedValue([member()]),
        findUnique: jest.fn().mockResolvedValue({ isActive: true }),
        update: jest.fn(),
      },
      department: { findUnique: jest.fn() },
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        OrgChartService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = moduleRef.get(OrgChartService);
  });

  afterAll(() => {
    process.env.ADMIN_EMAIL = originalAdminEmail;
  });

  describe('place: who', () => {
    it('forbids placing oneself, also inside a bulk change', async () => {
      await expect(
        service.place(['user-1', 'hr-1'], { managerId: null }, actor()),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('lets only the root user place themselves', async () => {
      prisma.user.findMany.mockResolvedValue([member({ id: 'root' })]);
      await expect(
        service.place(
          ['root'],
          { position: 'Dirección' },
          actor({ id: 'root', email: ROOT_EMAIL, branches: [] }),
        ),
      ).resolves.toEqual({ updated: 1 });
    });

    it.each([
      ['another home branch', { primaryBranchId: B.id }],
      [
        'no home branch and a foreign access branch',
        { primaryBranchId: null, branches: [{ id: A.id }, { id: B.id }] },
      ],
      [
        'no branches at all (global user)',
        { primaryBranchId: null, branches: [] },
      ],
    ])('forbids placing somebody with %s', async (_label, overrides) => {
      prisma.user.findMany.mockResolvedValue([member(overrides)]);
      await expect(
        service.place(['user-1'], { position: 'X' }, actor()),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('changes nobody when one of the users is missing', async () => {
      await expect(
        service.place(['user-1', 'ghost'], { position: 'X' }, actor()),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe('place: manager', () => {
    it('takes the lock before validating', async () => {
      await service.place(['user-1'], { managerId: 'boss' }, actor());
      expect(prisma.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.user.findMany.mock.invocationCallOrder[0],
      );
      expect(savedData()).toEqual({ managerId: 'boss' });
    });

    it('rejects being their own manager', async () => {
      await expect(
        service.place(['user-1'], { managerId: 'user-1' }, actor()),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it.each([
      ['direct', [{ id: 'user-1' }]],
      ['indirect', [{ id: 'middle' }, { id: 'user-1' }, { id: 'top' }]],
    ])('rejects a %s cycle', async (_label, ancestors) => {
      prisma.$queryRaw.mockResolvedValue(ancestors);
      await expect(
        service.place(['user-1'], { managerId: 'boss' }, actor()),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it.each([[null], [{ isActive: false }]])(
      'rejects a missing or inactive manager (%p)',
      async (manager) => {
        prisma.user.findUnique.mockResolvedValue(manager);
        await expect(
          service.place(['user-1'], { managerId: 'boss' }, actor()),
        ).rejects.toBeInstanceOf(BadRequestException);
      },
    );

    it('forbids naming oneself manager without attendance:approve', async () => {
      await expect(
        service.place(['user-1'], { managerId: 'hr-1' }, actor()),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it.each([
      [
        'attendance:approve',
        actor({
          role: {
            id: 'r',
            name: 'RH',
            permissions: ['org-chart:update', 'attendance:approve'],
          },
        }),
      ],
      ['the root user', actor({ email: ROOT_EMAIL })],
    ])('lets %s name themselves manager', async (_label, who) => {
      await service.place(['user-1'], { managerId: 'hr-1' }, who);
      expect(savedData()).toEqual({ managerId: 'hr-1' });
    });

    it('clears the manager with null', async () => {
      await service.place(['user-1'], { managerId: null }, actor());
      expect(savedData()).toEqual({ managerId: null });
    });
  });

  describe('place: branch and department', () => {
    it('rejects a department of another branch', async () => {
      prisma.department.findUnique.mockResolvedValue({
        id: 'dep-b',
        branchId: B.id,
        isActive: true,
      });
      await expect(
        service.place(['user-1'], { departmentId: 'dep-b' }, actor()),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects an inactive department', async () => {
      prisma.department.findUnique.mockResolvedValue({
        id: 'dep-a',
        branchId: A.id,
        isActive: false,
      });
      await expect(
        service.place(['user-1'], { departmentId: 'dep-a' }, actor()),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('takes the home branch from the first department', async () => {
      prisma.user.findMany.mockResolvedValue([
        member({ primaryBranchId: null, department: null }),
      ]);
      prisma.department.findUnique.mockResolvedValue({
        id: 'dep-a',
        branchId: A.id,
        isActive: true,
      });
      await service.place(['user-1'], { departmentId: 'dep-a' }, actor());
      expect(savedData()).toEqual({
        primaryBranchId: A.id,
        departmentId: 'dep-a',
      });
    });

    it('does not move the home branch of somebody holding equipment', async () => {
      prisma.user.findMany
        .mockResolvedValueOnce([
          member({ branches: [{ id: A.id }, { id: B.id }] }),
        ])
        .mockResolvedValueOnce([{ id: 'user-1' }]);
      await expect(
        service.place(
          ['user-1'],
          { primaryBranchId: B.id },
          actor({ branches: [A, B] }),
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('leaves the old department when moving to another branch', async () => {
      prisma.user.findMany
        .mockResolvedValueOnce([
          member({ branches: [{ id: A.id }, { id: B.id }] }),
        ])
        .mockResolvedValueOnce([]);
      await service.place(
        ['user-1'],
        { primaryBranchId: B.id },
        actor({ branches: [A, B] }),
      );
      expect(savedData()).toEqual({
        primaryBranchId: B.id,
        departmentId: null,
      });
    });

    it('rejects a home branch outside the user or the actor', async () => {
      await expect(
        service.place(
          ['user-1'],
          { primaryBranchId: B.id },
          actor({ branches: [A, B] }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      prisma.user.findMany.mockResolvedValue([
        member({ branches: [{ id: A.id }, { id: B.id }] }),
      ]);
      await expect(
        service.place(['user-1'], { primaryBranchId: B.id }, actor()),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('findAll', () => {
    const row = (id: string, managerId: string | null) => ({
      id,
      name: id,
      managerId,
      _count: { directReports: 0 },
    });

    it('adds managers outside the filter as external', async () => {
      prisma.user.findMany
        .mockResolvedValueOnce([row('u1', 'boss'), row('u2', 'u1')])
        .mockResolvedValueOnce([row('boss', null)]);
      const nodes = await service.findAll({ branchId: A.id }, actor());
      expect(nodes.map((n) => [n.id, n.external])).toEqual([
        ['u1', false],
        ['u2', false],
        ['boss', true],
      ]);
    });

    it('never selects email, role or password', async () => {
      await service.findAll({ branchId: A.id }, actor()).catch(() => undefined);
      const [{ select }] = prisma.user.findMany.mock.calls[0] as [
        { select: Record<string, unknown> },
      ];
      for (const field of ['email', 'role', 'password']) {
        expect(select).not.toHaveProperty(field);
      }
    });

    it('rejects a foreign branch', async () => {
      await expect(
        service.findAll({ branchId: B.id }, actor()),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});
