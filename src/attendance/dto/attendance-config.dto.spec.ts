import { ValidationPipe } from '@nestjs/common';
import { UpsertAttendancePolicyDto } from './attendance-config.dto';

describe('UpsertAttendancePolicyDto', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
  });

  const errorsOf = async (body: object) => {
    try {
      await pipe.transform(body, {
        type: 'body',
        metatype: UpsertAttendancePolicyDto,
      });
      return [];
    } catch (error) {
      return (
        error as { getResponse: () => { message: string[] } }
      ).getResponse().message;
    }
  };

  const base = {
    photoMode: 'OFF',
    noteMode: 'OPTIONAL',
    remoteRequiresBase: false,
  };

  it('accepts the policy with or without an overtime threshold', async () => {
    expect(await errorsOf(base)).toEqual([]);
    expect(await errorsOf({ ...base, overtimeThresholdMin: 0 })).toEqual([]);
    expect(await errorsOf({ ...base, overtimeThresholdMin: 120 })).toEqual([]);
  });

  it('rejects an out-of-range or non-integer threshold', async () => {
    for (const overtimeThresholdMin of [-1, 121, 15.5, '15']) {
      expect(
        (await errorsOf({ ...base, overtimeThresholdMin })).length,
      ).toBeGreaterThan(0);
    }
  });
});
