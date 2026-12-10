import { AttendanceStatus } from '@prisma/client';
import { DayMetrics, evaluateDay, ScheduleDayLike } from './day-metrics.util';
import { resolveDayMode, weekdayOf } from './day-mode.util';
import type { DayWorkMode, WorkMode } from '@prisma/client';
import type { PunchLike, WorkSession } from './work-sessions.util';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Assignment fields the report needs (dates as Date @db.Date). */
export interface ReportAssignment {
  workMode: WorkMode;
  remoteWeekdays: number[];
  effectiveFrom: Date;
  effectiveTo: Date | null;
  schedule: {
    id: string;
    name: string;
    branchId: string;
    days: (ScheduleDayLike & { weekday: number })[];
  } | null;
}

export type ReportRecordLike = PunchLike & { status: AttendanceStatus };

export interface DailyRow extends DayMetrics {
  userId: string;
  userName: string;
  date: string;
  mode: DayWorkMode;
  scheduleName: string | null;
  sessions: number;
  flaggedCount: number;
}

export interface UserTotals {
  userId: string;
  userName: string;
  expectedMinutes: number;
  workedMinutes: number;
  overtimeMinutes: number;
  daysWorked: number;
  lateCount: number;
  lateMinutes: number;
  earlyLeaveCount: number;
  earlyLeaveMinutes: number;
  absences: number;
  incompleteSessions: number;
  flaggedCount: number;
}

/** Every `YYYY-MM-DD` from `from` to `to` (inclusive). */
export function eachDate(from: string, to: string) {
  const dates: string[] = [];
  const [y, m, d] = from.split('-').map(Number);
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let t = Date.UTC(y, m - 1, d); t <= end; t += DAY_MS) {
    dates.push(new Date(t).toISOString().slice(0, 10));
  }
  return dates;
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Assignment in force on `date` (latest effectiveFrom wins). */
export function assignmentOn<T extends ReportAssignment>(
  assignments: T[],
  date: string,
): T | null {
  let found: T | null = null;
  for (const a of assignments) {
    if (isoDay(a.effectiveFrom) > date) continue;
    if (a.effectiveTo && isoDay(a.effectiveTo) < date) continue;
    if (!found || a.effectiveFrom > found.effectiveFrom) found = a;
  }
  return found;
}

/**
 * Per-user, per-day rows of a range. Days with no schedule and no sessions are
 * skipped (nothing to report); days after `today` are skipped.
 */
export function buildUserDays<R extends ReportRecordLike>(input: {
  userId: string;
  userName: string;
  dates: string[];
  today: string;
  sessions: WorkSession<R>[];
  assignments: ReportAssignment[];
  /** `${branchId}|${YYYY-MM-DD}` of holidays. */
  holidays: Set<string>;
  now: Date;
}): DailyRow[] {
  const byDate = new Map<string, WorkSession<R>[]>();
  for (const s of input.sessions) {
    const list = byDate.get(s.date) ?? [];
    list.push(s);
    byDate.set(s.date, list);
  }

  const rows: DailyRow[] = [];
  for (const date of input.dates) {
    if (date > input.today) break;
    const sessions = byDate.get(date) ?? [];
    const assignment = assignmentOn(input.assignments, date);
    const schedule = assignment?.schedule ?? null;
    if (!schedule && sessions.length === 0) continue;

    const scheduleDay =
      schedule?.days.find((d) => d.weekday === weekdayOf(date)) ?? null;
    const holiday =
      !!schedule && input.holidays.has(`${schedule.branchId}|${date}`);
    const metrics = evaluateDay({
      date,
      hasSchedule: !!schedule,
      scheduleDay,
      holiday,
      sessions,
      now: input.now,
    });
    // A rest day or holiday without punches is not worth a row.
    if (
      sessions.length === 0 &&
      (metrics.status === 'REST' || metrics.status === 'HOLIDAY')
    ) {
      continue;
    }

    rows.push({
      ...metrics,
      userId: input.userId,
      userName: input.userName,
      date,
      mode: resolveDayMode(assignment, date),
      scheduleName: schedule?.name ?? null,
      sessions: sessions.length,
      flaggedCount: sessions.reduce(
        (sum, s) =>
          sum +
          [
            s.checkIn,
            s.checkOut,
            ...s.breaks.flatMap((b) => [b.start, b.end]),
          ].filter((r) => r?.status === AttendanceStatus.FLAGGED).length,
        0,
      ),
    });
  }
  return rows;
}

export function totalsOf(
  userId: string,
  userName: string,
  rows: DailyRow[],
  incompleteSessions: number,
): UserTotals {
  const sum = (f: (r: DailyRow) => number) =>
    rows.reduce((a, r) => a + f(r), 0);
  return {
    userId,
    userName,
    expectedMinutes: sum((r) => r.expectedMinutes),
    workedMinutes: sum((r) => r.workedMinutes),
    overtimeMinutes: sum((r) => r.overtimeMinutes),
    daysWorked: rows.filter((r) => r.workedMinutes > 0).length,
    lateCount: rows.filter((r) => r.status === 'LATE').length,
    lateMinutes: sum((r) => r.lateMinutes),
    earlyLeaveCount: rows.filter((r) => r.earlyLeaveMinutes > 0).length,
    earlyLeaveMinutes: sum((r) => r.earlyLeaveMinutes),
    absences: rows.filter((r) => r.status === 'ABSENT').length,
    incompleteSessions,
    flaggedCount: sum((r) => r.flaggedCount),
  };
}
