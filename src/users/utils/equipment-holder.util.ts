import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * Who holds a device, vehicle or safeguard. Always this select, never
 * `user: true`: the full row carries the password hash.
 */
export const HOLDER_REF = {
  select: {
    id: true,
    name: true,
    position: true,
    department: { select: { id: true, name: true } },
  },
} satisfies Prisma.UserDefaultArgs;

/** Active, with this home branch and a department (the safeguard's area). */
export async function assertCanHoldEquipment(
  db: Prisma.TransactionClient,
  userId: string,
  branchId: string,
) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { isActive: true, primaryBranchId: true, departmentId: true },
  });
  if (!user) throw new NotFoundException('Usuario no encontrado');
  if (!user.isActive) {
    throw new BadRequestException(
      'No se puede asignar a un usuario dado de baja',
    );
  }
  if (user.primaryBranchId !== branchId) {
    throw new BadRequestException(
      'La sucursal base del usuario es otra o no está definida; revísala en el organigrama',
    );
  }
  if (!user.departmentId) {
    throw new BadRequestException(
      'El usuario no tiene departamento; asígnalo en el organigrama',
    );
  }
}

/** The person's data printed on a safeguard, as of now. */
export async function getSafeguardHolder(
  tx: Prisma.TransactionClient,
  userId: string,
) {
  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      name: true,
      position: true,
      primaryBranchId: true,
      department: { select: { name: true } },
    },
  });
  if (!user.primaryBranchId || !user.department) {
    throw new BadRequestException(
      'Para generar el resguardo, el usuario necesita sucursal base y departamento; asígnalos en el organigrama',
    );
  }
  return {
    name: user.name,
    position: user.position,
    branchId: user.primaryBranchId,
    area: user.department.name,
  };
}

/** Ids of the given users with a device, a vehicle or a current safeguard. */
export async function findEquipmentHolders(
  db: Prisma.TransactionClient,
  userIds: string[],
) {
  const rows = await db.user.findMany({
    where: {
      id: { in: userIds },
      OR: [
        { devices: { some: {} } },
        { vehicles: { some: {} } },
        { safeguards: { some: { supersededAt: null } } },
        { vehicleSafeguards: { some: { supersededAt: null } } },
      ],
    },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}
