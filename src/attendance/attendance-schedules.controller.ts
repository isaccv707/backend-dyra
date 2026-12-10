import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from 'src/auth/decorators/current-user.decorator';
import { Permissions } from 'src/auth/decorators/permissions.decorator';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';
import {
  CreateHolidayDto,
  CreateWorkScheduleDto,
  FindHolidaysDto,
  FindWorkSchedulesDto,
  UpdateWorkScheduleDto,
} from './dto/attendance-schedule.dto';
import {
  DeletedIdDto,
  HolidayResponseDto,
  WorkScheduleResponseDto,
} from './dto/attendance-response.dto';
import { AttendanceSchedulesService } from './services/attendance-schedules.service';

/** Shift templates and holidays of the branches. */
@ApiTags('attendance')
@ApiBearerAuth()
@Controller('attendance')
export class AttendanceSchedulesController {
  constructor(private readonly schedules: AttendanceSchedulesService) {}

  @ApiOperation({
    summary: 'Listar turnos',
    description: 'Turnos (activos e inactivos) de las sucursales del usuario.',
  })
  @ApiResponse({ status: 200, type: [WorkScheduleResponseDto] })
  @Permissions('attendance:configure')
  @Get('schedules')
  findSchedules(
    @Query() dto: FindWorkSchedulesDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.schedules.findSchedules(dto, user);
  }

  @ApiOperation({
    summary: 'Crear turno',
    description:
      'Horario por día de la semana (minutos desde 00:00, salida ≤ entrada = cruza medianoche), tolerancia de retardo y descanso. Un día sin horario es de descanso.',
  })
  @ApiResponse({ status: 201, type: WorkScheduleResponseDto })
  @Permissions('attendance:configure')
  @Post('schedules')
  createSchedule(
    @Body() dto: CreateWorkScheduleDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.schedules.createSchedule(dto, user);
  }

  @ApiOperation({
    summary: 'Editar turno',
    description:
      'Nombre, activo o días (reemplaza todos). No se borran; los cambios de horario afectan también los días ya calculados del turno.',
  })
  @ApiResponse({ status: 200, type: WorkScheduleResponseDto })
  @Permissions('attendance:configure')
  @Patch('schedules/:id')
  updateSchedule(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWorkScheduleDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.schedules.updateSchedule(id, dto, user);
  }

  @ApiOperation({ summary: 'Listar días feriados de un año' })
  @ApiResponse({ status: 200, type: [HolidayResponseDto] })
  @Permissions('attendance:configure')
  @Get('holidays')
  findHolidays(
    @Query() dto: FindHolidaysDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.schedules.findHolidays(dto, user);
  }

  @ApiOperation({
    summary: 'Registrar día feriado',
    description: 'Día no laborable de la sucursal: no cuenta como falta.',
  })
  @ApiResponse({ status: 201, type: HolidayResponseDto })
  @Permissions('attendance:configure')
  @Post('holidays')
  createHoliday(
    @Body() dto: CreateHolidayDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.schedules.createHoliday(dto, user);
  }

  @ApiOperation({ summary: 'Eliminar día feriado' })
  @ApiResponse({ status: 200, type: DeletedIdDto })
  @Permissions('attendance:configure')
  @Delete('holidays/:id')
  deleteHoliday(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.schedules.deleteHoliday(id, user);
  }
}
