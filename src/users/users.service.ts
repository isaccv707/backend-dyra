import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'prisma/prisma/prisma.service';
import { handleDatabaseErrors } from '../common/handle-db-errors';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { PaginatedQueryDto } from '../common/dto/paginated-query.dto';
import {
  buildPaginatedQuery,
  paginatedResponse,
} from '../common/utils/paginate.util';
import type { RequestUser } from '../auth/interfaces/request-user.interface';
import { OrgChartService } from '../org-chart/org-chart.service';
import { reassignReports } from '../org-chart/utils/org-hierarchy.util';
import { closeWorkAssignments } from '../attendance/utils/close-assignments.util';
import { findEquipmentHolders } from './utils/equipment-holder.util';

const USER_SELECT = {
  id: true,
  email: true,
  name: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  role: {
    select: {
      id: true,
      name: true,
      description: true,
    },
  },
  branches: {
    select: { id: true, name: true },
  },
  position: true,
  primaryBranchId: true,
  department: { select: { id: true, name: true } },
  manager: { select: { id: true, name: true } },
  hasSignedResponsibility: true,
  hasSignedVehicleResponsibility: true,
} satisfies Prisma.UserSelect;

const ADMIN_ROLE_NAME = 'Administrador';
const BCRYPT_ROUNDS = 12;

const USER_ALLOWED_FIELDS = [
  'name',
  'email',
  'isActive',
  'createdAt',
  'updatedAt',
  'role.name',
  'position',
  'department.name',
  'manager.name',
];

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orgChart: OrgChartService,
  ) {}

  /**
   * `actor` is the authenticated admin. It is optional only for internal
   * system flows (e.g. an applied access-request ticket form), which run
   * their own authorization before calling this.
   */
  async create(
    createUserDto: Omit<CreateUserDto, 'organization'>,
    db: Prisma.TransactionClient = this.prisma,
    actor?: RequestUser,
  ) {
    const { password, roleId, branchIds, ...userData } = createUserDto;

    const existingUser = await db.user.findUnique({
      where: { email: userData.email },
    });
    if (existingUser) {
      throw new ConflictException(
        `User with email '${userData.email}' already exists`,
      );
    }

    const role = await db.role.findUnique({
      where: { id: roleId },
      include: { permissions: { select: { action: true } } },
    });
    if (!role) {
      throw new NotFoundException(`Role with ID '${roleId}' not found`);
    }

    if (actor) {
      this.assertCanGrantRole(actor, role);
      this.assertCanAssignBranches(actor, branchIds ?? []);
    }

    const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);

    try {
      return await db.user.create({
        data: {
          ...userData,
          password: hashedPassword,
          role: { connect: { id: roleId } },
          ...(branchIds?.length && {
            branches: { connect: branchIds.map((id) => ({ id })) },
          }),
        },
        select: USER_SELECT,
      });
    } catch (error) {
      handleDatabaseErrors(error, 'User');
    }
  }

  /** Account plus its place in the org chart, both or none. */
  async createWithPlace(dto: CreateUserDto, actor: RequestUser) {
    const { organization, ...account } = dto;
    const hasPlace = Object.values(organization ?? {}).some((v) => v != null);
    if (!organization || !hasPlace) {
      return this.create(account, undefined, actor);
    }
    // Choosing a manager is choosing who reviews the requests.
    if (!actor.role.permissions.includes('org-chart:update')) {
      throw new ForbiddenException(
        'No tienes permiso para asignar departamento, puesto o jefe directo',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const created = await this.create(account, tx, actor);
      await this.orgChart.placeIn(tx, [created!.id], organization, actor);
      return tx.user.findUniqueOrThrow({
        where: { id: created!.id },
        select: USER_SELECT,
      });
    });
  }

  async findAll(actor?: RequestUser) {
    return this.prisma.user.findMany({
      where: this.visibleUsersFilter(actor),
      select: USER_SELECT,
    });
  }

  async findAllPaginated(dto: PaginatedQueryDto, actor?: RequestUser) {
    const { skip, take, where, orderBy } = buildPaginatedQuery(dto, {
      searchFields: ['name', 'email', 'position'],
      defaultSort: { createdAt: 'desc' },
      allowedFields: USER_ALLOWED_FIELDS,
    });

    const scopedWhere: Prisma.UserWhereInput = {
      AND: [where as Prisma.UserWhereInput, this.visibleUsersFilter(actor)],
    };

    const [data, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        skip,
        take,
        where: scopedWhere,
        orderBy,
        select: USER_SELECT,
      }),
      this.prisma.user.count({ where: scopedWhere }),
    ]);

    return paginatedResponse(data, total, dto.page ?? 1, dto.limit ?? 10);
  }

  async findOne(id: string, actor?: RequestUser) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: USER_SELECT,
    });

    if (!user) {
      throw new NotFoundException(`User with ID '${id}' not found`);
    }

    if (actor && !this.isVisibleTo(actor, user)) {
      throw new NotFoundException(`User with ID '${id}' not found`);
    }

    return user;
  }

  async update(id: string, updateUserDto: UpdateUserDto, actor?: RequestUser) {
    const user = await this.findOne(id, actor);

    const { password, roleId, branchIds, ...userData } = updateUserDto;

    const isRootUser = this.isRootUser(user.email);

    if (actor) {
      await this.assertCanManage(actor, user);

      if (user.id === actor.id) {
        if (
          (roleId !== undefined && roleId !== user.role.id) ||
          (branchIds !== undefined &&
            !this.sameIds(
              branchIds,
              user.branches.map((b) => b.id),
            )) ||
          userData.isActive === false ||
          password !== undefined
        ) {
          throw new ForbiddenException(
            'No puedes cambiar tu propio rol, sucursales, estado o contraseña desde aquí',
          );
        }
      }

      if (
        branchIds !== undefined &&
        !this.sameIds(
          branchIds,
          user.branches.map((b) => b.id),
        )
      ) {
        this.assertCanAssignBranches(actor, branchIds);
      }
    }

    if (isRootUser) {
      if (userData.email !== undefined && userData.email !== user.email) {
        throw new ForbiddenException(
          'El email del usuario raíz del sistema no puede ser modificado',
        );
      }
      if (userData.isActive === false) {
        throw new ForbiddenException(
          'El usuario raíz del sistema no puede ser desactivado',
        );
      }
    }

    if (
      branchIds?.length &&
      user.primaryBranchId &&
      !branchIds.includes(user.primaryBranchId)
    ) {
      throw new ConflictException(
        'No puedes quitar la sucursal base del usuario; cámbiala primero en el organigrama',
      );
    }

    if (roleId) {
      const role = await this.prisma.role.findUnique({
        where: { id: roleId },
        include: { permissions: { select: { action: true } } },
      });
      if (!role) {
        throw new NotFoundException(`Role with ID '${roleId}' not found`);
      }
      if (isRootUser && role.name !== ADMIN_ROLE_NAME) {
        throw new ForbiddenException(
          `El usuario raíz del sistema debe conservar el rol ${ADMIN_ROLE_NAME}`,
        );
      }
      if (actor) this.assertCanGrantRole(actor, role);
    }

    const hashedPassword = password
      ? await bcrypt.hash(password, BCRYPT_ROUNDS)
      : undefined;

    try {
      const data: Prisma.UserUpdateInput = {
        ...userData,
        ...(hashedPassword && { password: hashedPassword }),
        // New password or deactivation revokes the user's open sessions.
        ...((hashedPassword || userData.isActive === false) && {
          tokenVersion: { increment: 1 },
        }),
        ...(roleId && { role: { connect: { id: roleId } } }),
        ...(branchIds !== undefined && {
          branches: { set: branchIds.map((id) => ({ id })) },
        }),
      };
      if (userData.isActive === false) {
        return await this.prisma.$transaction((tx) =>
          this.deactivate(tx, id, data),
        );
      }
      return await this.prisma.user.update({
        where: { id },
        data,
        select: USER_SELECT,
      });
    } catch (error) {
      handleDatabaseErrors(error, 'User');
    }
  }

  async remove(id: string, actor: RequestUser) {
    const currentUserId = actor.id;
    const user = await this.findOne(id, actor);

    if (this.isRootUser(user.email)) {
      throw new ForbiddenException(
        'El usuario raíz del sistema no puede ser eliminado',
      );
    }

    if (id === currentUserId) {
      throw new ForbiddenException('No puedes eliminar tu propio usuario');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.assertHoldsNothing(tx, id);
        await reassignReports(tx, id);
        return tx.user.delete({ where: { id }, select: USER_SELECT });
      });
    } catch (error) {
      // Users referenced by tickets, safeguards, etc. are deactivated instead.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2003'
      ) {
        return this.prisma.$transaction((tx) =>
          this.deactivate(tx, id, {
            isActive: false,
            tokenVersion: { increment: 1 },
          }),
        );
      }
      handleDatabaseErrors(error, 'User');
    }
  }

  /** Same rules as editing: never the root user nor oneself. */
  async assertCanOffboard(id: string, actor: RequestUser) {
    const user = await this.findOne(id, actor);
    if (this.isRootUser(user.email)) {
      throw new ForbiddenException(
        'El usuario raíz del sistema no puede darse de baja',
      );
    }
    if (id === actor.id) {
      throw new ForbiddenException('No puedes darte de baja a ti mismo');
    }
    await this.assertCanManage(actor, user);
    return user;
  }

  /**
   * Deactivates the user; their team moves up to their own manager and their
   * shift ends (no absences after leaving).
   */
  async deactivate(
    tx: Prisma.TransactionClient,
    id: string,
    data: Prisma.UserUpdateInput,
  ) {
    await this.assertHoldsNothing(tx, id);
    await reassignReports(tx, id);
    await closeWorkAssignments(tx, id);
    return tx.user.update({ where: { id }, data, select: USER_SELECT });
  }

  /** Equipment must be released on purpose (offboard), never silently. */
  private async assertHoldsNothing(tx: Prisma.TransactionClient, id: string) {
    if ((await findEquipmentHolders(tx, [id])).length) {
      throw new ConflictException(
        'El usuario tiene equipo, vehículo o resguardo vigente; usa "Dar de baja" para liberarlos',
      );
    }
  }

  // ── Authorization helpers ────────────────────────────────────────────
  // A user with no branches is global. Only global actors may see or manage
  // global users; branch-scoped actors manage users whose branches are a
  // subset of their own. Nobody but the root user may manage the root user,
  // and nobody may grant permissions they do not hold themselves.

  private sameIds(a: string[], b: string[]) {
    const set = new Set(a);
    return set.size === new Set(b).size && b.every((id) => set.has(id));
  }

  private isGlobal(u: { branches?: { id: string }[] }) {
    return (u.branches?.length ?? 0) === 0;
  }

  private visibleUsersFilter(actor?: RequestUser): Prisma.UserWhereInput {
    if (!actor || this.isGlobal(actor)) return {};
    const ids = actor.branches.map((b) => b.id);
    return {
      branches: { some: {} },
      NOT: { branches: { some: { id: { notIn: ids } } } },
    };
  }

  private isVisibleTo(
    actor: RequestUser,
    target: { id: string; branches: { id: string }[] },
  ) {
    if (target.id === actor.id || this.isGlobal(actor)) return true;
    if (this.isGlobal(target)) return false;
    const ids = new Set(actor.branches.map((b) => b.id));
    return target.branches.every((b) => ids.has(b.id));
  }

  private async assertCanManage(
    actor: RequestUser,
    target: {
      id: string;
      email: string;
      role: { id: string };
      branches: { id: string }[];
    },
  ) {
    if (this.isRootUser(actor.email)) return;

    if (this.isRootUser(target.email)) {
      throw new ForbiddenException(
        'Solo el usuario raíz puede modificar al usuario raíz',
      );
    }
    if (!this.isVisibleTo(actor, target)) {
      throw new ForbiddenException('No tienes acceso a este usuario');
    }
    if (target.id === actor.id) return;

    const targetRole = await this.prisma.role.findUnique({
      where: { id: target.role.id },
      include: { permissions: { select: { action: true } } },
    });
    if (targetRole) this.assertCanGrantRole(actor, targetRole);
  }

  private assertCanGrantRole(
    actor: RequestUser,
    role: { name: string; permissions?: { action: string }[] },
  ) {
    if (this.isRootUser(actor.email)) return;
    const held = new Set(actor.role.permissions);
    const missing = (role.permissions ?? []).some((p) => !held.has(p.action));
    if (missing) {
      throw new ForbiddenException(
        `No puedes asignar o administrar el rol ${role.name}: tiene permisos que tú no tienes`,
      );
    }
  }

  private assertCanAssignBranches(actor: RequestUser, branchIds: string[]) {
    if (this.isGlobal(actor)) return;
    if (branchIds.length === 0) {
      throw new ForbiddenException(
        'Solo un usuario global puede crear usuarios sin sucursal (globales)',
      );
    }
    const ids = new Set(actor.branches.map((b) => b.id));
    if (branchIds.some((id) => !ids.has(id))) {
      throw new ForbiddenException('No tienes acceso a esta sucursal');
    }
  }

  private isRootUser(email: string) {
    const rootEmail = process.env.ADMIN_EMAIL;
    return !!rootEmail && email.toLowerCase() === rootEmail.toLowerCase();
  }
}
