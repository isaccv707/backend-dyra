import {
  buildExcuses,
  buildUserDays,
  eachDate,
  totalsOf,
  assignmentOn,
} from './daily-report.util';
import {
  evaluateDay,
  expectedMinutesOf,
  scheduleWindow,
  SessionLike,
} from './day-metrics.util';
import type { WorkSession } from './work-sessions.util';

// America/Mexico_City has no DST: local = UTC-6.
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00-06:00`);

const NINE_TO_SIX = {
  startMinute: 9 * 60,
  endMinute: 18 * 60,
  lateToleranceMin: 10,
  breakMinutes: 60,
};

const session = (
  date: string,
  inAt: string | null,
  outAt: string | null,
  worked = 0,
  extra: Partial<SessionLike> = {},
): SessionLike => ({
  checkIn: inAt ? { recordedAt: at(date, inAt) } : null,
  checkOut: outAt ? { recordedAt: at(date, outAt) } : null,
  workedMinutes: worked,
  breakMinutes: 0,
  incomplete: !inAt || !outAt,
  inProgress: false,
  ...extra,
});

const D = '2026-12-07'; // Monday
const AFTER = at('2026-12-08', '12:00');

describe('day metrics', () => {
  it('computes the window and expected minutes, also across midnight', () => {
    expect(scheduleWindow(D, NINE_TO_SIX)).toEqual({
      start: at(D, '09:00'),
      end: at(D, '18:00'),
    });
    const night = { ...NINE_TO_SIX, startMinute: 22 * 60, endMinute: 6 * 60 };
    expect(scheduleWindow(D, night).end).toEqual(at('2026-12-08', '06:00'));
    expect(expectedMinutesOf(night)).toBe(8 * 60 - 60);
    expect(expectedMinutesOf(NINE_TO_SIX)).toBe(8 * 60);
  });

  it('is ON_TIME inside the tolerance and LATE beyond it', () => {
    const base = {
      date: D,
      hasSchedule: true,
      scheduleDay: NINE_TO_SIX,
      holiday: false,
      now: AFTER,
    };
    expect(
      evaluateDay({ ...base, sessions: [session(D, '09:10', '18:00', 480)] }),
    ).toMatchObject({ status: 'ON_TIME', lateMinutes: 0, overtimeMinutes: 0 });
    expect(
      evaluateDay({ ...base, sessions: [session(D, '09:25', '18:00', 465)] }),
    ).toMatchObject({ status: 'LATE', lateMinutes: 25 });
  });

  it('measures early leave and overtime', () => {
    const base = {
      date: D,
      hasSchedule: true,
      scheduleDay: NINE_TO_SIX,
      holiday: false,
      now: AFTER,
    };
    expect(
      evaluateDay({ ...base, sessions: [session(D, '09:00', '17:30', 510)] }),
    ).toMatchObject({
      earlyLeaveMinutes: 30,
      workedMinutes: 450,
      overtimeMinutes: 0,
    });
    expect(
      evaluateDay({ ...base, sessions: [session(D, '09:00', '20:00', 660)] }),
    ).toMatchObject({ earlyLeaveMinutes: 0, overtimeMinutes: 120 });
  });

  describe('unrecorded meal and overtime threshold', () => {
    const base = {
      date: D,
      hasSchedule: true,
      scheduleDay: NINE_TO_SIX,
      holiday: false,
      now: AFTER,
    };

    it('takes the unpunched meal off the worked time: late + stay ≠ overtime', () => {
      // 09:25–18:00 without a pause: 515 gross − 60 meal = 455 (25 short).
      expect(
        evaluateDay({ ...base, sessions: [session(D, '09:25', '18:00', 515)] }),
      ).toMatchObject({
        status: 'LATE',
        workedMinutes: 455,
        mealDeductedMinutes: 60,
        overtimeMinutes: 0,
      });
    });

    it('only deducts the part of the meal not punched as a pause', () => {
      // 09:00–18:30 with a 20 min pause: 550 − 40 = 510 → 30 overtime.
      expect(
        evaluateDay({
          ...base,
          sessions: [session(D, '09:00', '18:30', 550, { breakMinutes: 20 })],
        }),
      ).toMatchObject({
        workedMinutes: 510,
        mealDeductedMinutes: 40,
        overtimeMinutes: 30,
      });
      // A full registered meal: nothing else is deducted.
      expect(
        evaluateDay({
          ...base,
          sessions: [session(D, '09:00', '18:00', 480, { breakMinutes: 60 })],
        }),
      ).toMatchObject({ workedMinutes: 480, mealDeductedMinutes: 0 });
    });

    it("doesn't deduct a meal on a short day or an open/forgotten session", () => {
      // 4 h of an 8 h day (half or less): no meal was due.
      expect(
        evaluateDay({ ...base, sessions: [session(D, '09:00', '13:00', 240)] }),
      ).toMatchObject({ workedMinutes: 240, mealDeductedMinutes: 0 });
      expect(
        evaluateDay({
          ...base,
          sessions: [session(D, '09:00', null, 300)],
        }),
      ).toMatchObject({ workedMinutes: 300, mealDeductedMinutes: 0 });
    });

    it('ignores daily overtime below the threshold and keeps all of it above', () => {
      const day = (out: string, worked: number) =>
        evaluateDay({
          ...base,
          overtimeThresholdMin: 15,
          sessions: [session(D, '09:00', out, worked)],
        });
      expect(day('18:10', 550).overtimeMinutes).toBe(0); // 10 min
      expect(day('18:15', 555).overtimeMinutes).toBe(15);
      expect(day('19:00', 600).overtimeMinutes).toBe(60);
    });

    it('applies the threshold on rest days, without a meal deduction', () => {
      const rest = { ...base, scheduleDay: null };
      expect(
        evaluateDay({
          ...rest,
          overtimeThresholdMin: 15,
          sessions: [session(D, '10:00', '10:10', 10)],
        }).overtimeMinutes,
      ).toBe(0);
      expect(
        evaluateDay({
          ...rest,
          overtimeThresholdMin: 15,
          sessions: [session(D, '10:00', '15:00', 300)],
        }),
      ).toMatchObject({ overtimeMinutes: 300, mealDeductedMinutes: 0 });
    });
  });

  it('is PENDING before the shift ends and ABSENT after', () => {
    const base = {
      date: D,
      hasSchedule: true,
      scheduleDay: NINE_TO_SIX,
      holiday: false,
      sessions: [],
    };
    expect(evaluateDay({ ...base, now: at(D, '12:00') }).status).toBe(
      'PENDING',
    );
    expect(evaluateDay({ ...base, now: AFTER }).status).toBe('ABSENT');
  });

  it('treats holidays and rest days as overtime, never absences', () => {
    const worked = [session(D, '09:00', '11:00', 120)];
    expect(
      evaluateDay({
        date: D,
        hasSchedule: true,
        scheduleDay: NINE_TO_SIX,
        holiday: true,
        sessions: [],
        now: AFTER,
      }).status,
    ).toBe('HOLIDAY');
    expect(
      evaluateDay({
        date: D,
        hasSchedule: true,
        scheduleDay: null,
        holiday: false,
        sessions: worked,
        now: AFTER,
      }),
    ).toMatchObject({ status: 'REST', overtimeMinutes: 120 });
  });

  it('only reports worked time without a schedule', () => {
    expect(
      evaluateDay({
        date: D,
        hasSchedule: false,
        scheduleDay: null,
        holiday: false,
        sessions: [session(D, '07:00', '08:00', 60)],
        now: AFTER,
      }),
    ).toMatchObject({
      status: 'NO_SCHEDULE',
      workedMinutes: 60,
      overtimeMinutes: 0,
    });
  });

  it('flags a missing check-in and gives no overtime while open', () => {
    const base = {
      date: D,
      hasSchedule: true,
      scheduleDay: NINE_TO_SIX,
      holiday: false,
      now: AFTER,
    };
    expect(
      evaluateDay({ ...base, sessions: [session(D, null, '18:00')] }),
    ).toMatchObject({ status: 'MISSING_CHECK_IN', incomplete: true });
    expect(
      evaluateDay({
        ...base,
        sessions: [
          session(D, '09:00', null, 0, { incomplete: false, inProgress: true }),
        ],
      }),
    ).toMatchObject({
      status: 'ON_TIME',
      inProgress: true,
      overtimeMinutes: 0,
      earlyLeaveMinutes: 0,
    });
  });
});

describe('daily report', () => {
  const schedule = {
    id: 's1',
    name: 'Matutino',
    branchId: 'b1',
    days: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, ...NINE_TO_SIX })),
  };
  const assignment = {
    workMode: 'HYBRID' as const,
    remoteWeekdays: [3],
    effectiveFrom: new Date('2026-12-01T00:00:00Z'),
    effectiveTo: null,
    schedule,
  };
  const rec = (
    date: string,
    hhmm: string,
    type: 'CHECK_IN' | 'CHECK_OUT',
    status: 'VALID' | 'FLAGGED' = 'VALID',
  ) => ({
    id: `${date}-${hhmm}`,
    type,
    status,
    recordedAt: at(date, hhmm),
  });
  type Rec = ReturnType<typeof rec>;
  const ws = (
    date: string,
    inAt: string,
    outAt: string,
    worked: number,
    flagged = false,
  ): WorkSession<Rec> => ({
    date,
    checkIn: rec(date, inAt, 'CHECK_IN', flagged ? 'FLAGGED' : 'VALID'),
    checkOut: rec(date, outAt, 'CHECK_OUT'),
    breaks: [],
    grossMinutes: worked,
    breakMinutes: 0,
    workedMinutes: worked,
    incomplete: false,
    inProgress: false,
    onBreak: false,
  });

  it('lists every date of a range', () => {
    expect(eachDate('2026-12-30', '2027-01-02')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
  });

  it('picks the assignment in force', () => {
    const older = {
      ...assignment,
      effectiveFrom: new Date('2026-11-01T00:00:00Z'),
      effectiveTo: new Date('2026-11-30T00:00:00Z'),
    };
    expect(assignmentOn([older, assignment], '2026-11-15')).toBe(older);
    expect(assignmentOn([older, assignment], '2026-12-02')).toBe(assignment);
    expect(assignmentOn([older], '2026-12-02')).toBeNull();
  });

  it('builds rows with absences, holidays, modes and totals', () => {
    // Mon 7 late, Tue 8 holiday, Wed 9 remote on time, Thu 10 absent; Sat/Sun skipped.
    const rows = buildUserDays({
      userId: 'u1',
      userName: 'Ana',
      dates: eachDate('2026-12-06', '2026-12-11'),
      today: '2026-12-10',
      sessions: [
        // Gross times: the 60 min meal wasn't punched and is deducted.
        ws('2026-12-07', '09:30', '18:00', 510, true),
        ws('2026-12-09', '09:00', '19:00', 600),
      ],
      assignments: [assignment],
      holidays: new Set(['b1|2026-12-08']),
      now: at('2026-12-10', '20:00'),
    });
    expect(rows.map((r) => [r.date, r.status, r.mode])).toEqual([
      ['2026-12-07', 'LATE', 'ONSITE'],
      ['2026-12-09', 'ON_TIME', 'REMOTE'],
      ['2026-12-10', 'ABSENT', 'ONSITE'],
    ]);
    expect(rows[0]).toMatchObject({
      lateMinutes: 30,
      flaggedCount: 1,
      scheduleName: 'Matutino',
    });

    expect(totalsOf('u1', 'Ana', rows, 0)).toMatchObject({
      expectedMinutes: 3 * 480,
      workedMinutes: 990,
      overtimeMinutes: 60,
      daysWorked: 2,
      lateCount: 1,
      lateMinutes: 30,
      absences: 1,
      flaggedCount: 1,
    });
  });

  it("uses the overtime threshold of the schedule's branch", () => {
    const build = (thresholds?: Map<string, number>) =>
      buildUserDays({
        userId: 'u1',
        userName: 'Ana',
        dates: ['2026-12-09'],
        today: '2026-12-10',
        sessions: [ws('2026-12-09', '09:00', '19:00', 600)],
        assignments: [assignment],
        holidays: new Set(),
        now: at('2026-12-10', '20:00'),
        overtimeThresholds: thresholds,
      })[0].overtimeMinutes;
    expect(build()).toBe(60);
    expect(build(new Map([['b1', 90]]))).toBe(0);
    expect(build(new Map([['other', 90]]))).toBe(60);
  });

  it('skips days without schedule nor punches', () => {
    expect(
      buildUserDays({
        userId: 'u1',
        userName: 'Ana',
        dates: ['2026-12-07'],
        today: '2026-12-10',
        sessions: [],
        assignments: [],
        holidays: new Set(),
        now: AFTER,
      }),
    ).toEqual([]);
  });

  describe('approved requests', () => {
    const scheduled = {
      date: D,
      hasSchedule: true,
      scheduleDay: NINE_TO_SIX,
      holiday: false,
      now: AFTER,
    };
    const none = { late: false, absence: false, leave: null };

    it('turns an excused absence into JUSTIFIED', () => {
      const m = evaluateDay({
        ...scheduled,
        sessions: [],
        excuse: { ...none, absence: true },
      });
      expect(m).toMatchObject({ status: 'JUSTIFIED', justified: true });
    });

    it('marks a leave day as LEAVE with no expected minutes', () => {
      const m = evaluateDay({
        ...scheduled,
        sessions: [],
        excuse: { ...none, leave: 'VACATION' },
      });
      expect(m).toMatchObject({
        status: 'LEAVE',
        leaveType: 'VACATION',
        expectedMinutes: 0,
      });
    });

    it('keeps LATE but excuses it from the totals', () => {
      const m = evaluateDay({
        ...scheduled,
        sessions: [session(D, '09:40', '18:00', 440)],
        excuse: { ...none, late: true },
      });
      expect(m).toMatchObject({ status: 'LATE', justified: true });
      const row = { ...m, userId: 'u1', userName: 'Ana', date: D } as never;
      expect(totalsOf('u1', 'Ana', [row], 0)).toMatchObject({
        lateCount: 0,
        lateMinutes: 0,
        justifiedCount: 1,
      });
    });

    it('expands requests by day and clips them to the range', () => {
      const map = buildExcuses(
        [
          {
            userId: 'u1',
            type: 'VACATION',
            dateFrom: new Date('2026-12-05T00:00:00Z'),
            dateTo: new Date('2026-12-08T00:00:00Z'),
          },
          {
            userId: 'u1',
            type: 'LATE_JUSTIFICATION',
            dateFrom: new Date('2026-12-08T00:00:00Z'),
            dateTo: new Date('2026-12-08T00:00:00Z'),
          },
        ],
        '2026-12-07',
        '2026-12-10',
      );
      const days = map.get('u1')!;
      expect([...days.keys()]).toEqual(['2026-12-07', '2026-12-08']);
      expect(days.get('2026-12-08')).toEqual({
        late: true,
        absence: false,
        leave: 'VACATION',
      });
    });
  });
});
