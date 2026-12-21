import { Injectable } from '@nestjs/common';
import {
  AttendanceRequestStatus,
  AttendanceRequestType,
  Prisma,
} from '@prisma/client';
import { PrismaService } from 'prisma/prisma/prisma.service';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';
import {
  assertBranchAccess,
  userBranchFilter,
} from 'src/common/utils/branch-access.util';
import {
  buildPaginatedQuery,
  paginatedResponse,
} from 'src/common/utils/paginate.util';
import { MAX_SHIFT_MS } from '../attendance.constants';
import {
  ATTENDANCE_RECORD_INCLUDE,
  AttendanceRecordWithRelations,
  COUNTED_RECORD,
  resolveRange,
  ResolvedRange,
} from '../attendance.shared';
import {
  AttendanceRangeDto,
  AttendanceSummaryQueryDto,
  AttendanceUsersQueryDto,
  FindAttendanceDto,
} from '../dto/find-attendance.dto';
import {
  assignmentOn,
  buildExcuses,
  buildUserDays,
  DailyRow,
  eachDate,
  totalsOf,
  UserTotals,
} from '../utils/daily-report.util';
import { dateOnlyToDate, dateToDateOnly } from '../utils/day-mode.util';
import { buildWorkSessions, toLocalDate } from '../utils/work-sessions.util';
import { AttendanceContextService } from './attendance-context.service';

const SORTABLE_FIELDS = ['recordedAt', 'createdAt', 'user.name'];

/** Read side: lists, own history and per-day summaries. */
@Injectable()
export class AttendanceQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly context: AttendanceContextService,
  ) {}

  async findAll(dto: FindAttendanceDto, user: RequestUser) {
    const { skip, take, where, orderBy } = buildPaginatedQuery(dto, {
      searchFields: ['user.name'],
      defaultSort: { recordedAt: 'desc' },
      allowedFields: SORTABLE_FIELDS,
    });

    const range =
      dto.from || dto.to ? resolveRange(dto.from, dto.to) : undefined;

    const finalWhere: Prisma.AttendanceRecordWhereInput = {
      ...where,
      ...userBranchFilter(user, dto.branchId),
      ...(dto.userId && { userId: dto.userId }),
      ...(dto.status && { status: dto.status }),
      ...(dto.type && { type: dto.type }),
      ...(dto.source && { source: dto.source }),
      ...(range && { recordedAt: { gte: range.gte, lt: range.lt } }),
    };

    const [data, total] = await this.prisma.$transaction([
      this.prisma.attendanceRecord.findMany({
        skip,
        take,
        where: finalWhere,
        orderBy,
        include: ATTENDANCE_RECORD_INCLUDE,
      }),
      this.prisma.attendanceRecord.count({ where: finalWhere }),
    ]);

    return paginatedResponse(data, total, dto.page ?? 1, dto.limit ?? 10);
  }

  async findMine(dto: AttendanceRangeDto, user: RequestUser) {
    const range = resolveRange(dto.from, dto.to);
    const records = await this.fetchForSessions(range, { userId: user.id });
    const sessions = this.sessionsInRange(records, range).reverse();

    return {
      from: range.from,
      to: range.to,
      totalWorkedMinutes: sessions.reduce((sum, s) => sum + s.workedMinutes, 0),
      sessions,
    };
  }

  /**
   * Per user/day punctuality and hours (schedule, tolerance, holidays) plus
   * per-user totals. Users with a schedule and no punches get ABSENT days.
   */
  async summary(dto: AttendanceSummaryQueryDto, user: RequestUser) {
    const range = resolveRange(dto.from, dto.to);
    const now = new Date();
    const branchWhere = userBranchFilter(user, dto.branchId);

    const [records, staff] = await Promise.all([
      this.fetchForSessions(range, {
        ...branchWhere,
        ...(dto.userId && { userId: dto.userId }),
      }),
      this.listUsers({ branchId: dto.branchId }, user),
    ]);

    const names = new Map<string, string>();
    for (const s of staff) {
      if (!dto.userId || s.id === dto.userId) names.set(s.id, s.name);
    }
    const byUser = new Map<string, AttendanceRecordWithRelations[]>();
    for (const record of records) {
      names.set(record.userId, record.user.name);
      const list = byUser.get(record.userId) ?? [];
      list.push(record);
      byUser.set(record.userId, list);
    }

    const userIds = [...names.keys()];
    const [assignments, holidays, approved] = await Promise.all([
      this.context.findAssignmentsInRange(userIds, range.from, range.to),
      this.prisma.holiday.findMany({
        where: {
          ...branchWhere,
          date: {
            gte: dateOnlyToDate(range.from),
            lte: dateOnlyToDate(range.to),
          },
        },
        select: { branchId: true, date: true },
      }),
      this.prisma.attendanceRequest.findMany({
        where: {
          userId: { in: userIds },
          status: AttendanceRequestStatus.APPROVED,
          type: { not: AttendanceRequestType.PUNCH_CORRECTION },
          dateFrom: { lte: dateOnlyToDate(range.to) },
          dateTo: { gte: dateOnlyToDate(range.from) },
        },
        select: { userId: true, type: true, dateFrom: true, dateTo: true },
      }),
    ]);
    const excuses = buildExcuses(approved, range.from, range.to);
    // Overtime threshold of each schedule's branch (its policy or the default).
    const scheduleBranchIds = [
      ...new Set(
        assignments.flatMap((a) => (a.schedule ? [a.schedule.branchId] : [])),
      ),
    ];
    const policies = scheduleBranchIds.length
      ? await this.context.getPolicies(scheduleBranchIds)
      : new Map<string, { overtimeThresholdMin: number }>();
    const overtimeThresholds = new Map(
      [...policies].map(([id, p]) => [id, p.overtimeThresholdMin]),
    );
    const holidayKeys = new Set(
      holidays.map((h) => `${h.branchId}|${dateToDateOnly(h.date)}`),
    );
    const assignmentsByUser = new Map<string, typeof assignments>();
    for (const a of assignments) {
      const list = assignmentsByUser.get(a.userId) ?? [];
      list.push(a);
      assignmentsByUser.set(a.userId, list);
    }

    const dates = eachDate(range.from, range.to);
    const today = toLocalDate(now);
    const days: DailyRow[] = [];
    const users: UserTotals[] = [];

    for (const [userId, userName] of names) {
      const sessions = this.sessionsInRange(byUser.get(userId) ?? [], range);
      const rows = buildUserDays({
        userId,
        userName,
        dates,
        today,
        sessions,
        assignments: assignmentsByUser.get(userId) ?? [],
        holidays: holidayKeys,
        now,
        excuses: excuses.get(userId),
        overtimeThresholds,
      });
      if (rows.length === 0) continue;
      days.push(...rows);
      users.push(
        totalsOf(
          userId,
          userName,
          rows,
          sessions.filter((s) => s.incomplete).length,
        ),
      );
    }

    days.sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        a.userName.localeCompare(b.userName, 'es'),
    );
    users.sort((a, b) => a.userName.localeCompare(b.userName, 'es'));

    return { from: range.from, to: range.to, days, users };
  }

  /**
   * Raw metrics of one user's local day (approved requests ignored): what a
   * justification would excuse. null = nothing to report (no schedule, no
   * punches) or a future day.
   */
  async evaluateUserDay(
    userId: string,
    date: string,
    now = new Date(),
  ): Promise<DailyRow | null> {
    const range = resolveRange(date, date, now);
    const [records, assignments] = await Promise.all([
      this.fetchForSessions(range, { userId }),
      this.context.findAssignmentsInRange([userId], date, date),
    ]);
    const schedule = assignmentOn(assignments, date)?.schedule ?? null;
    const holiday = schedule
      ? await this.prisma.holiday.findFirst({
          where: { branchId: schedule.branchId, date: dateOnlyToDate(date) },
          select: { id: true },
        })
      : null;
    const [row] = buildUserDays({
      userId,
      userName: '',
      dates: [date],
      today: toLocalDate(now),
      sessions: this.sessionsInRange(records, range),
      assignments,
      holidays: new Set(holiday ? [`${schedule!.branchId}|${date}`] : []),
      now,
    });
    return row ?? null;
  }

  /** Active users that can punch in the branch (or in the user's branches). */
  async listUsers(dto: AttendanceUsersQueryDto, user: RequestUser) {
    if (dto.branchId) assertBranchAccess(user, dto.branchId);
    const allowedIds = user.branches.map((b) => b.id);

    const branchWhere: Prisma.UserWhereInput = dto.branchId
      ? { branches: { some: { id: dto.branchId } } }
      : allowedIds.length > 0
        ? { branches: { some: { id: { in: allowedIds } } } }
        : {};

    return this.prisma.user.findMany({
      where: {
        isActive: true,
        ...branchWhere,
        role: { permissions: { some: { action: 'attendance:check' } } },
      },
      select: { id: true, name: true, email: true },
      orderBy: { name: 'asc' },
    });
  }

  /**
   * Records of the range plus a MAX_SHIFT_MS margin on both sides, so sessions
   * crossing the range edges still pair.
   */
  private fetchForSessions(
    range: ResolvedRange,
    where: Prisma.AttendanceRecordWhereInput,
  ) {
    return this.prisma.attendanceRecord.findMany({
      where: {
        ...where,
        ...COUNTED_RECORD,
        recordedAt: {
          gte: new Date(range.gte.getTime() - MAX_SHIFT_MS),
          lt: new Date(range.lt.getTime() + MAX_SHIFT_MS),
        },
      },
      orderBy: { recordedAt: 'asc' },
      include: ATTENDANCE_RECORD_INCLUDE,
    });
  }

  private sessionsInRange(
    records: AttendanceRecordWithRelations[],
    range: ResolvedRange,
  ) {
    return buildWorkSessions(records).filter(
      (s) => s.date >= range.from && s.date <= range.to,
    );
  }
}
