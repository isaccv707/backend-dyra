import { IsString, MaxLength } from 'class-validator';
import { StrongPassword } from './password-policy';

export class ResetPasswordDto {
  @IsString()
  @MaxLength(2000)
  resetToken: string;

  @StrongPassword()
  newPassword: string;
}
