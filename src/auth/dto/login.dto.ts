import {
  IsEmail,
  IsNotEmpty,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class LoginDto {
  @IsEmail()
  @IsNotEmpty()
  email!: string;

  @IsString()
  @IsNotEmpty()
  // Not the creation policy: existing accounts may still have 6-char passwords.
  @MinLength(6)
  @MaxLength(200)
  password!: string;
}
