import { ForbiddenException } from '@nestjs/common';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';
import { UserOffboardService } from './user-offboard.service';

describe('UserOffboardService', () => {
  const actor = { id: 'admin-1' } as RequestUser;
  const tx = {};
  const calls: string[] = [];
  const step = (name: string) =>
    jest.fn(() => {
      calls.push(name);
      return Promise.resolve();
    });
  let users: { assertCanOffboard: jest.Mock; deactivate: jest.Mock };
  let service: UserOffboardService;

  beforeEach(() => {
    calls.length = 0;
    users = {
      assertCanOffboard: jest.fn().mockResolvedValue({ name: 'Ana' }),
      deactivate: step('deactivate'),
    };
    service = new UserOffboardService(
      { $transaction: (fn: (t: unknown) => unknown) => fn(tx) } as never,
      users as never,
      { releaseAllForUser: step('devices') } as never,
      { releaseAllForUser: step('vehicles') } as never,
      { closeCurrentForUser: step('safeguards') } as never,
      { closeCurrentForUser: step('vehicleSafeguards') } as never,
    );
  });

  it('releases everything before deactivating and revokes the sessions', async () => {
    await service.offboard('user-1', actor);
    expect(calls).toHaveLength(5);
    expect(calls[4]).toBe('deactivate');
    expect(users.deactivate).toHaveBeenCalledWith(tx, 'user-1', {
      isActive: false,
      tokenVersion: { increment: 1 },
    });
  });

  it('touches nothing when the actor may not offboard the user', async () => {
    users.assertCanOffboard.mockRejectedValue(new ForbiddenException());
    await expect(service.offboard('user-1', actor)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(calls).toEqual([]);
  });
});
