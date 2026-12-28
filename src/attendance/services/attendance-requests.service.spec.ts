import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from 'prisma/prisma/prisma.service';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import {
  AttendanceRequestScope,
  CreateAttendanceRequestDto,
} from '../dto/attendance-request.dto';
import { toLocalDate } from '../utils/work-sessions.util';
import { AttendancePunchService } from './attendance-punch.service';
import { AttendanceQueryService } from './attendance-query.service';
import {
  AttendanceRequestsService,
  ownsRequestAttachment,
} from './attendance-requests.service';

const BRANCH_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_BRANCH_ID = '33333333-3333-4333-8333-333333333333';
const REQUEST_ID = '44444444-4444-4444-8444-444444444444';
const RECORD_ID = '22222222-2222-4222-8222-222222222222';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const user = {
  id: 'user-1',
  name: 'Recepción',
  branches: [{ id: BRANCH_ID, name: 'Centro' }],
  role: { id: 'r', name: 'Usuario', permissions: ['attendance:check'] },
} as RequestUser;
const supervisor = {
  id: 'sup-1',
  name: 'Supervisor',
  branches: [{ id: BRANCH_ID, name: 'Centro' }],
  role: { id: 'r2', name: 'Sup', permissions: ['attendance:approve'] },
} as RequestUser;
const foreignSupervisor = {
  ...supervisor,
  id: 'sup-2',
  branches: [{ id: OTHER_BRANCH_ID, name: 'Norte' }],
} as RequestUser;

const ATTACHMENT = `attendance-requests/user-1/7c9e6679-7425-40de-944b-e07fc1f90ae7`;
const daysAgo = (n: number) => toLocalDate(new Date(Date.now() - n * DAY));

const dto = (
  overrides: Partial<CreateAttendanceRequestDto> = {},
): CreateAttendanceRequestDto => ({
  type: 'ABSENCE_JUSTIFICATION',
  branchId: BRANCH_ID,
  dateFrom: daysAgo(1),
  reason: 'Cita médica',
  ...overrides,
});

const pendingRequest = (overrides: Record<string, unknown> = {}) => ({
  id: REQUEST_ID,
  type: 'ABSENCE_JUSTIFICATION',
  status: 'PENDING',
  userId: user.id,
  branchId: BRANCH_ID,
  dateFrom: new Date(),
  dateTo: new Date(),
  punchType: null,
  requestedAt: null,
  targetRecordId: null,
  reason: 'Cita médica',
  attachmentPublicId: null,
  user: { id: user.id, name: user.name, managerId: 'boss-1', manager: null },
  ...overrides,
});

/** Direct manager: another branch and no attendance:approve. */
const manager = {
  ...user,
  id: 'boss-1',
  name: 'Jefe',
  branches: [{ id: OTHER_BRANCH_ID, name: 'Norte' }],
} as RequestUser;

describe('AttendanceRequestsService', () => {
  let service: AttendanceRequestsService;
  let punches: {
    applyCorrection: jest.Mock;
    assertUserBelongsToBranch: jest.Mock;
    assertCorrectionFits: jest.Mock;
  };
  let query: { evaluateUserDay: jest.Mock };
  let cloudinary: {
    getSignedImageUrl: jest.Mock;
    privateImageExists: jest.Mock;
  };
  let prisma: {
    $transaction: jest.Mock;
    $executeRaw: jest.Mock;
    branch: { findUnique: jest.Mock };
    user: { findUnique: jest.Mock; findFirst: jest.Mock };
    attendanceRecord: { findUnique: jest.Mock };
    attendanceRequest: {
      count: jest.Mock;
      create: jest.Mock;
      findFirst: jest.Mock;
      findMany: jest.Mock;
      findUnique: jest.Mock;
      findUniqueOrThrow: jest.Mock;
      updateMany: jest.Mock;
    };
  };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn(
        (arg: Promise<unknown>[] | ((tx: unknown) => unknown)) =>
          typeof arg === 'function' ? arg(prisma) : Promise.all(arg),
      ),
      $executeRaw: jest.fn().mockResolvedValue(1),
      branch: { findUnique: jest.fn().mockResolvedValue({ isActive: true }) },
      user: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ manager: { isActive: true } }),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      attendanceRecord: { findUnique: jest.fn() },
      attendanceRequest: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn((args: { data: Record<string, unknown> }) => ({
          ...pendingRequest(),
          ...args.data,
        })),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn().mockResolvedValue(pendingRequest()),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    punches = {
      applyCorrection: jest.fn().mockResolvedValue({ id: RECORD_ID }),
      assertUserBelongsToBranch: jest.fn().mockResolvedValue(undefined),
      assertCorrectionFits: jest.fn().mockResolvedValue(undefined),
    };
    query = {
      evaluateUserDay: jest
        .fn()
        .mockResolvedValue({ status: 'ABSENT', earlyLeaveMinutes: 0 }),
    };
    cloudinary = {
      privateImageExists: jest.fn().mockResolvedValue(true),
      getSignedImageUrl: jest.fn().mockReturnValue({ url: 'u', expiresAt: 0 }),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        AttendanceRequestsService,
        { provide: PrismaService, useValue: prisma },
        { provide: CloudinaryService, useValue: cloudinary },
        { provide: AttendanceQueryService, useValue: query },
        { provide: AttendancePunchService, useValue: punches },
      ],
    }).compile();
    service = moduleRef.get(AttendanceRequestsService);
  });

  describe('create', () => {
    it('creates a one-day justification and hides the attachment id', async () => {
      const result = await service.create(
        dto({ attachmentPublicId: ATTACHMENT }),
        user,
      );
      const { data } = prisma.attendanceRequest.create.mock.calls[0][0];
      expect(data).toMatchObject({
        userId: user.id,
        punchType: null,
        targetRecordId: null,
        attachmentPublicId: ATTACHMENT,
      });
      expect(data.dateFrom).toEqual(data.dateTo);
      expect(result).toMatchObject({ hasAttachment: true });
      expect(result).not.toHaveProperty('attachmentPublicId');
    });

    it('rejects a branch the user does not belong to', async () => {
      await expect(
        service.create(dto({ branchId: OTHER_BRANCH_ID }), user),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('locks the user before checking limits and overlaps', async () => {
      await service.create(dto(), user);
      const [lock] = prisma.$executeRaw.mock.invocationCallOrder;
      const { count, findFirst, create } = prisma.attendanceRequest;
      for (const check of [count, findFirst, create]) {
        expect(lock).toBeLessThan(check.mock.invocationCallOrder[0]);
      }
    });

    it('rejects an attachment that was never uploaded (400)', async () => {
      cloudinary.privateImageExists.mockResolvedValue(false);
      await expect(
        service.create(dto({ attachmentPublicId: ATTACHMENT }), user),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.attendanceRequest.create).not.toHaveBeenCalled();
    });

    it('rejects an attachment already used in another request (409)', async () => {
      prisma.attendanceRequest.findFirst.mockResolvedValueOnce({ id: 'old' });
      await expect(
        service.create(dto({ attachmentPublicId: ATTACHMENT }), user),
      ).rejects.toThrow(/ya se usó/);
    });

    it("rejects someone else's attachment", async () => {
      await expect(
        service.create(
          dto({
            attachmentPublicId: ATTACHMENT.replace('user-1', 'user-2'),
          }),
          user,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it.each([
      ['too old', { dateFrom: daysAgo(40) }],
      ['a future justification', { dateFrom: daysAgo(-2) }],
      ['an impossible date', { dateFrom: '2026-02-30' }],
      ['a justification over several days', { dateTo: daysAgo(0) }],
      ['punch fields on a justification', { punchType: 'CHECK_IN' as const }],
      [
        'a leave longer than the limit',
        {
          type: 'VACATION' as const,
          dateFrom: daysAgo(0),
          dateTo: daysAgo(-40),
        },
      ],
      [
        'a leave ending before it starts',
        {
          type: 'PERMISSION' as const,
          dateFrom: daysAgo(0),
          dateTo: daysAgo(2),
        },
      ],
      ['a correction without time', { type: 'PUNCH_CORRECTION' as const }],
      [
        'a correction in the future',
        {
          type: 'PUNCH_CORRECTION' as const,
          punchType: 'CHECK_IN' as const,
          requestedAt: new Date(Date.now() + HOUR).toISOString(),
        },
      ],
    ])('rejects %s', async (_label, overrides) => {
      await expect(service.create(dto(overrides), user)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it("does not let a user correct someone else's punch", async () => {
      prisma.attendanceRecord.findUnique.mockResolvedValue({
        userId: 'user-2',
        type: 'CHECK_IN',
        branchId: BRANCH_ID,
      });
      await expect(
        service.create(
          dto({
            type: 'PUNCH_CORRECTION',
            punchType: 'CHECK_IN',
            requestedAt: new Date(Date.now() - HOUR).toISOString(),
            targetRecordId: RECORD_ID,
          }),
          user,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects an absence justification for a day without an absence', async () => {
      query.evaluateUserDay.mockResolvedValue({
        status: 'ON_TIME',
        earlyLeaveMinutes: 0,
      });
      await expect(service.create(dto(), user)).rejects.toThrow(
        /no tienes una falta/,
      );
      query.evaluateUserDay.mockResolvedValue(null);
      await expect(service.create(dto(), user)).rejects.toThrow(
        /no tienes una falta/,
      );
      expect(prisma.attendanceRequest.create).not.toHaveBeenCalled();
    });

    it('accepts a late justification only for a late arrival or early leave', async () => {
      const late = dto({ type: 'LATE_JUSTIFICATION' });
      query.evaluateUserDay.mockResolvedValue({
        status: 'ON_TIME',
        earlyLeaveMinutes: 0,
      });
      await expect(service.create(late, user)).rejects.toThrow(
        /no tienes un retardo/,
      );
      query.evaluateUserDay.mockResolvedValue({
        status: 'ON_TIME',
        earlyLeaveMinutes: 30,
      });
      await expect(service.create(late, user)).resolves.toBeDefined();
      query.evaluateUserDay.mockResolvedValue({
        status: 'LATE',
        earlyLeaveMinutes: 0,
      });
      await expect(service.create(late, user)).resolves.toBeDefined();
    });

    it('re-checks a justification on approval', async () => {
      prisma.attendanceRequest.findUnique.mockResolvedValue(pendingRequest());
      query.evaluateUserDay.mockResolvedValue({
        status: 'JUSTIFIED',
        earlyLeaveMinutes: 0,
      });
      await expect(
        service.approve(REQUEST_ID, {}, supervisor),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.attendanceRequest.updateMany).not.toHaveBeenCalled();
    });

    it('rejects on filing a correction that would not fit the punches (409)', async () => {
      punches.assertCorrectionFits.mockRejectedValue(
        new ConflictException('no encaja'),
      );
      await expect(
        service.create(
          dto({
            type: 'PUNCH_CORRECTION',
            punchType: 'CHECK_OUT',
            requestedAt: new Date(Date.now() - HOUR).toISOString(),
          }),
          user,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.attendanceRequest.create).not.toHaveBeenCalled();
    });

    it('files a forgotten whole shift', async () => {
      const start = new Date(Date.now() - 10 * HOUR);
      const end = new Date(Date.now() - 2 * HOUR);
      await service.create(
        dto({
          type: 'PUNCH_CORRECTION',
          punchType: 'CHECK_IN',
          requestedAt: start.toISOString(),
          requestedEndAt: end.toISOString(),
        }),
        user,
      );
      expect(punches.assertCorrectionFits).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({ requestedAt: start, requestedEndAt: end }),
      );
      const { data } = prisma.attendanceRequest.create.mock.calls[0][0];
      expect(data).toMatchObject({
        punchType: 'CHECK_IN',
        requestedEndAt: end,
      });
    });

    it.each([
      ['with a check-out type', 'CHECK_OUT', -2, -1],
      ['ending before it starts', 'CHECK_IN', -2, -3],
      ['longer than a shift', 'CHECK_IN', -20, -1],
      ['ending in the future', 'CHECK_IN', -2, 1],
    ] as const)('rejects a whole shift %s', async (_l, punchType, from, to) => {
      await expect(
        service.create(
          dto({
            type: 'PUNCH_CORRECTION',
            punchType,
            requestedAt: new Date(Date.now() + from * HOUR).toISOString(),
            requestedEndAt: new Date(Date.now() + to * HOUR).toISOString(),
          }),
          user,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses a request nobody could review (409)', async () => {
      prisma.user.findUnique.mockResolvedValue({ manager: null });
      await expect(service.create(dto(), user)).rejects.toThrow(
        /Nadie puede revisar tu solicitud/,
      );
      expect(prisma.attendanceRequest.create).not.toHaveBeenCalled();

      // Without a manager, another approver of the branch is enough.
      prisma.user.findFirst.mockResolvedValue({ id: supervisor.id });
      await expect(service.create(dto(), user)).resolves.toBeDefined();
      expect(prisma.user.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: { not: user.id } }),
        }),
      );
    });

    it('tells the owner which pending requests nobody can review', async () => {
      prisma.attendanceRequest.findMany.mockResolvedValue([
        pendingRequest(),
        pendingRequest({ id: 'r2', status: 'APPROVED' }),
      ]);
      prisma.attendanceRequest.count.mockResolvedValue(2);
      prisma.user.findUnique.mockResolvedValue({ manager: null });
      const { data } = await service.findMine({}, user);
      expect(data.map((r) => r.reviewerAvailable)).toEqual([false, true]);
    });

    it('rejects overlapping leaves and too many pending requests', async () => {
      prisma.attendanceRequest.findFirst.mockResolvedValueOnce({ id: 'x' });
      await expect(
        service.create(
          dto({ type: 'VACATION', dateFrom: daysAgo(0), dateTo: daysAgo(-3) }),
          user,
        ),
      ).rejects.toBeInstanceOf(ConflictException);

      prisma.attendanceRequest.count.mockResolvedValueOnce(20);
      await expect(service.create(dto(), user)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('review', () => {
    it('approves a correction and applies it in the same transaction', async () => {
      const requestedAt = new Date(Date.now() - HOUR);
      prisma.attendanceRequest.findUnique.mockResolvedValue(
        pendingRequest({
          type: 'PUNCH_CORRECTION',
          punchType: 'CHECK_IN',
          requestedAt,
        }),
      );
      await service.approve(REQUEST_ID, { comment: 'ok' }, supervisor);
      expect(prisma.attendanceRequest.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: REQUEST_ID, status: 'PENDING' },
          data: expect.objectContaining({
            status: 'APPROVED',
            reviewedAs: 'HR',
            reviewedById: supervisor.id,
          }),
        }),
      );
      expect(punches.applyCorrection).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({
          requestId: REQUEST_ID,
          punchType: 'CHECK_IN',
          requestedAt,
        }),
        supervisor,
      );
    });

    it('forbids reviewing own requests and foreign branches', async () => {
      prisma.attendanceRequest.findUnique.mockResolvedValue(
        pendingRequest({ userId: supervisor.id }),
      );
      await expect(
        service.approve(REQUEST_ID, {}, supervisor),
      ).rejects.toBeInstanceOf(ForbiddenException);

      prisma.attendanceRequest.findUnique.mockResolvedValue(pendingRequest());
      await expect(
        service.reject(REQUEST_ID, { comment: 'No' }, foreignSupervisor),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.attendanceRequest.updateMany).not.toHaveBeenCalled();
    });

    it('lets the direct manager review without permission or branch', async () => {
      prisma.attendanceRequest.findUnique.mockResolvedValue(pendingRequest());
      await service.approve(REQUEST_ID, {}, manager);
      expect(prisma.attendanceRequest.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          // Re-checked when claiming: a new manager makes it a 409.
          where: {
            id: REQUEST_ID,
            status: 'PENDING',
            user: { managerId: manager.id },
          },
          data: expect.objectContaining({
            reviewedAs: 'MANAGER',
            reviewedById: manager.id,
          }),
        }),
      );
    });

    it.each([
      ["the manager's manager", 'boss-0'],
      ['a coworker', 'user-2'],
    ])('forbids %s without attendance:approve', async (_label, id) => {
      prisma.attendanceRequest.findUnique.mockResolvedValue(pendingRequest());
      const actor = { ...user, id };
      await expect(
        service.approve(REQUEST_ID, {}, actor),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.reject(REQUEST_ID, { comment: 'No' }, actor),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.attendanceRequest.updateMany).not.toHaveBeenCalled();
    });

    it('forbids somebody who is no longer the manager', async () => {
      prisma.attendanceRequest.findUnique.mockResolvedValue(
        pendingRequest({ user: { managerId: 'boss-2' } }),
      );
      await expect(
        service.approve(REQUEST_ID, {}, manager),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects with 409 when the manager changes meanwhile', async () => {
      prisma.attendanceRequest.findUnique.mockResolvedValue(pendingRequest());
      prisma.attendanceRequest.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.approve(REQUEST_ID, {}, manager),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(punches.applyCorrection).not.toHaveBeenCalled();
    });

    it('rejects a request somebody already reviewed', async () => {
      prisma.attendanceRequest.findUnique.mockResolvedValue(pendingRequest());
      prisma.attendanceRequest.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.reject(REQUEST_ID, { comment: 'No' }, supervisor),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('lets only the owner cancel, and only while pending', async () => {
      prisma.attendanceRequest.findUnique.mockResolvedValue({
        userId: 'user-2',
      });
      await expect(service.cancel(REQUEST_ID, user)).rejects.toBeInstanceOf(
        NotFoundException,
      );

      prisma.attendanceRequest.findUnique.mockResolvedValue({
        userId: user.id,
      });
      prisma.attendanceRequest.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.cancel(REQUEST_ID, user)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('inbox', () => {
    const where = () =>
      (
        prisma.attendanceRequest.findMany.mock.calls[0] as [
          { where: { AND: unknown[] } },
        ]
      )[0].where;

    it('defaults to the team and keeps the search', async () => {
      await service.findAll({ search: 'ana' }, manager);
      expect(where().AND).toHaveLength(2);
      expect(where().AND[1]).toEqual({ user: { managerId: manager.id } });
      expect(JSON.stringify(where().AND[0])).toContain('ana');
    });

    it('needs attendance:approve for the branch inbox', async () => {
      await expect(
        service.findAll({ scope: AttendanceRequestScope.BRANCH }, manager),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.attendanceRequest.findMany).not.toHaveBeenCalled();

      await service.findAll({ branchId: BRANCH_ID }, supervisor);
      expect(where().AND[1]).toEqual({ branchId: BRANCH_ID });
    });

    it('marks what the actor can review', async () => {
      const row = (id: string, managerId: string, status = 'PENDING') =>
        pendingRequest({
          id,
          status,
          user: { id: 'user-1', name: 'x', manager: { id: managerId } },
        });
      prisma.attendanceRequest.findMany.mockResolvedValue([
        row('a', manager.id),
        row('b', 'other'),
        row('c', manager.id, 'APPROVED'),
      ]);
      const { data } = await service.findAll({}, manager);
      expect(data.map((r) => r.canReview)).toEqual([true, false, false]);
    });

    it('counts only the team without attendance:approve', async () => {
      prisma.attendanceRequest.count.mockResolvedValue(2);
      await expect(
        service.pendingCount({ branchId: BRANCH_ID }, manager),
      ).resolves.toEqual({ count: 2, teamCount: 2 });
      expect(prisma.attendanceRequest.count).toHaveBeenCalledTimes(1);
    });
  });

  describe('attachment', () => {
    it('serves the owner and a reviewer of the branch, 404 to anyone else', async () => {
      prisma.attendanceRequest.findUnique.mockResolvedValue({
        userId: user.id,
        branchId: BRANCH_ID,
        attachmentPublicId: ATTACHMENT,
        user: { managerId: manager.id },
      });
      await service.getAttachmentUrl(REQUEST_ID, user);
      await service.getAttachmentUrl(REQUEST_ID, supervisor);
      await service.getAttachmentUrl(REQUEST_ID, manager);
      expect(cloudinary.getSignedImageUrl).toHaveBeenCalledTimes(3);

      await expect(
        service.getAttachmentUrl(REQUEST_ID, foreignSupervisor),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.getAttachmentUrl(REQUEST_ID, { ...user, id: 'user-3' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('only accepts uuid ids under the user folder', () => {
      expect(ownsRequestAttachment('user-1', ATTACHMENT)).toBe(true);
      expect(
        ownsRequestAttachment('user-1', 'attendance-requests/user-1/x'),
      ).toBe(false);
      expect(
        ownsRequestAttachment('user-1', `attendance/user-1/${RECORD_ID}`),
      ).toBe(false);
    });
  });
});
