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
import { CreateAttendanceRequestDto } from '../dto/attendance-request.dto';
import { toLocalDate } from '../utils/work-sessions.util';
import { AttendancePunchService } from './attendance-punch.service';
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
  ...overrides,
});

describe('AttendanceRequestsService', () => {
  let service: AttendanceRequestsService;
  let punches: {
    applyCorrection: jest.Mock;
    assertUserBelongsToBranch: jest.Mock;
  };
  let cloudinary: { getSignedImageUrl: jest.Mock };
  let prisma: {
    $transaction: jest.Mock;
    branch: { findUnique: jest.Mock };
    attendanceRecord: { findUnique: jest.Mock };
    attendanceRequest: {
      count: jest.Mock;
      create: jest.Mock;
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      findUniqueOrThrow: jest.Mock;
      updateMany: jest.Mock;
    };
  };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
      branch: { findUnique: jest.fn().mockResolvedValue({ isActive: true }) },
      attendanceRecord: { findUnique: jest.fn() },
      attendanceRequest: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn((args: { data: Record<string, unknown> }) => ({
          ...pendingRequest(),
          ...args.data,
        })),
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn().mockResolvedValue(pendingRequest()),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    punches = {
      applyCorrection: jest.fn().mockResolvedValue({ id: RECORD_ID }),
      assertUserBelongsToBranch: jest.fn().mockResolvedValue(undefined),
    };
    cloudinary = {
      getSignedImageUrl: jest.fn().mockReturnValue({ url: 'u', expiresAt: 0 }),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        AttendanceRequestsService,
        { provide: PrismaService, useValue: prisma },
        { provide: CloudinaryService, useValue: cloudinary },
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

  describe('attachment', () => {
    it('serves the owner and a reviewer of the branch, 404 to anyone else', async () => {
      prisma.attendanceRequest.findUnique.mockResolvedValue({
        userId: user.id,
        branchId: BRANCH_ID,
        attachmentPublicId: ATTACHMENT,
      });
      await service.getAttachmentUrl(REQUEST_ID, user);
      await service.getAttachmentUrl(REQUEST_ID, supervisor);
      expect(cloudinary.getSignedImageUrl).toHaveBeenCalledTimes(2);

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
