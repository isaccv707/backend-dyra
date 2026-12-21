import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'prisma/prisma/prisma.service';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';
import {
  assertBranchAccess,
  userBranchFilter,
} from 'src/common/utils/branch-access.util';
import { handleDatabaseErrors } from 'src/common/handle-db-errors';
import {
  ApplyOfficialHolidaysDto,
  CreateHolidayDto,
  CreateWorkScheduleDto,
  FindHolidaysDto,
  FindWorkSchedulesDto,
  UpdateWorkScheduleDto,
  WorkScheduleDayDto,
} from '../dto/attendance-schedule.dto';
import { dateOnlyToDate, dateToDateOnly } from '../utils/day-mode.util';
import { MAX_SCHEDULE_SPAN_MIN } from '../utils/day-metrics.util';
import { officialHolidays } from '../utils/official-holidays.util';

export const SCHEDULE_DAY_SELECT = {
  weekday: true,
  startMinute: true,
  endMinute: true,
  lateToleranceMin: true,
  breakMinutes: true,
} satisfies Prisma.WorkScheduleDaySelect;

export const SCHEDULE_INCLUDE = {
  days: { select: SCHEDULE_DAY_SELECT, orderBy: { weekday: 'asc' } },
  branch: { select: { id: true, name: true } },
  _count: {
    select: { assignments: { where: { effectiveTo: null } } },
  },
} satisfies Prisma.WorkScheduleInclude;

type ScheduleRow = Prisma.WorkScheduleGetPayload<{
  include: typeof SCHEDULE_INCLUDE;
}>;

const toScheduleResponse = ({ _count, ...schedule }: ScheduleRow) => ({
  ...schedule,
  /** Open assignments (current or scheduled) using it. */
  assignedUsers: _count.assignments,
});

type HolidayRow = { date: Date } & Record<string, unknown>;
const toHolidayResponse = <T extends HolidayRow>(h: T) => ({
  ...h,
  date: dateToDateOnly(h.date),
});

/** Shift templates and holidays (attendance:configure). */
@Injectable()
export class AttendanceSchedulesService {
  constructor(private readonly prisma: PrismaService) {}

  async findSchedules(dto: FindWorkSchedulesDto, actor: RequestUser) {
    const rows = await this.prisma.workSchedule.findMany({
      where: userBranchFilter(actor, dto.branchId),
      include: SCHEDULE_INCLUDE,
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
    return rows.map(toScheduleResponse);
  }

  async createSchedule(dto: CreateWorkScheduleDto, actor: RequestUser) {
    assertBranchAccess(actor, dto.branchId);
    await this.assertActiveBranch(dto.branchId);
    const days = this.validateDays(dto.days);

    try {
      const created = await this.prisma.workSchedule.create({
        data: {
          name: dto.name.trim(),
          branchId: dto.branchId,
          createdById: actor.id,
          days: { create: days },
        },
        include: SCHEDULE_INCLUDE,
      });
      return toScheduleResponse(created);
    } catch (error) {
      handleDatabaseErrors(error, 'WorkSchedule', {
        conflict: () => 'Ya existe un turno con ese nombre en la sucursal',
        notFound: 'Turno no encontrado',
      });
    }
  }

  async updateSchedule(
    id: string,
    dto: UpdateWorkScheduleDto,
    actor: RequestUser,
  ) {
    const schedule = await this.prisma.workSchedule.findUnique({
      where: { id },
      select: { branchId: true },
    });
    if (!schedule) throw new NotFoundException('Turno no encontrado');
    assertBranchAccess(actor, schedule.branchId);
    const days = dto.days ? this.validateDays(dto.days) : undefined;

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        if (days) {
          await tx.workScheduleDay.deleteMany({ where: { scheduleId: id } });
        }
        return tx.workSchedule.update({
          where: { id },
          data: {
            ...(dto.name && { name: dto.name.trim() }),
            ...(dto.isActive !== undefined && { isActive: dto.isActive }),
            ...(days && { days: { create: days } }),
          },
          include: SCHEDULE_INCLUDE,
        });
      });
      return toScheduleResponse(updated);
    } catch (error) {
      handleDatabaseErrors(error, 'WorkSchedule', {
        conflict: () => 'Ya existe un turno con ese nombre en la sucursal',
        notFound: 'Turno no encontrado',
      });
    }
  }

  async findHolidays(dto: FindHolidaysDto, actor: RequestUser) {
    const year = dto.year ?? new Date().getFullYear();
    const rows = await this.prisma.holiday.findMany({
      where: {
        ...userBranchFilter(actor, dto.branchId),
        date: {
          gte: dateOnlyToDate(`${year}-01-01`),
          lte: dateOnlyToDate(`${year}-12-31`),
        },
      },
      include: { branch: { select: { id: true, name: true } } },
      orderBy: { date: 'asc' },
    });
    return rows.map(toHolidayResponse);
  }

  async createHoliday(dto: CreateHolidayDto, actor: RequestUser) {
    assertBranchAccess(actor, dto.branchId);
    await this.assertActiveBranch(dto.branchId);
    const date = dateOnlyToDate(dto.date);
    if (Number.isNaN(date.getTime()) || dateToDateOnly(date) !== dto.date) {
      throw new BadRequestException('La fecha no es válida');
    }

    try {
      const created = await this.prisma.holiday.create({
        data: {
          date,
          name: dto.name.trim(),
          branchId: dto.branchId,
          createdById: actor.id,
        },
        include: { branch: { select: { id: true, name: true } } },
      });
      return toHolidayResponse(created);
    } catch (error) {
      handleDatabaseErrors(error, 'Holiday', {
        conflict: () => 'Ya hay un día feriado registrado en esa fecha',
      });
    }
  }

  /**
   * Adds the LFT rest days of `year` to each branch (all of the actor's,
   * active). Dates a branch already has are kept as they are.
   */
  async applyOfficialHolidays(
    dto: ApplyOfficialHolidaysDto,
    actor: RequestUser,
  ) {
    for (const branchId of dto.branchIds) assertBranchAccess(actor, branchId);
    const active = await this.prisma.branch.count({
      where: { id: { in: dto.branchIds }, isActive: true },
    });
    if (active !== dto.branchIds.length) {
      throw new NotFoundException('Sucursal no encontrada o inactiva');
    }

    const days = officialHolidays(dto.year);
    const { count } = await this.prisma.holiday.createMany({
      data: dto.branchIds.flatMap((branchId) =>
        days.map((d) => ({
          branchId,
          date: dateOnlyToDate(d.date),
          name: d.name,
          createdById: actor.id,
        })),
      ),
      skipDuplicates: true,
    });
    return {
      created: count,
      skipped: days.length * dto.branchIds.length - count,
    };
  }

  async deleteHoliday(id: string, actor: RequestUser) {
    const holiday = await this.prisma.holiday.findUnique({
      where: { id },
      select: { branchId: true },
    });
    if (!holiday) throw new NotFoundException('Día feriado no encontrado');
    assertBranchAccess(actor, holiday.branchId);
    await this.prisma.holiday.delete({ where: { id } });
    return { id };
  }

  /** Unique weekdays, start ≠ end, span within a work session, pause < span. */
  private validateDays(days: WorkScheduleDayDto[]) {
    const seen = new Set<number>();
    for (const day of days) {
      if (seen.has(day.weekday)) {
        throw new BadRequestException(
          'Cada día de la semana solo puede aparecer una vez',
        );
      }
      seen.add(day.weekday);
      if (day.startMinute === day.endMinute) {
        throw new BadRequestException(
          'La entrada y la salida no pueden ser iguales',
        );
      }
      const span =
        day.endMinute > day.startMinute
          ? day.endMinute - day.startMinute
          : day.endMinute + 24 * 60 - day.startMinute;
      if (span > MAX_SCHEDULE_SPAN_MIN) {
        throw new BadRequestException(
          `Una jornada no puede durar más de ${MAX_SCHEDULE_SPAN_MIN / 60} horas`,
        );
      }
      if (day.breakMinutes >= span) {
        throw new BadRequestException(
          'El descanso debe ser menor que la jornada',
        );
      }
    }
    return [...days].sort((a, b) => a.weekday - b.weekday);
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
