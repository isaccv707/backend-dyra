import { validateSync } from 'class-validator';
import { IsInstant, IsRealDate } from './date.validators';

class Sample {
  @IsRealDate()
  date: unknown = '2026-12-28';
  @IsInstant()
  at: unknown = '2026-12-28T09:00:00.000Z';
}
const failing = (overrides: Partial<Sample>) =>
  validateSync(Object.assign(new Sample(), overrides)).map((e) => e.property);

describe('date validators', () => {
  it.each([
    { date: '2028-02-29' },
    { at: '2026-12-28T09:00-06:00' },
    { at: '2026-12-28T09:00:00Z' },
  ])('accepts %j', (value) => expect(failing(value)).toEqual([]));

  it.each(['2026-02-31', '2027-02-29', '2026-13-45', '2099-99-99'])(
    'rejects the date %s',
    (date) => expect(failing({ date })).toEqual(['date']),
  );

  it.each([
    '2026-02-30T10:00:00Z',
    '2026-12-28T25:00:00Z',
    '2026-12-28T09:00:00',
    '2026-12-28',
    '2026-W10-1',
    '2026-300',
    1_700_000_000_000,
    undefined,
  ])('rejects the instant %s', (at) => expect(failing({ at })).toEqual(['at']));
});
