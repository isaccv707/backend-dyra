import { ValidationError, ValidationPipe } from '@nestjs/common';

/**
 * class-validator's default messages are English ("latitude must not be
 * greater than 90"). Error messages go to the UI in Spanish, so the defaults
 * are translated here; messages a DTO writes itself (already Spanish) don't
 * match any pattern and pass through untouched.
 */
const RULES: [RegExp, string][] = [
  [/^property (\S+) should not exist$/, 'El campo $1 no está permitido'],
  [/^(\S+) should not be empty$/, '$1 es obligatorio'],
  [/^(\S+) should not be null or undefined$/, '$1 es obligatorio'],
  [/^(\S+) must be a string$/, '$1 debe ser texto'],
  [
    /^(\S+) must be a number conforming to the specified constraints$/,
    '$1 debe ser un número',
  ],
  [/^(\S+) must be an integer number$/, '$1 debe ser un número entero'],
  [/^(\S+) must be a positive number$/, '$1 debe ser un número positivo'],
  [/^(\S+) must be a boolean value$/, '$1 debe ser verdadero o falso'],
  [/^(\S+) must be a UUID$/, '$1 debe ser un identificador válido'],
  [
    /^(\S+) must be a valid ISO 8601 date string$/,
    '$1 debe ser una fecha válida',
  ],
  [/^(\S+) must be a Date instance$/, '$1 debe ser una fecha válida'],
  [/^(\S+) must be an email$/, '$1 debe ser un correo válido'],
  [/^(\S+) must be a URL address$/, '$1 debe ser una URL válida'],
  [/^(\S+) must be an array$/, '$1 debe ser una lista'],
  [/^(\S+) must be an object$/, '$1 debe ser un objeto'],
  [
    /^(\S+) must be one of the following values: (.+)$/,
    '$1 debe ser uno de: $2',
  ],
  [/^(\S+) must be a valid enum value$/, '$1 no tiene un valor válido'],
  [/^(\S+) must not be greater than (\S+)$/, '$1 no puede ser mayor que $2'],
  [/^(\S+) must not be less than (\S+)$/, '$1 no puede ser menor que $2'],
  [
    /^(\S+) must be shorter than or equal to (\d+) characters$/,
    '$1 admite máximo $2 caracteres',
  ],
  [
    /^(\S+) must be longer than or equal to (\d+) characters$/,
    '$1 requiere mínimo $2 caracteres',
  ],
  [
    /^(\S+) must contain no more than (\d+) elements$/,
    '$1 admite máximo $2 elementos',
  ],
  [
    /^(\S+) must contain at least (\d+) elements$/,
    '$1 requiere mínimo $2 elementos',
  ],
  [
    /^(\S+) must match (.+) regular expression$/,
    '$1 no tiene un formato válido',
  ],
  [/^(\S+) must be a hexadecimal color$/, '$1 debe ser un color hexadecimal'],
  [
    /^(\S+) must be a latitude string or number$/,
    '$1 debe ser una latitud válida',
  ],
  [
    /^(\S+) must be a longitude string or number$/,
    '$1 debe ser una longitud válida',
  ],
];

const EACH = /^each value in (.+)$/;

export function toSpanishValidationMessage(message: string): string {
  const each = EACH.exec(message);
  if (each) {
    const inner = toSpanishValidationMessage(each[1]);
    return inner === each[1] ? message : `Cada valor de ${inner}`;
  }
  for (const [pattern, replacement] of RULES) {
    if (pattern.test(message)) return message.replace(pattern, replacement);
  }
  return message;
}

export class SpanishValidationPipe extends ValidationPipe {
  protected flattenValidationErrors(errors: ValidationError[]): string[] {
    return super
      .flattenValidationErrors(errors)
      .map(toSpanishValidationMessage);
  }
}
