import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { normalizeName } from 'src/authors/utils/normalize-name';

const clean = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? normalizeName(value) : value;

export class CreateDepartmentDto {
  @Transform(clean)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @IsUUID()
  branchId!: string;
}

/** La sucursal de un departamento no cambia. */
export class UpdateDepartmentDto {
  @IsOptional()
  @Transform(clean)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class FindDepartmentsDto {
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeInactive?: boolean;
}

export class DepartmentResponseDto {
  id!: string;
  name!: string;
  isActive!: boolean;
  branchId!: string;
  /** Personas activas del departamento. */
  membersCount!: number;
  createdAt!: Date;
  updatedAt!: Date;
}
