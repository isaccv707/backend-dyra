import { IsOptional, IsString, MaxLength } from 'class-validator';

export class SignSafeguardDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  signedDocumentPublicId?: string;
}
