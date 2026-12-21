import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from 'prisma/prisma/prisma.service';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';
import { AttendanceSchedulesService } from './attendance-schedules.service';

const BRANCH_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_BRANCH_ID = '33333333-3333-4333-8333-333333333333';
const ID = '55555555-5555-4555-8555-555555555555';

const actor = {
  id: 'sup-1',
  name: 'Supervisor',
  branches: [{ id: BRANCH_ID, name: 'Centro' }],
} as RequestUser;

const day = (weekday: number, extra: Record<string, number> = {}) => ({
  weekday,
  startMinute: 540,
  endMinute: 1080,
  lateToleranceMin: 10,
  breakMinutes: 60,
  ...extra,
});

describe('AttendanceSchedulesService', () => {
  let service: AttendanceSchedulesService;
  let prisma: {
    $transaction: jest.Mock;
    branch: { findUnique: jest.Mock; count: jest.Mock };
    workSchedule: {
      findMany: jest.Mock;
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    workScheduleDay: { deleteMany: jest.Mock };
    holiday: {
      findMany: jest.Mock;
      findUnique: jest.Mock;
      create: jest.Mock;
      createMany: jest.Mock;
      delete: jest.Mock;
    };
  };

  beforeEach(async () => {
    const echo = ({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({
        id: ID,
        ...data,
        days: [],
        _count: { assignments: 0 },
      });
    prisma = {
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
      branch: {
        findUnique: jest.fn().mockResolvedValue({ isActive: true }),
        count: jest.fn().mockResolvedValue(1),
      },
      workSchedule: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue({ branchId: BRANCH_ID }),
        create: jest.fn(echo),
        update: jest.fn(echo),
      },
      workScheduleDay: { deleteMany: jest.fn() },
      holiday: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue({ branchId: BRANCH_ID }),
        create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ id: ID, ...data }),
        ),
        createMany: jest.fn().mockResolvedValue({ count: 5 }),
        delete: jest.fn(),
      },
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        AttendanceSchedulesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = moduleRef.get(AttendanceSchedulesService);
  });

  it('creates a schedule with its days', async () => {
    const result = await service.createSchedule(
      { name: ' Matutino ', branchId: BRANCH_ID, days: [day(2), day(1)] },
      actor,
    );
    expect(prisma.workSchedule.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: 'Matutino',
          createdById: actor.id,
          days: { create: [day(1), day(2)] },
        }),
      }),
    );
    expect(result).toMatchObject({ assignedUsers: 0 });
  });

  it('accepts a night shift crossing midnight', async () => {
    await expect(
      service.createSchedule(
        {
          name: 'Nocturno',
          branchId: BRANCH_ID,
          days: [day(1, { startMinute: 1320, endMinute: 360 })],
        },
        actor,
      ),
    ).resolves.toBeDefined();
  });

  it.each([
    ['repeated weekdays', [day(1), day(1)]],
    ['equal start and end', [day(1, { endMinute: 540 })]],
    ['a pause longer than the shift', [day(1, { breakMinutes: 540 })]],
    [
      'a shift longer than a work session',
      [day(1, { startMinute: 0, endMinute: 1439 })],
    ],
  ])('rejects %s (400)', async (_label, days) => {
    await expect(
      service.createSchedule({ name: 'X', branchId: BRANCH_ID, days }, actor),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.workSchedule.create).not.toHaveBeenCalled();
  });

  it('forbids schedules of foreign branches (403)', async () => {
    await expect(
      service.createSchedule(
        { name: 'X', branchId: OTHER_BRANCH_ID, days: [] },
        actor,
      ),
    ).rejects.toThrow(ForbiddenException);
    prisma.workSchedule.findUnique.mockResolvedValue({
      branchId: OTHER_BRANCH_ID,
    });
    await expect(
      service.updateSchedule(ID, { isActive: false }, actor),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.workSchedule.update).not.toHaveBeenCalled();
  });

  it('replaces the days on update', async () => {
    await service.updateSchedule(ID, { days: [day(3)] }, actor);
    expect(prisma.workScheduleDay.deleteMany).toHaveBeenCalledWith({
      where: { scheduleId: ID },
    });
  });

  it('returns 404 for an unknown schedule', async () => {
    prisma.workSchedule.findUnique.mockResolvedValue(null);
    await expect(
      service.updateSchedule(ID, { name: 'X' }, actor),
    ).rejects.toThrow(NotFoundException);
  });

  it('creates holidays as date-only', async () => {
    const result = await service.createHoliday(
      { branchId: BRANCH_ID, date: '2026-12-25', name: 'Navidad' },
      actor,
    );
    expect(result).toMatchObject({ date: '2026-12-25', name: 'Navidad' });
  });

  it('rejects impossible dates (400)', async () => {
    await expect(
      service.createHoliday(
        { branchId: BRANCH_ID, date: '2026-02-30', name: 'X' },
        actor,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('forbids deleting holidays of foreign branches (403)', async () => {
    prisma.holiday.findUnique.mockResolvedValue({ branchId: OTHER_BRANCH_ID });
    await expect(service.deleteHoliday(ID, actor)).rejects.toThrow(
      ForbiddenException,
    );
    expect(prisma.holiday.delete).not.toHaveBeenCalled();
  });

  describe('applyOfficialHolidays', () => {
    it('adds the LFT days of the year, keeping the dates a branch has', async () => {
      const result = await service.applyOfficialHolidays(
        { year: 2027, branchIds: [BRANCH_ID] },
        actor,
      );
      const { data, skipDuplicates } = prisma.holiday.createMany.mock
        .calls[0][0] as {
        data: { date: Date; name: string; branchId: string }[];
        skipDuplicates: boolean;
      };
      expect(skipDuplicates).toBe(true);
      expect(data.map((d) => d.date.toISOString().slice(0, 10))).toEqual([
        '2027-01-01',
        '2027-02-01',
        '2027-03-15',
        '2027-05-01',
        '2027-09-16',
        '2027-11-15',
        '2027-12-25',
      ]);
      expect(result).toEqual({ created: 5, skipped: 2 });
    });

    it('refuses a branch the actor does not belong to (403)', async () => {
      await expect(
        service.applyOfficialHolidays(
          { year: 2027, branchIds: [BRANCH_ID, OTHER_BRANCH_ID] },
          actor,
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.holiday.createMany).not.toHaveBeenCalled();
    });

    it('refuses an inactive branch (404)', async () => {
      prisma.branch.count.mockResolvedValue(0);
      await expect(
        service.applyOfficialHolidays(
          { year: 2027, branchIds: [BRANCH_ID] },
          actor,
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
