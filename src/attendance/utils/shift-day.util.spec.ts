import { ReportAssignment } from './daily-report.util';
import { shiftDayOf } from './shift-day.util';
import { buildWorkSessions, PunchLike } from './work-sessions.util';

const TODAY = '2026-12-28';
/** Local time in Mexico City (UTC-6). */
const at = (day: number, hour: number, minute = 0) =>
  new Date(Date.UTC(2026, 11, day, hour + 6, minute));
const shift = (start: number, end: number): ReportAssignment[] => [
  {
    workMode: 'ONSITE',
    remoteWeekdays: [],
    effectiveFrom: new Date('2026-01-01T00:00:00Z'),
    effectiveTo: null,
    schedule: {
      id: 's',
      name: 's',
      branchId: 'b',
      days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        weekday,
        startMinute: start * 60,
        endMinute: end * 60,
        lateToleranceMin: 10,
        breakMinutes: 0,
      })),
    },
  },
];
const dayOf = (
  punches: [PunchLike['type'], Date][],
  assignments: ReportAssignment[],
  today = TODAY,
) => {
  const [session] = buildWorkSessions(
    punches.map(([type, recordedAt], i) => ({ id: `${i}`, type, recordedAt })),
    at(30, 0),
  );
  return shiftDayOf(session, assignments, today);
};

describe('shiftDayOf', () => {
  it.each([
    ['an early arrival to a 00:00 shift', at(9, 23, 50), shift(0, 8), 10],
    ['a punctual arrival to a 00:00 shift', at(10, 0, 5), shift(0, 8), 10],
    ['a late arrival to a 23:30 shift', at(10, 0, 10), shift(23.5, 7.5), 9],
    ['a return within an overnight shift', at(10, 2, 30), shift(22, 6), 9],
    ['a day shift', at(10, 9), shift(9, 18), 10],
    ['a late day shift', at(10, 17), shift(9, 18), 10],
    ['work long before the next shift', at(10, 20), shift(9, 18), 10],
    ['somebody without a shift', at(10, 23, 50), [], 10],
  ])('dates %s', (_label, checkIn, assignments, day) => {
    expect(dayOf([['CHECK_IN', checkIn]], assignments)).toBe(
      `2026-12-${String(day).padStart(2, '0')}`,
    );
  });

  it('gives a lone check-out to the overnight shift that was ending', () => {
    const out: [PunchLike['type'], Date][] = [['CHECK_OUT', at(10, 7, 40)]];
    expect(dayOf(out, shift(23.5, 7.5))).toBe('2026-12-09');
    expect(dayOf(out, shift(0, 8))).toBe('2026-12-10');
  });

  it('keeps an early arrival on today until its day starts', () => {
    const early: [PunchLike['type'], Date][] = [['CHECK_IN', at(28, 23, 50)]];
    expect(dayOf(early, shift(0, 8))).toBe(TODAY);
    expect(dayOf(early, shift(0, 8), '2026-12-29')).toBe('2026-12-29');
  });
});
