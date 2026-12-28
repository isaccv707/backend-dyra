import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AttendanceZoneKind, Prisma, WorkMode } from '@prisma/client';
import { PrismaService } from 'prisma/prisma/prisma.service';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';
import {
  assertBranchAccess,
  userBranchFilter,
} from 'src/common/utils/branch-access.util';
import { handleDatabaseErrors } from 'src/common/handle-db-errors';
import {
  BulkWorkAssignmentDto,
  CreateAttendanceZoneDto,
  FindAttendanceZonesDto,
  FindWorkAssignmentsDto,
  UpdateAttendanceZoneDto,
  UpsertAttendancePolicyDto,
  WorkAssignmentInputDto,
} from '../dto/attendance-config.dto';
import { dateOnlyToDate, dateToDateOnly } from '../utils/day-mode.util';
import { toLocalDate } from '../utils/work-sessions.util';
import { startOfLocalDay } from 'src/tickets/constants/business-hours';
import { MAX_ASSIGNMENT_PAST_DAYS } from '../attendance.constants';
import {
  ASSIGNMENT_SELECT,
  AttendanceContextService,
} from './attendance-context.service';
import { AttendanceQueryService } from './attendance-query.service';

const DAY_MS = 24 * 60 * 60 * 1000;

const REF = { select: { id: true, name: true } } as const;

export const ZONE_INCLUDE = {
  branch: REF,
  user: REF,
} satisfies Prisma.AttendanceZoneInclude;

type AssignmentRow = Prisma.WorkAssignmentGetPayload<{
  select: typeof ASSIGNMENT_SELECT;
}>;

/** Date-only columns go out as `YYYY-MM-DD` (see ../CLAUDE.md, Dates). */
const toAssignmentResponse = (a: AssignmentRow | null | undefined) =>
  a
    ? {
        id: a.id,
        workMode: a.workMode,
        remoteWeekdays: a.remoteWeekdays,
        effectiveFrom: dateToDateOnly(a.effectiveFrom),
        effectiveTo: a.effectiveTo ? dateToDateOnly(a.effectiveTo) : null,
        scheduleId: a.scheduleId,
        schedule: a.schedule
          ? { id: a.schedule.id, name: a.schedule.name }
          : null,
      }
    : null;

/** Zones, branch policies and work-mode assignments (attendance:configure). */
@Injectable()
export class AttendanceConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly context: AttendanceContextService,
    private readonly query: AttendanceQueryService,
  ) {}

  // ── Zones ────────────────────────────────────────────────────────────────

  findZones(dto: FindAttendanceZonesDto, actor: RequestUser) {
    return this.prisma.attendanceZone.findMany({
      where: {
        ...userBranchFilter(actor, dto.branchId),
        ...(dto.kind && { kind: dto.kind }),
        ...(dto.userId && { userId: dto.userId }),
      },
      include: ZONE_INCLUDE,
      orderBy: [{ kind: 'asc' }, { name: 'asc' }],
    });
  }

  async createZone(dto: CreateAttendanceZoneDto, actor: RequestUser) {
    assertBranchAccess(actor, dto.branchId);
    await this.assertActiveBranch(dto.branchId);

    if (dto.kind === AttendanceZoneKind.REMOTE_BASE) {
      if (!dto.userId) {
        throw new BadRequestException(
          'Indica el colaborador dueño del punto remoto',
        );
      }
      if (dto.userId === actor.id) {
        throw new ForbiddenException(
          'No puedes registrar tu propio punto remoto',
        );
      }
      await this.assertUserInBranch(dto.userId, dto.branchId);
    } else if (dto.userId) {
      throw new BadRequestException(
        'Una zona de sucursal no se asigna a un colaborador',
      );
    }

    try {
      return await this.prisma.attendanceZone.create({
        data: {
          kind: dto.kind,
          name: dto.name.trim(),
          latitude: dto.latitude,
          longitude: dto.longitude,
          radiusM: dto.radiusM,
          branchId: dto.branchId,
          userId: dto.userId ?? null,
          createdById: actor.id,
        },
        include: ZONE_INCLUDE,
      });
    } catch (error) {
      handleDatabaseErrors(error, 'AttendanceZone', {
        notFound: 'Zona no encontrada',
      });
    }
  }

  async updateZone(
    id: string,
    dto: UpdateAttendanceZoneDto,
    actor: RequestUser,
  ) {
    const zone = await this.prisma.attendanceZone.findUnique({
      where: { id },
      select: { branchId: true, userId: true },
    });
    if (!zone) throw new NotFoundException('Zona no encontrada');
    assertBranchAccess(actor, zone.branchId);
    if (zone.userId === actor.id) {
      throw new ForbiddenException('No puedes editar tu propio punto remoto');
    }

    try {
      return await this.prisma.attendanceZone.update({
        where: { id },
        data: { ...dto, ...(dto.name && { name: dto.name.trim() }) },
        include: ZONE_INCLUDE,
      });
    } catch (error) {
      handleDatabaseErrors(error, 'AttendanceZone', {
        notFound: 'Zona no encontrada',
      });
    }
  }

  // ── Policies ─────────────────────────────────────────────────────────────

  async getPolicy(branchId: string, actor: RequestUser) {
    assertBranchAccess(actor, branchId);
    await this.assertActiveBranch(branchId);
    const stored = await this.prisma.attendancePolicy.findUnique({
      where: { branchId },
      select: { id: true },
    });
    return {
      branchId,
      isDefault: !stored,
      ...(await this.context.getPolicy(branchId)),
    };
  }

  async upsertPolicy(
    branchId: string,
    dto: UpsertAttendancePolicyDto,
    actor: RequestUser,
  ) {
    assertBranchAccess(actor, branchId);
    await this.assertActiveBranch(branchId);
    const data = { ...dto, updatedById: actor.id };
    const policy = await this.prisma.attendancePolicy.upsert({
      where: { branchId },
      create: { branchId, ...data },
      update: data,
      select: {
        branchId: true,
        photoMode: true,
        noteMode: true,
        remoteRequiresBase: true,
        overtimeThresholdMin: true,
      },
    });
    return { ...policy, isDefault: false };
  }

  // ── Work-mode assignments ────────────────────────────────────────────────

  /** Users that punch in scope, with their current and next assignment. */
  async findAssignments(dto: FindWorkAssignmentsDto, actor: RequestUser) {
    const users = await this.query.listUsers(dto, actor);
    const today = dateOnlyToDate(toLocalDate(new Date()));

    const rows = await this.prisma.workAssignment.findMany({
      where: {
        userId: { in: users.map((u) => u.id) },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: today } }],
      },
      select: { ...ASSIGNMENT_SELECT, userId: true },
      orderBy: { effectiveFrom: 'asc' },
    });

    return users.map((user) => {
      const own = rows.filter((r) => r.userId === user.id);
      return {
        user,
        current: toAssignmentResponse(
          own.find((r) => r.effectiveFrom <= today),
        ),
        upcoming: toAssignmentResponse(
          own.find((r) => r.effectiveFrom > today),
        ),
      };
    });
  }

  async setAssignment(
    userId: string,
    dto: WorkAssignmentInputDto,
    actor: RequestUser,
  ) {
    const input = this.normalizeAssignment(dto);
    const scheduleBranchId = await this.assertUsableSchedule(
      input.scheduleId,
      actor,
    );
    await this.assertCanManageUser(userId, actor, scheduleBranchId);

    const created = await this.prisma.$transaction((tx) =>
      this.applyAssignment(tx, userId, input, actor),
    );
    return toAssignmentResponse(created);
  }

  async setAssignments(dto: BulkWorkAssignmentDto, actor: RequestUser) {
    const input = this.normalizeAssignment(dto);
    const scheduleBranchId = await this.assertUsableSchedule(
      input.scheduleId,
      actor,
    );
    for (const userId of dto.userIds) {
      await this.assertCanManageUser(userId, actor, scheduleBranchId);
    }

    await this.prisma.$transaction(async (tx) => {
      for (const userId of dto.userIds) {
        await this.applyAssignment(tx, userId, input, actor);
      }
    });
    return { updated: dto.userIds.length };
  }

  /**
   * Opens a new assignment from `effectiveFrom` (up to
   * MAX_ASSIGNMENT_PAST_DAYS back): drops the ones starting that day or later
   * and closes the one in force the day before.
   */
  private async applyAssignment(
    tx: Prisma.TransactionClient,
    userId: string,
    input: NormalizedAssignment,
    actor: RequestUser,
  ) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`work-assignment:${userId}`}))`;
    const from = input.effectiveFrom;
    const dayBefore = new Date(from.getTime() - DAY_MS);
    await this.assertCanReplace(tx, userId, from, actor);

    await tx.workAssignment.deleteMany({
      where: { userId, effectiveFrom: { gte: from } },
    });
    await tx.workAssignment.updateMany({
      where: {
        userId,
        effectiveFrom: { lt: from },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: from } }],
      },
      data: { effectiveTo: dayBefore },
    });
    return tx.workAssignment.create({
      data: {
        userId,
        workMode: input.workMode,
        remoteWeekdays: input.remoteWeekdays,
        scheduleId: input.scheduleId,
        effectiveFrom: from,
        createdById: actor.id,
      },
      select: ASSIGNMENT_SELECT,
    });
  }

  /**
   * Somebody shared between branches: an actor scoped to one of them can't
   * end or drop a shift that belongs to a branch they don't manage.
   */
  private async assertCanReplace(
    tx: Prisma.TransactionClient,
    userId: string,
    from: Date,
    actor: RequestUser,
  ) {
    if (actor.branches.length === 0) return;
    const foreign = await tx.workAssignment.findFirst({
      where: {
        userId,
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: from } }],
        schedule: { branchId: { notIn: actor.branches.map((b) => b.id) } },
      },
      select: { user: { select: { name: true } } },
    });
    if (foreign) {
      throw new ForbiddenException(
        `${foreign.user.name} tiene un turno de otra sucursal en esas fechas; solo quien administra esa sucursal puede cambiarlo`,
      );
    }
  }

  private normalizeAssignment(dto: WorkAssignmentInputDto) {
    const today = toLocalDate(new Date());
    const effectiveFrom = dto.effectiveFrom ?? today;
    // Late setups (a new hire, a forgotten shift) may fix the current pay
    // period; reports recompute those days, nothing is materialized.
    const earliest = toLocalDate(
      startOfLocalDay(today, -MAX_ASSIGNMENT_PAST_DAYS),
    );
    if (effectiveFrom < earliest) {
      throw new BadRequestException(
        `La modalidad solo puede aplicarse hasta ${MAX_ASSIGNMENT_PAST_DAYS} días atrás`,
      );
    }

    const hybrid = dto.workMode === WorkMode.HYBRID;
    const remoteWeekdays = hybrid
      ? [...(dto.remoteWeekdays ?? [])].sort((a, b) => a - b)
      : [];
    if (
      hybrid &&
      (remoteWeekdays.length === 0 || remoteWeekdays.length === 7)
    ) {
      throw new BadRequestException(
        'La modalidad híbrida necesita entre 1 y 6 días remotos',
      );
    }

    return {
      workMode: dto.workMode,
      remoteWeekdays,
      scheduleId: dto.scheduleId ?? null,
      effectiveFrom: dateOnlyToDate(effectiveFrom),
    };
  }

  /**
   * The target must be active and share a branch with the actor (a global
   * actor manages anyone). Nobody sets their own work mode.
   */
  /** Active schedule of a branch of the actor; returns its branch. */
  private async assertUsableSchedule(
    scheduleId: string | null,
    actor: RequestUser,
  ) {
    if (!scheduleId) return null;
    const schedule = await this.prisma.workSchedule.findUnique({
      where: { id: scheduleId },
      select: { branchId: true, isActive: true },
    });
    if (!schedule || !schedule.isActive) {
      throw new NotFoundException('Turno no encontrado o inactivo');
    }
    assertBranchAccess(actor, schedule.branchId);
    return schedule.branchId;
  }

  private async assertCanManageUser(
    userId: string,
    actor: RequestUser,
    scheduleBranchId: string | null = null,
  ) {
    if (userId === actor.id) {
      throw new ForbiddenException('No puedes cambiar tu propia modalidad');
    }
    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isActive: true, branches: { select: { id: true } } },
    });
    if (!target || !target.isActive) {
      throw new NotFoundException('Usuario no encontrado o inactivo');
    }
    const actorBranches = actor.branches.map((b) => b.id);
    if (
      actorBranches.length > 0 &&
      !target.branches.some((b) => actorBranches.includes(b.id))
    ) {
      throw new NotFoundException('Usuario no encontrado o inactivo');
    }
    if (
      scheduleBranchId &&
      !target.branches.some((b) => b.id === scheduleBranchId)
    ) {
      throw new BadRequestException(
        'El turno es de una sucursal a la que el colaborador no pertenece',
      );
    }
  }

  private async assertUserInBranch(userId: string, branchId: string) {
    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isActive: true, branches: { select: { id: true } } },
    });
    if (!target || !target.isActive) {
      throw new NotFoundException('Usuario no encontrado o inactivo');
    }
    if (!target.branches.some((b) => b.id === branchId)) {
      throw new BadRequestException(
        'El colaborador no pertenece a esta sucursal',
      );
    }
  }

  private async assertActiveBranch(branchId: string) {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { isActive: true },
    });
    if (!branch || !branch.isActive) {
      throw new NotFoundException('Sucursal no encontrada o inactiva');
    }
  }
}

type NormalizedAssignment = ReturnType<
  AttendanceConfigService['normalizeAssignment']
>;
