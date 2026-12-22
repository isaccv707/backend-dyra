import { Injectable } from '@nestjs/common';
import { DeviceStatus, DeviceType, Prisma } from '@prisma/client';
import { getSafeguardSectionForType } from 'src/safeguards/constants/safeguardable-device-types.const';
import { SafeguardsService } from 'src/safeguards/safeguards.service';
import { SafeguardAssignmentFields } from '../types/device.types';

/** Regenerates a user's safeguard when their assigned devices change. */
@Injectable()
export class DeviceSafeguardService {
  constructor(private readonly safeguardsService: SafeguardsService) {}

  async triggerSafeguardForAssignment(
    tx: Prisma.TransactionClient,
    userId: string,
    catalogType: DeviceType,
    createdByUserId: string,
    fields: SafeguardAssignmentFields,
  ) {
    const sectionKey = getSafeguardSectionForType(catalogType);

    if (!sectionKey) {
      const hasComputer = await tx.deviceItem.findFirst({
        where: {
          userId,
          status: DeviceStatus.ASSIGNED,
          catalog: { type: DeviceType.COMPUTER },
        },
      });
      if (!hasComputer) return;

      await this.safeguardsService.createFromUserDevices(tx, userId, {
        createdByUserId,
      });
      return;
    }

    await this.safeguardsService.createFromUserDevices(tx, userId, {
      usageType: fields.usageType,
      startDate: fields.startDate ? new Date(fields.startDate) : undefined,
      endDate: fields.endDate ? new Date(fields.endDate) : undefined,
      createdByUserId,
      mobileAccessories: fields.mobileAccessories,
    });
  }
}
