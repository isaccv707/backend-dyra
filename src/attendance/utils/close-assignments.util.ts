import { Prisma } from '@prisma/client';
import { startOfLocalDay } from 'src/tickets/constants/business-hours';
import { COUNTED_RECORD } from '../attendance.shared';
import { dateOnlyToDate } from './day-mode.util';
import { toLocalDate } from './work-sessions.util';

/**
 * Ends the user's shift when they leave: today if they punched today, else
 * yesterday, so reports keep the days they worked and add no absences after.
 * Assignments that hadn't started are dropped. A user reactivated later needs a
 * new assignment.
 */
export async function closeWorkAssignments(
  tx: Prisma.TransactionClient,
  userId: string,
  now = new Date(),
) {
  // Same lock as AttendanceConfigService.applyAssignment.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`work-assignment:${userId}`}))`;
  const today = toLocalDate(now);
  const punchedToday = await tx.attendanceRecord.count({
    where: {
      userId,
      ...COUNTED_RECORD,
      recordedAt: {
        gte: startOfLocalDay(today),
        lt: startOfLocalDay(today, 1),
      },
    },
  });
  const lastDay = dateOnlyToDate(
    punchedToday > 0 ? today : toLocalDate(startOfLocalDay(today, -1)),
  );

  await tx.workAssignment.deleteMany({
    where: { userId, effectiveFrom: { gt: lastDay } },
  });
  await tx.workAssignment.updateMany({
    where: {
      userId,
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: lastDay } }],
    },
    data: { effectiveTo: lastDay },
  });
}
