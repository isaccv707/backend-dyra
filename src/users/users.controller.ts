import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  ParseUUIDPipe,
  Delete,
  HttpCode,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { PaginatedQueryDto } from '../common/dto/paginated-query.dto';
import { Permissions } from 'src/auth/decorators/permissions.decorator';
import { CurrentUser } from 'src/auth/decorators/current-user.decorator';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @ApiOperation({
    summary: 'Crear usuario',
    description: 'Crea un nuevo usuario del sistema.',
  })
  @ApiResponse({ status: 201, description: 'Usuario creado exitosamente.' })
  @Permissions('users:create')
  @Post()
  create(
    @Body() createUserDto: CreateUserDto,
    @CurrentUser() currentUser: RequestUser,
  ) {
    return this.usersService.create(createUserDto, undefined, currentUser);
  }

  @ApiOperation({
    summary: 'Listar usuarios (paginado)',
    description:
      'Devuelve el listado de usuarios de forma paginada mediante filtros enviados en el cuerpo de la petición.',
  })
  @ApiResponse({ status: 200, description: 'Listado paginado de usuarios.' })
  @Permissions('users:read')
  @Post('query')
  @HttpCode(200)
  findAllPaginated(
    @Body() dto: PaginatedQueryDto,
    @CurrentUser() currentUser: RequestUser,
  ) {
    return this.usersService.findAllPaginated(dto, currentUser);
  }

  @ApiOperation({
    summary: 'Listar usuarios',
    description: 'Devuelve todos los usuarios del sistema.',
  })
  @ApiResponse({ status: 200, description: 'Listado de usuarios.' })
  @Permissions('users:read')
  @Get()
  findAll(@CurrentUser() currentUser: RequestUser) {
    return this.usersService.findAll(currentUser);
  }

  @ApiOperation({
    summary: 'Obtener usuario',
    description: 'Devuelve un usuario por su identificador.',
  })
  @ApiParam({ name: 'id', description: 'Identificador del usuario.' })
  @ApiResponse({ status: 200, description: 'Usuario encontrado.' })
  @ApiResponse({ status: 404, description: 'Usuario no encontrado.' })
  @Permissions('users:read')
  @Get(':id')
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: RequestUser,
  ) {
    return this.usersService.findOne(id, currentUser);
  }

  @ApiOperation({
    summary: 'Actualizar usuario',
    description: 'Actualiza los datos de un usuario existente.',
  })
  @ApiParam({ name: 'id', description: 'Identificador del usuario.' })
  @ApiResponse({
    status: 200,
    description: 'Usuario actualizado exitosamente.',
  })
  @ApiResponse({ status: 404, description: 'Usuario no encontrado.' })
  @Permissions('users:update')
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateUserDto: UpdateUserDto,
    @CurrentUser() currentUser: RequestUser,
  ) {
    return this.usersService.update(id, updateUserDto, currentUser);
  }

  @ApiOperation({
    summary: 'Eliminar usuario',
    description:
      'Elimina un usuario existente. Si tiene registros relacionados (tickets, resguardos, etc.) se desactiva en lugar de eliminarse.',
  })
  @ApiParam({ name: 'id', description: 'Identificador del usuario.' })
  @ApiResponse({ status: 200, description: 'Usuario eliminado exitosamente.' })
  @ApiResponse({
    status: 403,
    description: 'Usuario raíz o el propio usuario autenticado.',
  })
  @ApiResponse({ status: 404, description: 'Usuario no encontrado.' })
  @Permissions('users:delete')
  @Delete(':id')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser: RequestUser,
  ) {
    return this.usersService.remove(id, currentUser);
  }
}
