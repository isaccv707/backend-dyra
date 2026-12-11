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
import { assertBranchAccess } from 'src/common/utils/branch-access.util';
import { handleDatabaseErrors } from 'src/common/handle-db-errors';
import {
  AdjustAttendanceDto,
  CreateManualAttendanceDto,
} from '../dto/manual-attendance.dto';
import { PunchAttendanceDto } from '../dto/punch-attendance.dto';
import { ATTENDANCE_RECORD_INCLUDE } from '../attendance.shared';
import { ATTENDANCE_PHOTO_FOLDER, MAX_SHIFT_MS } from '../attendance.constants';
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

/** What an approved PUNCH_CORRECTION request asks for. */
export interface ApprovedCorrection {
  requestId: string;
  userId: string;
  branchId: string;
  punchType: AttendanceType;
  requestedAt: Date;
  targetRecordId: string | null;
  reason: string;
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
  ) {}

  async getStatus(user: RequestUser) {
    const now = new Date();
    const today = toLocalDate(now);
    const branchIds = user.branches.map((b) => b.id);

    const [last, lastCheckIn, branches, assignment, remoteBases] =
      await Promise.all([
        this.prisma.attendanceRecord.findFirst({
          where: { userId: user.id },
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
      ]);

    const ids = branches.map((b) => b.id);
    const [sites, policies] = await Promise.all([
      this.context.findBranchSites(ids),
      this.context.getPolicies(ids),
    ]);

    const state = punchState(last, lastCheckIn, now);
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
    const [policy, sites, remoteBases, assignment] = await Promise.all([
      this.context.getPolicy(branch.id),
      this.context.findBranchSites([branch.id]),
      this.context.findRemoteBases(user.id),
      this.context.findAssignment(user.id, today),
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
    const flags: AttendanceFlag[] = [
      ...location.flags,
      ...(evidence.missing.length > 0 ? [AttendanceFlag.MISSING_EVIDENCE] : []),
    ];

    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lockUser(tx, user.id);

        const [last, lastCheckIn] = await Promise.all([
          tx.attendanceRecord.findFirst({
            where: { userId: user.id },
            orderBy: { recordedAt: 'desc' },
            select: { type: true, recordedAt: true },
          }),
          this.findLastCheckIn(tx, user.id),
        ]);
        const state = punchState(last, lastCheckIn, now);
        if (!state.allowedTypes.includes(dto.type)) {
          throw new ConflictException(sequenceErrorMessage(dto.type, state));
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
          throw new ConflictException(SEQUENCE_ERROR);
        }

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

  async adjust(id: string, dto: AdjustAttendanceDto, user: RequestUser) {
    const record = await this.prisma.attendanceRecord.findUnique({
      where: { id },
    });
    if (!record) throw new NotFoundException('Checada no encontrada');
    assertBranchAccess(user, record.branchId);
    if (record.userId === user.id) {
      throw new ForbiddenException('No puedes revisar tus propias checadas');
    }

    const review = {
      adjustedById: user.id,
      adjustedAt: new Date(),
      adjustmentReason: dto.reason.trim(),
    };

    if (!dto.recordedAt) {
      return this.prisma.attendanceRecord.update({
        where: { id },
        data: {
          ...review,
          status:
            record.status === AttendanceStatus.ADJUSTED
              ? AttendanceStatus.ADJUSTED
              : AttendanceStatus.VALID,
        },
        include: ATTENDANCE_RECORD_INCLUDE,
      });
    }

    const recordedAt = new Date(dto.recordedAt);
    this.assertNotFuture(recordedAt);

    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lockUser(tx, record.userId);
        const { prev, next } = await this.findNeighbors(
          tx,
          record.userId,
          record.recordedAt,
          id,
        );
        const keepsOrder =
          (!prev || prev.recordedAt < recordedAt) &&
          (!next || recordedAt < next.recordedAt);
        if (!keepsOrder) {
          throw new ConflictException(
            'La nueva hora debe quedar entre la checada anterior y la siguiente del usuario',
          );
        }

        return tx.attendanceRecord.update({
          where: { id },
          data: {
            ...review,
            recordedAt,
            originalRecordedAt: record.originalRecordedAt ?? record.recordedAt,
            status: AttendanceStatus.ADJUSTED,
          },
          include: ATTENDANCE_RECORD_INCLUDE,
        });
      });
    } catch (error) {
      handleDatabaseErrors(error, 'AttendanceRecord');
    }
  }

  /**
   * Applies an approved PUNCH_CORRECTION inside the caller's transaction:
   * moves the target punch (ADJUSTED, keeps the original time) or creates the
   * forgotten one (MANUAL). Same sequence rules as `adjust` / `createManual`.
   */
  async applyCorrection(
    tx: Prisma.TransactionClient,
    correction: ApprovedCorrection,
    approver: RequestUser,
  ) {
    const { requestedAt, userId } = correction;
    this.assertNotFuture(requestedAt);
    await this.lockUser(tx, userId);
    const reason = `Solicitud aprobada: ${correction.reason}`;

    if (correction.targetRecordId) {
      const record = await tx.attendanceRecord.findUnique({
        where: { id: correction.targetRecordId },
      });
      if (!record || record.userId !== userId) {
        throw new ConflictException('La checada a corregir ya no existe');
      }
      const { prev, next } = await this.findNeighbors(
        tx,
        userId,
        record.recordedAt,
        record.id,
      );
      const keepsOrder =
        (!prev || prev.recordedAt < requestedAt) &&
        (!next || requestedAt < next.recordedAt);
      if (!keepsOrder) {
        throw new ConflictException(
          'La nueva hora debe quedar entre la checada anterior y la siguiente del usuario',
        );
      }
      return tx.attendanceRecord.update({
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
      });
    }

    const { prev, next } = await this.findNeighbors(tx, userId, requestedAt);
    if (!fitsBetween(prev, correction.punchType, requestedAt, next)) {
      throw new ConflictException(SEQUENCE_ERROR);
    }
    return tx.attendanceRecord.create({
      data: {
        type: correction.punchType,
        source: AttendanceSource.MANUAL,
        status: AttendanceStatus.VALID,
        recordedAt: requestedAt,
        userId,
        branchId: correction.branchId,
        createdById: approver.id,
        adjustmentReason: reason,
        requestId: correction.requestId,
      },
    });
  }

  /** Latest CHECK_IN of the user (start of the possibly open session). */
  private findLastCheckIn(
    db: PrismaService | Prisma.TransactionClient,
    userId: string,
  ) {
    return db.attendanceRecord.findFirst({
      where: { userId, type: AttendanceType.CHECK_IN },
      orderBy: { recordedAt: 'desc' },
      select: { type: true, recordedAt: true },
    });
  }

  /** Serializes punches of one user (double click, two tabs). */
  private async lockUser(tx: Prisma.TransactionClient, userId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`attendance:${userId}`}))`;
  }

  private async findNeighbors(
    tx: Prisma.TransactionClient,
    userId: string,
    at: Date,
    excludeId?: string,
  ) {
    const base = {
      userId,
      ...(excludeId && { id: { not: excludeId } }),
    };
    const select = { type: true, recordedAt: true } as const;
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
  const fitsPrev =
    canFollow(prev?.type, type) ||
    (prevStale && type === AttendanceType.CHECK_IN);

  const nextStale =
    !!next && next.recordedAt.getTime() - at.getTime() > MAX_SHIFT_MS;
  const fitsNext =
    !next ||
    canFollow(type, next.type) ||
    (nextStale && next.type === AttendanceType.CHECK_IN);

  return fitsPrev && fitsNext;
}
