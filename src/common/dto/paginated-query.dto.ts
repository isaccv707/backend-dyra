import { Type } from 'class-transformer';
import {
  Allow,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const ALLOWED_OPERATORS = [
  'eq',
  'ne',
  'contains',
  'startsWith',
  'endsWith',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
] as const;

export type FilterOperator = (typeof ALLOWED_OPERATORS)[number];

export class QueryFilterDto {
  @IsString()
  @IsNotEmpty()
  field: string;

  @IsIn(ALLOWED_OPERATORS)
  operator: FilterOperator;

  @Allow()
  value: unknown;
}

export class QueryFiltersDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QueryFilterDto)
  or?: QueryFilterDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QueryFilterDto)
  and?: QueryFilterDto[];
}

export class QuerySortDto {
  @IsString()
  @IsNotEmpty()
  field: string;

  @IsIn(['asc', 'desc'])
  order: 'asc' | 'desc';
}

export const PAGINATION_MAX_LIMIT = 1000;

export class PaginatedQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  // Upper bound stops `limit=1000000` scraping / DB exhaustion on public lists.
  // 1000 = largest lookup the admin requests (studies/services selectors).
  @Max(PAGINATION_MAX_LIMIT)
  limit?: number = 10;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => QuerySortDto)
  sort?: QuerySortDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => QueryFiltersDto)
  filters?: QueryFiltersDto | null;
}
