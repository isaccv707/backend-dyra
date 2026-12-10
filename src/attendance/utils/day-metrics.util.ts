import { startOfLocalDay } from 'src/tickets/constants/business-hours';
import { MAX_SHIFT_MS } from '../attendance.constants';

const MINUTE_MS = 60_000;

export interface ScheduleDayLike {
  startMinute: number;
  endMinute: number;
  lateToleranceMin: number;
  breakMinutes: number;
}

/** Minimal session shape the metrics need (see buildWorkSessions). */
export interface SessionLike {
  checkIn: { recordedAt: Date } | null;
  checkOut: { recordedAt: Date } | null;
  workedMinutes: number;
  breakMinutes: number;
  incomplete: boolean;
  inProgress: boolean;
}

/**
 * NO_SCHEDULE: no shift assigned (only worked time).
 * REST / HOLIDAY: not a workday (worked time counts as overtime).
 * PENDING: workday not over yet with nothing punched.
 * ABSENT: workday over with no punch.
 * LATE / ON_TIME: first check-in after or before start + tolerance.
 * MISSING_CHECK_IN: only check-outs (punctuality unknown).
 * `inProgress` / `incomplete` tell an open or forgotten punch apart.
 */
export type DayStatus =
  | 'NO_SCHEDULE'
  | 'REST'
  | 'HOLIDAY'
  | 'PENDING'
  | 'ABSENT'
  | 'MISSING_CHECK_IN'
  | 'LATE'
  | 'ON_TIME';

export interface DayMetrics {
  status: DayStatus;
  /** A session is still open (now within the shift limit). */
  inProgress: boolean;
  /** A forgotten check-in or check-out. */
  incomplete: boolean;
  scheduledStart: Date | null;
  scheduledEnd: Date | null;
  firstCheckIn: Date | null;
  lastCheckOut: Date | null;
  expectedMinutes: number;
  workedMinutes: number;
  breakMinutes: number;
  /** Minutes after the scheduled start; only when LATE (beyond tolerance). */
  lateMinutes: number;
  /** Minutes before the scheduled end of the last check-out. */
  earlyLeaveMinutes: number;
  /** Worked minus expected (all worked time on rest days and holidays). */
  overtimeMinutes: number;
}

export interface DayInput {
  /** Local calendar day `YYYY-MM-DD`. */
  date: string;
  /** Whether the user had a schedule assigned that day. */
  hasSchedule: boolean;
  /** Schedule of that weekday; null = rest day (or no schedule). */
  scheduleDay: ScheduleDayLike | null;
  holiday: boolean;
  /** Sessions dated on `date`. */
  sessions: SessionLike[];
  now: Date;
}

/** Scheduled start/end instants of a local day (end may be the next day). */
export function scheduleWindow(date: string, day: ScheduleDayLike) {
  const midnight = startOfLocalDay(date).getTime();
  const start = midnight + day.startMinute * MINUTE_MS;
  const endOffset =
    day.endMinute > day.startMinute ? day.endMinute : day.endMinute + 24 * 60;
  return {
    start: new Date(start),
    end: new Date(midnight + endOffset * MINUTE_MS),
  };
}

/** Expected net minutes of a schedule day (pause excluded). */
export function expectedMinutesOf(day: ScheduleDayLike) {
  const span =
    day.endMinute > day.startMinute
      ? day.endMinute - day.startMinute
      : day.endMinute + 24 * 60 - day.startMinute;
  return Math.max(0, span - day.breakMinutes);
}

const minutesBetween = (a: Date, b: Date) =>
  Math.round((b.getTime() - a.getTime()) / MINUTE_MS);

/** Punctuality and hours of one user on one local day. Pure. */
export function evaluateDay(input: DayInput): DayMetrics {
  const { sessions, now } = input;
  const checkIns = sessions
    .map((s) => s.checkIn?.recordedAt)
    .filter((d): d is Date => !!d);
  const checkOuts = sessions
    .map((s) => s.checkOut?.recordedAt)
    .filter((d): d is Date => !!d);
  const firstCheckIn = checkIns.length
    ? new Date(Math.min(...checkIns.map((d) => d.getTime())))
    : null;
  const lastCheckOut = checkOuts.length
    ? new Date(Math.max(...checkOuts.map((d) => d.getTime())))
    : null;
  const workedMinutes = sessions.reduce((sum, s) => sum + s.workedMinutes, 0);
  const breakMinutes = sessions.reduce((sum, s) => sum + s.breakMinutes, 0);
  const inProgress = sessions.some((s) => s.inProgress);
  const incomplete = sessions.some((s) => s.incomplete);

  const base: DayMetrics = {
    status: 'NO_SCHEDULE',
    inProgress,
    incomplete,
    scheduledStart: null,
    scheduledEnd: null,
    firstCheckIn,
    lastCheckOut,
    expectedMinutes: 0,
    workedMinutes,
    breakMinutes,
    lateMinutes: 0,
    earlyLeaveMinutes: 0,
    overtimeMinutes: 0,
  };

  if (!input.hasSchedule) {
    return base;
  }

  if (input.holiday || !input.scheduleDay) {
    return {
      ...base,
      status: input.holiday ? 'HOLIDAY' : 'REST',
      overtimeMinutes: workedMinutes,
    };
  }

  const day = input.scheduleDay;
  const { start, end } = scheduleWindow(input.date, day);
  const expectedMinutes = expectedMinutesOf(day);
  const scheduled = {
    ...base,
    scheduledStart: start,
    scheduledEnd: end,
    expectedMinutes,
  };

  if (sessions.length === 0) {
    // Absent once the shift is over (and no forgotten check-in can still come).
    const over = now.getTime() > end.getTime();
    return { ...scheduled, status: over ? 'ABSENT' : 'PENDING' };
  }

  const lateBy = firstCheckIn ? minutesBetween(start, firstCheckIn) : 0;
  const late = lateBy > day.lateToleranceMin;
  const earlyLeaveMinutes =
    !inProgress && !incomplete && lastCheckOut
      ? Math.max(0, minutesBetween(lastCheckOut, end))
      : 0;
  const overtimeMinutes =
    inProgress || incomplete ? 0 : Math.max(0, workedMinutes - expectedMinutes);

  return {
    ...scheduled,
    status: !firstCheckIn ? 'MISSING_CHECK_IN' : late ? 'LATE' : 'ON_TIME',
    lateMinutes: late ? lateBy : 0,
    earlyLeaveMinutes,
    overtimeMinutes,
  };
}

/** Shifts longer than a work session can't be paired: reject them on input. */
export const MAX_SCHEDULE_SPAN_MIN = MAX_SHIFT_MS / MINUTE_MS;
