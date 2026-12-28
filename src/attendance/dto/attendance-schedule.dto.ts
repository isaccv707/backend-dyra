import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { IsRealDate } from 'src/common/validators/date.validators';
import {
  MAX_SCHEDULE_BREAK_MIN,
  MAX_SCHEDULE_TOLERANCE_MIN,
} from '../attendance.constants';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_ONLY_MESSAGE = 'La fecha debe tener el formato YYYY-MM-DD';

/** Horario de un día de la semana. Un día sin horario es de descanso. */
export class WorkScheduleDayDto {
  /** 0 = domingo … 6 = sábado. */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(6)
  weekday!: number;

  /** Entrada en minutos desde 00:00 (p. ej. 540 = 09:00). */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1439)
  startMinute!: number;

  /** Salida en minutos desde 00:00; menor o igual a la entrada = termina al día siguiente. */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1439)
  endMinute!: number;

  /** Minutos de tolerancia antes de contar retardo. */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_SCHEDULE_TOLERANCE_MIN)
  lateToleranceMin!: number;

  /** Comida/descanso esperado (se resta de la jornada). */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_SCHEDULE_BREAK_MIN)
  breakMinutes!: number;
}

export class CreateWorkScheduleDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @IsUUID()
  branchId!: string;

  /** Días laborables (máximo 7, sin repetir). */
  @IsArray()
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => WorkScheduleDayDto)
  days!: WorkScheduleDayDto[];
}

/** La sucursal no cambia. `days` reemplaza todos los días. */
export class UpdateWorkScheduleDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => WorkScheduleDayDto)
  days?: WorkScheduleDayDto[];
}

export class FindWorkSchedulesDto {
  @IsOptional()
  @IsUUID()
  branchId?: string;
}

export class CreateHolidayDto {
  @IsUUID()
  branchId!: string;

  @Matches(DATE_ONLY, { message: DATE_ONLY_MESSAGE })
  @IsRealDate()
  date!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;
}

export class FindHolidaysDto {
  @IsOptional()
  @IsUUID()
  branchId?: string;

  /** Año (por defecto el actual). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}

/** Year of the LFT catalog (art. 74). */
export class OfficialHolidaysQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year!: number;
}

/** Copies the LFT mandatory rest days of a year into several branches. */
export class ApplyOfficialHolidaysDto extends OfficialHolidaysQueryDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Elige al menos una sucursal' })
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  branchIds!: string[];
}
