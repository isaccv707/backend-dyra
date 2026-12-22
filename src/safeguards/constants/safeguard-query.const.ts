import { Prisma } from '@prisma/client';
import { HOLDER_REF } from 'src/users/utils/equipment-holder.util';

export const SAFEGUARD_ALLOWED_FIELDS = [
  'employeeName',
  'area',
  'usageType',
  'createdAt',
];

export const SAFEGUARD_INCLUDE = {
  user: HOLDER_REF,
  computer: { include: { accessoryDetails: true } },
  mobile: { include: { accessoryDetails: true } },
} satisfies Prisma.SafeguardInclude;
