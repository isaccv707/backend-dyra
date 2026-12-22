import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class FindOrgChartDto {
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @IsUUID()
  departmentId?: string;
}

export class FindManagersDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  /** Persona a la que se le busca jefe: se excluye junto con todo su equipo. */
  @IsOptional()
  @IsUUID()
  excludeUserId?: string;
}

/** Campo ausente = sin cambio; `null` = quitar. */
export class PlaceMemberDto {
  /** Sucursal base: una de las del usuario. */
  @IsOptional()
  @IsUUID()
  primaryBranchId?: string | null;

  /** Departamento activo de la sucursal base. */
  @IsOptional()
  @IsUUID()
  departmentId?: string | null;

  /** Jefe directo (puede ser de otra sucursal). */
  @IsOptional()
  @IsUUID()
  managerId?: string | null;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(100)
  position?: string | null;
}

export class PlaceMembersDto extends PlaceMemberDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  userIds!: string[];
}

export class OrgChartRefDto {
  id!: string;
  name!: string;
}

export class OrgChartNodeDto {
  id!: string;
  name!: string;
  position!: string | null;
  managerId!: string | null;
  departmentId!: string | null;
  department!: OrgChartRefDto | null;
  primaryBranchId!: string | null;
  /** Subordinados directos activos (de cualquier sucursal). */
  reportsCount!: number;
  /** Jefe de alguien de la lista que queda fuera del filtro. */
  external!: boolean;
}

export class ManagerCandidateDto {
  id!: string;
  name!: string;
  position!: string | null;
  department!: OrgChartRefDto | null;
  primaryBranch!: OrgChartRefDto | null;
}

export class PlacedMembersDto {
  updated!: number;
}
