import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'prisma/prisma/prisma.service';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';
import { assertBranchAccess } from 'src/common/utils/branch-access.util';
import { findEquipmentHolders } from 'src/users/utils/equipment-holder.util';
import {
  FindManagersDto,
  FindOrgChartDto,
  PlaceMemberDto,
} from './dto/org-chart.dto';
import {
  findAncestorIds,
  findDescendantIds,
  lockOrgChart,
} from './utils/org-hierarchy.util';

const MANAGER_RESULTS = 20;
const REF = { select: { id: true, name: true } } as const;

// Never the email or role: org-chart:read is a wide permission.
const NODE_SELECT = {
  id: true,
  name: true,
  position: true,
  managerId: true,
  departmentId: true,
  department: REF,
  primaryBranchId: true,
  _count: { select: { directReports: { where: { isActive: true } } } },
} satisfies Prisma.UserSelect;

type NodeRow = Prisma.UserGetPayload<{ select: typeof NODE_SELECT }>;

const toNode = ({ _count, ...user }: NodeRow, external: boolean) => ({
  ...user,
  reportsCount: _count.directReports,
  external,
});

interface Member {
  id: string;
  primaryBranchId: string | null;
  department: { id: string; branchId: string } | null;
  branches: { id: string }[];
}

/**
 * Who belongs to which department and who reports to whom. `User.managerId` is
 * the only source of the hierarchy and also decides who reviews requests, so
 * nobody places themselves.
 */
@Injectable()
export class OrgChartService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(dto: FindOrgChartDto, actor: RequestUser) {
    const rows = await this.prisma.user.findMany({
      where: {
        isActive: true,
        ...this.branchScope(dto.branchId, actor),
        ...(dto.departmentId && { departmentId: dto.departmentId }),
      },
      select: NODE_SELECT,
      orderBy: { name: 'asc' },
    });

    const listed = new Set(rows.map((r) => r.id));
    const missing = new Set(
      rows.flatMap((r) =>
        r.managerId && !listed.has(r.managerId) ? [r.managerId] : [],
      ),
    );
    const managers = missing.size
      ? await this.prisma.user.findMany({
          where: { id: { in: [...missing] } },
          select: NODE_SELECT,
          orderBy: { name: 'asc' },
        })
      : [];

    return [
      ...rows.map((r) => toNode(r, false)),
      ...managers.map((r) => toNode(r, true)),
    ];
  }

  async findManagers(dto: FindManagersDto) {
    const excluded = dto.excludeUserId
      ? [
          dto.excludeUserId,
          ...(await findDescendantIds(this.prisma, dto.excludeUserId)),
        ]
      : [];
    const search = dto.search?.trim();
    return this.prisma.user.findMany({
      where: {
        isActive: true,
        ...(excluded.length && { id: { notIn: excluded } }),
        ...(search && {
          name: { contains: search, mode: Prisma.QueryMode.insensitive },
        }),
      },
      select: {
        id: true,
        name: true,
        position: true,
        department: REF,
        primaryBranch: REF,
      },
      orderBy: { name: 'asc' },
      take: MANAGER_RESULTS,
    });
  }

  /** Applies the same placement to every user, all or nothing. */
  place(userIds: string[], dto: PlaceMemberDto, actor: RequestUser) {
    return this.prisma.$transaction((tx) =>
      this.placeIn(tx, userIds, dto, actor),
    );
  }

  /** Same, inside the caller's transaction (creating a user). */
  async placeIn(
    tx: Prisma.TransactionClient,
    userIds: string[],
    dto: PlaceMemberDto,
    actor: RequestUser,
  ) {
    if (userIds.includes(actor.id) && !this.isRootUser(actor)) {
      throw new ForbiddenException(
        'No puedes cambiar tu propio departamento, puesto o jefe directo',
      );
    }
    // The manager reviews their requests: picking yourself grants that power.
    if (dto.managerId === actor.id && !this.canBecomeManager(actor)) {
      throw new ForbiddenException(
        'Solo quien puede aprobar solicitudes de asistencia puede asignarse como jefe directo',
      );
    }

    await lockOrgChart(tx);

    const members = await tx.user.findMany({
      where: { id: { in: userIds }, isActive: true },
      select: {
        id: true,
        primaryBranchId: true,
        department: { select: { id: true, branchId: true } },
        branches: { select: { id: true } },
      },
    });
    if (members.length !== userIds.length) {
      throw new NotFoundException('Usuario no encontrado o inactivo');
    }
    for (const member of members) this.assertCanPlace(actor, member);

    const department = await this.resolveDepartment(tx, dto.departmentId);
    if (dto.managerId) {
      await this.assertValidManager(tx, dto.managerId, userIds);
    }

    const places = members.map((member) => ({
      member,
      place: this.resolvePlace(member, dto, department, actor),
    }));
    await this.assertNotMovingEquipment(tx, places);

    for (const { member, place } of places) {
      await tx.user.update({
        where: { id: member.id },
        data: {
          ...place,
          ...(dto.managerId !== undefined && { managerId: dto.managerId }),
          ...(dto.position !== undefined && { position: dto.position }),
        },
      });
    }
    return { updated: members.length };
  }

  /**
   * People whose home branch is in scope, plus those without one that only
   * their access branches place (still to be organized). Global users without
   * a home branch are only listed to global actors.
   */
  private branchScope(
    branchId: string | undefined,
    actor: RequestUser,
  ): Prisma.UserWhereInput {
    if (branchId) assertBranchAccess(actor, branchId);
    const allowed = actor.branches.map((b) => b.id);
    const isGlobal = allowed.length === 0;
    if (!branchId && isGlobal) return {};

    const ids = branchId ? [branchId] : allowed;
    return {
      OR: [
        { primaryBranchId: { in: ids } },
        { primaryBranchId: null, branches: { some: { id: { in: ids } } } },
        ...(isGlobal
          ? [{ primaryBranchId: null, branches: { none: {} } }]
          : []),
      ],
    };
  }

  /** Home branch in reach or, without one, every access branch in reach. */
  private assertCanPlace(actor: RequestUser, member: Member) {
    if (actor.branches.length === 0) return;
    if (member.primaryBranchId) {
      assertBranchAccess(actor, member.primaryBranchId);
      return;
    }
    const allowed = new Set(actor.branches.map((b) => b.id));
    if (
      member.branches.length === 0 ||
      member.branches.some((b) => !allowed.has(b.id))
    ) {
      throw new ForbiddenException('No tienes acceso a este usuario');
    }
  }

  private async resolveDepartment(
    tx: Prisma.TransactionClient,
    departmentId: string | null | undefined,
  ) {
    if (!departmentId) return null;
    const department = await tx.department.findUnique({
      where: { id: departmentId },
      select: { id: true, branchId: true, isActive: true },
    });
    if (!department?.isActive) {
      throw new BadRequestException(
        'El departamento no existe o está inactivo',
      );
    }
    return department;
  }

  private async assertValidManager(
    tx: Prisma.TransactionClient,
    managerId: string,
    userIds: string[],
  ) {
    if (userIds.includes(managerId)) {
      throw new BadRequestException('Una persona no puede ser su propio jefe');
    }
    const manager = await tx.user.findUnique({
      where: { id: managerId },
      select: { isActive: true },
    });
    if (!manager?.isActive) {
      throw new BadRequestException(
        'El jefe directo no existe o está inactivo',
      );
    }
    const ancestors = new Set(await findAncestorIds(tx, managerId));
    if (userIds.some((id) => ancestors.has(id))) {
      throw new BadRequestException(
        'El jefe directo elegido depende de esta persona; se formaría un ciclo',
      );
    }
  }

  /** Equipment and safeguards belong to the holder's home branch. */
  private async assertNotMovingEquipment(
    tx: Prisma.TransactionClient,
    places: { member: Member; place: { primaryBranchId?: string | null } }[],
  ) {
    const moving = places
      .filter(
        ({ member, place }) =>
          member.primaryBranchId &&
          place.primaryBranchId !== undefined &&
          place.primaryBranchId !== member.primaryBranchId,
      )
      .map(({ member }) => member.id);
    if (!moving.length) return;
    if ((await findEquipmentHolders(tx, moving)).length) {
      throw new ConflictException(
        'No se puede cambiar la sucursal base de quien tiene equipo, vehículo o resguardo vigente; libéralos primero',
      );
    }
  }

  /** Home branch and department after the change, always consistent. */
  private resolvePlace(
    member: Member,
    dto: PlaceMemberDto,
    department: { id: string; branchId: string } | null,
    actor: RequestUser,
  ): { primaryBranchId?: string | null; departmentId?: string | null } {
    if (dto.primaryBranchId === undefined && dto.departmentId === undefined) {
      return {};
    }

    // The first department also sets the home branch.
    const primaryBranchId =
      dto.primaryBranchId !== undefined
        ? dto.primaryBranchId
        : (member.primaryBranchId ?? department?.branchId ?? null);

    if (primaryBranchId && primaryBranchId !== member.primaryBranchId) {
      assertBranchAccess(actor, primaryBranchId);
      if (
        member.branches.length > 0 &&
        !member.branches.some((b) => b.id === primaryBranchId)
      ) {
        throw new BadRequestException(
          'La sucursal base debe ser una de las sucursales del usuario',
        );
      }
    }
    if (department && department.branchId !== primaryBranchId) {
      throw new BadRequestException(
        'El departamento debe ser de la sucursal base del usuario',
      );
    }

    // Moving to another branch leaves the old department.
    const current =
      member.department?.branchId === primaryBranchId
        ? (member.department?.id ?? null)
        : null;
    return {
      primaryBranchId,
      departmentId:
        dto.departmentId !== undefined ? (department?.id ?? null) : current,
    };
  }

  private canBecomeManager(user: RequestUser) {
    return (
      this.isRootUser(user) ||
      user.role.permissions.includes('attendance:approve')
    );
  }

  /** The root user has nobody above who could place them. */
  private isRootUser(user: RequestUser) {
    const root = process.env.ADMIN_EMAIL;
    return !!root && user.email.toLowerCase() === root.toLowerCase();
  }
}
