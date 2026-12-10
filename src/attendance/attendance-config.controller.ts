import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from 'src/auth/decorators/current-user.decorator';
import { Permissions } from 'src/auth/decorators/permissions.decorator';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';
import {
  BulkWorkAssignmentDto,
  CreateAttendanceZoneDto,
  FindAttendanceZonesDto,
  FindWorkAssignmentsDto,
  UpdateAttendanceZoneDto,
  UpsertAttendancePolicyDto,
  WorkAssignmentInputDto,
} from './dto/attendance-config.dto';
import {
  AttendancePolicyDto,
  AttendanceZoneDto,
  BulkWorkAssignmentResultDto,
  WorkAssignmentDto,
  WorkAssignmentRowDto,
} from './dto/attendance-response.dto';
import { AttendanceConfigService } from './services/attendance-config.service';

/** Attendance setup: zones, branch policies and work modes. */
@ApiTags('attendance')
@ApiBearerAuth()
@Controller('attendance')
export class AttendanceConfigController {
  constructor(private readonly config: AttendanceConfigService) {}

  @ApiOperation({
    summary: 'Listar zonas de asistencia',
    description:
      'Zonas extra de sucursal (BRANCH_SITE) y puntos remotos de colaboradores (REMOTE_BASE), activas e inactivas, de las sucursales del usuario.',
  })
  @ApiResponse({ status: 200, type: [AttendanceZoneDto] })
  @Permissions('attendance:configure')
  @Get('zones')
  findZones(
    @Query() dto: FindAttendanceZonesDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.config.findZones(dto, user);
  }

  @ApiOperation({
    summary: 'Crear zona de asistencia',
    description:
      'BRANCH_SITE sin colaborador; REMOTE_BASE con un colaborador de la sucursal (no uno mismo).',
  })
  @ApiResponse({ status: 201, type: AttendanceZoneDto })
  @Permissions('attendance:configure')
  @Post('zones')
  createZone(
    @Body() dto: CreateAttendanceZoneDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.config.createZone(dto, user);
  }

  @ApiOperation({
    summary: 'Editar zona de asistencia',
    description:
      'Nombre, ubicación, radio o activa. No se borran: las checadas guardan la zona donde se hicieron.',
  })
  @ApiParam({ name: 'id', description: 'Identificador de la zona.' })
  @ApiResponse({ status: 200, type: AttendanceZoneDto })
  @Permissions('attendance:configure')
  @Patch('zones/:id')
  updateZone(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAttendanceZoneDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.config.updateZone(id, dto, user);
  }

  @ApiOperation({
    summary: 'Política de asistencia de una sucursal',
    description:
      'Evidencia (foto/comentario) y reglas remotas. Sin política guardada devuelve los valores por defecto (`isDefault: true`).',
  })
  @ApiParam({ name: 'branchId', description: 'Sucursal.' })
  @ApiResponse({ status: 200, type: AttendancePolicyDto })
  @Permissions('attendance:configure')
  @Get('policies/:branchId')
  getPolicy(
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.config.getPolicy(branchId, user);
  }

  @ApiOperation({ summary: 'Guardar política de asistencia de una sucursal' })
  @ApiParam({ name: 'branchId', description: 'Sucursal.' })
  @ApiResponse({ status: 200, type: AttendancePolicyDto })
  @Permissions('attendance:configure')
  @Put('policies/:branchId')
  upsertPolicy(
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Body() dto: UpsertAttendancePolicyDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.config.upsertPolicy(branchId, dto, user);
  }

  @ApiOperation({
    summary: 'Modalidades de trabajo',
    description:
      'Colaboradores que checan (sucursal indicada o las del usuario) con su modalidad vigente y la programada.',
  })
  @ApiResponse({ status: 200, type: [WorkAssignmentRowDto] })
  @Permissions('attendance:configure')
  @Get('assignments')
  findAssignments(
    @Query() dto: FindWorkAssignmentsDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.config.findAssignments(dto, user);
  }

  @ApiOperation({
    summary: 'Asignar modalidad a varios colaboradores',
    description: 'Máximo 200. Misma regla que la asignación individual.',
  })
  @ApiResponse({ status: 201, type: BulkWorkAssignmentResultDto })
  @Permissions('attendance:configure')
  @Post('assignments/bulk')
  setAssignments(
    @Body() dto: BulkWorkAssignmentDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.config.setAssignments(dto, user);
  }

  @ApiOperation({
    summary: 'Asignar modalidad a un colaborador',
    description:
      'Aplica desde `effectiveFrom` (hoy por defecto, nunca días pasados): cierra la vigente el día anterior y reemplaza las programadas. No se puede cambiar la propia.',
  })
  @ApiParam({ name: 'userId', description: 'Colaborador.' })
  @ApiResponse({ status: 200, type: WorkAssignmentDto })
  @Permissions('attendance:configure')
  @Put('assignments/:userId')
  setAssignment(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: WorkAssignmentInputDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.config.setAssignment(userId, dto, user);
  }
}
