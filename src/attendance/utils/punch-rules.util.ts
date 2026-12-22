import { AttendanceFlag, DayWorkMode } from '@prisma/client';
import {
  MAX_ACCURACY_M,
  MAX_ACCURACY_TOLERANCE_M,
  MAX_CLOCK_SKEW_MS,
  MAX_TRAVEL_SPEED_MPS,
  MIN_PLAUSIBLE_ACCURACY_M,
  MIN_TRAVEL_CHECK_M,
} from '../attendance.constants';
import { distanceInMeters } from './geo.util';

export interface BranchGeofence {
  latitude: number | null;
  longitude: number | null;
  geofenceRadiusM: number;
}

export type GeoZoneKind = 'BRANCH_CENTER' | 'BRANCH_SITE' | 'REMOTE_BASE';

/** A circle where punching is authorized. `id` is null for the branch center. */
export interface GeoZone {
  id: string | null;
  kind: GeoZoneKind;
  name: string;
  latitude: number;
  longitude: number;
  radiusM: number;
}

export interface PunchReading {
  latitude: number;
  longitude: number;
  accuracyM: number;
  clientTimestamp?: Date | null;
}

/** Previous punch of the user with coordinates (for impossible travel). */
export interface PreviousReading {
  latitude: number;
  longitude: number;
  recordedAt: Date;
}

export interface LocationContext {
  mode: DayWorkMode;
  /** Branch center (if configured) + active BRANCH_SITE zones. */
  branchZones: GeoZone[];
  /** Active REMOTE_BASE zones of the user. */
  remoteBases: GeoZone[];
  /** Remote punches must fall inside a remote base (when the user has one). */
  remoteRequiresBase: boolean;
  /** Latest earlier punch of the user that carried a location. */
  previous?: PreviousReading | null;
}

export interface LocationCheck {
  /** Distance to the matched zone, or to the nearest one when outside all. */
  distanceM: number | null;
  /** null when there was no zone to compare against. */
  withinGeofence: boolean | null;
  /** Matched zone (null when outside every zone or none configured). */
  zone: GeoZone | null;
  flags: AttendanceFlag[];
}

/** Branch center as a zone, when the branch has coordinates. */
export function branchCenterZone(
  branch: BranchGeofence & { name: string },
): GeoZone | null {
  if (branch.latitude === null || branch.longitude === null) return null;
  return {
    id: null,
    kind: 'BRANCH_CENTER',
    name: branch.name,
    latitude: branch.latitude,
    longitude: branch.longitude,
    radiusM: branch.geofenceRadiusM,
  };
}

interface ZoneMatch {
  nearest: { zone: GeoZone; distanceM: number } | null;
  matched: { zone: GeoZone; distanceM: number } | null;
}

function matchZones(zones: GeoZone[], reading: PunchReading): ZoneMatch {
  const tolerance = Math.min(reading.accuracyM, MAX_ACCURACY_TOLERANCE_M);
  let nearest: ZoneMatch['nearest'] = null;
  let matched: ZoneMatch['matched'] = null;

  for (const zone of zones) {
    const distanceM = distanceInMeters(zone, reading);
    if (!nearest || distanceM < nearest.distanceM) {
      nearest = { zone, distanceM };
    }
    // Inside several: keep the one whose center is closest.
    if (
      distanceM <= zone.radiusM + tolerance &&
      (!matched || distanceM < matched.distanceM)
    ) {
      matched = { zone, distanceM };
    }
  }
  return { nearest, matched };
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * Whether the reading looks simulated: an accuracy no real device reports, or
 * a jump from the previous punch faster than any commute. A browser cannot
 * prove a location is real; this only catches the obvious cases.
 */
export function isSuspiciousReading(
  reading: PunchReading,
  previous: PreviousReading | null | undefined,
  now: Date,
): boolean {
  if (reading.accuracyM < MIN_PLAUSIBLE_ACCURACY_M) return true;
  if (!previous) return false;
  const distanceM = distanceInMeters(previous, reading);
  if (distanceM < MIN_TRAVEL_CHECK_M) return false;
  const seconds = Math.max(
    (now.getTime() - previous.recordedAt.getTime()) / 1000,
    1,
  );
  return distanceM / seconds > MAX_TRAVEL_SPEED_MPS;
}

/**
 * Compares a reading with the authorized zones of the day. Never rejects:
 * anything odd is returned as flags so a supervisor can review it.
 * - ONSITE: inside the branch center or one of its sites, else OUTSIDE_GEOFENCE.
 * - REMOTE: anywhere is fine; with `remoteRequiresBase` and at least one remote
 *   base, outside every base and branch zone → OUTSIDE_GEOFENCE.
 * - Any mode: implausible reading → SUSPICIOUS_LOCATION (see isSuspiciousReading).
 */
export function evaluateLocation(
  context: LocationContext,
  reading: PunchReading,
  now: Date,
): LocationCheck {
  const flags: AttendanceFlag[] = [];
  const remote = context.mode === DayWorkMode.REMOTE;
  const zones = remote
    ? [...context.remoteBases, ...context.branchZones]
    : context.branchZones;

  const { nearest, matched } = matchZones(zones, reading);
  const hit = matched ?? nearest;

  let withinGeofence: boolean | null = null;
  if (zones.length > 0) {
    withinGeofence = matched !== null;
    const mustBeInside = remote
      ? context.remoteRequiresBase && context.remoteBases.length > 0
      : true;
    if (!withinGeofence && mustBeInside) {
      flags.push(AttendanceFlag.OUTSIDE_GEOFENCE);
    }
  }

  if (reading.accuracyM > MAX_ACCURACY_M) {
    flags.push(AttendanceFlag.LOW_ACCURACY);
  }

  if (isSuspiciousReading(reading, context.previous, now)) {
    flags.push(AttendanceFlag.SUSPICIOUS_LOCATION);
  }

  if (
    reading.clientTimestamp &&
    Math.abs(reading.clientTimestamp.getTime() - now.getTime()) >
      MAX_CLOCK_SKEW_MS
  ) {
    flags.push(AttendanceFlag.CLOCK_SKEW);
  }

  return {
    distanceM: hit ? round1(hit.distanceM) : null,
    withinGeofence,
    zone: matched?.zone ?? null,
    flags,
  };
}
