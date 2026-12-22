import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { StrongPassword } from '../../auth/dto/password-policy';
import { PlaceMemberDto } from '../../org-chart/dto/org-chart.dto';

export class CreateUserDto {
  @IsEmail()
  @IsNotEmpty()
  email!: string;

  @IsNotEmpty()
  @StrongPassword()
  password!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @IsUUID()
  @IsNotEmpty()
  roleId!: string;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  branchIds?: string[];

  /** Lugar en el organigrama (exige org-chart:update). Después se cambia en /org-chart/members. */
  @IsOptional()
  @ValidateNested()
  @Type(() => PlaceMemberDto)
  organization?: PlaceMemberDto;
}
