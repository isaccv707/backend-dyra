import { randomUUID } from 'crypto';
import { PrismaService } from 'prisma/prisma/prisma.service';

/** A user placed in a branch and a department: can hold equipment. */
export async function createStaff(
  prisma: PrismaService,
  data: {
    name: string;
    branchId: string;
    department: string;
    position?: string | null;
    isActive?: boolean;
  },
) {
  const { branchId, department, ...user } = data;
  const nameKey = department.toLowerCase();
  const { id: departmentId } = await prisma.department.upsert({
    where: { branchId_nameKey: { branchId, nameKey } },
    update: {},
    create: { branchId, name: department, nameKey },
  });
  return prisma.user.create({
    data: {
      ...user,
      email: `${randomUUID()}@example.com`,
      password: 'no-login',
      role: { connect: { name: 'Usuario' } },
      branches: { connect: { id: branchId } },
      primaryBranch: { connect: { id: branchId } },
      department: { connect: { id: departmentId } },
    },
  });
}

export async function deleteStaff(prisma: PrismaService, branchIds: string[]) {
  const where = { branchId: { in: branchIds } };
  await prisma.user.deleteMany({ where: { department: where } });
  await prisma.department.deleteMany({ where });
}
