import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PrismaService } from 'prisma/prisma/prisma.service';
import { OrgChartService } from '../org-chart/org-chart.service';
import { UpdateUserDto } from './dto/update-user.dto';
import { UsersService } from './users.service';
import type { RequestUser } from '../auth/interfaces/request-user.interface';

const ROOT_EMAIL = 'root@dyra.com';
const ADMIN_ROLE = { id: 'role-admin', name: 'Administrador' };
const USER_ROLE = { id: 'role-user', name: 'Usuario' };

describe('UsersService', () => {
  let service: UsersService;
  let prisma: {
    user: {
      findUnique: jest.Mock;
      findUniqueOrThrow: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
      delete: jest.Mock;
    };
    role: { findUnique: jest.Mock };
    $transaction: jest.Mock;
    $executeRaw: jest.Mock;
    attendanceRecord: { count: jest.Mock };
    workAssignment: { deleteMany: jest.Mock; updateMany: jest.Mock };
  };
  let orgChart: { placeIn: jest.Mock };
  const originalAdminEmail = process.env.ADMIN_EMAIL;

  const user = (overrides: Record<string, unknown> = {}) => ({
    id: 'user-1',
    email: 'ana@dyra.com',
    name: 'Ana',
    isActive: true,
    role: USER_ROLE,
    branches: [],
    ...overrides,
  });
  const rootUser = () =>
    user({ id: 'root-1', email: ROOT_EMAIL, role: ADMIN_ROLE });
  const actor = (overrides: Partial<RequestUser> = {}): RequestUser => ({
    id: 'admin-1',
    email: 'admin@dyra.com',
    name: 'Admin',
    isActive: true,
    branches: [],
    role: { id: 'role-mgr', name: 'Gestor', permissions: ['users:update'] },
    ...overrides,
  });

  beforeEach(async () => {
    process.env.ADMIN_EMAIL = ROOT_EMAIL;
    prisma = {
      user: {
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn((args: { data: unknown }) => args.data),
        update: jest.fn((args: { data: unknown }) => args.data),
        updateMany: jest.fn(),
        delete: jest.fn(),
      },
      role: { findUnique: jest.fn() },
      $transaction: jest.fn(
        (arg: Promise<unknown>[] | ((tx: unknown) => unknown)) =>
          typeof arg === 'function' ? arg(prisma) : Promise.all(arg),
      ),
      $executeRaw: jest.fn().mockResolvedValue(1),
      attendanceRecord: { count: jest.fn().mockResolvedValue(0) },
      workAssignment: { deleteMany: jest.fn(), updateMany: jest.fn() },
    };

    orgChart = { placeIn: jest.fn() };

    const moduleRef = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: PrismaService, useValue: prisma },
        { provide: OrgChartService, useValue: orgChart },
      ],
    }).compile();

    service = moduleRef.get(UsersService);
  });

  afterAll(() => {
    process.env.ADMIN_EMAIL = originalAdminEmail;
  });

  describe('create', () => {
    const dto = {
      email: 'nuevo@dyra.com',
      password: 'secret123',
      name: 'Nuevo',
      roleId: USER_ROLE.id,
    };

    it('hashes the password and never selects it back', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.role.findUnique.mockResolvedValue(USER_ROLE);

      await service.create(dto);

      const args = prisma.user.create.mock.calls[0][0] as {
        data: { password: string; role: unknown };
        select: Record<string, unknown>;
      };
      expect(args.data.password).not.toBe('secret123');
      await expect(
        bcrypt.compare('secret123', args.data.password),
      ).resolves.toBe(true);
      expect(args.data.role).toEqual({ connect: { id: USER_ROLE.id } });
      expect(args.select).not.toHaveProperty('password');
    });

    it('rejects a duplicated email with 409', async () => {
      prisma.user.findUnique.mockResolvedValue(user());
      await expect(service.create(dto)).rejects.toThrow(ConflictException);
    });

    it('rejects an unknown role with 404', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.role.findUnique.mockResolvedValue(null);
      await expect(service.create(dto)).rejects.toThrow(NotFoundException);
    });
  });

  describe('findAllPaginated', () => {
    it('applies paging, search and an allowed sort field', async () => {
      prisma.user.count.mockResolvedValue(25);

      const result = await service.findAllPaginated({
        page: 2,
        limit: 10,
        search: 'ana',
        sort: { field: 'role.name', order: 'asc' },
      } as never);

      const args = prisma.user.findMany.mock.calls[0][0] as {
        skip: number;
        take: number;
        where: { OR?: unknown[] };
        orderBy: unknown;
      };
      expect(args.skip).toBe(10);
      expect(args.take).toBe(10);
      expect(JSON.stringify(args.where)).toContain('ana');
      expect(args.orderBy).toEqual({ role: { name: 'asc' } });
      expect(result).toMatchObject({
        total: 25,
        page: 2,
        limit: 10,
        totalPages: 3,
      });
    });

    it.each([
      ['sort', { sort: { field: 'password', order: 'asc' } }],
      [
        'filter',
        {
          filters: {
            and: [{ field: 'password', operator: 'eq', value: 'x' }],
          },
        },
      ],
    ])('rejects a %s field outside the whitelist with 400', async (_, dto) => {
      await expect(service.findAllPaginated(dto as never)).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    });
  });

  describe('findOne', () => {
    it('throws 404 when the user does not exist', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.findOne('missing')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('update', () => {
    it('only hashes the password when it is sent', async () => {
      prisma.user.findUnique.mockResolvedValue(user());

      await service.update('user-1', { name: 'Ana María' });
      const { data } = prisma.user.update.mock.calls[0][0] as {
        data: Record<string, unknown>;
      };
      expect(data).not.toHaveProperty('password');
    });

    it('rejects an unknown role with 404', async () => {
      prisma.user.findUnique.mockResolvedValue(user());
      prisma.role.findUnique.mockResolvedValue(null);

      await expect(
        service.update('user-1', { roleId: 'missing' }),
      ).rejects.toThrow(NotFoundException);
    });

    it.each([
      ['change its email', { email: 'otro@dyra.com' }],
      ['deactivate it', { isActive: false }],
    ])('does not let anyone %s on the root user', async (_, dto) => {
      prisma.user.findUnique.mockResolvedValue(rootUser());

      await expect(service.update('root-1', dto)).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('does not let the root user lose the Administrador role', async () => {
      prisma.user.findUnique.mockResolvedValue(rootUser());
      prisma.role.findUnique.mockResolvedValue(USER_ROLE);

      await expect(
        service.update('root-1', { roleId: USER_ROLE.id }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('still lets the root user update other fields', async () => {
      prisma.user.findUnique.mockResolvedValue(rootUser());
      prisma.role.findUnique.mockResolvedValue(ADMIN_ROLE);

      await expect(
        service.update('root-1', {
          name: 'Root',
          email: ROOT_EMAIL,
          isActive: true,
          roleId: ADMIN_ROLE.id,
        }),
      ).resolves.toBeDefined();
    });
  });

  describe('remove', () => {
    it('never deletes the root user', async () => {
      prisma.user.findUnique.mockResolvedValue(rootUser());
      await expect(
        service.remove('root-1', actor({ id: 'user-2' })),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.user.delete).not.toHaveBeenCalled();
    });

    it('does not let a user delete themselves', async () => {
      prisma.user.findUnique.mockResolvedValue(user());
      await expect(
        service.remove('user-1', actor({ id: 'user-1' })),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.user.delete).not.toHaveBeenCalled();
    });

    it('deletes a user without related records', async () => {
      prisma.user.findUnique.mockResolvedValue(user());
      prisma.user.delete.mockResolvedValue(user());

      await service.remove('user-1', actor());
      expect(prisma.user.delete).toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('deactivates instead when related records block the delete', async () => {
      prisma.user.findUnique.mockResolvedValue(user());
      prisma.user.delete.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('fk', {
          code: 'P2003',
          clientVersion: 'test',
        }),
      );

      await service.remove('user-1', actor());
      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'user-1' },
          data: { isActive: false, tokenVersion: { increment: 1 } },
        }),
      );
    });
  });

  describe('team of somebody who leaves', () => {
    beforeEach(() => {
      prisma.user.findUnique.mockResolvedValue(user({ managerId: 'boss' }));
      prisma.user.delete.mockResolvedValue(user());
    });
    const movedUp = {
      where: { managerId: 'user-1' },
      data: { managerId: 'boss' },
    };

    it('closes their work assignment, only when deactivated', async () => {
      prisma.user.findUnique.mockResolvedValue(user());
      await service.update('user-1', { name: 'Otro' });
      expect(prisma.workAssignment.updateMany).not.toHaveBeenCalled();
      await service.update('user-1', { isActive: false });
      expect(prisma.workAssignment.updateMany).toHaveBeenCalled();
    });

    it('moves up to their manager when deactivated', async () => {
      await service.update('user-1', { isActive: false });
      expect(prisma.user.updateMany).toHaveBeenCalledWith(movedUp);
    });

    it('moves up to their manager when deleted', async () => {
      await service.remove('user-1', actor());
      expect(prisma.user.updateMany).toHaveBeenCalledWith(movedUp);
    });

    it('stays put on any other change', async () => {
      await service.update('user-1', { name: 'Ana María' });
      expect(prisma.user.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('somebody holding equipment', () => {
    beforeEach(() => {
      prisma.user.findUnique.mockResolvedValue(user());
      prisma.user.findMany.mockResolvedValue([{ id: 'user-1' }]);
    });

    it('is not deactivated by an edit (409)', async () => {
      await expect(
        service.update('user-1', { isActive: false }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('is not deleted (409)', async () => {
      await expect(service.remove('user-1', actor())).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.user.delete).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe('assertCanOffboard', () => {
    it('never allows the root user nor oneself', async () => {
      prisma.user.findUnique.mockResolvedValue(rootUser());
      await expect(
        service.assertCanOffboard('root-1', actor()),
      ).rejects.toThrow(ForbiddenException);
      prisma.user.findUnique.mockResolvedValue(user({ id: 'admin-1' }));
      await expect(
        service.assertCanOffboard('admin-1', actor()),
      ).rejects.toThrow(ForbiddenException);
    });

    it('blocks a target with permissions the actor lacks', async () => {
      prisma.user.findUnique.mockResolvedValue(user({ role: ADMIN_ROLE }));
      prisma.role.findUnique.mockResolvedValue({
        ...ADMIN_ROLE,
        permissions: [{ action: 'roles:update' }],
      });
      await expect(
        service.assertCanOffboard('user-1', actor()),
      ).rejects.toThrow(ForbiddenException);
    });

    it('hides users of other branches', async () => {
      prisma.user.findUnique.mockResolvedValue(
        user({ branches: [{ id: 'branch-b' }] }),
      );
      await expect(
        service.assertCanOffboard(
          'user-1',
          actor({ branches: [{ id: 'branch-a', name: 'A' }] }),
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('createWithPlace', () => {
    const dto = {
      email: 'nuevo@dyra.com',
      password: 'Secreta123',
      name: 'Nuevo',
      roleId: USER_ROLE.id,
      organization: { managerId: 'boss' },
    };
    const withPermissions = (permissions: string[]) =>
      actor({ role: { id: 'r', name: 'RH', permissions } });

    beforeEach(() => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.role.findUnique.mockResolvedValue({
        ...USER_ROLE,
        permissions: [],
      });
      prisma.user.create.mockResolvedValue({ id: 'new-1' });
    });

    it('needs org-chart:update to choose the place', async () => {
      await expect(
        service.createWithPlace(dto, withPermissions(['users:create'])),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('places the new user through the org chart rules', async () => {
      const hr = withPermissions(['users:create', 'org-chart:update']);
      await service.createWithPlace(dto, hr);
      expect(orgChart.placeIn).toHaveBeenCalledWith(
        prisma,
        ['new-1'],
        dto.organization,
        hr,
      );
      const { data } = (
        prisma.user.create.mock.calls as [{ data: object }][]
      )[0][0];
      expect(data).not.toHaveProperty('organization');
      expect(data).not.toHaveProperty('managerId');
    });

    it('creates without a place and without the permission', async () => {
      await service.createWithPlace(
        { ...dto, organization: undefined },
        withPermissions(['users:create']),
      );
      expect(prisma.user.create).toHaveBeenCalled();
      expect(orgChart.placeIn).not.toHaveBeenCalled();
    });
  });

  it('PATCH /users does not accept a place in the org chart', async () => {
    const errors = await validate(
      plainToInstance(UpdateUserDto, {
        organization: { managerId: 'boss' },
      }),
      { whitelist: true, forbidNonWhitelisted: true },
    );
    expect(errors.map((e) => e.property)).toEqual(['organization']);
  });

  it('does not let the home branch be removed from the user', async () => {
    prisma.user.findUnique.mockResolvedValue(
      user({
        primaryBranchId: 'branch-a',
        branches: [{ id: 'branch-a' }, { id: 'branch-b' }],
      }),
    );
    await expect(
      service.update('user-1', { branchIds: ['branch-b'] }),
    ).rejects.toThrow(ConflictException);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  describe('authorization (actor)', () => {
    const BRANCH_A = { id: 'branch-a', name: 'A' };
    const BRANCH_B = { id: 'branch-b', name: 'B' };

    it('blocks a non-root admin from touching the root user', async () => {
      prisma.user.findUnique.mockResolvedValue(rootUser());
      await expect(
        service.update('root-1', { password: 'Nueva1234' }, actor()),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('lets the root user edit itself', async () => {
      prisma.user.findUnique.mockResolvedValue(rootUser());
      await expect(
        service.update(
          'root-1',
          { name: 'Root' },
          actor({ id: 'root-1', email: ROOT_EMAIL }),
        ),
      ).resolves.toBeDefined();
    });

    it.each([
      ['role', { roleId: ADMIN_ROLE.id }],
      ['branches', { branchIds: ['branch-x'] }],
      ['password', { password: 'Nueva1234' }],
      ['active flag', { isActive: false }],
    ])('blocks self-changing %s', async (_, dto) => {
      prisma.user.findUnique.mockResolvedValue(user({ id: 'admin-1' }));
      prisma.role.findUnique.mockResolvedValue({
        ...ADMIN_ROLE,
        permissions: [],
      });
      await expect(
        service.update('admin-1', dto, actor({ id: 'admin-1' })),
      ).rejects.toThrow(ForbiddenException);
    });

    it('lets a user save their own profile with unchanged role and branches', async () => {
      prisma.user.findUnique.mockResolvedValue(
        user({ id: 'admin-1', branches: [BRANCH_A] }),
      );
      prisma.role.findUnique.mockResolvedValue({
        ...USER_ROLE,
        permissions: [],
      });
      await expect(
        service.update(
          'admin-1',
          {
            name: 'Nuevo',
            roleId: USER_ROLE.id,
            branchIds: [BRANCH_A.id],
            isActive: true,
          },
          actor({ id: 'admin-1', branches: [BRANCH_A] }),
        ),
      ).resolves.toBeDefined();
    });

    it('blocks granting a role with permissions the actor lacks', async () => {
      prisma.user.findUnique.mockResolvedValue(user());
      prisma.role.findUnique.mockImplementation(
        ({ where }: { where: { id: string } }) =>
          where.id === ADMIN_ROLE.id
            ? { ...ADMIN_ROLE, permissions: [{ action: 'roles:update' }] }
            : { ...USER_ROLE, permissions: [] },
      );
      await expect(
        service.update('user-1', { roleId: ADMIN_ROLE.id }, actor()),
      ).rejects.toThrow(ForbiddenException);
    });

    it('blocks a branch-scoped actor from making a user global', async () => {
      prisma.user.findUnique.mockResolvedValue(user({ branches: [BRANCH_A] }));
      prisma.role.findUnique.mockResolvedValue({
        ...USER_ROLE,
        permissions: [],
      });
      await expect(
        service.update(
          'user-1',
          { branchIds: [] },
          actor({ branches: [BRANCH_A] }),
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('hides users of other branches from a branch-scoped actor', async () => {
      prisma.user.findUnique.mockResolvedValue(user({ branches: [BRANCH_B] }));
      await expect(
        service.findOne('user-1', actor({ branches: [BRANCH_A] })),
      ).rejects.toThrow(NotFoundException);
    });

    it('blocks creating a user in a foreign branch', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.role.findUnique.mockResolvedValue({
        ...USER_ROLE,
        permissions: [],
      });
      await expect(
        service.create(
          {
            email: 'x@dyra.com',
            password: 'Secreta123',
            name: 'X',
            roleId: USER_ROLE.id,
            branchIds: [BRANCH_B.id],
          },
          undefined,
          actor({ branches: [BRANCH_A] }),
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
