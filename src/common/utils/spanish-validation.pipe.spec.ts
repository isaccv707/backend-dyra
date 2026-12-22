import { BadRequestException } from '@nestjs/common';
import { IsString, Max, MaxLength, Min } from 'class-validator';
import {
  SpanishValidationPipe,
  toSpanishValidationMessage,
} from './spanish-validation.pipe';

class Probe {
  @Min(-90)
  @Max(90)
  latitude!: number;

  @IsString()
  @MaxLength(5, { message: 'Máximo 5 caracteres' })
  name!: string;
}

describe('SpanishValidationPipe', () => {
  it('translates class-validator defaults and keeps custom messages', () => {
    expect(
      toSpanishValidationMessage('latitude must not be greater than 90'),
    ).toBe('latitude no puede ser mayor que 90');
    expect(toSpanishValidationMessage('each value in ids must be a UUID')).toBe(
      'Cada valor de ids debe ser un identificador válido',
    );
    expect(toSpanishValidationMessage('El motivo es obligatorio')).toBe(
      'El motivo es obligatorio',
    );
  });

  it('answers a bad body with Spanish messages', async () => {
    const pipe = new SpanishValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    const error = await pipe
      .transform(
        { latitude: 120, name: 'demasiado', extra: 1 },
        { type: 'body', metatype: Probe },
      )
      .catch((e: BadRequestException) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      message: expect.arrayContaining([
        'El campo extra no está permitido',
        'latitude no puede ser mayor que 90',
        'Máximo 5 caracteres',
      ]) as unknown,
    });
  });
});
