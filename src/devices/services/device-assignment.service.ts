import { BadRequestException, Injectable } from '@nestjs/common';
import { DeviceStatus, Prisma } from '@prisma/client';
import { PrismaService } from 'prisma/prisma/prisma.service';
import { handleDatabaseErrors } from 'src/common/handle-db-errors';
import {
  assertBranchAccess,
  BranchScopedUser,
} from 'src/common/utils/branch-access.util';
import { ACCESSORY_DEVICE_TYPES } from 'src/safeguards/constants/safeguardable-device-types.const';
import { DEVICE_INCLUDE } from '../constants/device-includes.const';
import { AssignDeviceDto } from '../dto/assign-device.dto';
import { RetireDeviceDto } from '../dto/retire-device.dto';
import { AuthUser } from '../types/device.types';
import { DeviceSafeguardService } from './device-safeguard.service';
import { DeviceValidationService } from './device-validation.service';

/** Who holds a device: assign, release, unlink accessories and retire. */
@Injectable()
export class DeviceAssignmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly validation: DeviceValidationService,
    private readonly safeguards: DeviceSafeguardService,
  ) {}

  async assign(deviceId: string, dto: AssignDeviceDto, user: AuthUser) {
    const device = await this.validation.getDeviceOrThrow(deviceId);
    assertBranchAccess(user, device.currentBranchId);

    if (ACCESSORY_DEVICE_TYPES.includes(device.catalog.type)) {
      throw new BadRequestException(
        'Los accesorios (MONITOR/KEYBOARD/MOUSE) no se asignan directamente; enlácelos a una computadora con mainDeviceId (POST /devices o PATCH /devices/:id)',
      );
    }

    if (dto.userId && dto.locationId) {
      throw new BadRequestException(
        'Un equipo no puede asignarse simultáneamente a un usuario y a una ubicación',
      );
    }
    if (!dto.userId && !dto.locationId) {
      throw new BadRequestException(
        'Debe indicar userId o locationId; use el endpoint de unassign para liberar el equipo',
      );
    }
    if (device.status !== DeviceStatus.AVAILABLE) {
      throw new BadRequestException(
        `No se puede asignar un equipo en estado ${device.status}`,
      );
    }

    if (dto.userId) {
      await this.validation.assertUserInBranch(
        dto.userId,
        device.currentBranchId,
      );
    } else if (dto.locationId) {
      await this.validation.assertLocationInBranch(
        dto.locationId,
        device.currentBranchId,
      );
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        if (dto.userId) {
          await this.validation.assertNoDuplicateTypeForUser(
            tx,
            dto.userId,
            device.catalog.type,
            deviceId,
          );
        }

        const updated = await tx.deviceItem.update({
          where: { id: deviceId },
          data: {
            userId: dto.userId ?? null,
            locationId: dto.locationId ?? null,
            status: DeviceStatus.ASSIGNED,
          },
          include: DEVICE_INCLUDE,
        });

        await this.cascadeToAccessories(tx, deviceId, {
          userId: updated.userId,
          locationId: updated.locationId,
          status: DeviceStatus.ASSIGNED,
        });

        await tx.deviceMovementHistory.create({
          data: {
            deviceId,
            type: 'ASSIGNMENT',
            details: dto.userId
              ? `Asignado al usuario ${updated.user!.name}`
              : `Asignado a la ubicación ${updated.location!.name}`,
          },
        });

        if (dto.userId) {
          await this.safeguards.triggerSafeguardForAssignment(
            tx,
            dto.userId,
            device.catalog.type,
            user.id,
            dto,
          );
        }

        return updated;
      });
    } catch (error) {
      handleDatabaseErrors(error, 'DeviceItem');
    }
  }

  async unassign(deviceId: string, user: BranchScopedUser) {
    const device = await this.validation.getDeviceOrThrow(deviceId);
    assertBranchAccess(user, device.currentBranchId);

    if (!device.userId && !device.locationId) {
      throw new BadRequestException('El equipo ya está libre');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const updated = await tx.deviceItem.update({
          where: { id: deviceId },
          data: {
            userId: null,
            locationId: null,
            status: DeviceStatus.AVAILABLE,
          },
          include: DEVICE_INCLUDE,
        });

        await this.cascadeToAccessories(tx, deviceId, {
          userId: null,
          locationId: null,
          status: DeviceStatus.AVAILABLE,
        });

        await tx.deviceMovementHistory.create({
          data: { deviceId, type: 'UNASSIGNMENT', details: 'Equipo liberado' },
        });

        return updated;
      });
    } catch (error) {
      handleDatabaseErrors(error, 'DeviceItem');
    }
  }

  async unlink(deviceId: string, user: AuthUser) {
    const device = await this.validation.getDeviceOrThrow(deviceId);
    assertBranchAccess(user, device.currentBranchId);

    if (!ACCESSORY_DEVICE_TYPES.includes(device.catalog.type)) {
      throw new BadRequestException(
        'Solo los accesorios (MONITOR/KEYBOARD/MOUSE) se pueden desenlazar',
      );
    }
    if (!device.mainDeviceId) {
      throw new BadRequestException(
        'Este accesorio no está enlazado a ninguna computadora',
      );
    }

    const userId = device.userId;

    try {
      return await this.prisma.$transaction(async (tx) => {
        const updated = await tx.deviceItem.update({
          where: { id: deviceId },
          data: {
            mainDeviceId: null,
            userId: null,
            locationId: null,
            status: DeviceStatus.AVAILABLE,
          },
          include: DEVICE_INCLUDE,
        });

        await tx.deviceMovementHistory.create({
          data: {
            deviceId,
            type: 'UNLINK',
            details: 'Accesorio desenlazado de su computadora principal',
          },
        });

        if (userId) {
          await this.safeguards.triggerSafeguardForAssignment(
            tx,
            userId,
            device.catalog.type,
            user.id,
            {},
          );
        }

        return updated;
      });
    } catch (error) {
      handleDatabaseErrors(error, 'DeviceItem');
    }
  }

  async retire(deviceId: string, dto: RetireDeviceDto, user: BranchScopedUser) {
    const device = await this.validation.getDeviceOrThrow(deviceId);
    assertBranchAccess(user, device.currentBranchId);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const updated = await tx.deviceItem.update({
          where: { id: deviceId },
          data: {
            userId: null,
            locationId: null,
            status: DeviceStatus.RETIRED_DISPOSED,
            ...(dto.notes && { notes: dto.notes }),
          },
          include: DEVICE_INCLUDE,
        });

        await this.cascadeToAccessories(tx, deviceId, {
          mainDeviceId: null,
          userId: null,
          locationId: null,
          status: DeviceStatus.AVAILABLE,
        });

        await tx.deviceMovementHistory.create({
          data: {
            deviceId,
            type: 'DISPOSAL',
            details: dto.notes ?? `Baja del equipo ${device.internalCode}`,
          },
        });

        return updated;
      });
    } catch (error) {
      handleDatabaseErrors(error, 'DeviceItem');
    }
  }

  async releaseAllForUser(
    tx: Prisma.TransactionClient,
    userId: string,
    reason: string,
  ) {
    const mainDevices = await tx.deviceItem.findMany({
      where: { userId, mainDeviceId: null },
    });

    for (const device of mainDevices) {
      await tx.deviceItem.update({
        where: { id: device.id },
        data: {
          userId: null,
          locationId: null,
          status: DeviceStatus.AVAILABLE,
        },
      });

      await this.cascadeToAccessories(tx, device.id, {
        userId: null,
        locationId: null,
        status: DeviceStatus.AVAILABLE,
      });

      await tx.deviceMovementHistory.create({
        data: { deviceId: device.id, type: 'UNASSIGNMENT', details: reason },
      });
    }
  }

  private async cascadeToAccessories(
    tx: Prisma.TransactionClient,
    mainDeviceId: string,
    data: Prisma.DeviceItemUncheckedUpdateManyInput,
  ) {
    await tx.deviceItem.updateMany({ where: { mainDeviceId }, data });
  }
}
