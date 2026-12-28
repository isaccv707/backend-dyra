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
  ReportAssignment,
  totalsOf,
  UserTotals,
} from '../utils/daily-report.util';
import { dateOnlyToDate, dateToDateOnly } from '../utils/day-mode.util';
import { addDays, shiftDayOf } from '../utils/shift-day.util';
import {
  buildWorkSessions,
  PunchLike,
  toLocalDate,
  WorkSession,
} from '../utils/work-sessions.util';
import { AttendanceContextService } from './attendance-context.service';

const SORTABLE_FIELDS = ['recordedAt', 'createdAt', 'user.name'];

/**
 * The range plus the punches of sessions crossing its edges: one shift before,
 * two after (a late check-in of the last overnight shift, and its check-out).
 */
const withMargin = (range: ResolvedRange) => ({
  gte: new Date(range.gte.getTime() - MAX_SHIFT_MS),
  lt: new Date(range.lt.getTime() + 2 * MAX_SHIFT_MS),
});

/** Every punch of a session. */
const punchesOf = <T extends PunchLike>(s: WorkSession<T>): T[] =>
  [s.checkIn, s.checkOut, ...s.breaks.flatMap((b) => [b.start, b.end])].filter(
    (p): p is T => p !== null,
  );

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
    const [records, assignments] = await Promise.all([
      this.fetchForSessions(range, { userId: user.id }),
      this.findShifts([user.id], range),
    ]);
    const sessions = this.sessionsInRange(
      records,
      range,
      assignments,
    ).reverse();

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

    // The branch picks the people, never their punches: a session may start in
    // one branch and end in another, and working elsewhere isn't an absence.
    const [staff, punchers] = await Promise.all([
      this.findReportStaff(dto, user, range),
      this.findPunchers(range, {
        ...branchWhere,
        ...(dto.userId && { userId: dto.userId }),
      }),
    ]);
    const staffIds = new Set(staff.map((s) => s.id));
    const names = new Map(
      [...punchers, ...staff].map((u) => [u.id, u.name] as const),
    );
    const userIds = [...names.keys()];

    const [records, assignments, approved] = await Promise.all([
      this.fetchForSessions(range, { userId: { in: userIds } }),
      this.findShifts(userIds, range),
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
    const byUser = new Map<string, AttendanceRecordWithRelations[]>();
    for (const record of records) {
      const list = byUser.get(record.userId) ?? [];
      list.push(record);
      byUser.set(record.userId, list);
    }

    const excuses = buildExcuses(approved, range.from, range.to);
    // Overtime threshold and holidays come from each schedule's branch.
    const scheduleBranchIds = [
      ...new Set(
        assignments.flatMap((a) => (a.schedule ? [a.schedule.branchId] : [])),
      ),
    ];
    const [policies, holidays] = await Promise.all([
      this.context.getPolicies(scheduleBranchIds),
      this.prisma.holiday.findMany({
        where: {
          branchId: { in: scheduleBranchIds },
          date: {
            gte: dateOnlyToDate(range.from),
            lte: dateOnlyToDate(range.to),
          },
        },
        select: { branchId: true, date: true },
      }),
    ]);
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

    const scopeIds = dto.branchId
      ? [dto.branchId]
      : user.branches.map((b) => b.id);
    const inScope = (branchId: string) =>
      scopeIds.length === 0 || scopeIds.includes(branchId);

    const dates = eachDate(range.from, range.to);
    const today = toLocalDate(now);
    const days: DailyRow[] = [];
    const users: UserTotals[] = [];

    for (const [userId, userName] of names) {
      let sessions = this.sessionsInRange(
        byUser.get(userId) ?? [],
        range,
        assignmentsByUser.get(userId),
      );
      let userDates = dates;
      if (!staffIds.has(userId)) {
        // Visitor (not of the branch): only the days they punched in it.
        const visited = new Set(
          sessions
            .filter((s) => punchesOf(s).some((p) => inScope(p.branchId)))
            .map((s) => s.date),
        );
        sessions = sessions.filter((s) => visited.has(s.date));
        userDates = dates.filter((d) => visited.has(d));
      }
      const rows = buildUserDays({
        userId,
        userName,
        dates: userDates,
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
      this.findShifts([userId], range),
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
      sessions: this.sessionsInRange(records, range, assignments, now),
      assignments,
      holidays: new Set(holiday ? [`${schedule!.branchId}|${date}`] : []),
      now,
    });
    return row ?? null;
  }

  /** Active users that can punch in the branch (or in the user's branches). */
  async listUsers(dto: AttendanceUsersQueryDto, user: RequestUser) {
    if (dto.branchId) assertBranchAccess(user, dto.branchId);
    return this.prisma.user.findMany({
      where: { isActive: true, ...this.staffWhere(dto.branchId, user) },
      select: { id: true, name: true, email: true },
      orderBy: { name: 'asc' },
    });
  }

  /** Users that punch, of the branch (or of the actor's branches). */
  private staffWhere(
    branchId: string | undefined,
    user: RequestUser,
  ): Prisma.UserWhereInput {
    const ids = branchId ? [branchId] : user.branches.map((b) => b.id);
    return {
      ...(ids.length > 0 && { branches: { some: { id: { in: ids } } } }),
      role: { permissions: { some: { action: 'attendance:check' } } },
    };
  }

  /**
   * Staff of a report: active users plus the ones deactivated since, as long as
   * they had an assignment in the range (it is closed on deactivation).
   */
  private findReportStaff(
    dto: AttendanceSummaryQueryDto,
    user: RequestUser,
    range: ResolvedRange,
  ) {
    return this.prisma.user.findMany({
      where: {
        ...this.staffWhere(dto.branchId, user),
        ...(dto.userId && { id: dto.userId }),
        OR: [
          { isActive: true },
          {
            workAssignments: {
              some: {
                effectiveFrom: { lte: dateOnlyToDate(range.to) },
                OR: [
                  { effectiveTo: null },
                  { effectiveTo: { gte: dateOnlyToDate(range.from) } },
                ],
              },
            },
          },
        ],
      },
      select: { id: true, name: true },
    });
  }

  /** Users with a counted punch in the range. */
  private async findPunchers(
    range: ResolvedRange,
    where: Prisma.AttendanceRecordWhereInput,
  ) {
    const rows = await this.prisma.attendanceRecord.findMany({
      where: { ...where, ...COUNTED_RECORD, recordedAt: withMargin(range) },
      distinct: ['userId'],
      select: { user: { select: { id: true, name: true } } },
    });
    return rows.map((r) => r.user);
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
        recordedAt: withMargin(range),
      },
      orderBy: { recordedAt: 'asc' },
      include: ATTENDANCE_RECORD_INCLUDE,
    });
  }

  /** Assignments of the range and the days around it (see shiftDayOf). */
  private findShifts(userIds: string[], range: ResolvedRange) {
    return this.context.findAssignmentsInRange(
      userIds,
      addDays(range.from, -1),
      addDays(range.to, 1),
    );
  }

  /** Sessions of the range, dated by the shift they belong to. */
  private sessionsInRange(
    records: AttendanceRecordWithRelations[],
    range: ResolvedRange,
    assignments: ReportAssignment[] = [],
    now = new Date(),
  ) {
    const today = toLocalDate(now);
    return buildWorkSessions(records, now)
      .map((s) => ({ ...s, date: shiftDayOf(s, assignments, today) }))
      .filter((s) => s.date >= range.from && s.date <= range.to);
  }
}
