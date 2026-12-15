import { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/**
 * Serializes every change of the hierarchy: two concurrent changes could each
 * be valid and form a cycle together.
 */
export async function lockOrgChart(tx: Tx) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('org-chart'))`;
}

/** Ids of the user's managers, all the way up (UNION stops on a cycle). */
export async function findAncestorIds(tx: Tx, userId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE up AS (
      SELECT manager_id AS id FROM "User" WHERE id = ${userId}
      UNION
      SELECT u.manager_id FROM "User" u JOIN up ON u.id = up.id
    )
    SELECT id FROM up WHERE id IS NOT NULL`;
  return rows.map((r) => r.id);
}

/** Ids of everybody below the user. */
export async function findDescendantIds(tx: Tx, userId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE down AS (
      SELECT id FROM "User" WHERE manager_id = ${userId}
      UNION
      SELECT u.id FROM "User" u JOIN down ON u.manager_id = down.id
    )
    SELECT id FROM down`;
  return rows.map((r) => r.id);
}

/** The team of somebody who leaves moves up to that person's own manager. */
export async function reassignReports(tx: Tx, userId: string) {
  await lockOrgChart(tx);
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: { managerId: true },
  });
  await tx.user.updateMany({
    where: { managerId: userId },
    data: { managerId: user?.managerId ?? null },
  });
}
