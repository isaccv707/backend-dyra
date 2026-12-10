import { DayWorkMode, WorkMode } from '@prisma/client';

export interface AssignmentLike {
  workMode: WorkMode;
  remoteWeekdays: number[];
}

/** `YYYY-MM-DD` → Date at UTC midnight (how Prisma stores `@db.Date`). */
export function dateOnlyToDate(dateOnly: string): Date {
  return new Date(`${dateOnly}T00:00:00.000Z`);
}

/** Date stored as `@db.Date` → `YYYY-MM-DD`. */
export function dateToDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Weekday (0 = Sunday) of a local calendar day. */
export function weekdayOf(dateOnly: string): number {
  return dateOnlyToDate(dateOnly).getUTCDay();
}

/**
 * Effective arrangement of a local day: no assignment = ONSITE, HYBRID is
 * remote only on its `remoteWeekdays`.
 */
export function resolveDayMode(
  assignment: AssignmentLike | null,
  dateOnly: string,
): DayWorkMode {
  if (!assignment) return DayWorkMode.ONSITE;
  switch (assignment.workMode) {
    case WorkMode.REMOTE:
      return DayWorkMode.REMOTE;
    case WorkMode.HYBRID:
      return assignment.remoteWeekdays.includes(weekdayOf(dateOnly))
        ? DayWorkMode.REMOTE
        : DayWorkMode.ONSITE;
    default:
      return DayWorkMode.ONSITE;
  }
}
