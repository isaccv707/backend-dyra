import { ValidateBy, ValidationOptions } from 'class-validator';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

/** 2026-02-31 parses as March 3 (or not at all): compare it back. */
export function isRealDate(dateOnly: string): boolean {
  const date = new Date(`${dateOnly}T00:00:00.000Z`);
  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === dateOnly
  );
}

/**
 * The calendar day exists. Goes next to `@Matches(DATE_ONLY)`, which reports a
 * wrong format (left to it, so the client gets one message).
 */
export const IsRealDate = (options?: ValidationOptions) =>
  ValidateBy(
    {
      name: 'isRealDate',
      validator: {
        validate: (value: unknown) =>
          typeof value !== 'string' ||
          !DATE_ONLY.test(value) ||
          isRealDate(value),
        defaultMessage: () => 'La fecha no existe en el calendario',
      },
    },
    options,
  );

/**
 * ISO 8601 date, time and offset of an existing day. `@IsDateString()` alone
 * accepts week dates, Feb 30 and times without offset (read in the server's
 * zone). Keep both: the OpenAPI plugin reads that one.
 */
export const IsInstant = (options?: ValidationOptions) =>
  ValidateBy(
    {
      name: 'isInstant',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' &&
          INSTANT.test(value) &&
          isRealDate(value.slice(0, 10)) &&
          !Number.isNaN(Date.parse(value)),
        defaultMessage: () =>
          'La fecha y hora debe ser válida e incluir la zona horaria',
      },
    },
    options,
  );
