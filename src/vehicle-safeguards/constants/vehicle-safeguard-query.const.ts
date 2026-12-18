import { Prisma } from '@prisma/client';
import { HOLDER_REF } from 'src/users/utils/equipment-holder.util';

export const VEHICLE_SAFEGUARD_ALLOWED_FIELDS = [
  'employeeName',
  'area',
  'usageType',
  'createdAt',
];

export const VEHICLE_SAFEGUARD_INCLUDE = {
  user: HOLDER_REF,
  inspectionItems: true,
} satisfies Prisma.VehicleSafeguardInclude;
