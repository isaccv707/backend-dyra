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
  AttendancePunchService,
  fitsBetween,
} from './attendance-punch.service';
import { AttendanceContextService } from './attendance-context.service';
import { PunchAttendanceDto } from '../dto/punch-attendance.dto';

const BRANCH_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_BRANCH_ID = '33333333-3333-4333-8333-333333333333';
const RECORD_ID = '22222222-2222-4222-8222-222222222222';
const HOUR = 60 * 60 * 1000;

const user = {
  id: 'user-1',
  name: 'Recepción',
  branches: [{ id: BRANCH_ID, name: 'Centro' }],
} as RequestUser;
const supervisor = {
  id: 'sup-1',
  name: 'Supervisor',
  branches: [{ id: BRANCH_ID, name: 'Centro' }],
} as RequestUser;

const branch = {
  id: BRANCH_ID,
  name: 'Centro',
  isActive: true,
  latitude: 20.676944,
  longitude: -103.347222,
  geofenceRadiusM: 150,
};

const punchDto = (
  overrides: Partial<PunchAttendanceDto> = {},
): PunchAttendanceDto => ({
  type: 'CHECK_IN',
  branchId: BRANCH_ID,
  latitude: branch.latitude,
  longitude: branch.longitude,
  accuracyM: 12,
  ...overrides,
});

const PHOTO_ID = `attendance/${'user-1'}/7c9e6679-7425-40de-944b-e07fc1f90ae7`;

describe('AttendancePunchService', () => {
  let service: AttendancePunchService;
  let cloudinary: { privateImageExists: jest.Mock };
  let context: {
    getPolicy: jest.Mock;
    getPolicies: jest.Mock;
    findBranchSites: jest.Mock;
    findRemoteBases: jest.Mock;
    findAssignment: jest.Mock;
  };
  let prisma: {
    $transaction: jest.Mock;
    $executeRaw: jest.Mock;
    branch: { findUnique: jest.Mock; findMany: jest.Mock };
    user: { findUnique: jest.Mock };
    attendanceRecord: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
      findUnique: jest.Mock;
      findUniqueOrThrow: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
  };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
      $executeRaw: jest.fn().mockResolvedValue(1),
      branch: {
        findUnique: jest.fn().mockResolvedValue(branch),
        findMany: jest.fn().mockResolvedValue([branch]),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({
          isActive: true,
          branches: [{ id: BRANCH_ID }],
        }),
      },
      attendanceRecord: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        create: jest.fn(({ data }: { data: unknown }) => Promise.resolve(data)),
        update: jest.fn(({ data }: { data: unknown }) => Promise.resolve(data)),
      },
    };

    context = {
      getPolicy: jest.fn().mockResolvedValue({
        photoMode: 'OFF',
        noteMode: 'OPTIONAL',
        remoteRequiresBase: false,
      }),
      getPolicies: jest.fn().mockResolvedValue(
        new Map([
          [
            BRANCH_ID,
            {
              photoMode: 'OFF',
              noteMode: 'OPTIONAL',
              remoteRequiresBase: false,
            },
          ],
        ]),
      ),
      findBranchSites: jest.fn().mockResolvedValue([]),
      findRemoteBases: jest.fn().mockResolvedValue([]),
      findAssignment: jest.fn().mockResolvedValue(null),
    };

    cloudinary = { privateImageExists: jest.fn().mockResolvedValue(true) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        AttendancePunchService,
        { provide: PrismaService, useValue: prisma },
        { provide: AttendanceContextService, useValue: context },
        { provide: CloudinaryService, useValue: cloudinary },
      ],
    }).compile();
    service = moduleRef.get(AttendancePunchService);
  });

  describe('punch', () => {
    it('stores a VALID check-in with server time and request meta', async () => {
      const result = await service.punch(punchDto(), user, {
        ipAddress: '10.0.0.1',
        userAgent: 'jest',
      });

      expect(prisma.$executeRaw).toHaveBeenCalled();
      expect(result).toMatchObject({
        type: 'CHECK_IN',
        source: 'DEVICE',
        status: 'VALID',
        withinGeofence: true,
        flags: [],
        userId: user.id,
        branchId: BRANCH_ID,
        ipAddress: '10.0.0.1',
        userAgent: 'jest',
        workMode: 'ONSITE',
        zoneId: null,
      });
      expect(result!.recordedAt).toBeInstanceOf(Date);
    });

    it('stores the matched extra branch site', async () => {
      context.findBranchSites.mockResolvedValue([
        {
          id: 'site-1',
          kind: 'BRANCH_SITE',
          name: 'Obra',
          latitude: 20.673236,
          longitude: -103.358964,
          radiusM: 100,
          branchId: BRANCH_ID,
        },
      ]);
      const result = await service.punch(
        punchDto({ latitude: 20.673236, longitude: -103.358964 }),
        user,
        {},
      );
      expect(result).toMatchObject({
        status: 'VALID',
        zoneId: 'site-1',
        flags: [],
      });
    });

    it('does not flag a remote day outside the branch', async () => {
      context.findAssignment.mockResolvedValue({
        workMode: 'REMOTE',
        remoteWeekdays: [],
      });
      const result = await service.punch(
        punchDto({ latitude: 20.673236, longitude: -103.358964 }),
        user,
        {},
      );
      expect(result).toMatchObject({
        status: 'VALID',
        workMode: 'REMOTE',
        flags: [],
      });
    });

    it('flags MISSING_EVIDENCE when a remote punch lacks the required note', async () => {
      context.findAssignment.mockResolvedValue({
        workMode: 'REMOTE',
        remoteWeekdays: [],
      });
      context.getPolicy.mockResolvedValue({
        photoMode: 'OFF',
        noteMode: 'REQUIRED_WHEN_FLAGGED',
        remoteRequiresBase: false,
      });
      const result = await service.punch(punchDto(), user, {});
      expect(result).toMatchObject({
        status: 'FLAGGED',
        flags: ['MISSING_EVIDENCE'],
      });
    });

    it('rejects a punch without the photo the branch always asks for (400)', async () => {
      context.getPolicy.mockResolvedValue({
        photoMode: 'ALWAYS',
        noteMode: 'OFF',
        remoteRequiresBase: false,
      });
      await expect(service.punch(punchDto(), user, {})).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
    });

    it('stores an own photo', async () => {
      const result = await service.punch(
        punchDto({ photoPublicId: PHOTO_ID }),
        user,
        {},
      );
      expect(result).toMatchObject({ photoPublicId: PHOTO_ID });
    });

    it('rejects a photo that was never uploaded (400)', async () => {
      cloudinary.privateImageExists.mockResolvedValue(false);
      await expect(
        service.punch(punchDto({ photoPublicId: PHOTO_ID }), user, {}),
      ).rejects.toThrow(BadRequestException);
      expect(cloudinary.privateImageExists).toHaveBeenCalledWith(PHOTO_ID);
      expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
    });

    it('rejects a photo already used in another punch (409)', async () => {
      prisma.attendanceRecord.findFirst.mockImplementation(
        ({ where }: { where: { photoPublicId?: string } }) =>
          Promise.resolve(
            where.photoPublicId === PHOTO_ID ? { id: 'old' } : null,
          ),
      );
      await expect(
        service.punch(punchDto({ photoPublicId: PHOTO_ID }), user, {}),
      ).rejects.toThrow(/ya se usó/);
      expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
    });

    it('rejects a photo id issued to another user (400)', async () => {
      await expect(
        service.punch(
          punchDto({
            photoPublicId:
              'attendance/user-2/7c9e6679-7425-40de-944b-e07fc1f90ae7',
          }),
          user,
          {},
        ),
      ).rejects.toThrow('La foto no corresponde a tu usuario');
      await expect(
        service.punch(
          punchDto({ photoPublicId: 'safeguards/device-x-signed' }),
          user,
          {},
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('lets an open session start and end a pause', async () => {
      const checkIn = {
        type: 'CHECK_IN',
        recordedAt: new Date(Date.now() - 3 * HOUR),
      };
      prisma.attendanceRecord.findFirst.mockResolvedValue(checkIn);
      await expect(
        service.punch(punchDto({ type: 'BREAK_START' }), user, {}),
      ).resolves.toMatchObject({ type: 'BREAK_START' });

      prisma.attendanceRecord.findFirst
        .mockResolvedValueOnce({
          type: 'BREAK_START',
          recordedAt: new Date(Date.now() - HOUR),
        })
        .mockResolvedValueOnce(checkIn);
      await expect(
        service.punch(punchDto({ type: 'BREAK_END' }), user, {}),
      ).resolves.toMatchObject({ type: 'BREAK_END' });
    });

    it('rejects a punch less than a minute after the previous one (409)', async () => {
      prisma.attendanceRecord.findFirst.mockResolvedValue({
        type: 'CHECK_IN',
        recordedAt: new Date(Date.now() - 5_000),
      });
      await expect(
        service.punch(punchDto({ type: 'CHECK_OUT' }), user, {}),
      ).rejects.toThrow(/Espera \d+ s/);
      expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
    });

    it('flags SUSPICIOUS_LOCATION on a 0 m accuracy reading', async () => {
      const result = await service.punch(punchDto({ accuracyM: 0 }), user, {});
      expect(result).toMatchObject({
        status: 'FLAGGED',
        flags: ['SUSPICIOUS_LOCATION'],
      });
    });

    it('flags SUSPICIOUS_LOCATION on impossible travel since the last punch', async () => {
      // ~120 km away five minutes ago.
      prisma.attendanceRecord.findMany.mockResolvedValue([
        {
          latitude: 19.7,
          longitude: -103.46,
          recordedAt: new Date(Date.now() - 5 * 60_000),
        },
      ]);
      const result = await service.punch(punchDto(), user, {});
      expect(result!.flags).toContain('SUSPICIOUS_LOCATION');
    });

    it('does not flag a plausible trip since the last punch', async () => {
      prisma.attendanceRecord.findMany.mockResolvedValue([
        {
          latitude: 20.72,
          longitude: -103.38,
          recordedAt: new Date(Date.now() - 2 * HOUR),
        },
      ]);
      const result = await service.punch(punchDto(), user, {});
      expect(result!.flags).toEqual([]);
    });

    it('reports when the next punch is allowed', async () => {
      prisma.attendanceRecord.findFirst.mockResolvedValue({
        type: 'CHECK_IN',
        recordedAt: new Date(Date.now() - 10_000),
      });
      const status = await service.getStatus(user);
      expect(status.nextPunchAt).toBeInstanceOf(Date);
      expect(status.nextPunchAt!.getTime()).toBeGreaterThan(Date.now());
    });

    it('rejects a pause without an open session (409)', async () => {
      await expect(
        service.punch(punchDto({ type: 'BREAK_START' }), user, {}),
      ).rejects.toThrow(ConflictException);
    });

    it('stores FLAGGED instead of rejecting outside the geofence', async () => {
      const result = await service.punch(
        punchDto({ latitude: 20.673236, longitude: -103.358964 }),
        user,
        {},
      );
      expect(result).toMatchObject({
        status: 'FLAGGED',
        withinGeofence: false,
        flags: ['OUTSIDE_GEOFENCE'],
      });
    });

    it('rejects a second check-in while one is open (409)', async () => {
      prisma.attendanceRecord.findFirst.mockResolvedValue({
        type: 'CHECK_IN',
        recordedAt: new Date(Date.now() - 2 * HOUR),
      });
      await expect(service.punch(punchDto(), user, {})).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
    });

    it('rejects a check-out without an open check-in (409)', async () => {
      await expect(
        service.punch(punchDto({ type: 'CHECK_OUT' }), user, {}),
      ).rejects.toThrow('No tienes una entrada abierta');
    });

    it('rejects a branch outside the user scope (403)', async () => {
      await expect(
        service.punch(punchDto({ branchId: OTHER_BRANCH_ID }), user, {}),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects an inactive branch (404)', async () => {
      prisma.branch.findUnique.mockResolvedValue({
        ...branch,
        isActive: false,
      });
      await expect(service.punch(punchDto(), user, {})).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('getStatus', () => {
    it('offers CHECK_OUT while a check-in is open', async () => {
      const recordedAt = new Date(Date.now() - HOUR);
      prisma.attendanceRecord.findFirst.mockResolvedValue({
        type: 'CHECK_IN',
        recordedAt,
      });
      const status = await service.getStatus(user);
      expect(status).toMatchObject({
        nextType: 'CHECK_OUT',
        allowedTypes: ['BREAK_START', 'CHECK_OUT'],
        dayState: 'WORKING',
        openSince: recordedAt,
        workMode: 'ONSITE',
        todayMode: 'ONSITE',
      });
      expect(status.branches[0]).toMatchObject({
        id: BRANCH_ID,
        sites: [],
        policy: { photoMode: 'OFF' },
      });
      expect(prisma.branch.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { isActive: true, id: { in: [BRANCH_ID] } },
        }),
      );
    });
  });

  describe('createManual', () => {
    const manual = {
      userId: user.id,
      branchId: BRANCH_ID,
      type: 'CHECK_OUT' as const,
      recordedAt: new Date(Date.now() - HOUR).toISOString(),
      reason: 'Olvidó checar su salida',
    };

    it('creates a MANUAL punch that fits the sequence', async () => {
      prisma.attendanceRecord.findFirst
        .mockResolvedValueOnce({
          type: 'CHECK_IN',
          recordedAt: new Date(
            new Date(manual.recordedAt).getTime() - 4 * HOUR,
          ),
        })
        .mockResolvedValueOnce(null);
      const result = await service.createManual(manual, supervisor);
      expect(result).toMatchObject({
        source: 'MANUAL',
        createdById: supervisor.id,
        adjustmentReason: manual.reason,
      });
    });

    it('rejects a punch that breaks the sequence (409)', async () => {
      prisma.attendanceRecord.findFirst
        .mockResolvedValueOnce({ type: 'CHECK_OUT', recordedAt: new Date(0) })
        .mockResolvedValueOnce(null);
      await expect(service.createManual(manual, supervisor)).rejects.toThrow(
        ConflictException,
      );
    });

    it('forbids manual punches for oneself', async () => {
      await expect(
        service.createManual({ ...manual, userId: supervisor.id }, supervisor),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('adjust', () => {
    const stored = {
      id: RECORD_ID,
      userId: user.id,
      branchId: BRANCH_ID,
      status: 'FLAGGED',
      recordedAt: new Date('2026-10-13T15:10:00Z'),
      originalRecordedAt: null,
    };

    beforeEach(() => {
      prisma.attendanceRecord.findUnique.mockResolvedValue(stored);
    });

    it('approves without a new time (VALID)', async () => {
      const result = await service.adjust(
        RECORD_ID,
        { reason: 'Visita a domicilio' },
        supervisor,
      );
      expect(result).toMatchObject({
        status: 'VALID',
        adjustedById: supervisor.id,
      });
    });

    it('approves without a reason', async () => {
      await expect(
        service.adjust(RECORD_ID, {}, supervisor),
      ).resolves.toMatchObject({
        status: 'VALID',
        adjustmentReason: undefined,
      });
    });

    it('rejects a punch with a reason (REJECTED)', async () => {
      await expect(
        service.adjust(RECORD_ID, { reject: true }, supervisor),
      ).rejects.toThrow(/motivo del rechazo/);
      const result = await service.adjust(
        RECORD_ID,
        { reject: true, reason: 'Checó desde su casa' },
        supervisor,
      );
      expect(result).toMatchObject({
        status: 'REJECTED',
        adjustmentReason: 'Checó desde su casa',
        adjustedById: supervisor.id,
      });
    });

    it('needs a reason to correct the time', async () => {
      await expect(
        service.adjust(
          RECORD_ID,
          { recordedAt: '2026-10-13T15:00:00Z' },
          supervisor,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('restores a rejected punch only if it fits the sequence (409)', async () => {
      prisma.attendanceRecord.findUnique.mockResolvedValue({
        ...stored,
        type: 'CHECK_IN',
        status: 'REJECTED',
      });
      // An open check-in an hour before: a second one does not fit.
      prisma.attendanceRecord.findFirst
        .mockResolvedValueOnce({
          type: 'CHECK_IN',
          recordedAt: new Date('2026-10-13T14:10:00Z'),
        })
        .mockResolvedValueOnce(null);
      await expect(service.adjust(RECORD_ID, {}, supervisor)).rejects.toThrow(
        /No se puede restaurar/,
      );

      prisma.attendanceRecord.findFirst.mockResolvedValue(null);
      await expect(
        service.adjust(RECORD_ID, {}, supervisor),
      ).resolves.toMatchObject({ status: 'VALID' });
    });

    it('moves the time keeping the original (ADJUSTED)', async () => {
      prisma.attendanceRecord.findFirst
        .mockResolvedValueOnce({
          type: 'CHECK_OUT',
          recordedAt: new Date('2026-10-12T23:00:00Z'),
        })
        .mockResolvedValueOnce({
          type: 'CHECK_OUT',
          recordedAt: new Date('2026-10-13T23:00:00Z'),
        });
      const result = await service.adjust(
        RECORD_ID,
        { recordedAt: '2026-10-13T15:00:00Z', reason: 'Llegó a las 9:00' },
        supervisor,
      );
      expect(result).toMatchObject({
        status: 'ADJUSTED',
        originalRecordedAt: stored.recordedAt,
        recordedAt: new Date('2026-10-13T15:00:00Z'),
      });
    });

    it('rejects a time that reorders punches (409)', async () => {
      prisma.attendanceRecord.findFirst
        .mockResolvedValueOnce({
          type: 'CHECK_OUT',
          recordedAt: new Date('2026-10-12T23:00:00Z'),
        })
        .mockResolvedValueOnce({
          type: 'CHECK_OUT',
          recordedAt: new Date('2026-10-13T23:00:00Z'),
        });
      await expect(
        service.adjust(
          RECORD_ID,
          { recordedAt: '2026-10-14T01:00:00Z', reason: 'Hora equivocada' },
          supervisor,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('forbids reviewing own punches', async () => {
      await expect(
        service.adjust(RECORD_ID, { reason: 'Me equivoqué' }, user),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('createManual', () => {
    const manualDto = {
      userId: 'user-1',
      branchId: BRANCH_ID,
      type: 'CHECK_IN' as const,
      recordedAt: new Date(Date.now() - 5 * HOUR).toISOString(),
      reason: 'Llegó a las 9 y no checó',
    };

    it('names the same-type punch to adjust instead of adding another (409)', async () => {
      prisma.attendanceRecord.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: RECORD_ID,
          type: 'CHECK_IN',
          recordedAt: new Date(Date.now() - HOUR),
        });
      const error = await service
        .createManual(manualDto, supervisor)
        .catch((e: ConflictException) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        message: expect.stringMatching(/ya tiene una entrada a las/),
        conflictRecord: { id: RECORD_ID, type: 'CHECK_IN' },
      });
      expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
    });
  });

  describe('applyCorrection', () => {
    const correction = {
      requestId: 'req-1',
      userId: user.id,
      branchId: BRANCH_ID,
      punchType: 'CHECK_OUT' as const,
      requestedAt: new Date(Date.now() - HOUR),
      requestedEndAt: null as Date | null,
      targetRecordId: null,
      reason: 'Olvidé checar',
    };

    it('creates the forgotten punch linked to the request', async () => {
      prisma.attendanceRecord.findFirst
        .mockResolvedValueOnce({
          type: 'CHECK_IN',
          recordedAt: new Date(
            new Date(correction.requestedAt).getTime() - 4 * HOUR,
          ),
        })
        .mockResolvedValueOnce(null);
      const result = await service.applyCorrection(
        prisma as never,
        correction,
        supervisor,
      );
      expect(result).toMatchObject([
        { source: 'MANUAL', requestId: 'req-1', createdById: supervisor.id },
      ]);
    });

    it('creates check-in and check-out of a forgotten shift', async () => {
      const start = new Date(Date.now() - 10 * HOUR);
      const end = new Date(Date.now() - 2 * HOUR);
      const result = await service.applyCorrection(
        prisma as never,
        {
          ...correction,
          punchType: 'CHECK_IN',
          requestedAt: start,
          requestedEndAt: end,
        },
        supervisor,
      );
      expect(result).toMatchObject([
        { type: 'CHECK_IN', recordedAt: start, requestId: 'req-1' },
        { type: 'CHECK_OUT', recordedAt: end, requestId: 'req-1' },
      ]);
    });

    it('rejects a forgotten shift over existing punches (409)', async () => {
      prisma.attendanceRecord.count.mockResolvedValue(1);
      await expect(
        service.applyCorrection(
          prisma as never,
          {
            ...correction,
            punchType: 'CHECK_IN',
            requestedAt: new Date(Date.now() - 10 * HOUR),
            requestedEndAt: new Date(Date.now() - 2 * HOUR),
          },
          supervisor,
        ),
      ).rejects.toThrow(/Ya tienes checadas en ese horario/);
      expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
    });

    it('explains a check-out without an open check-in', async () => {
      prisma.attendanceRecord.findFirst
        .mockResolvedValueOnce({ type: 'CHECK_OUT', recordedAt: new Date(0) })
        .mockResolvedValueOnce(null);
      await expect(
        service.assertCorrectionFits(prisma as never, correction),
      ).rejects.toThrow(/solicita la jornada completa/);
    });

    it('rejects a check-out over 16 h after its check-in, pauses in between (409)', async () => {
      const ago = (hours: number) => new Date(Date.now() - hours * HOUR);
      prisma.attendanceRecord.findFirst.mockImplementation(
        ({ where }: { where: { type?: string; recordedAt: object } }) =>
          Promise.resolve(
            'gt' in where.recordedAt
              ? null
              : where.type === 'CHECK_IN'
                ? { type: 'CHECK_IN', recordedAt: ago(20) }
                : { type: 'BREAK_END', recordedAt: ago(14) },
          ),
      );
      await expect(
        service.createManual(
          {
            userId: user.id,
            branchId: BRANCH_ID,
            type: 'CHECK_OUT',
            recordedAt: ago(1).toISOString(),
            reason: 'Olvidó checar',
          },
          supervisor,
        ),
      ).rejects.toThrow(/más de 16 horas de la entrada/);
      expect(prisma.attendanceRecord.create).not.toHaveBeenCalled();
    });

    it('never revives a punch a supervisor rejected (409)', async () => {
      prisma.attendanceRecord.findUnique.mockResolvedValue({
        id: RECORD_ID,
        userId: user.id,
        recordedAt: new Date(Date.now() - 5 * HOUR),
        status: 'REJECTED',
      });
      await expect(
        service.applyCorrection(
          prisma as never,
          {
            requestId: 'req-1',
            userId: user.id,
            branchId: BRANCH_ID,
            punchType: 'CHECK_IN',
            requestedAt: new Date(Date.now() - 6 * HOUR),
            requestedEndAt: null,
            targetRecordId: RECORD_ID,
            reason: 'Hora equivocada',
          },
          supervisor,
        ),
      ).rejects.toThrow(/rechazó esa checada/);
      expect(prisma.attendanceRecord.update).not.toHaveBeenCalled();
    });

    it('rejects a correction that breaks the sequence (409)', async () => {
      prisma.attendanceRecord.findFirst
        .mockResolvedValueOnce({ type: 'CHECK_OUT', recordedAt: new Date(0) })
        .mockResolvedValueOnce(null);
      await expect(
        service.applyCorrection(prisma as never, correction, supervisor),
      ).rejects.toThrow(ConflictException);
    });

    it("refuses to move a punch that isn't the requester's (409)", async () => {
      prisma.attendanceRecord.findUnique.mockResolvedValue({
        id: RECORD_ID,
        userId: 'someone-else',
        recordedAt: new Date(0),
      });
      await expect(
        service.applyCorrection(
          prisma as never,
          { ...correction, targetRecordId: RECORD_ID },
          supervisor,
        ),
      ).rejects.toThrow(ConflictException);
      expect(prisma.attendanceRecord.update).not.toHaveBeenCalled();
    });
  });
});

describe('fitsBetween', () => {
  const at = new Date('2026-11-13T18:00:00Z');
  const ref = (
    type: 'CHECK_IN' | 'CHECK_OUT' | 'BREAK_START' | 'BREAK_END',
    hours: number,
  ) => ({
    type,
    recordedAt: new Date(at.getTime() + hours * HOUR),
  });

  it('fits a forgotten pause end inside a session', () => {
    expect(
      fitsBetween(ref('BREAK_START', -1), 'BREAK_END', at, ref('CHECK_OUT', 2)),
    ).toBe(true);
  });

  it('rejects a second check-in inside an open session', () => {
    expect(fitsBetween(ref('CHECK_IN', -2), 'CHECK_IN', at, null)).toBe(false);
  });

  it('allows a check-in after a forgotten (stale) session', () => {
    expect(fitsBetween(ref('BREAK_START', -20), 'CHECK_IN', at, null)).toBe(
      true,
    );
  });

  it('rejects closing a forgotten (stale) session', () => {
    expect(fitsBetween(ref('CHECK_IN', -24), 'CHECK_OUT', at, null)).toBe(
      false,
    );
  });

  it('closes a session when the next day only kept its check-out', () => {
    const checkIn = ref('CHECK_IN', -9);
    expect(fitsBetween(checkIn, 'CHECK_OUT', at, ref('CHECK_OUT', 24))).toBe(
      true,
    );
    // Under 16 h from the check-out, but out of reach of the check-in.
    expect(fitsBetween(checkIn, 'CHECK_OUT', at, ref('CHECK_OUT', 13))).toBe(
      true,
    );
  });

  it('rejects a second check-out of the same session', () => {
    expect(
      fitsBetween(ref('CHECK_IN', -4), 'CHECK_OUT', at, ref('CHECK_OUT', 2)),
    ).toBe(false);
  });

  it('rejects a pause right before a check-in of the same session', () => {
    expect(
      fitsBetween(ref('CHECK_OUT', -1), 'BREAK_START', at, ref('CHECK_IN', 1)),
    ).toBe(false);
  });
});
