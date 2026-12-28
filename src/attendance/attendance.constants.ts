/** A GPS reading less precise than this (meters) is flagged LOW_ACCURACY. */
export const MAX_ACCURACY_M = 200;

/**
 * Part of the reported accuracy that is tolerated on top of the branch radius
 * before flagging OUTSIDE_GEOFENCE (a 30 m reading near the edge is not "out").
 */
export const MAX_ACCURACY_TOLERANCE_M = 100;

/**
 * A reading claiming better accuracy than this (meters) is flagged
 * SUSPICIOUS_LOCATION: real devices never report 0 m, location simulators do.
 */
export const MIN_PLAUSIBLE_ACCURACY_M = 1;

/**
 * Travel speed (m/s, ~250 km/h) between two punches above which the second one
 * is flagged SUSPICIOUS_LOCATION; only checked over MIN_TRAVEL_CHECK_M so GPS
 * jitter on nearby readings never trips it.
 */
export const MAX_TRAVEL_SPEED_MPS = 70;
export const MIN_TRAVEL_CHECK_M = 2_000;

/**
 * Shortest gap (ms) between two punches of the same user: stops double taps
 * and 0-minute sessions (check-in → check-out seconds apart).
 */
export const MIN_PUNCH_GAP_MS = 60 * 1000;

/** Client clock drift (ms) tolerated before flagging CLOCK_SKEW. */
export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

/**
 * An open check-in older than this (ms) is considered forgotten: the user can
 * check in again and can no longer check out against it.
 */
export const MAX_SHIFT_MS = 16 * 60 * 60 * 1000;

/**
 * How far back (days) a work mode / schedule assignment may start: enough to
 * fix the current pay period after a late setup.
 */
export const MAX_ASSIGNMENT_PAST_DAYS = 31;

/**
 * How early (ms) somebody may check in for a shift and still count for it:
 * decides the day of a session around midnight.
 */
export const EARLY_ARRIVAL_MS = 2 * 60 * 60 * 1000;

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
  overtimeThresholdMin: 15,
} as const;

/** Bounds of the daily overtime threshold (minutes). */
export const MAX_OVERTIME_THRESHOLD_MIN = 120;

/** Cloudinary folder of punch selfies: `attendance/<userId>/<uuid>`. */
export const ATTENDANCE_PHOTO_FOLDER = 'attendance';

/** Max users per bulk work-mode assignment. */
export const MAX_BULK_ASSIGNMENT_USERS = 200;

/** Schedule bounds. */
export const MAX_SCHEDULE_TOLERANCE_MIN = 120;
export const MAX_SCHEDULE_BREAK_MIN = 240;

/** Cloudinary folder of request attachments: `attendance-requests/<userId>/<uuid>`. */
export const ATTENDANCE_REQUEST_FOLDER = 'attendance-requests';

/** How far back (days) a correction, justification or leave may reach. */
export const MAX_REQUEST_PAST_DAYS = 31;

/** How far ahead (days) a leave may be requested. */
export const MAX_REQUEST_FUTURE_DAYS = 365;

/** Longest leave (days) of a single request. */
export const MAX_LEAVE_DAYS = 31;

/** Pending requests a user may have open at once. */
export const MAX_PENDING_REQUESTS = 20;
