import { startOfLocalDay } from 'src/tickets/constants/business-hours';
import { EARLY_ARRIVAL_MS } from '../attendance.constants';
import { assignmentOn, ReportAssignment } from './daily-report.util';
import { scheduleWindow } from './day-metrics.util';
import { weekdayOf } from './day-mode.util';
import { PunchLike, toLocalDate, WorkSession } from './work-sessions.util';

/** `YYYY-MM-DD` shifted by whole local days. */
export const addDays = (date: string, days: number) =>
  toLocalDate(startOfLocalDay(date, days));

/** Scheduled start/end (ms) of the user's shift of a local day; null = none. */
function shiftOf(assignments: ReportAssignment[], date: string) {
  const day = assignmentOn(assignments, date)?.schedule?.days.find(
    (d) => d.weekday === weekdayOf(date),
  );
  if (!day) return null;
  const { start, end } = scheduleWindow(date, day);
  return { start: start.getTime(), end: end.getTime() };
}

/**
 * Local day whose shift a session belongs to. It is the calendar day of the
 * check-in, except around midnight: arriving at 23:50 for a 00:00 shift counts
 * for the next day, and at 00:10 for a 23:30 shift for the previous one. A
 * check-out without check-in belongs to the overnight shift that was ending.
 * Never returns a day after `today` (an early arrival moves once it starts).
 */
export function shiftDayOf<T extends PunchLike>(
  session: WorkSession<T>,
  assignments: ReportAssignment[],
  today: string,
): string {
  const { date } = session;
  const previousDate = addDays(date, -1);
  const previous = shiftOf(assignments, previousDate);

  if (!session.checkIn) {
    const out = session.checkOut!.recordedAt.getTime();
    const overnight =
      !!previous && previous.end > startOfLocalDay(date).getTime();
    return overnight && out < previous.end + EARLY_ARRIVAL_MS
      ? previousDate
      : date;
  }

  const at = session.checkIn.recordedAt.getTime();
  const own = shiftOf(assignments, date);
  if (own && at >= own.start - EARLY_ARRIVAL_MS && at < own.end) return date;
  if (previous && at < previous.end) return previousDate;

  const nextDate = addDays(date, 1);
  const next = nextDate <= today ? shiftOf(assignments, nextDate) : null;
  return next && at >= next.start - EARLY_ARRIVAL_MS ? nextDate : date;
}
