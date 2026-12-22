import { officialHolidays } from './official-holidays.util';
import { AttendanceType } from '@prisma/client';
import { resolveRange } from '../attendance.shared';
import { distanceInMeters } from './geo.util';
import { resolveDayMode } from './day-mode.util';
import { checkEvidence } from './evidence.util';
import {
  branchCenterZone,
  evaluateLocation,
  GeoZone,
  LocationContext,
} from './punch-rules.util';
import { canFollow, punchState } from './punch-sequence.util';
import {
  buildWorkSessions,
  PunchLike,
  toLocalDate,
} from './work-sessions.util';

const HOUR = 60 * 60 * 1000;
// Guadalajara cathedral and Expiatorio temple: ~1.29 km apart.
const CATHEDRAL = { latitude: 20.676944, longitude: -103.347222 };
const EXPIATORIO = { latitude: 20.673236, longitude: -103.358964 };

describe('distanceInMeters', () => {
  it('is 0 for the same point', () => {
    expect(distanceInMeters(CATHEDRAL, CATHEDRAL)).toBe(0);
  });

  it('matches a known distance within 1%', () => {
    const d = distanceInMeters(CATHEDRAL, EXPIATORIO);
    expect(d).toBeGreaterThan(1280);
    expect(d).toBeLessThan(1300);
  });
});

describe('evaluateLocation', () => {
  const now = new Date('2026-11-13T15:00:00Z');
  const center: GeoZone = {
    id: null,
    kind: 'BRANCH_CENTER',
    name: 'Centro',
    ...CATHEDRAL,
    radiusM: 150,
  };
  const site: GeoZone = {
    id: 'site-1',
    kind: 'BRANCH_SITE',
    name: 'Obra Expiatorio',
    ...EXPIATORIO,
    radiusM: 100,
  };
  const home: GeoZone = {
    id: 'home-1',
    kind: 'REMOTE_BASE',
    name: 'Casa',
    latitude: 20.7,
    longitude: -103.4,
    radiusM: 100,
  };
  const onsite = (
    overrides: Partial<LocationContext> = {},
  ): LocationContext => ({
    mode: 'ONSITE',
    branchZones: [center],
    remoteBases: [],
    remoteRequiresBase: false,
    ...overrides,
  });

  it('is valid inside the geofence with good accuracy', () => {
    const result = evaluateLocation(
      onsite(),
      { ...CATHEDRAL, accuracyM: 15, clientTimestamp: now },
      now,
    );
    expect(result).toEqual({
      distanceM: 0,
      withinGeofence: true,
      zone: center,
      flags: [],
    });
  });

  it('flags OUTSIDE_GEOFENCE far from the branch', () => {
    const result = evaluateLocation(
      onsite(),
      { ...EXPIATORIO, accuracyM: 10 },
      now,
    );
    expect(result.withinGeofence).toBe(false);
    expect(result.zone).toBeNull();
    expect(result.flags).toEqual(['OUTSIDE_GEOFENCE']);
  });

  it('accepts any extra branch site and reports it', () => {
    const result = evaluateLocation(
      onsite({ branchZones: [center, site] }),
      { ...EXPIATORIO, accuracyM: 10 },
      now,
    );
    expect(result).toMatchObject({
      withinGeofence: true,
      zone: site,
      distanceM: 0,
      flags: [],
    });
  });

  it('tolerates the reading accuracy (capped) at the edge', () => {
    // ~200 m north: outside 150 m, inside 150 + 60 accuracy.
    const edge = {
      latitude: CATHEDRAL.latitude + 0.0018,
      longitude: CATHEDRAL.longitude,
    };
    expect(
      evaluateLocation(onsite(), { ...edge, accuracyM: 60 }, now)
        .withinGeofence,
    ).toBe(true);
    expect(
      evaluateLocation(onsite(), { ...edge, accuracyM: 5 }, now).withinGeofence,
    ).toBe(false);
  });

  it('flags LOW_ACCURACY and CLOCK_SKEW', () => {
    const result = evaluateLocation(
      onsite(),
      {
        ...CATHEDRAL,
        accuracyM: 500,
        clientTimestamp: new Date(now.getTime() - 10 * 60 * 1000),
      },
      now,
    );
    expect(result.flags).toEqual(['LOW_ACCURACY', 'CLOCK_SKEW']);
  });

  it('skips the geofence when there is no zone', () => {
    const result = evaluateLocation(
      onsite({ branchZones: [] }),
      { ...CATHEDRAL, accuracyM: 10 },
      now,
    );
    expect(result).toEqual({
      distanceM: null,
      withinGeofence: null,
      zone: null,
      flags: [],
    });
  });

  it('never flags OUTSIDE_GEOFENCE for a remote day by default', () => {
    const result = evaluateLocation(
      onsite({ mode: 'REMOTE', remoteBases: [home] }),
      { ...EXPIATORIO, accuracyM: 10 },
      now,
    );
    expect(result.withinGeofence).toBe(false);
    expect(result.flags).toEqual([]);
  });

  it('matches the remote base on a remote day', () => {
    const result = evaluateLocation(
      onsite({ mode: 'REMOTE', remoteBases: [home], remoteRequiresBase: true }),
      { latitude: home.latitude, longitude: home.longitude, accuracyM: 10 },
      now,
    );
    expect(result).toMatchObject({ withinGeofence: true, zone: home });
    expect(result.flags).toEqual([]);
  });

  it('flags a remote punch outside every base when the policy requires it', () => {
    const result = evaluateLocation(
      onsite({ mode: 'REMOTE', remoteBases: [home], remoteRequiresBase: true }),
      { ...EXPIATORIO, accuracyM: 10 },
      now,
    );
    expect(result.flags).toEqual(['OUTSIDE_GEOFENCE']);
  });

  it('does not require a base the remote user does not have', () => {
    const result = evaluateLocation(
      onsite({ mode: 'REMOTE', remoteRequiresBase: true }),
      { ...EXPIATORIO, accuracyM: 10 },
      now,
    );
    expect(result.flags).toEqual([]);
  });
});

describe('branchCenterZone', () => {
  it('is null without coordinates', () => {
    expect(
      branchCenterZone({
        name: 'Sin mapa',
        latitude: null,
        longitude: null,
        geofenceRadiusM: 150,
      }),
    ).toBeNull();
  });
});

describe('punchState', () => {
  const now = new Date('2026-11-13T15:00:00Z');
  const ago = (hours: number) => new Date(now.getTime() - hours * HOUR);
  const ref = (type: AttendanceType, hours: number) => ({
    type,
    recordedAt: ago(hours),
  });

  it('starts with CHECK_IN', () => {
    expect(punchState(null, null, now)).toEqual({
      allowedTypes: ['CHECK_IN'],
      openSince: null,
      onBreak: false,
    });
  });

  it('offers a pause or the check-out after a recent CHECK_IN', () => {
    const checkIn = ref('CHECK_IN', 8);
    expect(punchState(checkIn, checkIn, now)).toEqual({
      allowedTypes: ['BREAK_START', 'CHECK_OUT'],
      openSince: checkIn.recordedAt,
      onBreak: false,
    });
  });

  it('is on break after BREAK_START', () => {
    const state = punchState(ref('BREAK_START', 1), ref('CHECK_IN', 4), now);
    expect(state).toMatchObject({
      allowedTypes: ['BREAK_END', 'CHECK_OUT'],
      onBreak: true,
    });
  });

  it('allows another pause after BREAK_END', () => {
    expect(
      punchState(ref('BREAK_END', 1), ref('CHECK_IN', 4), now).allowedTypes,
    ).toEqual(['BREAK_START', 'CHECK_OUT']);
  });

  it('treats a session older than 16 h as forgotten, even after pauses', () => {
    expect(
      punchState(ref('BREAK_END', 2), ref('CHECK_IN', 17), now).allowedTypes,
    ).toEqual(['CHECK_IN']);
  });

  it('expects CHECK_IN after a CHECK_OUT', () => {
    expect(
      punchState(ref('CHECK_OUT', 0), ref('CHECK_IN', 8), now).allowedTypes,
    ).toEqual(['CHECK_IN']);
  });
});

describe('canFollow', () => {
  it('only lets a CHECK_IN start', () => {
    expect(canFollow(null, 'CHECK_IN')).toBe(true);
    expect(canFollow(null, 'BREAK_START')).toBe(false);
    expect(canFollow('CHECK_OUT', 'CHECK_OUT')).toBe(false);
    expect(canFollow('BREAK_START', 'CHECK_OUT')).toBe(true);
    expect(canFollow('BREAK_START', 'BREAK_START')).toBe(false);
  });
});

describe('resolveDayMode', () => {
  // 2026-11-13 is a Friday (5), 2026-11-16 a Monday (1).
  it('defaults to ONSITE without assignment', () => {
    expect(resolveDayMode(null, '2026-11-13')).toBe('ONSITE');
  });

  it('is REMOTE every day for REMOTE', () => {
    expect(
      resolveDayMode({ workMode: 'REMOTE', remoteWeekdays: [] }, '2026-11-16'),
    ).toBe('REMOTE');
  });

  it('is REMOTE only on the remote weekdays for HYBRID', () => {
    const hybrid = { workMode: 'HYBRID' as const, remoteWeekdays: [5] };
    expect(resolveDayMode(hybrid, '2026-11-13')).toBe('REMOTE');
    expect(resolveDayMode(hybrid, '2026-11-16')).toBe('ONSITE');
  });
});

describe('checkEvidence', () => {
  const base = { hasPhoto: false, hasNote: false, needsReview: false };

  it('asks nothing with OFF/OPTIONAL', () => {
    expect(
      checkEvidence({ photoMode: 'OFF', noteMode: 'OPTIONAL' }, base),
    ).toEqual({ rejected: [], missing: [] });
  });

  it('rejects a missing ALWAYS evidence', () => {
    expect(
      checkEvidence({ photoMode: 'ALWAYS', noteMode: 'OFF' }, base).rejected,
    ).toEqual(['photo']);
  });

  it('only requires REQUIRED_WHEN_FLAGGED when the punch needs review', () => {
    const policy = {
      photoMode: 'REQUIRED_WHEN_FLAGGED',
      noteMode: 'REQUIRED_WHEN_FLAGGED',
    } as const;
    expect(checkEvidence(policy, base).missing).toEqual([]);
    expect(
      checkEvidence(policy, { ...base, hasNote: true, needsReview: true })
        .missing,
    ).toEqual(['photo']);
  });
});

describe('buildWorkSessions', () => {
  const at = (iso: string) => new Date(iso);
  const punch = (id: string, type: PunchLike['type'], iso: string) => ({
    id,
    type,
    recordedAt: at(iso),
  });
  const now = at('2026-11-20T00:00:00Z');

  it('pairs check-in/check-out and counts minutes', () => {
    const sessions = buildWorkSessions(
      [
        punch('2', 'CHECK_OUT', '2026-11-13T23:30:00Z'),
        punch('1', 'CHECK_IN', '2026-11-13T15:00:00Z'),
      ],
      now,
    );
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      date: '2026-11-13',
      workedMinutes: 510,
      incomplete: false,
      inProgress: false,
    });
  });

  it('assigns a night shift to the local day of the check-in', () => {
    // 22:00 local (UTC-6) on the 13th until 06:00 on the 14th.
    const sessions = buildWorkSessions(
      [
        punch('1', 'CHECK_IN', '2026-11-14T04:00:00Z'),
        punch('2', 'CHECK_OUT', '2026-11-14T12:00:00Z'),
      ],
      now,
    );
    expect(sessions[0]).toMatchObject({
      date: '2026-11-13',
      workedMinutes: 480,
    });
  });

  it('marks forgotten punches as incomplete', () => {
    const sessions = buildWorkSessions(
      [
        punch('1', 'CHECK_IN', '2026-11-13T15:00:00Z'),
        punch('2', 'CHECK_IN', '2026-11-14T15:00:00Z'),
        punch('3', 'CHECK_OUT', '2026-11-14T23:00:00Z'),
        punch('4', 'CHECK_OUT', '2026-11-15T23:00:00Z'),
      ],
      now,
    );
    expect(
      sessions.map((s) => [
        s.checkIn?.id ?? null,
        s.checkOut?.id ?? null,
        s.incomplete,
      ]),
    ).toEqual([
      ['1', null, true],
      ['2', '3', false],
      [null, '4', true],
    ]);
  });

  it('keeps a recent open check-in in progress', () => {
    const open = at('2026-11-19T20:00:00Z');
    const [session] = buildWorkSessions(
      [{ id: '1', type: 'CHECK_IN', recordedAt: open }],
      now,
    );
    expect(session).toMatchObject({ incomplete: false, inProgress: true });
  });

  it('discounts pauses from worked minutes', () => {
    const [session] = buildWorkSessions(
      [
        punch('1', 'CHECK_IN', '2026-11-13T15:00:00Z'),
        punch('2', 'BREAK_START', '2026-11-13T19:00:00Z'),
        punch('3', 'BREAK_END', '2026-11-13T19:45:00Z'),
        punch('4', 'CHECK_OUT', '2026-11-13T23:00:00Z'),
      ],
      now,
    );
    expect(session).toMatchObject({
      grossMinutes: 480,
      breakMinutes: 45,
      workedMinutes: 435,
      incomplete: false,
    });
    expect(session.breaks).toHaveLength(1);
    expect(session.breaks[0].end?.id).toBe('3');
  });

  it('closes an open pause at the check-out', () => {
    const [session] = buildWorkSessions(
      [
        punch('1', 'CHECK_IN', '2026-11-13T15:00:00Z'),
        punch('2', 'BREAK_START', '2026-11-13T22:30:00Z'),
        punch('3', 'CHECK_OUT', '2026-11-13T23:00:00Z'),
      ],
      now,
    );
    expect(session).toMatchObject({ breakMinutes: 30, workedMinutes: 450 });
    expect(session.breaks[0].end?.id).toBe('3');
  });

  it('reports an in-progress session on break', () => {
    const [session] = buildWorkSessions(
      [
        punch('1', 'CHECK_IN', '2026-11-19T18:00:00Z'),
        punch('2', 'BREAK_START', '2026-11-19T22:00:00Z'),
      ],
      now,
    );
    expect(session).toMatchObject({ inProgress: true, onBreak: true });
  });

  it('ignores pause punches outside a session', () => {
    const sessions = buildWorkSessions(
      [
        punch('1', 'BREAK_START', '2026-11-13T15:00:00Z'),
        punch('2', 'BREAK_END', '2026-11-13T15:30:00Z'),
      ],
      now,
    );
    expect(sessions).toEqual([]);
  });
});

describe('resolveRange', () => {
  const now = new Date('2026-11-13T18:00:00Z');

  it('defaults to the last 7 local days', () => {
    const range = resolveRange(undefined, undefined, now);
    expect(range.from).toBe('2026-11-07');
    expect(range.to).toBe('2026-11-13');
    expect(toLocalDate(range.gte)).toBe('2026-11-07');
    expect(range.lt.toISOString()).toBe('2026-11-14T06:00:00.000Z');
  });

  it('rejects inverted and too long ranges', () => {
    expect(() => resolveRange('2026-11-10', '2026-11-01', now)).toThrow(
      'La fecha inicial no puede ser posterior a la fecha final',
    );
    expect(() => resolveRange('2026-01-01', '2026-11-01', now)).toThrow(
      'El rango no puede ser mayor a 93 días',
    );
  });
});

describe('officialHolidays', () => {
  it('adds the transmission of power only every six years', () => {
    const names2030 = officialHolidays(2030).map((h) => h.date);
    expect(names2030).toContain('2030-10-01');
    expect(officialHolidays(2027).map((h) => h.date)).not.toContain(
      '2027-10-01',
    );
  });

  it('moves the Monday holidays (2026: Feb 2, Mar 16, Nov 16)', () => {
    const dates = officialHolidays(2026).map((h) => h.date);
    expect(dates).toEqual(
      expect.arrayContaining(['2026-02-02', '2026-03-16', '2026-11-16']),
    );
  });
});
