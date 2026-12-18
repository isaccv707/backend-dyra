import { OmitType, PartialType } from '@nestjs/mapped-types';
import { CreateUserDto } from './create-user.dto';

/** The place in the org chart only changes through OrgChartService. */
export class UpdateUserDto extends PartialType(
  OmitType(CreateUserDto, ['organization'] as const),
) {}
