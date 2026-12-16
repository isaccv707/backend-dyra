import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'prisma/prisma/prisma.service';
import { normalizeKey } from 'src/authors/utils/normalize-name';
import { handleDatabaseErrors } from 'src/common/handle-db-errors';
import {
  assertBranchAccess,
  BranchScopedUser,
  userBranchFilter,
} from 'src/common/utils/branch-access.util';
import { lockOrgChart } from 'src/org-chart/utils/org-hierarchy.util';
import {
  CreateDepartmentDto,
  FindDepartmentsDto,
  UpdateDepartmentDto,
} from './dto/department.dto';

const DEPARTMENT_SELECT = {
  id: true,
  name: true,
  isActive: true,
  branchId: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { members: { where: { isActive: true } } } },
} satisfies Prisma.DepartmentSelect;

type DepartmentRow = Prisma.DepartmentGetPayload<{
  select: typeof DEPARTMENT_SELECT;
}>;

const toResponse = ({ _count, ...department }: DepartmentRow) => ({
  ...department,
  membersCount: _count.members,
});

const DB_MESSAGES = {
  conflict: () => 'Ya existe un departamento con ese nombre en la sucursal',
  foreignKey: 'La sucursal no existe',
};

@Injectable()
export class DepartmentsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(dto: FindDepartmentsDto, user: BranchScopedUser) {
    const rows = await this.prisma.department.findMany({
      where: {
        ...userBranchFilter(user, dto.branchId),
        ...(!dto.includeInactive && { isActive: true }),
      },
      select: DEPARTMENT_SELECT,
      orderBy: { name: 'asc' },
    });
    return rows.map(toResponse);
  }

  async create(dto: CreateDepartmentDto, user: BranchScopedUser) {
    assertBranchAccess(user, dto.branchId);
    try {
      const created = await this.prisma.department.create({
        data: {
          name: dto.name,
          nameKey: normalizeKey(dto.name),
          branchId: dto.branchId,
        },
        select: DEPARTMENT_SELECT,
      });
      return toResponse(created);
    } catch (error) {
      handleDatabaseErrors(error, 'Department', DB_MESSAGES);
    }
  }

  async update(id: string, dto: UpdateDepartmentDto, user: BranchScopedUser) {
    const department = await this.prisma.department.findUnique({
      where: { id },
      select: { branchId: true },
    });
    if (!department) throw new NotFoundException('Departamento no encontrado');
    assertBranchAccess(user, department.branchId);

    try {
      return await this.prisma.$transaction(async (tx) => {
        if (dto.isActive === false) {
          // Same lock as placements: nobody joins while it is deactivated.
          await lockOrgChart(tx);
          const members = await tx.user.count({
            where: { departmentId: id, isActive: true },
          });
          if (members > 0) {
            throw new ConflictException(
              'El departamento tiene personas asignadas; muévelas antes de desactivarlo',
            );
          }
        }
        const updated = await tx.department.update({
          where: { id },
          data: {
            ...(dto.name && {
              name: dto.name,
              nameKey: normalizeKey(dto.name),
            }),
            ...(typeof dto.isActive === 'boolean' && {
              isActive: dto.isActive,
            }),
          },
          select: DEPARTMENT_SELECT,
        });
        return toResponse(updated);
      });
    } catch (error) {
      handleDatabaseErrors(error, 'Department', DB_MESSAGES);
    }
  }
}
