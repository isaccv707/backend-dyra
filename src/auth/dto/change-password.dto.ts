import { IsString, MaxLength } from 'class-validator';
import { StrongPassword } from './password-policy';

export class ChangePasswordDto {
  @IsString()
  @MaxLength(200)
  currentPassword: string;

  @StrongPassword()
  newPassword: string;
}
