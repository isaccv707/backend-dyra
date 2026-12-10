/** A GPS reading less precise than this (meters) is flagged LOW_ACCURACY. */
export const MAX_ACCURACY_M = 200;

/**
 * Part of the reported accuracy that is tolerated on top of the branch radius
 * before flagging OUTSIDE_GEOFENCE (a 30 m reading near the edge is not "out").
 */
export const MAX_ACCURACY_TOLERANCE_M = 100;

/** Client clock drift (ms) tolerated before flagging CLOCK_SKEW. */
export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

/**
 * An open check-in older than this (ms) is considered forgotten: the user can
 * check in again and can no longer check out against it.
 */
export const MAX_SHIFT_MS = 16 * 60 * 60 * 1000;

/** Longest date range (days) accepted by summaries and exports. */
export const MAX_RANGE_DAYS = 93;

/** Default range (days, today included) when `from`/`to` are omitted. */
export const DEFAULT_RANGE_DAYS = 7;

/** Zone radius bounds (meters), same as the branch geofence. */
export const MIN_ZONE_RADIUS_M = 20;
export const MAX_ZONE_RADIUS_M = 5000;

/** Policy applied to a branch without an AttendancePolicy row. */
export const ATTENDANCE_POLICY_DEFAULTS = {
  photoMode: 'OFF',
  noteMode: 'REQUIRED_WHEN_FLAGGED',
  remoteRequiresBase: false,
} as const;

/** Cloudinary folder of punch selfies: `attendance/<userId>/<uuid>`. */
export const ATTENDANCE_PHOTO_FOLDER = 'attendance';

/** Max users per bulk work-mode assignment. */
export const MAX_BULK_ASSIGNMENT_USERS = 200;

/** Schedule bounds. */
export const MAX_SCHEDULE_TOLERANCE_MIN = 120;
export const MAX_SCHEDULE_BREAK_MIN = 240;
