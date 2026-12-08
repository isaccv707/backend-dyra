import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateReviewDto {
  @IsString()
  @MinLength(3)
  @MaxLength(50)
  fullName: string;

  @IsUUID()
  @IsNotEmpty()
  branchId: string;

  @IsInt()
  @Min(1)
  @Max(5)
  rating: number;

  @IsString()
  @IsOptional()
  @MaxLength(300)
  comment?: string;

  /** Rendered on the public site once approved: https only. */
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @IsOptional()
  @MaxLength(500)
  avatarUrl?: string;

  /** Honeypot: hidden in the public form; bots fill it. Must stay empty. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  website?: string;
}
