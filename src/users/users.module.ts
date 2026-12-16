import { Module } from '@nestjs/common';
import { DevicesModule } from 'src/devices/devices.module';
import { OrgChartModule } from 'src/org-chart/org-chart.module';
import { SafeguardsModule } from 'src/safeguards/safeguards.module';
import { VehicleSafeguardsModule } from 'src/vehicle-safeguards/vehicle-safeguards.module';
import { VehiclesModule } from 'src/vehicles/vehicles.module';
import { UserOffboardService } from './user-offboard.service';
import { UsersService } from './users.service';
import { UsersController } from './users.controller';

@Module({
  imports: [
    OrgChartModule,
    DevicesModule,
    VehiclesModule,
    SafeguardsModule,
    VehicleSafeguardsModule,
  ],
  controllers: [UsersController],
  providers: [UsersService, UserOffboardService],
  exports: [UsersService],
})
export class UsersModule {}
