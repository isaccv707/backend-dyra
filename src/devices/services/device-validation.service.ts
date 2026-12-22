import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DeviceStatus, DeviceType, Prisma } from '@prisma/client';
import { PrismaService } from 'prisma/prisma/prisma.service';
import { assertCanHoldEquipment } from 'src/users/utils/equipment-holder.util';

/** Lookups and rules shared by device writes and assignments. */
@Injectable()
export class DeviceValidationService {
  constructor(private readonly prisma: PrismaService) {}

  async assertNoDuplicateTypeForUser(
    tx: Prisma.TransactionClient,
    userId: string,
    catalogType: DeviceType,
    excludeDeviceId?: string,
  ) {
    const conflict = await tx.deviceItem.findFirst({
      where: {
        userId,
        status: DeviceStatus.ASSIGNED,
        catalog: { type: catalogType },
        ...(excludeDeviceId && { id: { not: excludeDeviceId } }),
      },
    });
    if (conflict) {
      throw new BadRequestException(
        `El usuario ya tiene un equipo de tipo ${catalogType} asignado (${conflict.internalCode}); libérelo antes de asignar otro`,
      );
    }
  }

  async assertNoDuplicateAccessoryTypeForMainDevice(
    tx: Prisma.TransactionClient,
    mainDeviceId: string,
    catalogType: DeviceType,
    excludeDeviceId?: string,
  ) {
    const conflict = await tx.deviceItem.findFirst({
      where: {
        mainDeviceId,
        catalog: { type: catalogType },
        ...(excludeDeviceId && { id: { not: excludeDeviceId } }),
      },
    });
    if (conflict) {
      throw new BadRequestException(
        `Esta computadora ya tiene un accesorio de tipo ${catalogType} enlazado (${conflict.internalCode}); libérelo antes de enlazar otro`,
      );
    }
  }

  async getDeviceOrThrow(id: string) {
    const device = await this.prisma.deviceItem.findUnique({
      where: { id },
      include: { catalog: true },
    });
    if (!device) {
      throw new NotFoundException(`DeviceItem with ID '${id}' not found`);
    }
    return device;
  }

  assertUserInBranch(userId: string, branchId: string) {
    return assertCanHoldEquipment(this.prisma, userId, branchId);
  }

  async assertLocationInBranch(locationId: string, branchId: string) {
    const location = await this.prisma.location.findUnique({
      where: { id: locationId },
    });
    if (!location) {
      throw new NotFoundException(`Location with ID '${locationId}' not found`);
    }
    if (location.branchId !== branchId) {
      throw new BadRequestException('La ubicación pertenece a otra sucursal');
    }
  }
}
