import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AttendanceRequest,
  AttendanceRequestStatus,
  AttendanceRequestType,
  AttendanceReviewerRole,
  AttendanceType,
  Prisma,
} from '@prisma/client';
import { isUUID } from 'class-validator';
import { PrismaService } from 'prisma/prisma/prisma.service';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import { handleDatabaseErrors } from 'src/common/handle-db-errors';
import {
  assertBranchAccess,
  userBranchFilter,
} from 'src/common/utils/branch-access.util';
import {
  buildPaginatedQuery,
  paginatedResponse,
} from 'src/common/utils/paginate.util';
import { startOfLocalDay } from 'src/tickets/constants/business-hours';
import {
  ATTENDANCE_REQUEST_FOLDER,
  MAX_LEAVE_DAYS,
  MAX_PENDING_REQUESTS,
  MAX_REQUEST_FUTURE_DAYS,
  MAX_REQUEST_PAST_DAYS,
  MAX_SHIFT_MS,
} from '../attendance.constants';
import {
  ApproveAttendanceRequestDto,
  AttendanceRequestScope,
  CreateAttendanceRequestDto,
  FindAttendanceRequestsDto,
  FindMyAttendanceRequestsDto,
  PendingRequestsQueryDto,
  RejectAttendanceRequestDto,
} from '../dto/attendance-request.dto';
import { eachDate } from '../utils/daily-report.util';
import { dateOnlyToDate, dateToDateOnly } from '../utils/day-mode.util';
import { LEAVE_TYPES } from '../utils/day-metrics.util';
import { toLocalDate } from '../utils/work-sessions.util';
import { AttendancePunchService } from './attendance-punch.service';
import { AttendanceQueryService } from './attendance-query.service';

const REF = { select: { id: true, name: true } } as const;

const REQUEST_INCLUDE = {
  user: { select: { id: true, name: true, manager: REF } },
  branch: REF,
  reviewedBy: REF,
  targetRecord: { select: { id: true, type: true, recordedAt: true } },
} satisfies Prisma.AttendanceRequestInclude;

type RequestWithRelations = Prisma.AttendanceRequestGetPayload<{
  include: typeof REQUEST_INCLUDE;
}>;

const SORTABLE_FIELDS = ['createdAt', 'dateFrom', 'user.name'];
const OPEN_STATUSES = [
  AttendanceRequestStatus.PENDING,
  AttendanceRequestStatus.APPROVED,
];

const isLeave = (type: AttendanceRequestType) =>
  (LEAVE_TYPES as readonly AttendanceRequestType[]).includes(type);

/** `attendance-requests/<userId>/<uuid>`: the only attachments a user may send. */
export function ownsRequestAttachment(userId: string, publicId: string) {
  const prefix = `${ATTENDANCE_REQUEST_FOLDER}/${userId}/`;
  return (
    publicId.startsWith(prefix) && isUUID(publicId.slice(prefix.length), 4)
  );
}

/**
 * In what role the actor may review a request: direct manager of the requester
 * (no permission or branch needed), HR (attendance:approve in the branch) or
 * null. Nobody reviews their own.
 */
export function reviewerRole(
  actor: RequestUser,
  request: { userId: string; branchId: string; managerId?: string | null },
): AttendanceReviewerRole | null {
  if (request.userId === actor.id) return null;
  if (request.managerId === actor.id) return AttendanceReviewerRole.MANAGER;
  const isHr =
    canApprove(actor) &&
    (actor.branches.length === 0 ||
      actor.branches.some((b) => b.id === request.branchId));
  return isHr ? AttendanceReviewerRole.HR : null;
}

const canApprove = (actor: RequestUser) =>
  actor.role.permissions.includes('attendance:approve');

/** Date-only fields as `YYYY-MM-DD`; the attachment id is never exposed. */
export function toAttendanceRequestResponse(
  r: RequestWithRelations,
  actor: RequestUser,
) {
  const { attachmentPublicId, ...rest } = r;
  return {
    ...rest,
    dateFrom: dateToDateOnly(r.dateFrom),
    dateTo: dateToDateOnly(r.dateTo),
    hasAttachment: !!attachmentPublicId,
    canReview:
      r.status === AttendanceRequestStatus.PENDING &&
      reviewerRole(actor, { ...r, managerId: r.user.manager?.id }) !== null,
  };
}

interface ResolvedDates {
  dateFrom: string;
  dateTo: string;
  requestedAt: Date | null;
  requestedEndAt: Date | null;
}

const NO_REVIEWER =
  'Nadie puede revisar tu solicitud: no tienes jefe directo y no hay otra persona con permiso para aprobar en esta sucursal. Pide que te asignen un jefe en el organigrama.';

const NOTHING_LATE =
  'Ese día no tienes un retardo ni una salida anticipada que justificar';
const NOTHING_ABSENT =
  'Ese día no tienes una falta que justificar (no tenías turno o sí registraste checadas)';

/**
 * Self-service requests (corrections, justifications, leaves) and their review
 * by the requester's direct manager or by users with attendance:approve in the
 * request's branch. The manager is the current one, not the one at filing time.
 */
@Injectable()
export class AttendanceRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cloudinary: CloudinaryService,
    private readonly punches: AttendancePunchService,
    private readonly query: AttendanceQueryService,
  ) {}

  /** Signature to upload one private image; the public_id is chosen here. */
  createAttachmentSignature(user: RequestUser) {
    return this.cloudinary.generateSignedPrivateImageUploadParams(
      `${ATTENDANCE_REQUEST_FOLDER}/${user.id}/${randomUUID()}`,
    );
  }

  async create(dto: CreateAttendanceRequestDto, user: RequestUser) {
    assertBranchAccess(user, dto.branchId);
    await this.assertActiveBranch(dto.branchId);

    const attachmentPublicId = dto.attachmentPublicId ?? null;
    if (
      attachmentPublicId &&
      !ownsRequestAttachment(user.id, attachmentPublicId)
    ) {
      throw new BadRequestException('El archivo no corresponde a tu usuario');
    }

    const dates =
      dto.type === AttendanceRequestType.PUNCH_CORRECTION
        ? await this.resolveCorrection(dto, user)
        : this.resolveDays(dto);
    if (dto.type === AttendanceRequestType.PUNCH_CORRECTION) {
      await this.punches.assertCorrectionFits(this.prisma, {
        userId: user.id,
        punchType: dto.punchType!,
        requestedAt: dates.requestedAt!,
        requestedEndAt: dates.requestedEndAt,
        targetRecordId: dto.targetRecordId ?? null,
      });
    } else {
      await this.assertSomethingToJustify(dto.type, user.id, dates.dateFrom);
    }

    if (!(await this.hasReviewer(user.id, dto.branchId))) {
      throw new ConflictException(NO_REVIEWER);
    }
    if (
      attachmentPublicId &&
      !(await this.cloudinary.privateImageExists(attachmentPublicId))
    ) {
      throw new BadRequestException(
        'El archivo no se subió correctamente; adjúntalo de nuevo',
      );
    }

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        // Serializes the user's filings: the checks below must see each other.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`attendance-request:${user.id}`}))`;
        await this.assertRoomForRequest(tx, user.id, attachmentPublicId);
        await this.assertNoOverlap(tx, dto, dates, user.id);
        return tx.attendanceRequest.create({
          data: {
            type: dto.type,
            userId: user.id,
            branchId: dto.branchId,
            dateFrom: dateOnlyToDate(dates.dateFrom),
            dateTo: dateOnlyToDate(dates.dateTo),
            punchType:
              dto.type === AttendanceRequestType.PUNCH_CORRECTION
                ? dto.punchType
                : null,
            requestedAt: dates.requestedAt,
            requestedEndAt: dates.requestedEndAt,
            targetRecordId:
              dto.type === AttendanceRequestType.PUNCH_CORRECTION
                ? (dto.targetRecordId ?? null)
                : null,
            reason: dto.reason.trim(),
            attachmentPublicId,
          },
          include: REQUEST_INCLUDE,
        });
      });
      return toAttendanceRequestResponse(created, user);
    } catch (error) {
      handleDatabaseErrors(error, 'AttendanceRequest');
    }
  }

  /**
   * Own requests; pending ones carry `reviewerAvailable` so the user learns
   * when nobody can review them (no manager and no other approver).
   */
  async findMine(dto: FindMyAttendanceRequestsDto, user: RequestUser) {
    const page = await this.list(dto, { userId: user.id }, user);
    const branchIds = [
      ...new Set(
        page.data
          .filter((r) => r.status === AttendanceRequestStatus.PENDING)
          .map((r) => r.branchId),
      ),
    ];
    const available = new Map<string, boolean>();
    for (const branchId of branchIds) {
      available.set(branchId, await this.hasReviewer(user.id, branchId));
    }
    return {
      ...page,
      data: page.data.map((r) => ({
        ...r,
        reviewerAvailable:
          r.status !== AttendanceRequestStatus.PENDING ||
          (available.get(r.branchId) ?? true),
      })),
    };
  }

  /**
   * Whether somebody other than the requester can review: their active direct
   * manager, or an active user with attendance:approve in the branch (or in
   * every branch).
   */
  private async hasReviewer(userId: string, branchId: string) {
    const requester = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { manager: { select: { isActive: true } } },
    });
    if (requester?.manager?.isActive) return true;
    const approver = await this.prisma.user.findFirst({
      where: {
        id: { not: userId },
        isActive: true,
        role: { permissions: { some: { action: 'attendance:approve' } } },
        OR: [
          { branches: { some: { id: branchId } } },
          { branches: { none: {} } },
        ],
      },
      select: { id: true },
    });
    return !!approver;
  }

  async findAll(dto: FindAttendanceRequestsDto, actor: RequestUser) {
    const scope =
      dto.scope ??
      (canApprove(actor)
        ? AttendanceRequestScope.BRANCH
        : AttendanceRequestScope.TEAM);
    if (scope === AttendanceRequestScope.BRANCH && !canApprove(actor)) {
      throw new ForbiddenException(
        'No tienes permiso para ver las solicitudes de la sucursal',
      );
    }
    return this.list(
      dto,
      {
        ...(scope === AttendanceRequestScope.TEAM
          ? { user: { managerId: actor.id } }
          : userBranchFilter(actor, dto.branchId)),
        ...(dto.userId && { userId: dto.userId }),
      },
      actor,
    );
  }

  /** Pending requests the actor can review (own ones excluded). */
  async pendingCount(dto: PendingRequestsQueryDto, actor: RequestUser) {
    const status = AttendanceRequestStatus.PENDING;
    const team: Prisma.AttendanceRequestWhereInput = {
      user: { managerId: actor.id },
    };
    const teamCount = await this.prisma.attendanceRequest.count({
      where: { ...team, status },
    });
    if (!canApprove(actor)) return { count: teamCount, teamCount };

    const count = await this.prisma.attendanceRequest.count({
      where: {
        status,
        userId: { not: actor.id },
        OR: [team, userBranchFilter(actor, dto.branchId)],
      },
    });
    return { count, teamCount };
  }

  /** Owner, direct manager or HR of the branch; anyone else gets 404. */
  async getAttachmentUrl(id: string, actor: RequestUser) {
    const request = await this.prisma.attendanceRequest.findUnique({
      where: { id },
      select: {
        userId: true,
        branchId: true,
        attachmentPublicId: true,
        user: { select: { managerId: true } },
      },
    });
    const isOwner = request?.userId === actor.id;
    const isReviewer =
      !!request &&
      reviewerRole(actor, {
        ...request,
        managerId: request.user.managerId,
      }) !== null;
    if (!request || (!isOwner && !isReviewer)) {
      throw new NotFoundException('Solicitud no encontrada');
    }
    if (
      !request.attachmentPublicId ||
      !ownsRequestAttachment(request.userId, request.attachmentPublicId)
    ) {
      throw new NotFoundException('La solicitud no tiene archivo adjunto');
    }
    return this.cloudinary.getSignedImageUrl(request.attachmentPublicId);
  }

  async cancel(id: string, user: RequestUser) {
    const request = await this.prisma.attendanceRequest.findUnique({
      where: { id },
      select: { userId: true },
    });
    if (!request || request.userId !== user.id) {
      throw new NotFoundException('Solicitud no encontrada');
    }
    const { count } = await this.prisma.attendanceRequest.updateMany({
      where: { id, status: AttendanceRequestStatus.PENDING },
      data: { status: AttendanceRequestStatus.CANCELLED },
    });
    if (count === 0) {
      throw new ConflictException(
        'Solo se pueden cancelar solicitudes pendientes',
      );
    }
    return this.findOne(id, user);
  }

  async approve(
    id: string,
    dto: ApproveAttendanceRequestDto,
    actor: RequestUser,
  ) {
    const { request, role } = await this.findReviewable(id, actor);
    if (request.type === AttendanceRequestType.PUNCH_CORRECTION) {
      await this.punches.assertUserBelongsToBranch(
        request.userId,
        request.branchId,
      );
    } else {
      // The day may have changed since filing (e.g. a corrected punch).
      await this.assertSomethingToJustify(
        request.type,
        request.userId,
        dateToDateOnly(request.dateFrom),
      );
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        await this.claim(
          tx,
          id,
          AttendanceRequestStatus.APPROVED,
          dto.comment,
          actor,
          role,
        );
        if (request.type === AttendanceRequestType.PUNCH_CORRECTION) {
          await this.punches.applyCorrection(
            tx,
            {
              requestId: request.id,
              userId: request.userId,
              branchId: request.branchId,
              punchType: request.punchType!,
              requestedAt: request.requestedAt!,
              requestedEndAt: request.requestedEndAt,
              targetRecordId: request.targetRecordId,
              reason: request.reason,
            },
            actor,
          );
        }
      });
    } catch (error) {
      handleDatabaseErrors(error, 'AttendanceRequest');
    }
    return this.findOne(id, actor);
  }

  async reject(
    id: string,
    dto: RejectAttendanceRequestDto,
    actor: RequestUser,
  ) {
    const { role } = await this.findReviewable(id, actor);
    await this.prisma.$transaction((tx) =>
      this.claim(
        tx,
        id,
        AttendanceRequestStatus.REJECTED,
        dto.comment,
        actor,
        role,
      ),
    );
    return this.findOne(id, actor);
  }

  private async list(
    dto: FindMyAttendanceRequestsDto,
    scope: Prisma.AttendanceRequestWhereInput,
    actor: RequestUser,
  ) {
    const { skip, take, where, orderBy } = buildPaginatedQuery(dto, {
      searchFields: ['user.name'],
      defaultSort: { createdAt: 'desc' },
      allowedFields: SORTABLE_FIELDS,
    });
    const finalWhere: Prisma.AttendanceRequestWhereInput = {
      // AND: the search and the team scope both filter by `user`.
      AND: [where as Prisma.AttendanceRequestWhereInput, scope],
      ...(dto.status && { status: dto.status }),
      ...(dto.type && { type: dto.type }),
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.attendanceRequest.findMany({
        skip,
        take,
        where: finalWhere,
        orderBy,
        include: REQUEST_INCLUDE,
      }),
      this.prisma.attendanceRequest.count({ where: finalWhere }),
    ]);
    return paginatedResponse(
      data.map((r) => toAttendanceRequestResponse(r, actor)),
      total,
      dto.page ?? 1,
      dto.limit ?? 10,
    );
  }

  private async findOne(id: string, actor: RequestUser) {
    const request = await this.prisma.attendanceRequest.findUniqueOrThrow({
      where: { id },
      include: REQUEST_INCLUDE,
    });
    return toAttendanceRequestResponse(request, actor);
  }

  /** 404 / 403 (own request, or neither its manager nor HR) before any review. */
  private async findReviewable(
    id: string,
    actor: RequestUser,
  ): Promise<{ request: AttendanceRequest; role: AttendanceReviewerRole }> {
    const request = await this.prisma.attendanceRequest.findUnique({
      where: { id },
      include: { user: { select: { managerId: true } } },
    });
    if (!request) throw new NotFoundException('Solicitud no encontrada');
    if (request.userId === actor.id) {
      throw new ForbiddenException('No puedes revisar tus propias solicitudes');
    }
    const role = reviewerRole(actor, {
      ...request,
      managerId: request.user.managerId,
    });
    if (!role) {
      throw new ForbiddenException(
        'Solo el jefe directo o Recursos Humanos pueden revisar esta solicitud',
      );
    }
    if (request.status !== AttendanceRequestStatus.PENDING) {
      throw new ConflictException('La solicitud ya fue revisada o cancelada');
    }
    return { request, role };
  }

  /**
   * Moves PENDING → status only if nobody else reviewed it first and, for a
   * manager, only if they still are the requester's manager.
   */
  private async claim(
    tx: Prisma.TransactionClient,
    id: string,
    status: AttendanceRequestStatus,
    comment: string | undefined,
    actor: RequestUser,
    role: AttendanceReviewerRole,
  ) {
    const { count } = await tx.attendanceRequest.updateMany({
      where: {
        id,
        status: AttendanceRequestStatus.PENDING,
        ...(role === AttendanceReviewerRole.MANAGER && {
          user: { managerId: actor.id },
        }),
      },
      data: {
        status,
        reviewedAs: role,
        reviewedById: actor.id,
        reviewedAt: new Date(),
        reviewComment: comment?.trim() || null,
      },
    });
    if (count === 0) {
      throw new ConflictException('La solicitud ya fue revisada o cancelada');
    }
  }

  private async resolveCorrection(
    dto: CreateAttendanceRequestDto,
    user: RequestUser,
  ): Promise<ResolvedDates> {
    if (!dto.punchType || !dto.requestedAt) {
      throw new BadRequestException(
        'La corrección necesita el tipo de checada y la hora',
      );
    }
    const requestedAt = new Date(dto.requestedAt);
    const requestedEndAt = dto.requestedEndAt
      ? new Date(dto.requestedEndAt)
      : null;
    if (requestedEndAt) {
      if (dto.punchType !== AttendanceType.CHECK_IN || dto.targetRecordId) {
        throw new BadRequestException(
          'La jornada completa se solicita con la hora de entrada y la de salida',
        );
      }
      if (requestedEndAt <= requestedAt) {
        throw new BadRequestException(
          'La salida debe ser posterior a la entrada',
        );
      }
      if (requestedEndAt.getTime() - requestedAt.getTime() > MAX_SHIFT_MS) {
        throw new BadRequestException(
          `Una jornada no puede durar más de ${MAX_SHIFT_MS / 3_600_000} horas`,
        );
      }
    }
    if ((requestedEndAt ?? requestedAt).getTime() > Date.now()) {
      throw new BadRequestException('La checada no puede estar en el futuro');
    }
    const date = toLocalDate(requestedAt);
    this.assertNotTooOld(date);

    if (dto.targetRecordId) {
      const record = await this.prisma.attendanceRecord.findUnique({
        where: { id: dto.targetRecordId },
        select: { userId: true, type: true, branchId: true },
      });
      if (!record || record.userId !== user.id) {
        throw new NotFoundException('Checada no encontrada');
      }
      if (record.type !== dto.punchType) {
        throw new BadRequestException(
          'El tipo no coincide con la checada a corregir',
        );
      }
      if (record.branchId !== dto.branchId) {
        throw new BadRequestException(
          'La sucursal no coincide con la checada a corregir',
        );
      }
    }
    return { dateFrom: date, dateTo: date, requestedAt, requestedEndAt };
  }

  private resolveDays(dto: CreateAttendanceRequestDto): ResolvedDates {
    if (
      dto.punchType ||
      dto.requestedAt ||
      dto.requestedEndAt ||
      dto.targetRecordId
    ) {
      throw new BadRequestException(
        'Solo las correcciones de checada llevan tipo y hora',
      );
    }
    if (!dto.dateFrom) {
      throw new BadRequestException('Indica la fecha de la solicitud');
    }
    const today = toLocalDate(new Date());
    const dateFrom = this.assertRealDate(dto.dateFrom);
    this.assertNotTooOld(dateFrom);

    if (!isLeave(dto.type)) {
      if (dto.dateTo && dto.dateTo !== dateFrom) {
        throw new BadRequestException('Las justificaciones son de un solo día');
      }
      if (dateFrom > today) {
        throw new BadRequestException(
          'No se puede justificar un día que no ha pasado',
        );
      }
      return {
        dateFrom,
        dateTo: dateFrom,
        requestedAt: null,
        requestedEndAt: null,
      };
    }

    const dateTo = dto.dateTo ? this.assertRealDate(dto.dateTo) : dateFrom;
    if (dateTo < dateFrom) {
      throw new BadRequestException(
        'La fecha final no puede ser anterior a la inicial',
      );
    }
    if (eachDate(dateFrom, dateTo).length > MAX_LEAVE_DAYS) {
      throw new BadRequestException(
        `Una solicitud no puede cubrir más de ${MAX_LEAVE_DAYS} días`,
      );
    }
    const latest = toLocalDate(startOfLocalDay(today, MAX_REQUEST_FUTURE_DAYS));
    if (dateTo > latest) {
      throw new BadRequestException(
        `Solo se puede solicitar hasta ${MAX_REQUEST_FUTURE_DAYS} días adelante`,
      );
    }
    return { dateFrom, dateTo, requestedAt: null, requestedEndAt: null };
  }

  /** Pending limit, and an attachment that no other request used. */
  private async assertRoomForRequest(
    tx: Prisma.TransactionClient,
    userId: string,
    attachmentPublicId: string | null,
  ) {
    const pending = await tx.attendanceRequest.count({
      where: { userId, status: AttendanceRequestStatus.PENDING },
    });
    if (pending >= MAX_PENDING_REQUESTS) {
      throw new ConflictException(
        `Tienes ${MAX_PENDING_REQUESTS} solicitudes pendientes; espera a que se revisen o cancela alguna`,
      );
    }
    if (!attachmentPublicId) return;
    const used = await tx.attendanceRequest.findFirst({
      where: { userId, attachmentPublicId },
      select: { id: true },
    });
    if (used) {
      throw new ConflictException(
        'Ese archivo ya se usó en otra solicitud; adjúntalo de nuevo',
      );
    }
  }

  private async assertNoOverlap(
    tx: Prisma.TransactionClient,
    dto: CreateAttendanceRequestDto,
    dates: ResolvedDates,
    userId: string,
  ) {
    const base: Prisma.AttendanceRequestWhereInput = {
      userId,
      status: { in: OPEN_STATUSES },
      dateFrom: { lte: dateOnlyToDate(dates.dateTo) },
      dateTo: { gte: dateOnlyToDate(dates.dateFrom) },
    };

    if (dto.type === AttendanceRequestType.PUNCH_CORRECTION) {
      if (!dto.targetRecordId) {
        const duplicate = await tx.attendanceRequest.findFirst({
          where: {
            ...base,
            status: AttendanceRequestStatus.PENDING,
            type: AttendanceRequestType.PUNCH_CORRECTION,
            targetRecordId: null,
            punchType: dto.punchType,
          },
          select: { id: true },
        });
        if (duplicate) {
          throw new ConflictException(
            'Ya hay una corrección pendiente de ese tipo para ese día',
          );
        }
        return;
      }
      const duplicate = await tx.attendanceRequest.findFirst({
        where: {
          userId,
          status: AttendanceRequestStatus.PENDING,
          targetRecordId: dto.targetRecordId,
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException(
          'Ya hay una corrección pendiente de esa checada',
        );
      }
      return;
    }

    const where: Prisma.AttendanceRequestWhereInput = isLeave(dto.type)
      ? { ...base, type: { in: [...LEAVE_TYPES] } }
      : { ...base, type: dto.type };
    const overlap = await tx.attendanceRequest.findFirst({
      where,
      select: { id: true },
    });
    if (overlap) {
      throw new ConflictException(
        isLeave(dto.type)
          ? 'Ya tienes un permiso, vacaciones o incapacidad en esas fechas'
          : 'Ya hay una solicitud igual para ese día',
      );
    }
  }

  /**
   * A late justification needs a late arrival or early leave that day; an
   * absence justification needs an absence (scheduled day with no punches).
   */
  private async assertSomethingToJustify(
    type: AttendanceRequestType,
    userId: string,
    date: string,
  ) {
    if (
      type !== AttendanceRequestType.LATE_JUSTIFICATION &&
      type !== AttendanceRequestType.ABSENCE_JUSTIFICATION
    ) {
      return;
    }
    const day = await this.query.evaluateUserDay(userId, date);
    if (type === AttendanceRequestType.LATE_JUSTIFICATION) {
      if (!day || (day.status !== 'LATE' && day.earlyLeaveMinutes <= 0)) {
        throw new BadRequestException(NOTHING_LATE);
      }
    } else if (!day || day.status !== 'ABSENT') {
      throw new BadRequestException(NOTHING_ABSENT);
    }
  }

  private assertNotTooOld(date: string) {
    const today = toLocalDate(new Date());
    const earliest = toLocalDate(
      startOfLocalDay(today, -MAX_REQUEST_PAST_DAYS),
    );
    if (date < earliest) {
      throw new BadRequestException(
        `Solo se pueden hacer solicitudes de los últimos ${MAX_REQUEST_PAST_DAYS} días`,
      );
    }
  }

  private assertRealDate(date: string) {
    const parsed = dateOnlyToDate(date);
    if (Number.isNaN(parsed.getTime()) || dateToDateOnly(parsed) !== date) {
      throw new BadRequestException('La fecha no es válida');
    }
    return date;
  }

  private async assertActiveBranch(branchId: string) {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { isActive: true },
    });
    if (!branch || !branch.isActive) {
      throw new NotFoundException('Sucursal no encontrada o inactiva');
    }
  }
}
