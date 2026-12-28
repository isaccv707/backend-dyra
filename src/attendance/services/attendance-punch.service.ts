import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AttendanceFlag,
  AttendanceSource,
  AttendanceStatus,
  AttendanceType,
  DayWorkMode,
  Prisma,
  WorkMode,
} from '@prisma/client';
import { isUUID } from 'class-validator';
import { PrismaService } from 'prisma/prisma/prisma.service';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import { assertBranchAccess } from 'src/common/utils/branch-access.util';
import { handleDatabaseErrors } from 'src/common/handle-db-errors';
import {
  AdjustAttendanceDto,
  CreateManualAttendanceDto,
} from '../dto/manual-attendance.dto';
import { PunchAttendanceDto } from '../dto/punch-attendance.dto';
import {
  ATTENDANCE_RECORD_INCLUDE,
  COUNTED_RECORD,
} from '../attendance.shared';
import {
  ATTENDANCE_PHOTO_FOLDER,
  MAX_SHIFT_MS,
  MIN_PUNCH_GAP_MS,
} from '../attendance.constants';
import {
  branchCenterZone,
  evaluateLocation,
  GeoZone,
} from '../utils/punch-rules.util';
import {
  canFollow,
  PunchRef,
  punchState,
  sequenceErrorMessage,
} from '../utils/punch-sequence.util';
import { resolveDayMode } from '../utils/day-mode.util';
import { checkEvidence, EvidenceKind } from '../utils/evidence.util';
import { toLocalDate } from '../utils/work-sessions.util';
import { BUSINESS_TIMEZONE } from 'src/tickets/constants/business-hours';
import {
  AttendanceContextService,
  toGeoZone,
} from './attendance-context.service';

export interface PunchRequestMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

const BRANCH_GEOFENCE_SELECT = {
  id: true,
  name: true,
  latitude: true,
  longitude: true,
  geofenceRadiusM: true,
} satisfies Prisma.BranchSelect;

const SEQUENCE_ERROR =
  'La checada rompe la secuencia de entradas, pausas y salidas del usuario';

const EVIDENCE_LABEL: Record<EvidenceKind, string> = {
  photo: 'una foto',
  note: 'un comentario',
};

/** What a PUNCH_CORRECTION request asks for (before or after approval). */
export interface CorrectionRequest {
  userId: string;
  punchType: AttendanceType;
  requestedAt: Date;
  /** Whole forgotten shift: CHECK_OUT at this time (punchType is CHECK_IN). */
  requestedEndAt: Date | null;
  targetRecordId: string | null;
}

/** An approved PUNCH_CORRECTION request, ready to apply. */
export interface ApprovedCorrection extends CorrectionRequest {
  requestId: string;
  branchId: string;
  reason: string;
}

const NO_OPEN_CHECK_IN =
  'Antes de esa hora no tienes una entrada abierta. Si también olvidaste la entrada, solicita la jornada completa (entrada y salida).';
const SHIFT_OVERLAPS =
  'Ya tienes checadas en ese horario: corrige esas checadas en lugar de solicitar la jornada completa';
const SHIFT_TOO_LONG = `Esa hora queda a más de ${MAX_SHIFT_MS / 3_600_000} horas de la entrada: registra también la entrada que falta`;
const REJECTED_TARGET =
  'Un supervisor rechazó esa checada: ya no se puede corregir su hora';
const MOVE_OUT_OF_ORDER =
  'La nueva hora debe quedar entre la checada anterior y la siguiente del usuario';

/** Seconds left before the user may punch again (0 = now). */
export function punchCooldownMs(last: PunchRef | null, now: Date) {
  if (!last) return 0;
  return Math.max(
    0,
    last.recordedAt.getTime() + MIN_PUNCH_GAP_MS - now.getTime(),
  );
}

export type AttendanceDayState = 'OFF' | 'WORKING' | 'ON_BREAK' | 'FINISHED';

/** `attendance/<userId>/<uuid>`: the only selfie ids a user may attach. */
export function ownsAttendancePhoto(userId: string, publicId: string) {
  const prefix = `${ATTENDANCE_PHOTO_FOLDER}/${userId}/`;
  return (
    publicId.startsWith(prefix) && isUUID(publicId.slice(prefix.length), 4)
  );
}

/** Punches (self and manual) and supervisor review. */
@Injectable()
export class AttendancePunchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly context: AttendanceContextService,
    private readonly cloudinary: CloudinaryService,
  ) {}

  async getStatus(user: RequestUser) {
    const now = new Date();
    const today = toLocalDate(now);
    const branchIds = user.branches.map((b) => b.id);

    const [last, lastCheckIn, branches, assignment, remoteBases, self] =
      await Promise.all([
        this.prisma.attendanceRecord.findFirst({
          where: { userId: user.id, ...COUNTED_RECORD },
          orderBy: { recordedAt: 'desc' },
          include: ATTENDANCE_RECORD_INCLUDE,
        }),
        this.findLastCheckIn(this.prisma, user.id),
        this.prisma.branch.findMany({
          where: {
            isActive: true,
            ...(branchIds.length > 0 && { id: { in: branchIds } }),
          },
          select: BRANCH_GEOFENCE_SELECT,
          orderBy: { name: 'asc' },
        }),
        this.context.findAssignment(user.id, today),
        this.context.findRemoteBases(user.id),
        this.prisma.user.findUnique({
          where: { id: user.id },
          select: { primaryBranchId: true },
        }),
      ]);

    const ids = branches.map((b) => b.id);
    const [sites, policies] = await Promise.all([
      this.context.findBranchSites(ids),
      this.context.getPolicies(ids),
    ]);

    const state = punchState(last, lastCheckIn, now);
    const cooldownMs = punchCooldownMs(last, now);
    const finishedToday =
      last?.type === AttendanceType.CHECK_OUT &&
      toLocalDate(last.recordedAt) === today;
    const dayState: AttendanceDayState = state.onBreak
      ? 'ON_BREAK'
      : state.openSince
        ? 'WORKING'
        : finishedToday
          ? 'FINISHED'
          : 'OFF';

    return {
      /** @deprecated use allowedTypes. */
      nextType: state.allowedTypes.includes(AttendanceType.CHECK_OUT)
        ? AttendanceType.CHECK_OUT
        : AttendanceType.CHECK_IN,
      allowedTypes: state.allowedTypes,
      dayState,
      lastRecord: last,
      openSince: state.openSince,
      /** Home branch: where the check-in screen punches by default. */
      primaryBranchId: self?.primaryBranchId ?? null,
      /** Earliest instant of the next punch (MIN_PUNCH_GAP_MS after the last). */
      nextPunchAt: cooldownMs > 0 ? new Date(now.getTime() + cooldownMs) : null,
      workMode: assignment?.workMode ?? WorkMode.ONSITE,
      remoteWeekdays: assignment?.remoteWeekdays ?? [],
      todayMode: resolveDayMode(assignment, today),
      branches: branches.map((b) => ({
        ...b,
        sites: sites.filter((z) => z.branchId === b.id),
        policy: policies.get(b.id)!,
      })),
      remoteBases,
    };
  }

  async punch(
    dto: PunchAttendanceDto,
    user: RequestUser,
    meta: PunchRequestMeta,
  ) {
    assertBranchAccess(user, dto.branchId);
    const branch = await this.findActiveBranch(dto.branchId);

    const photoPublicId = dto.photoPublicId ?? null;
    if (photoPublicId && !ownsAttendancePhoto(user.id, photoPublicId)) {
      throw new BadRequestException('La foto no corresponde a tu usuario');
    }

    const now = new Date();
    const today = toLocalDate(now);
    const [policy, sites, remoteBases, assignment, previous] =
      await Promise.all([
        this.context.getPolicy(branch.id),
        this.context.findBranchSites([branch.id]),
        this.context.findRemoteBases(user.id),
        this.context.findAssignment(user.id, today),
        this.findLastLocatedPunch(user.id),
      ]);
    const mode = resolveDayMode(assignment, today);

    const center = branchCenterZone(branch);
    const branchZones: GeoZone[] = [
      ...(center ? [center] : []),
      ...sites.map(toGeoZone),
    ];
    const clientTimestamp = dto.clientTimestamp
      ? new Date(dto.clientTimestamp)
      : null;
    const location = evaluateLocation(
      {
        mode,
        branchZones,
        remoteBases: remoteBases.map(toGeoZone),
        remoteRequiresBase: policy.remoteRequiresBase,
        previous,
      },
      { ...dto, clientTimestamp },
      now,
    );

    const notes = dto.notes?.trim() || null;
    const evidence = checkEvidence(policy, {
      hasPhoto: !!photoPublicId,
      hasNote: !!notes,
      needsReview: location.flags.length > 0 || mode === DayWorkMode.REMOTE,
    });
    if (evidence.rejected.length > 0) {
      throw new BadRequestException(
        `La sucursal pide ${evidence.rejected.map((k) => EVIDENCE_LABEL[k]).join(' y ')} en cada checada`,
      );
    }
    if (
      photoPublicId &&
      !(await this.cloudinary.privateImageExists(photoPublicId))
    ) {
      throw new BadRequestException(
        'La foto no se subió correctamente; tómala de nuevo',
      );
    }
    const flags: AttendanceFlag[] = [
      ...location.flags,
      ...(evidence.missing.length > 0 ? [AttendanceFlag.MISSING_EVIDENCE] : []),
    ];

    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lockUser(tx, user.id);

        // The id carries the user's prefix, so this lock covers every reuse.
        if (photoPublicId) {
          const used = await tx.attendanceRecord.findFirst({
            where: { userId: user.id, photoPublicId },
            select: { id: true },
          });
          if (used) {
            throw new ConflictException(
              'Esa foto ya se usó en otra checada; toma una nueva',
            );
          }
        }

        const [last, lastCheckIn] = await Promise.all([
          tx.attendanceRecord.findFirst({
            where: { userId: user.id, ...COUNTED_RECORD },
            orderBy: { recordedAt: 'desc' },
            select: { type: true, recordedAt: true },
          }),
          this.findLastCheckIn(tx, user.id),
        ]);
        const state = punchState(last, lastCheckIn, now);
        if (!state.allowedTypes.includes(dto.type)) {
          throw new ConflictException(sequenceErrorMessage(dto.type, state));
        }
        const cooldownMs = punchCooldownMs(last, now);
        if (cooldownMs > 0) {
          throw new ConflictException(
            `Acabas de checar. Espera ${Math.ceil(cooldownMs / 1000)} s para registrar la siguiente checada.`,
          );
        }

        return tx.attendanceRecord.create({
          data: {
            type: dto.type,
            source: AttendanceSource.DEVICE,
            status:
              flags.length > 0
                ? AttendanceStatus.FLAGGED
                : AttendanceStatus.VALID,
            recordedAt: now,
            clientTimestamp,
            latitude: dto.latitude,
            longitude: dto.longitude,
            accuracyM: dto.accuracyM,
            distanceM: location.distanceM,
            withinGeofence: location.withinGeofence,
            flags,
            workMode: mode,
            zoneId: location.zone?.id ?? null,
            photoPublicId,
            notes,
            ipAddress: meta.ipAddress ?? null,
            userAgent: meta.userAgent?.slice(0, 500) ?? null,
            userId: user.id,
            branchId: branch.id,
          },
          include: ATTENDANCE_RECORD_INCLUDE,
        });
      });
    } catch (error) {
      handleDatabaseErrors(error, 'AttendanceRecord');
    }
  }

  async createManual(dto: CreateManualAttendanceDto, user: RequestUser) {
    assertBranchAccess(user, dto.branchId);
    if (dto.userId === user.id) {
      throw new ForbiddenException(
        'No puedes registrar checadas manuales para ti mismo',
      );
    }
    await this.findActiveBranch(dto.branchId);
    await this.assertUserBelongsToBranch(dto.userId, dto.branchId);

    const recordedAt = new Date(dto.recordedAt);
    this.assertNotFuture(recordedAt);

    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lockUser(tx, dto.userId);
        const { prev, next } = await this.findNeighbors(
          tx,
          dto.userId,
          recordedAt,
        );
        if (!fitsBetween(prev, dto.type, recordedAt, next)) {
          throw (
            sameTypeConflict(dto.type, recordedAt, prev, next) ??
            new ConflictException(SEQUENCE_ERROR)
          );
        }
        await this.assertWithinShift(tx, dto.userId, dto.type, recordedAt);

        return tx.attendanceRecord.create({
          data: {
            type: dto.type,
            source: AttendanceSource.MANUAL,
            status: AttendanceStatus.VALID,
            recordedAt,
            userId: dto.userId,
            branchId: dto.branchId,
            createdById: user.id,
            adjustmentReason: dto.reason.trim(),
          },
          include: ATTENDANCE_RECORD_INCLUDE,
        });
      });
    } catch (error) {
      handleDatabaseErrors(error, 'AttendanceRecord');
    }
  }

  /**
   * Supervisor review: approve (VALID, reason optional), correct the time
   * (ADJUSTED) or reject (REJECTED: kept for the audit, out of the sequence
   * and reports). Restoring a rejected punch must fit the sequence again.
   */
  async adjust(id: string, dto: AdjustAttendanceDto, user: RequestUser) {
    const record = await this.prisma.attendanceRecord.findUnique({
      where: { id },
    });
    if (!record) throw new NotFoundException('Checada no encontrada');
    assertBranchAccess(user, record.branchId);
    if (record.userId === user.id) {
      throw new ForbiddenException('No puedes revisar tus propias checadas');
    }

    const reason = dto.reason?.trim() || null;
    if (dto.reject && dto.recordedAt) {
      throw new BadRequestException(
        'Una checada rechazada no lleva una hora nueva',
      );
    }
    if ((dto.reject || dto.recordedAt) && !reason) {
      throw new BadRequestException(
        dto.reject
          ? 'Indica el motivo del rechazo'
          : 'Indica el motivo de la corrección',
      );
    }

    const review = {
      adjustedById: user.id,
      adjustedAt: new Date(),
      adjustmentReason: reason ?? record.adjustmentReason,
    };
    const wasRejected = record.status === AttendanceStatus.REJECTED;

    if (dto.reject) {
      // Locked: a correction being approved must see the rejection.
      return this.prisma.$transaction(async (tx) => {
        await this.lockUser(tx, record.userId);
        return tx.attendanceRecord.update({
          where: { id },
          data: { ...review, status: AttendanceStatus.REJECTED },
          include: ATTENDANCE_RECORD_INCLUDE,
        });
      });
    }

    const recordedAt = dto.recordedAt
      ? new Date(dto.recordedAt)
      : record.recordedAt;
    if (dto.recordedAt) this.assertNotFuture(recordedAt);

    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lockUser(tx, record.userId);
        if (wasRejected) {
          // Back into the sequence: it must fit where it lands.
          const { prev, next } = await this.findNeighbors(
            tx,
            record.userId,
            recordedAt,
            id,
          );
          if (!fitsBetween(prev, record.type, recordedAt, next)) {
            throw new ConflictException(
              'No se puede restaurar: la checada ya no encaja con las entradas, pausas y salidas del usuario',
            );
          }
          await this.assertWithinShift(
            tx,
            record.userId,
            record.type,
            recordedAt,
          );
        } else if (dto.recordedAt) {
          const { prev, next } = await this.findNeighbors(
            tx,
            record.userId,
            record.recordedAt,
            id,
          );
          const keepsOrder =
            (!prev || prev.recordedAt < recordedAt) &&
            (!next || recordedAt < next.recordedAt);
          if (!keepsOrder) throw new ConflictException(MOVE_OUT_OF_ORDER);
          await this.assertWithinShift(
            tx,
            record.userId,
            record.type,
            recordedAt,
          );
        }

        const moved = !!dto.recordedAt;
        return tx.attendanceRecord.update({
          where: { id },
          data: {
            ...review,
            ...(moved && {
              recordedAt,
              originalRecordedAt:
                record.originalRecordedAt ?? record.recordedAt,
            }),
            status:
              moved || record.originalRecordedAt
                ? AttendanceStatus.ADJUSTED
                : AttendanceStatus.VALID,
          },
          include: ATTENDANCE_RECORD_INCLUDE,
        });
      });
    } catch (error) {
      handleDatabaseErrors(error, 'AttendanceRecord');
    }
  }

  /**
   * Throws a 409 with the reason when the correction no longer fits the user's
   * punches: on filing (so the user learns it right away) and on approval.
   * Moving a punch must keep it between its neighbours; a forgotten punch must
   * fit the sequence; a whole shift needs a free window and a valid boundary.
   */
  async assertCorrectionFits(
    db: PrismaService | Prisma.TransactionClient,
    correction: CorrectionRequest,
  ) {
    const { userId, requestedAt, requestedEndAt } = correction;

    if (correction.targetRecordId) {
      const record = await db.attendanceRecord.findUnique({
        where: { id: correction.targetRecordId },
        select: {
          id: true,
          userId: true,
          type: true,
          recordedAt: true,
          status: true,
        },
      });
      if (!record || record.userId !== userId) {
        throw new ConflictException('La checada a corregir ya no existe');
      }
      // Only a supervisor restores a rejected punch (see `adjust`).
      if (record.status === AttendanceStatus.REJECTED) {
        throw new ConflictException(REJECTED_TARGET);
      }
      const { prev, next } = await this.findNeighbors(
        db,
        userId,
        record.recordedAt,
        record.id,
      );
      const keepsOrder =
        (!prev || prev.recordedAt < requestedAt) &&
        (!next || requestedAt < next.recordedAt);
      if (!keepsOrder) throw new ConflictException(MOVE_OUT_OF_ORDER);
      await this.assertWithinShift(db, userId, record.type, requestedAt);
      return;
    }

    if (requestedEndAt) {
      const inside = await db.attendanceRecord.count({
        where: {
          userId,
          ...COUNTED_RECORD,
          recordedAt: { gte: requestedAt, lte: requestedEndAt },
        },
      });
      if (inside > 0) throw new ConflictException(SHIFT_OVERLAPS);
      const [{ prev }, { next }] = await Promise.all([
        this.findNeighbors(db, userId, requestedAt),
        this.findNeighbors(db, userId, requestedEndAt),
      ]);
      const checkIn = {
        type: AttendanceType.CHECK_IN,
        recordedAt: requestedAt,
      };
      const checkOut = {
        type: AttendanceType.CHECK_OUT,
        recordedAt: requestedEndAt,
      };
      if (
        !fitsBetween(prev, AttendanceType.CHECK_IN, requestedAt, checkOut) ||
        !fitsBetween(checkIn, AttendanceType.CHECK_OUT, requestedEndAt, next)
      ) {
        throw new ConflictException(SEQUENCE_ERROR);
      }
      return;
    }

    const { prev, next } = await this.findNeighbors(db, userId, requestedAt);
    if (!fitsBetween(prev, correction.punchType, requestedAt, next)) {
      const opensSession = correction.punchType === AttendanceType.CHECK_IN;
      throw new ConflictException(
        !opensSession &&
          !fitsBetween(prev, correction.punchType, requestedAt, null)
          ? NO_OPEN_CHECK_IN
          : SEQUENCE_ERROR,
      );
    }
    await this.assertWithinShift(db, userId, correction.punchType, requestedAt);
  }

  /**
   * Applies an approved PUNCH_CORRECTION inside the caller's transaction:
   * moves the target punch (ADJUSTED, keeps the original time) or creates the
   * forgotten punch, or the check-in and check-out of a forgotten shift
   * (MANUAL). Same sequence rules as `adjust` / `createManual`.
   */
  async applyCorrection(
    tx: Prisma.TransactionClient,
    correction: ApprovedCorrection,
    approver: RequestUser,
  ) {
    const { requestedAt, requestedEndAt, userId } = correction;
    this.assertNotFuture(requestedEndAt ?? requestedAt);
    await this.lockUser(tx, userId);
    await this.assertCorrectionFits(tx, correction);
    const reason = `Solicitud aprobada: ${correction.reason}`;

    if (correction.targetRecordId) {
      const record = await tx.attendanceRecord.findUniqueOrThrow({
        where: { id: correction.targetRecordId },
      });
      return [
        await tx.attendanceRecord.update({
          where: { id: record.id },
          data: {
            recordedAt: requestedAt,
            originalRecordedAt: record.originalRecordedAt ?? record.recordedAt,
            status: AttendanceStatus.ADJUSTED,
            adjustedById: approver.id,
            adjustedAt: new Date(),
            adjustmentReason: reason,
            requestId: correction.requestId,
          },
        }),
      ];
    }

    const manual = (type: AttendanceType, recordedAt: Date) =>
      tx.attendanceRecord.create({
        data: {
          type,
          source: AttendanceSource.MANUAL,
          status: AttendanceStatus.VALID,
          recordedAt,
          userId,
          branchId: correction.branchId,
          createdById: approver.id,
          adjustmentReason: reason,
          requestId: correction.requestId,
        },
      });

    if (requestedEndAt) {
      return [
        await manual(AttendanceType.CHECK_IN, requestedAt),
        await manual(AttendanceType.CHECK_OUT, requestedEndAt),
      ];
    }
    return [await manual(correction.punchType, requestedAt)];
  }

  /** Latest punch of the user that carried a location (DEVICE punches). */
  private async findLastLocatedPunch(userId: string) {
    const [r] = await this.prisma.attendanceRecord.findMany({
      where: {
        userId,
        ...COUNTED_RECORD,
        latitude: { not: null },
        longitude: { not: null },
      },
      orderBy: { recordedAt: 'desc' },
      take: 1,
      select: { latitude: true, longitude: true, recordedAt: true },
    });
    return r && r.latitude !== null && r.longitude !== null
      ? {
          latitude: r.latitude,
          longitude: r.longitude,
          recordedAt: r.recordedAt,
        }
      : null;
  }

  /** Latest CHECK_IN of the user (start of the possibly open session). */
  private findLastCheckIn(
    db: PrismaService | Prisma.TransactionClient,
    userId: string,
  ) {
    return db.attendanceRecord.findFirst({
      where: { userId, type: AttendanceType.CHECK_IN, ...COUNTED_RECORD },
      orderBy: { recordedAt: 'desc' },
      select: { type: true, recordedAt: true },
    });
  }

  /** Serializes punches of one user (double click, two tabs). */
  private async lockUser(tx: Prisma.TransactionClient, userId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`attendance:${userId}`}))`;
  }

  private async findNeighbors(
    tx: PrismaService | Prisma.TransactionClient,
    userId: string,
    at: Date,
    excludeId?: string,
  ) {
    const base = {
      userId,
      ...COUNTED_RECORD,
      ...(excludeId && { id: { not: excludeId } }),
    };
    const select = { id: true, type: true, recordedAt: true } as const;
    const [prev, next] = await Promise.all([
      tx.attendanceRecord.findFirst({
        where: { ...base, recordedAt: { lt: at } },
        orderBy: { recordedAt: 'desc' },
        select,
      }),
      tx.attendanceRecord.findFirst({
        where: { ...base, recordedAt: { gt: at } },
        orderBy: { recordedAt: 'asc' },
        select,
      }),
    ]);
    return { prev, next };
  }

  /**
   * A pause or check-out must land within MAX_SHIFT_MS of the check-in that
   * opened its session; later it could never pair with it (two incomplete
   * sessions). `fitsBetween` only sees the punch right before.
   */
  private async assertWithinShift(
    db: PrismaService | Prisma.TransactionClient,
    userId: string,
    type: AttendanceType,
    at: Date,
  ) {
    if (type === AttendanceType.CHECK_IN) return;
    const opener = await db.attendanceRecord.findFirst({
      where: {
        userId,
        ...COUNTED_RECORD,
        type: AttendanceType.CHECK_IN,
        recordedAt: { lt: at },
      },
      orderBy: { recordedAt: 'desc' },
      select: { recordedAt: true },
    });
    if (opener && at.getTime() - opener.recordedAt.getTime() > MAX_SHIFT_MS) {
      throw new ConflictException(SHIFT_TOO_LONG);
    }
  }

  private async findActiveBranch(branchId: string) {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { ...BRANCH_GEOFENCE_SELECT, isActive: true },
    });
    if (!branch || !branch.isActive) {
      throw new NotFoundException('Sucursal no encontrada o inactiva');
    }
    return branch;
  }

  async assertUserBelongsToBranch(userId: string, branchId: string) {
    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isActive: true, branches: { select: { id: true } } },
    });
    if (!target || !target.isActive) {
      throw new NotFoundException('Usuario no encontrado o inactivo');
    }
    const hasAccess =
      target.branches.length === 0 ||
      target.branches.some((b) => b.id === branchId);
    if (!hasAccess) {
      throw new ForbiddenException(
        'El usuario no tiene acceso a esta sucursal',
      );
    }
  }

  private assertNotFuture(date: Date) {
    if (date.getTime() > Date.now()) {
      throw new BadRequestException('La checada no puede estar en el futuro');
    }
  }
}

const TYPE_ARTICLE: Record<AttendanceType, string> = {
  CHECK_IN: 'una entrada',
  CHECK_OUT: 'una salida',
  BREAK_START: 'un inicio de pausa',
  BREAK_END: 'un fin de pausa',
};

/**
 * A manual punch that collides with a neighbour of the same type in the same
 * session (an entry at 09:00 when the user checked in at 13:03): the fix is to
 * move that punch, so the 409 names it for the UI to offer the adjustment.
 */
export function sameTypeConflict(
  type: AttendanceType,
  at: Date,
  prev: (PunchRef & { id: string }) | null,
  next: (PunchRef & { id: string }) | null,
): ConflictException | null {
  const near = (r: PunchRef) =>
    Math.abs(r.recordedAt.getTime() - at.getTime()) <= MAX_SHIFT_MS;
  const record = [next, prev].find((r) => r && r.type === type && near(r));
  if (!record) return null;
  const time = new Intl.DateTimeFormat('es-MX', {
    timeZone: BUSINESS_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
  }).format(record.recordedAt);
  return new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    message: `El usuario ya tiene ${TYPE_ARTICLE[type]} a las ${time}; corrige la hora de esa checada en lugar de registrar otra`,
    conflictRecord: {
      id: record.id,
      type: record.type,
      recordedAt: record.recordedAt,
    },
  });
}

/**
 * Whether a punch of `type` at `at` fits between its neighbours. A neighbour
 * more than MAX_SHIFT_MS away is a closed (forgotten) session boundary: after
 * it, or before a later CHECK_IN, only a CHECK_IN / anything may follow.
 */
export function fitsBetween(
  prev: PunchRef | null,
  type: AttendanceType,
  at: Date,
  next: PunchRef | null,
): boolean {
  const prevStale =
    !!prev && at.getTime() - prev.recordedAt.getTime() > MAX_SHIFT_MS;
  // Past that boundary the session is over: only a new one may start.
  const fitsPrev = prevStale
    ? type === AttendanceType.CHECK_IN
    : canFollow(prev?.type, type);

  // A next punch out of reach of this session belongs to another one, even a
  // check-out left alone because its check-in was rejected. A pause or
  // check-out continues the session of `prev`, so it is measured from there.
  const sessionAt =
    prev && type !== AttendanceType.CHECK_IN ? prev.recordedAt : at;
  const nextStale =
    !!next && next.recordedAt.getTime() - sessionAt.getTime() > MAX_SHIFT_MS;
  const fitsNext = !next || nextStale || canFollow(type, next.type);

  return fitsPrev && fitsNext;
}
