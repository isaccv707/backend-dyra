import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { redisConnectionFromUrl } from './common/utils/redis-connection.util';
import { PrismaModule } from 'prisma/prisma/prisma.module';
import { QuotationsModule } from './quotations/quotations.module';
import { StudiesModule } from './studies/studies.module';
import { StudyCatalogsModule } from './study-catalogs/study-catalogs.module';
import { StudyProvidersModule } from './study-providers/study-providers.module';
import { BannersModule } from './banners/banners.module';
import { AuthorsModule } from './authors/authors.module';
import { PostsModule } from './posts/posts.module';
import { ServicesModule } from './services/services.module';
import { BranchesModule } from './branches/branches.module';
import { StatesModule } from './states/states.module';
import { ReviewsModule } from './reviews/reviews.module';
import { ContactMessagesModule } from './contact-messages/contact-messages.module';
import { PriceSheetsModule } from './price-sheets/price-sheets.module';
import { CustomersModule } from './customers/customers.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { RolesPermissionsModule } from './roles-permissions/roles-permissions.module';
import { DepartmentsModule } from './departments/departments.module';
import { OrgChartModule } from './org-chart/org-chart.module';
import { EmployeesModule } from './employees/employees.module';
import { LocationsModule } from './locations/locations.module';
import { DevicesModule } from './devices/devices.module';
import { SafeguardsModule } from './safeguards/safeguards.module';
import { VehiclesModule } from './vehicles/vehicles.module';
import { VehicleSafeguardsModule } from './vehicle-safeguards/vehicle-safeguards.module';
import { TicketsModule } from './tickets/tickets.module';
import { AttendanceModule } from './attendance/attendance.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    // Background jobs (email queue). Redis is required.
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: redisConnectionFromUrl(
          config.getOrThrow<string>('REDIS_URL'),
        ),
      }),
    }),
    PrismaModule,
    QuotationsModule,
    StudiesModule,
    StudyCatalogsModule,
    StudyProvidersModule,
    BannersModule,
    AuthorsModule,
    PostsModule,
    ServicesModule,
    BranchesModule,
    StatesModule,
    ReviewsModule,
    ContactMessagesModule,
    PriceSheetsModule,
    CustomersModule,
    AuthModule,
    UsersModule,
    RolesPermissionsModule,
    DepartmentsModule,
    OrgChartModule,
    EmployeesModule,
    LocationsModule,
    DevicesModule,
    SafeguardsModule,
    VehiclesModule,
    VehicleSafeguardsModule,
    TicketsModule,
    AttendanceModule,
  ],
  controllers: [],
  providers: [],
})
export class AppModule {}
