import { ForbiddenException } from '@nestjs/common';
import { PrismaService } from 'prisma/prisma/prisma.service';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';
import { AttendanceContextService } from './attendance-context.service';
import { AttendanceQueryService } from './attendance-query.service';

const A = 'branch-a';
const B = 'branch-b';
const DAY = '2026-12-10';
const actor = (...ids: string[]) =>
  ({ id: 'hr', branches: ids.map((id) => ({ id, name: id })) }) as RequestUser;
/** Local time of a December 2026 day in Mexico City (UTC-6). */
const at = (date: string, hour: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + (hour + 6) * 3_600_000);

interface Punch {
  id: string;
  userId: string;
  branchId: string;
  type: string;
  status: string;
  recordedAt: Date;
  user: { id: string; name: string };
}

describe('AttendanceQueryService.summary', () => {
  let punches: Punch[];
  let staff: { id: string; name: string }[];
  let holidays: { branchId: string; date: Date }[];
  let userFindMany: jest.Mock;
  let service: AttendanceQueryService;

  const punch = (branchId: string, type: string, recordedAt: Date) =>
    punches.push({
      id: `p${punches.length}`,
      userId: 'u1',
      branchId,
      type,
      status: 'VALID',
      recordedAt,
      user: { id: 'u1', name: 'Ana' },
    });

  beforeEach(() => {
    punches = [];
    staff = [{ id: 'u1', name: 'Ana' }];
    holidays = [];
    userFindMany = jest.fn(() => Promise.resolve(staff));

    const matches = (value: string, filter?: string | { in: string[] }) =>
      !filter ||
      (typeof filter === 'string'
        ? filter === value
        : filter.in.includes(value));
    type Where = Record<
      'branchId' | 'userId',
      string | { in: string[] } | undefined
    >;
    const prisma = {
      user: { findMany: userFindMany },
      attendanceRecord: {
        findMany: jest.fn(({ where }: { where: Where }) =>
          Promise.resolve(
            punches.filter(
              (p) =>
                matches(p.branchId, where.branchId) &&
                matches(p.userId, where.userId),
            ),
          ),
        ),
      },
      attendanceRequest: { findMany: jest.fn().mockResolvedValue([]) },
      holiday: {
        findMany: jest.fn(({ where }: { where: Where }) =>
          Promise.resolve(
            holidays.filter((h) => matches(h.branchId, where.branchId)),
          ),
        ),
      },
    };
    const context = {
      getPolicies: jest.fn().mockResolvedValue(new Map()),
      findAssignmentsInRange: jest.fn().mockResolvedValue([
        {
          userId: 'u1',
          workMode: 'ONSITE',
          remoteWeekdays: [],
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          effectiveTo: null,
          schedule: {
            id: 's1',
            name: 'Día',
            branchId: A,
            days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
              weekday,
              startMinute: 540,
              endMinute: 1080,
              lateToleranceMin: 10,
              breakMinutes: 60,
            })),
          },
        },
      ]),
    };
    service = new AttendanceQueryService(
      prisma as unknown as PrismaService,
      context as unknown as AttendanceContextService,
    );
  });

  const days = async (who: RequestUser, branchId?: string, from = DAY) =>
    (await service.summary({ from, to: DAY, branchId }, who)).days;

  it('does not report an absence for working in another branch', async () => {
    punch(A, 'CHECK_IN', at(DAY, 9));
    punch(A, 'CHECK_OUT', at(DAY, 18));
    for (const rows of [await days(actor(), B), await days(actor(B))]) {
      expect(rows).toMatchObject([{ status: 'ON_TIME', workedMinutes: 480 }]);
    }
  });

  it('pairs a session that ends in another branch', async () => {
    punch(A, 'CHECK_IN', at(DAY, 9));
    punch(B, 'CHECK_OUT', at(DAY, 18));
    for (const branchId of [A, B]) {
      expect(await days(actor(), branchId)).toMatchObject([
        { status: 'ON_TIME', incomplete: false, workedMinutes: 480 },
      ]);
    }
  });

  it("uses the holidays of the schedule's branch, not the filtered one", async () => {
    holidays = [{ branchId: A, date: new Date(`${DAY}T00:00:00Z`) }];
    expect(await days(actor(), B)).toEqual([]);
    holidays = [{ branchId: B, date: new Date(`${DAY}T00:00:00Z`) }];
    expect(await days(actor(), B)).toMatchObject([{ status: 'ABSENT' }]);
  });

  it('shows a visitor only on the days they punched in the branch', async () => {
    staff = [];
    punch(A, 'CHECK_IN', at('2026-12-09', 9));
    punch(A, 'CHECK_OUT', at('2026-12-09', 18));
    punch(B, 'CHECK_IN', at(DAY, 9));
    punch(B, 'CHECK_OUT', at(DAY, 18));
    const rows = await days(actor(B), undefined, '2026-12-08');
    expect(rows.map((d) => d.date)).toEqual([DAY]);
  });

  it('includes users deactivated since that had a shift in the range', async () => {
    await days(actor(B));
    const [{ where }] = userFindMany.mock.calls[0] as [
      { where: Record<string, unknown> },
    ];
    expect(where).toMatchObject({
      branches: { some: { id: { in: [B] } } },
      OR: [
        { isActive: true },
        { workAssignments: { some: { effectiveFrom: expect.any(Object) } } },
      ],
    });
  });

  it('rejects a branch outside the scope of the actor (403)', async () => {
    await expect(days(actor(B), A)).rejects.toBeInstanceOf(ForbiddenException);
    expect(userFindMany).not.toHaveBeenCalled();
  });
});
