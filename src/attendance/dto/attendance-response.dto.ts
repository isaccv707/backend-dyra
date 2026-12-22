import { ApiProperty } from '@nestjs/swagger';
import {
  AttendanceFlag,
  AttendanceRequestStatus,
  AttendanceRequestType,
  AttendanceReviewerRole,
  AttendanceSource,
  AttendanceStatus,
  AttendanceType,
  AttendanceZoneKind,
  DayWorkMode,
  EvidenceMode,
  WorkMode,
} from '@prisma/client';

/**
 * Response shapes of the attendance API, for OpenAPI only: the services return
 * Prisma objects with this shape (ATTENDANCE_RECORD_INCLUDE in
 * attendance.shared.ts). Keep both in sync.
 */

export class AttendanceRefDto {
  id!: string;
  name!: string;
}

export class AttendanceRecordDto {
  id!: string;
  @ApiProperty({ enum: AttendanceType, enumName: 'AttendanceType' })
  type!: AttendanceType;
  @ApiProperty({ enum: AttendanceStatus, enumName: 'AttendanceStatus' })
  status!: AttendanceStatus;
  @ApiProperty({ enum: AttendanceSource, enumName: 'AttendanceSource' })
  source!: AttendanceSource;
  recordedAt!: Date;
  clientTimestamp!: Date | null;
  /** null en checadas manuales. */
  latitude!: number | null;
  longitude!: number | null;
  accuracyM!: number | null;
  /** Distancia al centro de la sucursal; null si la sucursal no tiene coordenadas. */
  distanceM!: number | null;
  withinGeofence!: boolean | null;
  @ApiProperty({
    enum: AttendanceFlag,
    enumName: 'AttendanceFlag',
    isArray: true,
  })
  flags!: AttendanceFlag[];
  /** Modalidad del día al checar; null en checadas anteriores a modalidades (= presencial) y manuales. */
  @ApiProperty({ enum: DayWorkMode, enumName: 'DayWorkMode', nullable: true })
  workMode!: DayWorkMode | null;
  /** Zona extra donde se checó; null = centro de la sucursal o ninguna. */
  zoneId!: string | null;
  /** Selfie privada; verla con `GET /attendance/records/:id/photo`. */
  photoPublicId!: string | null;
  ipAddress!: string | null;
  userAgent!: string | null;
  notes!: string | null;
  userId!: string;
  branchId!: string;
  createdById!: string | null;
  adjustedById!: string | null;
  adjustedAt!: Date | null;
  adjustmentReason!: string | null;
  originalRecordedAt!: Date | null;
  /** Solicitud de corrección aprobada que creó o movió la checada. */
  requestId!: string | null;
  createdAt!: Date;
  updatedAt!: Date;
  user!: AttendanceRefDto;
  branch!: AttendanceRefDto;
  createdBy!: AttendanceRefDto | null;
  adjustedBy!: AttendanceRefDto | null;
  zone!: AttendanceRefDto | null;
}

export class PaginatedAttendanceRecordsDto {
  data!: AttendanceRecordDto[];
  total!: number;
  page!: number;
  limit!: number;
  totalPages!: number;
}

export class AttendanceBranchGeofenceDto {
  id!: string;
  name!: string;
  latitude!: number | null;
  longitude!: number | null;
  geofenceRadiusM!: number;
}

export class AttendanceZoneGeoDto {
  id!: string;
  @ApiProperty({ enum: AttendanceZoneKind, enumName: 'AttendanceZoneKind' })
  kind!: AttendanceZoneKind;
  name!: string;
  latitude!: number;
  longitude!: number;
  radiusM!: number;
  branchId!: string;
}

export class AttendancePolicyRulesDto {
  @ApiProperty({ enum: EvidenceMode, enumName: 'EvidenceMode' })
  photoMode!: EvidenceMode;
  @ApiProperty({ enum: EvidenceMode, enumName: 'EvidenceMode' })
  noteMode!: EvidenceMode;
  remoteRequiresBase!: boolean;
  /** Minutos extra diarios mínimos para contar como horas extra. */
  overtimeThresholdMin!: number;
}

export class AttendanceStatusBranchDto extends AttendanceBranchGeofenceDto {
  /** Zonas extra activas de la sucursal. */
  sites!: AttendanceZoneGeoDto[];
  /** Reglas de evidencia de la sucursal (o las de por defecto). */
  policy!: AttendancePolicyRulesDto;
}

export class AttendanceStatusDto {
  /** @deprecated Usa `allowedTypes`. CHECK_OUT mientras hay jornada abierta. */
  @ApiProperty({ enum: AttendanceType, enumName: 'AttendanceType' })
  nextType!: AttendanceType;
  /** Lo que el usuario puede registrar ahora. */
  @ApiProperty({
    enum: AttendanceType,
    enumName: 'AttendanceType',
    isArray: true,
  })
  allowedTypes!: AttendanceType[];
  /** OFF sin jornada, WORKING en jornada, ON_BREAK en pausa, FINISHED ya salió hoy. */
  @ApiProperty({ enum: ['OFF', 'WORKING', 'ON_BREAK', 'FINISHED'] })
  dayState!: 'OFF' | 'WORKING' | 'ON_BREAK' | 'FINISHED';
  /** Última checada del usuario (cualquier sucursal). */
  lastRecord!: AttendanceRecordDto | null;
  /** Hora de la entrada de la jornada abierta, si la hay. */
  openSince!: Date | null;
  /** Modalidad asignada (sin asignación = ONSITE). */
  @ApiProperty({ enum: WorkMode, enumName: 'WorkMode' })
  workMode!: WorkMode;
  /** HYBRID: días remotos (0 = domingo). */
  remoteWeekdays!: number[];
  /** Modalidad efectiva de hoy. */
  @ApiProperty({ enum: DayWorkMode, enumName: 'DayWorkMode' })
  todayMode!: DayWorkMode;
  /** Sucursales donde puede checar, con geocerca, zonas y política. */
  branches!: AttendanceStatusBranchDto[];
  /** Puntos base remotos autorizados del usuario. */
  remoteBases!: AttendanceZoneGeoDto[];
}

export class WorkBreakDto {
  start!: AttendanceRecordDto;
  /** null mientras la pausa sigue abierta (o nunca se cerró). */
  end!: AttendanceRecordDto | null;
  minutes!: number;
}

export class WorkSessionDto {
  /** Día local (YYYY-MM-DD) de la checada que abre la sesión. */
  date!: string;
  checkIn!: AttendanceRecordDto | null;
  checkOut!: AttendanceRecordDto | null;
  breaks!: WorkBreakDto[];
  /** Entrada a salida, pausas incluidas. */
  grossMinutes!: number;
  breakMinutes!: number;
  /** grossMinutes - breakMinutes. */
  workedMinutes!: number;
  /** Falta la entrada o la salida. */
  incomplete!: boolean;
  /** Entrada abierta que aún puede cerrarse. */
  inProgress!: boolean;
  /** En curso y con una pausa abierta. */
  onBreak!: boolean;
}

export class MyAttendanceDto {
  from!: string;
  to!: string;
  totalWorkedMinutes!: number;
  sessions!: WorkSessionDto[];
}

const DAY_STATUSES = [
  'NO_SCHEDULE',
  'REST',
  'HOLIDAY',
  'PENDING',
  'ABSENT',
  'JUSTIFIED',
  'LEAVE',
  'MISSING_CHECK_IN',
  'LATE',
  'ON_TIME',
] as const;

export class AttendanceDayRowDto {
  userId!: string;
  userName!: string;
  /** YYYY-MM-DD (día local). */
  date!: string;
  /**
   * NO_SCHEDULE sin turno · REST descanso · HOLIDAY feriado · PENDING aún no
   * termina el turno · ABSENT falta · JUSTIFIED falta justificada · LEAVE
   * permiso, vacaciones o incapacidad · MISSING_CHECK_IN sin entrada · LATE
   * retardo · ON_TIME a tiempo.
   */
  @ApiProperty({ enum: DAY_STATUSES, enumName: 'AttendanceDayStatus' })
  status!: (typeof DAY_STATUSES)[number];
  @ApiProperty({ enum: DayWorkMode, enumName: 'DayWorkMode' })
  mode!: DayWorkMode;
  scheduleName!: string | null;
  scheduledStart!: Date | null;
  scheduledEnd!: Date | null;
  firstCheckIn!: Date | null;
  lastCheckOut!: Date | null;
  expectedMinutes!: number;
  /** Neto: sin pausas registradas ni la comida del turno no registrada. */
  workedMinutes!: number;
  breakMinutes!: number;
  /** Comida del turno que no se registró como pausa y se descontó. */
  mealDeductedMinutes!: number;
  lateMinutes!: number;
  earlyLeaveMinutes!: number;
  overtimeMinutes!: number;
  sessions!: number;
  incomplete!: boolean;
  inProgress!: boolean;
  flaggedCount!: number;
  /** Una solicitud aprobada justifica el retardo o la salida anticipada del día. */
  justified!: boolean;
  @ApiProperty({
    enum: ['PERMISSION', 'VACATION', 'SICK_LEAVE'],
    enumName: 'AttendanceLeaveType',
    nullable: true,
  })
  leaveType!: 'PERMISSION' | 'VACATION' | 'SICK_LEAVE' | null;
}

export class AttendanceUserTotalDto {
  userId!: string;
  userName!: string;
  expectedMinutes!: number;
  workedMinutes!: number;
  overtimeMinutes!: number;
  daysWorked!: number;
  lateCount!: number;
  lateMinutes!: number;
  earlyLeaveCount!: number;
  earlyLeaveMinutes!: number;
  absences!: number;
  /** Retardos, salidas anticipadas y faltas justificadas por solicitudes. */
  justifiedCount!: number;
  leaveDays!: number;
  incompleteSessions!: number;
  flaggedCount!: number;
}

export class AttendanceSummaryDto {
  from!: string;
  to!: string;
  days!: AttendanceDayRowDto[];
  users!: AttendanceUserTotalDto[];
}

export class AttendanceUserOptionDto {
  id!: string;
  name!: string;
  email!: string;
}

export class AttendanceZoneDto extends AttendanceZoneGeoDto {
  isActive!: boolean;
  userId!: string | null;
  createdById!: string;
  createdAt!: Date;
  updatedAt!: Date;
  branch!: AttendanceRefDto;
  user!: AttendanceRefDto | null;
}

export class AttendancePolicyDto extends AttendancePolicyRulesDto {
  branchId!: string;
  /** true = la sucursal no tiene política guardada (valores por defecto). */
  isDefault!: boolean;
}

export class WorkAssignmentDto {
  id!: string;
  @ApiProperty({ enum: WorkMode, enumName: 'WorkMode' })
  workMode!: WorkMode;
  remoteWeekdays!: number[];
  /** YYYY-MM-DD */
  effectiveFrom!: string;
  /** YYYY-MM-DD; null = vigente sin fin. */
  effectiveTo!: string | null;
  scheduleId!: string | null;
  schedule!: AttendanceRefDto | null;
}

export class WorkAssignmentRowDto {
  user!: AttendanceUserOptionDto;
  /** Vigente hoy; null = presencial por defecto. */
  current!: WorkAssignmentDto | null;
  /** Programada a partir de un día futuro. */
  upcoming!: WorkAssignmentDto | null;
}

export class BulkWorkAssignmentResultDto {
  updated!: number;
}

export class SignedPhotoUploadDto {
  cloudName!: string;
  apiKey!: string;
  timestamp!: number;
  signature!: string;
  publicId!: string;
  @ApiProperty({ enum: ['authenticated'] })
  type!: 'authenticated';
  @ApiProperty({ enum: ['image'] })
  resourceType!: 'image';
  /** Enviar tal cual a Cloudinary (`allowed_formats`). */
  allowedFormats!: string;
}

export class SignedUrlDto {
  url!: string;
  expiresAt!: Date;
}

export class WorkScheduleDayResponseDto {
  weekday!: number;
  startMinute!: number;
  endMinute!: number;
  lateToleranceMin!: number;
  breakMinutes!: number;
}

export class WorkScheduleResponseDto {
  id!: string;
  name!: string;
  isActive!: boolean;
  branchId!: string;
  createdById!: string;
  createdAt!: Date;
  updatedAt!: Date;
  branch!: AttendanceRefDto;
  days!: WorkScheduleDayResponseDto[];
  /** Asignaciones vigentes o programadas que usan el turno. */
  assignedUsers!: number;
}

export class HolidayResponseDto {
  id!: string;
  /** YYYY-MM-DD */
  date!: string;
  name!: string;
  branchId!: string;
  createdById!: string;
  createdAt!: Date;
  branch!: AttendanceRefDto;
}

export class OfficialHolidayDto {
  /** YYYY-MM-DD */
  date!: string;
  name!: string;
}

export class AppliedOfficialHolidaysDto {
  /** Days added across the branches. */
  created!: number;
  /** Days that the branches already had (same date). */
  skipped!: number;
}

export class DeletedIdDto {
  id!: string;
}

export class AttendanceRequestTargetDto {
  id!: string;
  @ApiProperty({ enum: AttendanceType, enumName: 'AttendanceType' })
  type!: AttendanceType;
  recordedAt!: Date;
}

export class AttendanceRequestUserDto extends AttendanceRefDto {
  /** Jefe directo actual; null = solo la revisa Recursos Humanos. */
  manager!: AttendanceRefDto | null;
}

export class AttendanceRequestDto {
  id!: string;
  @ApiProperty({
    enum: AttendanceRequestType,
    enumName: 'AttendanceRequestType',
  })
  type!: AttendanceRequestType;
  @ApiProperty({
    enum: AttendanceRequestStatus,
    enumName: 'AttendanceRequestStatus',
  })
  status!: AttendanceRequestStatus;
  userId!: string;
  branchId!: string;
  /** YYYY-MM-DD (día local). */
  dateFrom!: string;
  /** YYYY-MM-DD (día local). */
  dateTo!: string;
  @ApiProperty({
    enum: AttendanceType,
    enumName: 'AttendanceType',
    nullable: true,
  })
  punchType!: AttendanceType | null;
  requestedAt!: Date | null;
  targetRecordId!: string | null;
  reason!: string;
  /** Ver con `GET /attendance/requests/:id/attachment`. */
  hasAttachment!: boolean;
  reviewedById!: string | null;
  reviewedAt!: Date | null;
  reviewComment!: string | null;
  @ApiProperty({
    enum: AttendanceReviewerRole,
    enumName: 'AttendanceReviewerRole',
    nullable: true,
  })
  reviewedAs!: AttendanceReviewerRole | null;
  /** Está pendiente y quien consulta puede aprobarla o rechazarla. */
  canReview!: boolean;
  createdAt!: Date;
  updatedAt!: Date;
  user!: AttendanceRequestUserDto;
  branch!: AttendanceRefDto;
  reviewedBy!: AttendanceRefDto | null;
  targetRecord!: AttendanceRequestTargetDto | null;
}

export class PaginatedAttendanceRequestsDto {
  data!: AttendanceRequestDto[];
  total!: number;
  page!: number;
  limit!: number;
  totalPages!: number;
}

export class PendingCountDto {
  /** Pendientes que puede revisar, sin duplicar. */
  count!: number;
  /** Las de sus subordinados directos. */
  teamCount!: number;
}
