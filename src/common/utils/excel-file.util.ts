import type { Express } from 'express';
import { BadRequestException } from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';

const EXCEL_MIME_TYPES = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
];

export const EXCEL_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Pass to every `FileInterceptor` that receives a spreadsheet: files are kept
 * in memory, so an unbounded upload could exhaust the process. Multer answers
 * 413 past the limit.
 */
export const EXCEL_UPLOAD_OPTIONS: MulterOptions = {
  limits: { fileSize: EXCEL_MAX_BYTES, files: 1, fields: 20 },
};

/** .xlsx is a ZIP ("PK\x03\x04"); legacy .xls is an OLE2 compound file. */
const XLSX_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const XLS_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

const startsWith = (buf: Buffer | undefined, magic: Buffer) =>
  !!buf &&
  buf.length >= magic.length &&
  buf.subarray(0, magic.length).equals(magic);

export function assertExcelFile(
  file: Express.Multer.File | undefined,
): asserts file is Express.Multer.File {
  if (!file) throw new BadRequestException('El archivo es obligatorio');
  // The client-declared mimetype is only a hint: check the real file signature.
  if (
    !EXCEL_MIME_TYPES.includes(file.mimetype) ||
    !(startsWith(file.buffer, XLSX_MAGIC) || startsWith(file.buffer, XLS_MAGIC))
  ) {
    throw new BadRequestException(
      'Solo se permite archivo Excel (.xlsx o .xls)',
    );
  }
}
