import { BUSINESS_TIMEZONE } from 'src/tickets/constants/business-hours';
import { MAX_SHIFT_MS } from '../attendance.constants';

export interface PunchLike {
  id: string;
  type: 'CHECK_IN' | 'CHECK_OUT' | 'BREAK_START' | 'BREAK_END';
  recordedAt: Date;
}

export interface WorkBreak<T extends PunchLike = PunchLike> {
  start: T;
  /** null while the pause is open (or was never closed). */
  end: T | null;
  /** Closed pauses only; a CHECK_OUT during a pause closes it. */
  minutes: number;
}

export interface WorkSession<T extends PunchLike = PunchLike> {
  /** Local calendar day (BUSINESS_TIMEZONE) of the punch that opens it. */
  date: string;
  checkIn: T | null;
  checkOut: T | null;
  breaks: WorkBreak<T>[];
  /** Check-in to check-out, pauses included; 0 if incomplete. */
  grossMinutes: number;
  /** Sum of closed pauses. */
  breakMinutes: number;
  /** grossMinutes - breakMinutes; 0 if incomplete. */
  workedMinutes: number;
  /** Missing check-in or check-out (forgotten punch). */
  incomplete: boolean;
  /** Open check-in that can still be closed (within MAX_SHIFT_MS of `now`). */
  inProgress: boolean;
  /** In progress with an open pause. */
  onBreak: boolean;
}

const localDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** `YYYY-MM-DD` of an instant in the laboratory's time zone. */
export function toLocalDate(date: Date): string {
  return localDateFormatter.format(date);
}

const toMinutes = (ms: number) => Math.round(ms / 60_000);

interface OpenSession<T extends PunchLike> {
  checkIn: T;
  breaks: { start: T; end: T | null }[];
}

/**
 * Pairs the punches of ONE user into work sessions. Punches are sorted by
 * `recordedAt`; a CHECK_IN closes with the next CHECK_OUT if it comes within
 * MAX_SHIFT_MS. BREAK_START/BREAK_END inside an open session become its
 * pauses (a CHECK_OUT closes an open pause); pause punches outside a session
 * are ignored. Unpaired check-ins/check-outs become incomplete sessions, except
 * a last check-in that can still be closed at `now` (in progress).
 */
export function buildWorkSessions<T extends PunchLike>(
  punches: T[],
  now: Date = new Date(),
): WorkSession<T>[] {
  const sorted = [...punches].sort(
    (a, b) => a.recordedAt.getTime() - b.recordedAt.getTime(),
  );
  const sessions: WorkSession<T>[] = [];
  let open: OpenSession<T> | null = null;

  const toBreaks = (
    breaks: OpenSession<T>['breaks'],
    closeAt: T | null,
  ): WorkBreak<T>[] =>
    breaks.map(({ start, end }) => {
      const closedBy = end ?? closeAt;
      return {
        start,
        end: closedBy,
        minutes: closedBy
          ? toMinutes(
              closedBy.recordedAt.getTime() - start.recordedAt.getTime(),
            )
          : 0,
      };
    });

  const closeOpenAsIncomplete = (inProgress = false) => {
    if (!open) return;
    const breaks = toBreaks(open.breaks, null);
    sessions.push({
      date: toLocalDate(open.checkIn.recordedAt),
      checkIn: open.checkIn,
      checkOut: null,
      breaks,
      grossMinutes: 0,
      breakMinutes: breaks.reduce((sum, b) => sum + b.minutes, 0),
      workedMinutes: 0,
      incomplete: !inProgress,
      inProgress,
      onBreak: inProgress && breaks.some((b) => b.end === null),
    });
    open = null;
  };

  const isAlive = (session: OpenSession<T> | null, at: Date) =>
    !!session &&
    at.getTime() - session.checkIn.recordedAt.getTime() <= MAX_SHIFT_MS;

  for (const punch of sorted) {
    switch (punch.type) {
      case 'CHECK_IN':
        closeOpenAsIncomplete();
        open = { checkIn: punch, breaks: [] };
        break;

      case 'BREAK_START': {
        if (!isAlive(open, punch.recordedAt)) break;
        const lastBreak = open!.breaks.at(-1);
        if (!lastBreak || lastBreak.end) {
          open!.breaks.push({ start: punch, end: null });
        }
        break;
      }

      case 'BREAK_END': {
        if (!isAlive(open, punch.recordedAt)) break;
        const lastBreak = open!.breaks.at(-1);
        if (lastBreak && !lastBreak.end) lastBreak.end = punch;
        break;
      }

      case 'CHECK_OUT': {
        const current: OpenSession<T> | null = open;
        if (current && isAlive(current, punch.recordedAt)) {
          const breaks = toBreaks(current.breaks, punch);
          const grossMinutes = toMinutes(
            punch.recordedAt.getTime() - current.checkIn.recordedAt.getTime(),
          );
          const breakMinutes = breaks.reduce((sum, b) => sum + b.minutes, 0);
          sessions.push({
            date: toLocalDate(current.checkIn.recordedAt),
            checkIn: current.checkIn,
            checkOut: punch,
            breaks,
            grossMinutes,
            breakMinutes,
            workedMinutes: Math.max(0, grossMinutes - breakMinutes),
            incomplete: false,
            inProgress: false,
            onBreak: false,
          });
          open = null;
        } else {
          closeOpenAsIncomplete();
          sessions.push({
            date: toLocalDate(punch.recordedAt),
            checkIn: null,
            checkOut: punch,
            breaks: [],
            grossMinutes: 0,
            breakMinutes: 0,
            workedMinutes: 0,
            incomplete: true,
            inProgress: false,
            onBreak: false,
          });
        }
        break;
      }
    }
  }

  closeOpenAsIncomplete(isAlive(open, now));
  return sessions;
}
