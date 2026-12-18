import { BadRequestException, NotFoundException } from '@nestjs/common';
import { DEVICE_INCLUDE } from 'src/devices/constants/device-includes.const';
import { SAFEGUARD_INCLUDE } from 'src/safeguards/constants/safeguard-query.const';
import { VEHICLE_SAFEGUARD_INCLUDE } from 'src/vehicle-safeguards/constants/vehicle-safeguard-query.const';
import { VEHICLE_INCLUDE } from 'src/vehicles/constants/vehicle-includes.const';
import {
  assertCanHoldEquipment,
  getSafeguardHolder,
} from './equipment-holder.util';

const holder = (overrides: Record<string, unknown> = {}) => ({
  isActive: true,
  primaryBranchId: 'branch-a',
  departmentId: 'dep-a',
  ...overrides,
});
const db = (user: unknown) =>
  ({
    user: {
      findUnique: jest.fn().mockResolvedValue(user),
      findUniqueOrThrow: jest.fn().mockResolvedValue(user),
    },
  }) as never;

describe('equipment holder', () => {
  it.each([
    ['devices', DEVICE_INCLUDE],
    ['vehicles', VEHICLE_INCLUDE],
    ['safeguards', SAFEGUARD_INCLUDE],
    ['vehicle safeguards', VEHICLE_SAFEGUARD_INCLUDE],
  ])('%s only expose public data of the user', (_, include) => {
    expect(Object.keys(include.user.select).sort()).toEqual([
      'department',
      'id',
      'name',
      'position',
    ]);
  });

  it('accepts an active user of the branch with a department', async () => {
    await expect(
      assertCanHoldEquipment(db(holder()), 'u', 'branch-a'),
    ).resolves.toBeUndefined();
  });

  it.each([
    ['inactive', { isActive: false }],
    ['of another home branch', { primaryBranchId: 'branch-b' }],
    ['without a home branch', { primaryBranchId: null }],
    ['without a department', { departmentId: null }],
  ])('rejects a user %s', async (_, overrides) => {
    await expect(
      assertCanHoldEquipment(db(holder(overrides)), 'u', 'branch-a'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an unknown user', async () => {
    await expect(
      assertCanHoldEquipment(db(null), 'u', 'branch-a'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('needs a department to print a safeguard', async () => {
    await expect(
      getSafeguardHolder(db({ ...holder(), department: null }), 'u'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
