import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

/** Upper bounds keep a public, unauthenticated request cheap to process. */
export const QUOTATION_MAX_ITEMS = 100;
export const QUOTATION_MAX_QUANTITY = 100;
export const QUOTATION_MAX_PRICE = 1_000_000;

export class SelectedStudyDto {
  @IsOptional()
  @IsUUID()
  id?: string;
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name: string;
  /** Ignored for catalog studies (priced from the sheet); used for custom items. */
  @IsNumber()
  @Type(() => Number)
  @Min(0)
  @Max(QUOTATION_MAX_PRICE)
  price: number;
  @IsInt()
  @Type(() => Number)
  @IsPositive()
  @Max(QUOTATION_MAX_QUANTITY)
  quantity: number;
}

export class CreateQuotationDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  clientType: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  lastName: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  phoneNumber: string;

  @ValidateIf((o: CreateQuotationDto) => !!o.email)
  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(QUOTATION_MAX_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => SelectedStudyDto)
  studies: SelectedStudyDto[];

  @IsUUID()
  branchId: string;

  @IsUUID()
  priceSheetId: string;

  /** Honeypot: hidden in the public forms; bots fill it. Must stay empty. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  website?: string;
}
