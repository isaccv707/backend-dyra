import * as XLSX from 'xlsx';
import {
  sheetWithFormats,
  toExcelDate,
  toExcelDateTime,
  toExcelDuration,
} from './attendance-export.service';

describe('attendance export cells', () => {
  it('keeps the local wall-clock time (America/Mexico_City, UTC-6)', () => {
    // 2026-12-21 15:00Z = 09:00 local.
    const serial = toExcelDateTime(new Date('2026-12-21T15:00:00Z'));
    expect(serial).toBeCloseTo(toExcelDate('2026-12-21') + 9 / 24, 6);
  });

  it('maps dates to Excel serials', () => {
    expect(toExcelDate('1900-03-01')).toBe(61);
    expect(toExcelDate('2026-12-21')).toBe(46377);
  });

  it('writes durations as summable fractions of a day', () => {
    expect(toExcelDuration(90)).toBeCloseTo(0.0625, 10);
  });

  it('formats only numeric cells of the given headers', () => {
    const sheet = sheetWithFormats(
      [
        { Usuario: 'Ana', Horas: toExcelDuration(480) },
        { Usuario: 'Luis', Horas: '' },
      ],
      { Horas: '[h]:mm' },
    );
    expect(sheet.B2).toMatchObject({ t: 'n', v: 1 / 3, z: '[h]:mm' });
    expect((sheet.B3 as XLSX.CellObject).z).toBeUndefined();
    expect((sheet.A2 as XLSX.CellObject).z).toBeUndefined();
  });
});
