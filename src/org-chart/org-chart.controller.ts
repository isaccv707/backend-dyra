import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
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
  FindManagersDto,
  FindOrgChartDto,
  ManagerCandidateDto,
  OrgChartNodeDto,
  PlacedMembersDto,
  PlaceMemberDto,
  PlaceMembersDto,
} from './dto/org-chart.dto';
import { OrgChartService } from './org-chart.service';

@ApiTags('org-chart')
@ApiBearerAuth()
@Controller('org-chart')
export class OrgChartController {
  constructor(private readonly orgChart: OrgChartService) {}

  @ApiOperation({
    summary: 'Organigrama',
    description:
      'Lista plana de personas activas (sin correo ni rol); el árbol se arma con `managerId`. Los jefes que quedan fuera del filtro llegan con `external: true`.',
  })
  @ApiResponse({ status: 200, type: [OrgChartNodeDto] })
  @Permissions('org-chart:read')
  @Get()
  findAll(@Query() dto: FindOrgChartDto, @CurrentUser() user: RequestUser) {
    return this.orgChart.findAll(dto, user);
  }

  @ApiOperation({
    summary: 'Buscar jefe directo',
    description:
      'Hasta 20 personas activas de cualquier sucursal. Con `excludeUserId` omite a la persona y a su equipo (formarían un ciclo).',
  })
  @ApiResponse({ status: 200, type: [ManagerCandidateDto] })
  @Permissions('org-chart:update')
  @Get('managers')
  findManagers(@Query() dto: FindManagersDto) {
    return this.orgChart.findManagers(dto);
  }

  @ApiOperation({
    summary: 'Ubicar a varias personas',
    description: 'Aplica los mismos cambios a todas, o a ninguna si una falla.',
  })
  @ApiResponse({ status: 200, type: PlacedMembersDto })
  @Permissions('org-chart:update')
  @Patch('members')
  placeMany(@Body() dto: PlaceMembersDto, @CurrentUser() user: RequestUser) {
    const { userIds, ...placement } = dto;
    return this.orgChart.place(userIds, placement, user);
  }

  @ApiOperation({
    summary: 'Ubicar a una persona',
    description:
      'Sucursal base, departamento, jefe directo y puesto. Nadie cambia su propia ubicación (salvo el usuario raíz). Asignarse como jefe directo exige `attendance:approve` o ser el usuario raíz.',
  })
  @ApiResponse({ status: 200, type: PlacedMembersDto })
  @ApiResponse({
    status: 400,
    description: 'Ciclo, jefe inactivo o departamento de otra sucursal.',
  })
  @ApiResponse({
    status: 403,
    description: 'Sucursal ajena o ubicación propia.',
  })
  @Permissions('org-chart:update')
  @Patch('members/:userId')
  place(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: PlaceMemberDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.orgChart.place([userId], dto, user);
  }
}
