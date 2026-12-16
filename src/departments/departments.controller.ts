import {
  Body,
  Controller,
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
import { DepartmentsService } from './departments.service';
import {
  CreateDepartmentDto,
  DepartmentResponseDto,
  FindDepartmentsDto,
  UpdateDepartmentDto,
} from './dto/department.dto';

@ApiTags('departments')
@ApiBearerAuth()
@Controller('departments')
export class DepartmentsController {
  constructor(private readonly departments: DepartmentsService) {}

  @ApiOperation({
    summary: 'Listar departamentos',
    description: 'Departamentos de las sucursales del usuario.',
  })
  @ApiResponse({ status: 200, type: [DepartmentResponseDto] })
  @Permissions('departments:read')
  @Get()
  findAll(@Query() dto: FindDepartmentsDto, @CurrentUser() user: RequestUser) {
    return this.departments.findAll(dto, user);
  }

  @ApiOperation({ summary: 'Crear departamento' })
  @ApiResponse({ status: 201, type: DepartmentResponseDto })
  @ApiResponse({ status: 409, description: 'Nombre repetido en la sucursal.' })
  @Permissions('departments:create')
  @Post()
  create(@Body() dto: CreateDepartmentDto, @CurrentUser() user: RequestUser) {
    return this.departments.create(dto, user);
  }

  @ApiOperation({
    summary: 'Editar departamento',
    description:
      'Cambia el nombre o lo activa/desactiva. No se elimina; solo se desactiva sin personas activas.',
  })
  @ApiResponse({ status: 200, type: DepartmentResponseDto })
  @ApiResponse({
    status: 409,
    description: 'Nombre repetido o con personas asignadas.',
  })
  @Permissions('departments:update')
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDepartmentDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.departments.update(id, dto, user);
  }
}
