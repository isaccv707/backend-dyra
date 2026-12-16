import { BadRequestException, Injectable } from '@nestjs/common';
import { DeviceStatus, Prisma } from '@prisma/client';
import { PrismaService } from 'prisma/prisma/prisma.service';
import { handleDatabaseErrors } from 'src/common/handle-db-errors';
import {
  assertBranchAccess,
  BranchScopedUser,
} from 'src/common/utils/branch-access.util';
import { VEHICLE_INCLUDE } from '../constants/vehicle-includes.const';
import { AssignVehicleDto } from '../dto/assign-vehicle.dto';
import { RetireVehicleDto } from '../dto/retire-vehicle.dto';
import { AuthUser } from '../types/vehicle.types';
import { VehicleSafeguardService } from './vehicle-safeguard.service';
import { VehicleValidationService } from './vehicle-validation.service';

/** Who holds a vehicle: assign, release and retire. */
@Injectable()
export class VehicleAssignmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly validation: VehicleValidationService,
    private readonly safeguards: VehicleSafeguardService,
  ) {}

  async assign(vehicleId: string, dto: AssignVehicleDto, user: AuthUser) {
    const vehicle = await this.validation.getVehicleOrThrow(vehicleId);
    assertBranchAccess(user, vehicle.currentBranchId);

    if (dto.userId && dto.locationId) {
      throw new BadRequestException(
        'Un vehículo no puede asignarse simultáneamente a un usuario y a una ubicación',
      );
    }
    if (!dto.userId && !dto.locationId) {
      throw new BadRequestException(
        'Debe indicar userId o locationId; use el endpoint de unassign para liberar el vehículo',
      );
    }
    if (vehicle.status !== DeviceStatus.AVAILABLE) {
      throw new BadRequestException(
        `No se puede asignar un vehículo en estado ${vehicle.status}`,
      );
    }

    if (dto.userId) {
      await this.validation.assertUserInBranch(
        dto.userId,
        vehicle.currentBranchId,
      );
    } else if (dto.locationId) {
      await this.validation.assertLocationInBranch(
        dto.locationId,
        vehicle.currentBranchId,
      );
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        if (dto.userId) {
          await this.validation.assertUserHasNoActiveVehicle(
            tx,
            dto.userId,
            vehicleId,
          );
        }

        const updated = await tx.vehicleItem.update({
          where: { id: vehicleId },
          data: {
            userId: dto.userId ?? null,
            locationId: dto.locationId ?? null,
            status: DeviceStatus.ASSIGNED,
          },
          include: VEHICLE_INCLUDE,
        });

        await tx.vehicleMovementHistory.create({
          data: {
            vehicleId,
            type: 'ASSIGNMENT',
            details: dto.userId
              ? `Asignado al usuario ${updated.user!.name}`
              : `Asignado a la ubicación ${updated.location!.name}`,
          },
        });

        if (dto.userId) {
          await this.safeguards.triggerVehicleSafeguardForAssignment(
            tx,
            dto.userId,
            user.id,
            dto,
          );
        }

        return updated;
      });
    } catch (error) {
      handleDatabaseErrors(error, 'VehicleItem');
    }
  }

  async unassign(vehicleId: string, user: BranchScopedUser) {
    const vehicle = await this.validation.getVehicleOrThrow(vehicleId);
    assertBranchAccess(user, vehicle.currentBranchId);

    if (!vehicle.userId && !vehicle.locationId) {
      throw new BadRequestException('El vehículo ya está libre');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const updated = await tx.vehicleItem.update({
          where: { id: vehicleId },
          data: {
            userId: null,
            locationId: null,
            status: DeviceStatus.AVAILABLE,
          },
          include: VEHICLE_INCLUDE,
        });

        await tx.vehicleMovementHistory.create({
          data: {
            vehicleId,
            type: 'UNASSIGNMENT',
            details: 'Vehículo liberado',
          },
        });

        return updated;
      });
    } catch (error) {
      handleDatabaseErrors(error, 'VehicleItem');
    }
  }

  async retire(
    vehicleId: string,
    dto: RetireVehicleDto,
    user: BranchScopedUser,
  ) {
    const vehicle = await this.validation.getVehicleOrThrow(vehicleId);
    assertBranchAccess(user, vehicle.currentBranchId);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const updated = await tx.vehicleItem.update({
          where: { id: vehicleId },
          data: {
            userId: null,
            locationId: null,
            status: DeviceStatus.RETIRED_DISPOSED,
            ...(dto.notes && { notes: dto.notes }),
          },
          include: VEHICLE_INCLUDE,
        });

        await tx.vehicleMovementHistory.create({
          data: {
            vehicleId,
            type: 'DISPOSAL',
            details: dto.notes ?? `Baja del vehículo ${vehicle.internalCode}`,
          },
        });

        return updated;
      });
    } catch (error) {
      handleDatabaseErrors(error, 'VehicleItem');
    }
  }

  async releaseAllForUser(
    tx: Prisma.TransactionClient,
    userId: string,
    reason: string,
  ) {
    const vehicles = await tx.vehicleItem.findMany({ where: { userId } });

    for (const vehicle of vehicles) {
      await tx.vehicleItem.update({
        where: { id: vehicle.id },
        data: {
          userId: null,
          locationId: null,
          status: DeviceStatus.AVAILABLE,
        },
      });

      await tx.vehicleMovementHistory.create({
        data: { vehicleId: vehicle.id, type: 'UNASSIGNMENT', details: reason },
      });
    }
  }
}
