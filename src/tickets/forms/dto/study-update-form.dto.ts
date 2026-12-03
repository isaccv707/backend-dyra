import {
  ApiHideProperty,
  ApiPropertyOptional,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsObject,
  IsOptional,
  IsUUID,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  CreateStudyDto,
  StudyPriceDto,
} from 'src/studies/dto/create-study.dto';
import {
  MAX_PANEL_ITEMS,
  StudyFormPanelItemDto,
} from './study-create-form.dto';

const MAX_PRICE_CHANGES = 200;

const isProvided = (_dto: object, value: unknown) => value !== undefined;

/**
 * Same fields as UpdateStudyDto (built from CreateStudyDto so Swagger sees
 * them). Only the fields sent change. Prices change per price sheet
 * (`priceChanges` / `removedPriceSheetIds`); references and children are
 * replaced whole.
 */
export class StudyUpdateFormDto extends PartialType(
  OmitType(CreateStudyDto, [
    'code',
    'title',
    'abbreviation',
    'slug',
    'branchId',
    'isActive',
    'studyPrices',
    'sectionId',
    'sampleTypeId',
    'techniqueId',
  ] as const),
) {
  @IsUUID()
  studyId!: string;

  /**
   * Set by the server when the request is saved (whatever the client sends is
   * replaced): version of each list it replaces, checked again on approval.
   */
  @ApiHideProperty()
  @IsOptional()
  @IsObject()
  baseVersions?: Partial<
    Record<
      'studyPrices' | 'priceChanges' | 'referenceValues' | 'panelItems',
      string
    >
  >;

  /** Section and sample type can change but not be cleared. */
  @ValidateIf(isProvided)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sectionId?: number;

  @ValidateIf(isProvided)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sampleTypeId?: number;

  /** `null` quita la técnica. */
  @ApiPropertyOptional({ type: Number, nullable: true })
  @ValidateIf(
    (_dto: object, value: unknown) => value !== undefined && value !== null,
  )
  @Type(() => Number)
  @IsInt()
  @Min(1)
  techniqueId?: number | null;

  /**
   * Obsoleto (solo solicitudes guardadas antes de `priceChanges`): reemplaza
   * todos los precios; un tarifario que no venga pierde su precio.
   */
  @ApiPropertyOptional({ type: () => [StudyPriceDto], deprecated: true })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StudyPriceDto)
  studyPrices?: StudyPriceDto[];

  /** Solo los tarifarios cuyo precio se agrega o cambia; los demás no se tocan. */
  @ApiPropertyOptional({ type: () => [StudyPriceDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PRICE_CHANGES)
  @ArrayUnique((price: StudyPriceDto) => price.priceSheetId, {
    message: 'priceChanges no debe repetir tarifarios',
  })
  @ValidateNested({ each: true })
  @Type(() => StudyPriceDto)
  priceChanges?: StudyPriceDto[];

  /** Tarifarios de los que se quita el precio del estudio. */
  @ApiPropertyOptional({ type: [String], format: 'uuid' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PRICE_CHANGES)
  @ArrayUnique({ message: 'removedPriceSheetIds no debe repetir tarifarios' })
  @IsUUID('all', { each: true })
  removedPriceSheetIds?: string[];

  /** Reemplaza los hijos del perfil. */
  @ApiPropertyOptional({ type: () => [StudyFormPanelItemDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PANEL_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => StudyFormPanelItemDto)
  panelItems?: StudyFormPanelItemDto[];
}
