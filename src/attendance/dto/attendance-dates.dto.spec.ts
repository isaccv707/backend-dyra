import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import * as config from './attendance-config.dto';
import * as request from './attendance-request.dto';
import * as schedule from './attendance-schedule.dto';
import * as find from './find-attendance.dto';
import * as manual from './manual-attendance.dto';
import * as punch from './punch-attendance.dto';

type Dto = new () => object;
const DATE_FIELDS = [
  'from',
  'to',
  'date',
  'effectiveFrom',
  'dateFrom',
  'dateTo',
];
const INSTANT_FIELDS = [
  'recordedAt',
  'clientTimestamp',
  'requestedAt',
  'requestedEndAt',
];

/** Rules that reject `value` in `field`, for every DTO that has the field. */
const rejections = (field: string, value: string, rule: string) =>
  [config, request, schedule, find, manual, punch]
    .flatMap((file) => Object.values(file) as unknown[])
    .filter((dto): dto is Dto => typeof dto === 'function')
    .filter((dto) =>
      validateSync(plainToInstance(dto, { [field]: value })).some(
        (e) => e.property === field && !!e.constraints?.[rule],
      ),
    )
    .map((dto) => dto.name);

describe('attendance DTO dates', () => {
  it('rejects impossible days and instants wherever they are received', () => {
    const covered = [
      ...DATE_FIELDS.flatMap((f) => rejections(f, '2027-02-31', 'isRealDate')),
      ...INSTANT_FIELDS.flatMap((f) =>
        rejections(f, '2026-02-30T10:00:00Z', 'isInstant'),
      ),
    ];
    expect([...new Set(covered)].sort()).toEqual([
      'AdjustAttendanceDto',
      'AttendanceRangeDto',
      'AttendanceSummaryQueryDto',
      'BulkWorkAssignmentDto',
      'CreateAttendanceRequestDto',
      'CreateHolidayDto',
      'CreateManualAttendanceDto',
      'FindAttendanceDto',
      'PunchAttendanceDto',
      'WorkAssignmentInputDto',
    ]);
  });
});
