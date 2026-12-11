import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { CloudinaryModule } from 'src/common/cloudinary/cloudinary.module';
import { AttendanceController } from './attendance.controller';
import { AttendanceConfigController } from './attendance-config.controller';
import { AttendanceSchedulesController } from './attendance-schedules.controller';
import { AttendanceRequestsController } from './attendance-requests.controller';
import { AttendanceRequestsService } from './services/attendance-requests.service';
import { AttendanceSchedulesService } from './services/attendance-schedules.service';
import { AttendanceConfigService } from './services/attendance-config.service';
import { AttendanceContextService } from './services/attendance-context.service';
import { AttendanceEvidenceService } from './services/attendance-evidence.service';
import { AttendanceService } from './attendance.service';
import { AttendancePunchService } from './services/attendance-punch.service';
import { AttendanceQueryService } from './services/attendance-query.service';
import { AttendanceExportService } from './services/attendance-export.service';
import { UserThrottlerGuard } from './guards/user-throttler.guard';

@Module({
  imports: [
    CloudinaryModule,
    // Per-user guard against double taps / scripted punches (see @Throttle).
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 60_000, limit: 6 }],
    }),
  ],
  controllers: [
    AttendanceController,
    AttendanceConfigController,
    AttendanceSchedulesController,
    AttendanceRequestsController,
  ],
  providers: [
    AttendanceService,
    AttendancePunchService,
    AttendanceQueryService,
    AttendanceExportService,
    AttendanceContextService,
    AttendanceConfigService,
    AttendanceEvidenceService,
    AttendanceSchedulesService,
    AttendanceRequestsService,
    UserThrottlerGuard,
  ],
})
export class AttendanceModule {}
