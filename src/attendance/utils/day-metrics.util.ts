import { AttendanceRequestType } from '@prisma/client';
import { startOfLocalDay } from 'src/tickets/constants/business-hours';
import { MAX_SHIFT_MS } from '../attendance.constants';

const MINUTE_MS = 60_000;

/** Request types that cover whole days of leave. */
export const LEAVE_TYPES = [
  AttendanceRequestType.PERMISSION,
  AttendanceRequestType.VACATION,
  AttendanceRequestType.SICK_LEAVE,
] as const;

export type LeaveType = (typeof LEAVE_TYPES)[number];

/** Approved requests that apply to one day. */
export interface DayExcuse {
  /** LATE_JUSTIFICATION: the late arrival doesn't count. */
  late: boolean;
  /** ABSENCE_JUSTIFICATION: the absence becomes JUSTIFIED. */
  absence: boolean;
  /** Permission, vacation or sick leave covering the day. */
  leave: LeaveType | null;
}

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
 * JUSTIFIED: absence excused by an approved justification.
 * LEAVE: workday covered by an approved permission/vacation/sick leave.
 * `inProgress` / `incomplete` tell an open or forgotten punch apart.
 */
export type DayStatus =
  | 'NO_SCHEDULE'
  | 'REST'
  | 'HOLIDAY'
  | 'PENDING'
  | 'ABSENT'
  | 'JUSTIFIED'
  | 'LEAVE'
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
  /** Net worked time: registered pauses and the unregistered meal excluded. */
  workedMinutes: number;
  breakMinutes: number;
  /**
   * Part of the schedule's meal that wasn't punched as a pause and was taken
   * off `workedMinutes` anyway (see `unrecordedMealMinutes`).
   */
  mealDeductedMinutes: number;
  /** Minutes after the scheduled start; only when LATE (beyond tolerance). */
  lateMinutes: number;
  /** Minutes before the scheduled end of the last check-out. */
  earlyLeaveMinutes: number;
  /**
   * Worked minus expected (all worked time on rest days and holidays); 0 when
   * below the branch's daily threshold.
   */
  overtimeMinutes: number;
  /** An approved request excuses the late arrival / early leave of the day. */
  justified: boolean;
  /** Approved leave covering the day. */
  leaveType: LeaveType | null;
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
  /** Approved requests of the day (none = undefined). */
  excuse?: DayExcuse;
  /** Daily overtime below this doesn't count (branch policy; default 0). */
  overtimeThresholdMin?: number;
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

/**
 * The schedule's meal is unpaid and already left out of the expected time, so
 * it is also taken off the worked time when the user didn't punch it as a
 * pause: max(registered pauses, scheduled meal) is what gets excluded. Only
 * once the user worked more than half of the expected time (a short day,
 * e.g. leaving early with a permission, may have had no meal).
 */
export function unrecordedMealMinutes(
  day: ScheduleDayLike,
  workedMinutes: number,
  breakMinutes: number,
) {
  const missing = Math.max(0, day.breakMinutes - breakMinutes);
  if (missing === 0) return 0;
  if (workedMinutes <= expectedMinutesOf(day) / 2) return 0;
  return Math.min(missing, workedMinutes);
}

/** Overtime only counts from the threshold up (then all of it). */
const applyThreshold = (minutes: number, threshold: number) =>
  minutes >= Math.max(threshold, 1) ? minutes : 0;

/** Punctuality and hours of one user on one local day. Pure. */
export function evaluateDay(input: DayInput): DayMetrics {
  const { sessions, now } = input;
  const excuse = input.excuse;
  const leaveType = excuse?.leave ?? null;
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
  const grossWorked = sessions.reduce((sum, s) => sum + s.workedMinutes, 0);
  const breakMinutes = sessions.reduce((sum, s) => sum + s.breakMinutes, 0);
  const inProgress = sessions.some((s) => s.inProgress);
  const incomplete = sessions.some((s) => s.incomplete);
  const threshold = input.overtimeThresholdMin ?? 0;

  const base: DayMetrics = {
    status: 'NO_SCHEDULE',
    inProgress,
    incomplete,
    scheduledStart: null,
    scheduledEnd: null,
    firstCheckIn,
    lastCheckOut,
    expectedMinutes: 0,
    workedMinutes: grossWorked,
    breakMinutes,
    mealDeductedMinutes: 0,
    lateMinutes: 0,
    earlyLeaveMinutes: 0,
    overtimeMinutes: 0,
    justified: false,
    leaveType: null,
  };

  if (!input.hasSchedule) {
    return base;
  }

  if (input.holiday || !input.scheduleDay) {
    return {
      ...base,
      status: input.holiday ? 'HOLIDAY' : 'REST',
      overtimeMinutes: applyThreshold(grossWorked, threshold),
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
    if (leaveType) {
      return { ...scheduled, status: 'LEAVE', expectedMinutes: 0, leaveType };
    }
    // Absent once the shift is over (and no forgotten check-in can still come).
    const over = now.getTime() > end.getTime();
    if (!over) return { ...scheduled, status: 'PENDING' };
    return excuse?.absence
      ? { ...scheduled, status: 'JUSTIFIED', justified: true }
      : { ...scheduled, status: 'ABSENT' };
  }

  const lateBy = firstCheckIn ? minutesBetween(start, firstCheckIn) : 0;
  const late = lateBy > day.lateToleranceMin;
  const earlyLeaveMinutes =
    !inProgress && !incomplete && lastCheckOut
      ? Math.max(0, minutesBetween(lastCheckOut, end))
      : 0;
  // An open or forgotten session has no final worked time yet.
  const settled = !inProgress && !incomplete;
  const mealDeductedMinutes = settled
    ? unrecordedMealMinutes(day, grossWorked, breakMinutes)
    : 0;
  const workedMinutes = grossWorked - mealDeductedMinutes;
  const overtimeMinutes = settled
    ? applyThreshold(Math.max(0, workedMinutes - expectedMinutes), threshold)
    : 0;

  return {
    ...scheduled,
    status: !firstCheckIn ? 'MISSING_CHECK_IN' : late ? 'LATE' : 'ON_TIME',
    lateMinutes: late ? lateBy : 0,
    earlyLeaveMinutes,
    workedMinutes,
    mealDeductedMinutes,
    overtimeMinutes,
    // A leave on a worked day (e.g. a permission to leave early) excuses it too.
    justified: !!excuse?.late || !!leaveType,
    leaveType,
  };
}

/** Shifts longer than a work session can't be paired: reject them on input. */
export const MAX_SCHEDULE_SPAN_MIN = MAX_SHIFT_MS / MINUTE_MS;
