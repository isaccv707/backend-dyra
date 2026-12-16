import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from 'src/auth/decorators/current-user.decorator';
import {
  AnyPermissions,
  Permissions,
} from 'src/auth/decorators/permissions.decorator';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';
import {
  ApproveAttendanceRequestDto,
  CreateAttendanceRequestDto,
  FindAttendanceRequestsDto,
  FindMyAttendanceRequestsDto,
  PendingRequestsQueryDto,
  RejectAttendanceRequestDto,
} from './dto/attendance-request.dto';
import {
  AttendanceRequestDto,
  PaginatedAttendanceRequestsDto,
  PendingCountDto,
  SignedPhotoUploadDto,
  SignedUrlDto,
} from './dto/attendance-response.dto';
import { UserThrottlerGuard } from './guards/user-throttler.guard';
import { AttendanceRequestsService } from './services/attendance-requests.service';

/**
 * Self-service requests (attendance:check) and their review. A direct manager
 * needs no extra permission, so the review routes accept attendance:check and the
 * service decides who may see or review each request.
 */
@ApiTags('attendance')
@ApiBearerAuth()
@Controller('attendance/requests')
export class AttendanceRequestsController {
  constructor(private readonly requests: AttendanceRequestsService) {}

  @ApiOperation({
    summary: 'Firma para subir un adjunto',
    description:
      'Firma de Cloudinary para subir una imagen privada (`authenticated`, jpg/png/webp) a `attendance-requests/<userId>/<uuid>`. Se envía en `POST /attendance/requests` como `attachmentPublicId`.',
  })
  @ApiResponse({ status: 201, type: SignedPhotoUploadDto })
  @Permissions('attendance:check')
  @UseGuards(UserThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('attachment-signature')
  createAttachmentSignature(@CurrentUser() user: RequestUser) {
    return this.requests.createAttachmentSignature(user);
  }

  @ApiOperation({
    summary: 'Crear solicitud propia',
    description:
      'Corrección de checada (olvidada o con hora equivocada), justificación de retardo o falta, permiso, vacaciones o incapacidad. Hasta 31 días atrás; permisos hasta 365 días adelante y 31 días de duración.',
  })
  @ApiResponse({ status: 201, type: AttendanceRequestDto })
  @ApiResponse({
    status: 409,
    description:
      'Fechas empalmadas con otra solicitud o demasiadas solicitudes pendientes.',
  })
  @Permissions('attendance:check')
  @UseGuards(UserThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post()
  create(
    @Body() dto: CreateAttendanceRequestDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.requests.create(dto, user);
  }

  @ApiOperation({ summary: 'Mis solicitudes' })
  @ApiResponse({ status: 200, type: PaginatedAttendanceRequestsDto })
  @Permissions('attendance:check')
  @Get('me')
  findMine(
    @Query() dto: FindMyAttendanceRequestsDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.requests.findMine(dto, user);
  }

  @ApiOperation({
    summary: 'Cancelar solicitud propia',
    description: 'Solo solicitudes pendientes.',
  })
  @ApiParam({ name: 'id', description: 'Identificador de la solicitud.' })
  @ApiResponse({ status: 200, type: AttendanceRequestDto })
  @ApiResponse({ status: 409, description: 'Ya no está pendiente.' })
  @Permissions('attendance:check')
  @Patch(':id/cancel')
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.requests.cancel(id, user);
  }

  @ApiOperation({
    summary: 'Ver adjunto de una solicitud',
    description:
      'URL temporal (5 min). Solo el solicitante o quien aprueba en la sucursal de la solicitud.',
  })
  @ApiParam({ name: 'id', description: 'Identificador de la solicitud.' })
  @ApiResponse({ status: 200, type: SignedUrlDto })
  @ApiResponse({ status: 404, description: 'Sin adjunto o sin acceso.' })
  @AnyPermissions('attendance:check', 'attendance:approve')
  @Get(':id/attachment')
  getAttachmentUrl(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.requests.getAttachmentUrl(id, user);
  }

  @ApiOperation({
    summary: 'Bandeja de solicitudes',
    description:
      '`scope=TEAM`: las de sus subordinados directos. `scope=BRANCH` (attendance:approve): las de sus sucursales. Filtros: estatus, tipo, sucursal, usuario; búsqueda por nombre.',
  })
  @ApiResponse({ status: 200, type: PaginatedAttendanceRequestsDto })
  @AnyPermissions('attendance:check', 'attendance:approve')
  @Get()
  findAll(
    @Query() dto: FindAttendanceRequestsDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.requests.findAll(dto, user);
  }

  @ApiOperation({
    summary: 'Solicitudes pendientes por revisar',
    description: 'Sin contar las propias.',
  })
  @ApiResponse({ status: 200, type: PendingCountDto })
  @AnyPermissions('attendance:check', 'attendance:approve')
  @Get('pending-count')
  pendingCount(
    @Query() dto: PendingRequestsQueryDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.requests.pendingCount(dto, user);
  }

  @ApiOperation({
    summary: 'Aprobar solicitud',
    description:
      'Una corrección aprobada crea la checada olvidada (MANUAL) o corrige la hora de la existente (ADJUSTED), respetando la secuencia. Justificaciones y permisos se reflejan en el resumen. La resuelve el jefe directo actual o quien tenga attendance:approve en la sucursal; nunca la propia.',
  })
  @ApiParam({ name: 'id', description: 'Identificador de la solicitud.' })
  @ApiResponse({ status: 200, type: AttendanceRequestDto })
  @ApiResponse({
    status: 403,
    description: 'Solicitud propia, o no es su jefe directo ni RH.',
  })
  @ApiResponse({
    status: 409,
    description: 'Ya revisada o la corrección rompe la secuencia de checadas.',
  })
  @AnyPermissions('attendance:check', 'attendance:approve')
  @Patch(':id/approve')
  approve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveAttendanceRequestDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.requests.approve(id, dto, user);
  }

  @ApiOperation({
    summary: 'Rechazar solicitud',
    description:
      'Comentario obligatorio. No se pueden rechazar solicitudes propias.',
  })
  @ApiParam({ name: 'id', description: 'Identificador de la solicitud.' })
  @ApiResponse({ status: 200, type: AttendanceRequestDto })
  @ApiResponse({
    status: 403,
    description: 'Solicitud propia, o no es su jefe directo ni RH.',
  })
  @ApiResponse({ status: 409, description: 'Ya revisada.' })
  @AnyPermissions('attendance:check', 'attendance:approve')
  @Patch(':id/reject')
  reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectAttendanceRequestDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.requests.reject(id, dto, user);
  }
}
