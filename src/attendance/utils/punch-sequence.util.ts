import { AttendanceType } from '@prisma/client';
import { MAX_SHIFT_MS } from '../attendance.constants';

/** What may follow each punch type inside a work session. */
const ALLOWED_AFTER: Record<AttendanceType, AttendanceType[]> = {
  CHECK_IN: [AttendanceType.BREAK_START, AttendanceType.CHECK_OUT],
  BREAK_START: [AttendanceType.BREAK_END, AttendanceType.CHECK_OUT],
  BREAK_END: [AttendanceType.BREAK_START, AttendanceType.CHECK_OUT],
  CHECK_OUT: [AttendanceType.CHECK_IN],
};

/**
 * Whether `next` may directly follow `prev` (null = no previous punch).
 * Only a CHECK_IN may start a sequence.
 */
export function canFollow(
  prev: AttendanceType | null | undefined,
  next: AttendanceType,
): boolean {
  if (!prev) return next === AttendanceType.CHECK_IN;
  return ALLOWED_AFTER[prev].includes(next);
}

export interface PunchRef {
  type: AttendanceType;
  recordedAt: Date;
}

export interface PunchState {
  /** Punch types the user may register now. */
  allowedTypes: AttendanceType[];
  /** Check-in of the open session; null when there is none. */
  openSince: Date | null;
  onBreak: boolean;
}

/**
 * Current state from the user's latest punch and latest CHECK_IN. A session is
 * open while the latest punch is not a CHECK_OUT and its check-in is younger
 * than MAX_SHIFT_MS (an older one counts as forgotten: only CHECK_IN is
 * allowed).
 */
export function punchState(
  last: PunchRef | null,
  lastCheckIn: PunchRef | null,
  now: Date,
): PunchState {
  const open =
    !!last &&
    !!lastCheckIn &&
    last.type !== AttendanceType.CHECK_OUT &&
    lastCheckIn.recordedAt.getTime() <= last.recordedAt.getTime() &&
    now.getTime() - lastCheckIn.recordedAt.getTime() <= MAX_SHIFT_MS;

  if (!open) {
    return {
      allowedTypes: [AttendanceType.CHECK_IN],
      openSince: null,
      onBreak: false,
    };
  }
  return {
    allowedTypes: ALLOWED_AFTER[last.type],
    openSince: lastCheckIn.recordedAt,
    onBreak: last.type === AttendanceType.BREAK_START,
  };
}

/** Spanish 409 message for a punch type that doesn't fit the state. */
export function sequenceErrorMessage(
  type: AttendanceType,
  state: PunchState,
): string {
  if (!state.openSince) {
    return 'No tienes una entrada abierta. Registra tu entrada primero.';
  }
  if (type === AttendanceType.CHECK_IN) {
    return 'Ya tienes una entrada registrada. Registra tu salida primero.';
  }
  if (type === AttendanceType.BREAK_START) {
    return 'Ya estás en pausa. Registra el regreso de tu pausa primero.';
  }
  return 'No tienes una pausa abierta.';
}
