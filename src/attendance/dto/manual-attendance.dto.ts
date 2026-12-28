import { ApiProperty } from '@nestjs/swagger';
import { AttendanceType } from '@prisma/client';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { IsInstant } from 'src/common/validators/date.validators';

/** Checada registrada por un supervisor (olvido), sin ubicación. */
export class CreateManualAttendanceDto {
  @IsUUID()
  userId!: string;

  @IsUUID()
  branchId!: string;

  @ApiProperty({ enum: AttendanceType, enumName: 'AttendanceType' })
  @IsEnum(AttendanceType)
  type!: AttendanceType;

  /** Momento real de la entrada/salida (ISO 8601); no puede ser futuro. */
  @IsDateString()
  @IsInstant()
  recordedAt!: string;

  /** Motivo obligatorio (queda en la auditoría). */
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}

/**
 * Revisión de una checada. Con `recordedAt` corrige la hora (status ADJUSTED);
 * con `reject` la invalida (status REJECTED: no cuenta en secuencia ni
 * reportes); sin ninguno la aprueba (VALID) o restaura una rechazada.
 * `reason` es obligatorio al corregir y al rechazar.
 */
export class AdjustAttendanceDto {
  @IsOptional()
  @IsDateString()
  @IsInstant()
  recordedAt?: string;

  @IsOptional()
  @IsBoolean()
  reject?: boolean;

  @IsOptional()
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason?: string;
}
