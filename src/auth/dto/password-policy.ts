import { applyDecorators } from '@nestjs/common';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export const PASSWORD_MIN_LENGTH = 8;
/** bcrypt silently ignores bytes past 72. */
export const PASSWORD_MAX_LENGTH = 72;

/** Policy for every NEW password (create user, change, reset). */
export const StrongPassword = () =>
  applyDecorators(
    IsString(),
    MinLength(PASSWORD_MIN_LENGTH, {
      message: `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`,
    }),
    MaxLength(PASSWORD_MAX_LENGTH, {
      message: `La contraseña no puede exceder ${PASSWORD_MAX_LENGTH} caracteres`,
    }),
    Matches(/^(?=.*[A-Za-z])(?=.*\d).+$/, {
      message: 'La contraseña debe incluir al menos una letra y un número',
    }),
  );
