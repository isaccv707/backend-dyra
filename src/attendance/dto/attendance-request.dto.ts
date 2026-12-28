import {
  AttendanceRequestStatus,
  AttendanceRequestType,
  AttendanceType,
} from '@prisma/client';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { IsRealDate, IsInstant } from 'src/common/validators/date.validators';
import { PaginatedQueryDto } from 'src/common/dto/paginated-query.dto';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_ONLY_MESSAGE = 'La fecha debe tener el formato YYYY-MM-DD';

/**
 * Solicitud propia. Campos por tipo:
 * - PUNCH_CORRECTION: `punchType` + `requestedAt` (+ `targetRecordId` para corregir la hora de una checada existente,
 *   o `requestedEndAt` con `punchType` CHECK_IN para una jornada completa olvidada: entrada y salida).
 * - LATE_JUSTIFICATION / ABSENCE_JUSTIFICATION: `dateFrom` (un día).
 * - PERMISSION / VACATION / SICK_LEAVE: `dateFrom` + `dateTo` (opcional, por defecto el mismo día).
 */
export class CreateAttendanceRequestDto {
  @ApiProperty({
    enum: AttendanceRequestType,
    enumName: 'AttendanceRequestType',
  })
  @IsEnum(AttendanceRequestType)
  type!: AttendanceRequestType;

  /** Sucursal de la solicitud (una de las del usuario). */
  @IsUUID()
  branchId!: string;

  /** Primer día (YYYY-MM-DD). No aplica a PUNCH_CORRECTION. */
  @IsOptional()
  @Matches(DATE_ONLY, { message: DATE_ONLY_MESSAGE })
  @IsRealDate()
  dateFrom?: string;

  /** Último día (YYYY-MM-DD), solo permisos, vacaciones e incapacidades. */
  @IsOptional()
  @Matches(DATE_ONLY, { message: DATE_ONLY_MESSAGE })
  @IsRealDate()
  dateTo?: string;

  @ApiPropertyOptional({ enum: AttendanceType, enumName: 'AttendanceType' })
  @IsOptional()
  @IsEnum(AttendanceType)
  punchType?: AttendanceType;

  /** Hora propuesta de la checada (ISO 8601). */
  @IsOptional()
  @IsDateString()
  @IsInstant()
  requestedAt?: string;

  /**
   * Jornada completa olvidada: hora de salida (ISO 8601). Solo con
   * `punchType` CHECK_IN y sin `targetRecordId`; máximo 16 h después de la entrada.
   */
  @IsOptional()
  @IsDateString()
  @IsInstant()
  requestedEndAt?: string;

  /** Checada propia cuya hora se quiere corregir. */
  @IsOptional()
  @IsUUID()
  targetRecordId?: string;

  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;

  /** Imagen subida con `POST /attendance/requests/attachment-signature`. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  attachmentPublicId?: string;
}

export class FindMyAttendanceRequestsDto extends PaginatedQueryDto {
  @ApiPropertyOptional({
    enum: AttendanceRequestStatus,
    enumName: 'AttendanceRequestStatus',
  })
  @IsOptional()
  @IsEnum(AttendanceRequestStatus)
  status?: AttendanceRequestStatus;

  @ApiPropertyOptional({
    enum: AttendanceRequestType,
    enumName: 'AttendanceRequestType',
  })
  @IsOptional()
  @IsEnum(AttendanceRequestType)
  type?: AttendanceRequestType;
}

export enum AttendanceRequestScope {
  TEAM = 'TEAM',
  BRANCH = 'BRANCH',
}

export class FindAttendanceRequestsDto extends FindMyAttendanceRequestsDto {
  /**
   * TEAM: subordinados directos (ignora `branchId`). BRANCH: sucursales del
   * usuario, exige attendance:approve. Por defecto BRANCH con ese permiso y
   * TEAM sin él.
   */
  @ApiPropertyOptional({
    enum: AttendanceRequestScope,
    enumName: 'AttendanceRequestScope',
  })
  @IsOptional()
  @IsEnum(AttendanceRequestScope)
  scope?: AttendanceRequestScope;

  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @IsUUID()
  userId?: string;
}

export class PendingRequestsQueryDto {
  @IsOptional()
  @IsUUID()
  branchId?: string;
}

export class ApproveAttendanceRequestDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;
}

export class RejectAttendanceRequestDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(1000)
  comment!: string;
}
