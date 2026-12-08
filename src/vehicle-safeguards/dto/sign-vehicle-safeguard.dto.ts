import { IsOptional, IsString, MaxLength } from 'class-validator';

export class SignVehicleSafeguardDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  signedDocumentPublicId?: string;
}
