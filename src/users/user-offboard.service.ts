import { Injectable } from '@nestjs/common';
import { PrismaService } from 'prisma/prisma/prisma.service';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';
import { handleDatabaseErrors } from 'src/common/handle-db-errors';
import { DevicesService } from 'src/devices/devices.service';
import { SafeguardsService } from 'src/safeguards/safeguards.service';
import { VehicleSafeguardsService } from 'src/vehicle-safeguards/vehicle-safeguards.service';
import { VehiclesService } from 'src/vehicles/vehicles.service';
import { UsersService } from './users.service';

/** Somebody leaves the company: frees what they hold and closes the account. */
@Injectable()
export class UserOffboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly devices: DevicesService,
    private readonly vehicles: VehiclesService,
    private readonly safeguards: SafeguardsService,
    private readonly vehicleSafeguards: VehicleSafeguardsService,
  ) {}

  async offboard(id: string, actor: RequestUser) {
    const user = await this.users.assertCanOffboard(id, actor);
    const reason = `Baja de usuario: ${user.name}`;

    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.devices.releaseAllForUser(tx, id, reason);
        await this.safeguards.closeCurrentForUser(tx, id);
        await this.vehicles.releaseAllForUser(tx, id, reason);
        await this.vehicleSafeguards.closeCurrentForUser(tx, id);
        return this.users.deactivate(tx, id, {
          isActive: false,
          tokenVersion: { increment: 1 },
        });
      });
    } catch (error) {
      handleDatabaseErrors(error, 'User');
    }
  }
}
