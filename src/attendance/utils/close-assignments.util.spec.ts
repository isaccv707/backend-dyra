import { Prisma } from '@prisma/client';
import { closeWorkAssignments } from './close-assignments.util';

describe('closeWorkAssignments', () => {
  // 20:00 of 2026-12-28 in Mexico City (already the 29th in UTC).
  const now = new Date('2026-12-29T02:00:00Z');
  const setup = (punchesToday: number) => {
    const tx = {
      $executeRaw: jest.fn(),
      attendanceRecord: { count: jest.fn().mockResolvedValue(punchesToday) },
      workAssignment: { deleteMany: jest.fn(), updateMany: jest.fn() },
    };
    return { tx, client: tx as unknown as Prisma.TransactionClient };
  };

  it.each([
    ['today when they punched today', 1, '2026-12-28'],
    ['yesterday when they did not', 0, '2026-12-27'],
  ])('ends the shift %s', async (_label, punches, day) => {
    const { tx, client } = setup(punches);
    await closeWorkAssignments(client, 'user-1', now);

    const lastDay = new Date(`${day}T00:00:00Z`);
    expect(tx.$executeRaw).toHaveBeenCalled();
    expect(tx.workAssignment.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', effectiveFrom: { gt: lastDay } },
    });
    expect(tx.workAssignment.updateMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: lastDay } }],
      },
      data: { effectiveTo: lastDay },
    });
  });
});
