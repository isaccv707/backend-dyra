import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AttendanceZoneKind, EvidenceMode, WorkMode } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsRealDate } from 'src/common/validators/date.validators';
import {
  MAX_BULK_ASSIGNMENT_USERS,
  MAX_OVERTIME_THRESHOLD_MIN,
  MAX_ZONE_RADIUS_M,
  MIN_ZONE_RADIUS_M,
} from '../attendance.constants';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_ONLY_MESSAGE = 'La fecha debe tener el formato YYYY-MM-DD';

export class FindAttendanceZonesDto {
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @ApiPropertyOptional({
    enum: AttendanceZoneKind,
    enumName: 'AttendanceZoneKind',
  })
  @IsEnum(AttendanceZoneKind)
  kind?: AttendanceZoneKind;

  @IsOptional()
  @IsUUID()
  userId?: string;
}

export class CreateAttendanceZoneDto {
  @ApiProperty({ enum: AttendanceZoneKind, enumName: 'AttendanceZoneKind' })
  @IsEnum(AttendanceZoneKind)
  kind!: AttendanceZoneKind;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @Type(() => Number)
  @IsLatitude()
  latitude!: number;

  @Type(() => Number)
  @IsLongitude()
  longitude!: number;

  /** Radio en metros (20–5000). */
  @Type(() => Number)
  @IsInt()
  @Min(MIN_ZONE_RADIUS_M)
  @Max(MAX_ZONE_RADIUS_M)
  radiusM!: number;

  /** Sucursal dueña de la zona (alcance de permisos). */
  @IsUUID()
  branchId!: string;

  /** Solo REMOTE_BASE: colaborador de la sucursal dueño del punto. */
  @IsOptional()
  @IsUUID()
  userId?: string;
}

/** Sucursal, tipo y colaborador no cambian; desactivar con `isActive: false`. */
export class UpdateAttendanceZoneDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @Type(() => Number)
  @IsLatitude()
  latitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsLongitude()
  longitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(MIN_ZONE_RADIUS_M)
  @Max(MAX_ZONE_RADIUS_M)
  radiusM?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpsertAttendancePolicyDto {
  @ApiProperty({ enum: EvidenceMode, enumName: 'EvidenceMode' })
  @IsEnum(EvidenceMode)
  photoMode!: EvidenceMode;

  @ApiProperty({ enum: EvidenceMode, enumName: 'EvidenceMode' })
  @IsEnum(EvidenceMode)
  noteMode!: EvidenceMode;

  /** Checadas remotas deben caer en un punto base del colaborador (si tiene). */
  @IsBoolean()
  remoteRequiresBase!: boolean;

  /**
   * Minutos extra diarios por debajo de los cuales no cuentan como horas extra
   * (0 = todo cuenta). Omitido = se conserva el valor actual (15 por defecto).
   */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_OVERTIME_THRESHOLD_MIN)
  overtimeThresholdMin?: number;
}

export class WorkAssignmentInputDto {
  @ApiProperty({ enum: WorkMode, enumName: 'WorkMode' })
  @IsEnum(WorkMode)
  workMode!: WorkMode;

  /** Solo HYBRID: días remotos (0 = domingo … 6 = sábado). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  remoteWeekdays?: number[];

  /** Turno (activo, de una sucursal del colaborador); null/omitido = sin turno. */
  @IsOptional()
  @IsUUID()
  scheduleId?: string | null;

  /**
   * Día local desde el que aplica (YYYY-MM-DD). Por defecto hoy; hasta 31 días
   * atrás (recalcula retardos y faltas de esos días) y reemplaza las
   * asignaciones que empezaban ese día o después.
   */
  @IsOptional()
  @Matches(DATE_ONLY, { message: DATE_ONLY_MESSAGE })
  @IsRealDate()
  effectiveFrom?: string;
}

export class BulkWorkAssignmentDto extends WorkAssignmentInputDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_BULK_ASSIGNMENT_USERS)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  userIds!: string[];
}

export class FindWorkAssignmentsDto {
  @IsOptional()
  @IsUUID()
  branchId?: string;
}
