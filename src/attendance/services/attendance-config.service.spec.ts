import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from 'prisma/prisma/prisma.service';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import { AttendanceConfigService } from './attendance-config.service';
import { AttendanceContextService } from './attendance-context.service';
import { AttendanceEvidenceService } from './attendance-evidence.service';
import { AttendanceQueryService } from './attendance-query.service';

const BRANCH_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_BRANCH_ID = '33333333-3333-4333-8333-333333333333';
const TARGET_ID = '44444444-4444-4444-8444-444444444444';
const ZONE_ID = '55555555-5555-4555-8555-555555555555';
const RECORD_ID = '66666666-6666-4666-8666-666666666666';

const actor = {
  id: 'sup-1',
  name: 'Supervisor',
  branches: [{ id: BRANCH_ID, name: 'Centro' }],
} as RequestUser;

const zoneDto = {
  kind: 'BRANCH_SITE' as const,
  name: 'Edificio B',
  latitude: 20.67,
  longitude: -103.35,
  radiusM: 100,
  branchId: BRANCH_ID,
};

const DAY_MS = 24 * 60 * 60 * 1000;
const localDay = (offsetDays: number) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City',
  }).format(new Date(Date.now() + offsetDays * DAY_MS));

describe('AttendanceConfigService', () => {
  let service: AttendanceConfigService;
  let prisma: {
    $transaction: jest.Mock;
    $executeRaw: jest.Mock;
    branch: { findUnique: jest.Mock };
    user: { findUnique: jest.Mock };
    workSchedule: { findUnique: jest.Mock };
    attendanceZone: {
      findMany: jest.Mock;
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    workAssignment: {
      findFirst: jest.Mock;
      deleteMany: jest.Mock;
      updateMany: jest.Mock;
      create: jest.Mock;
    };
  };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
      $executeRaw: jest.fn().mockResolvedValue(1),
      branch: { findUnique: jest.fn().mockResolvedValue({ isActive: true }) },
      user: {
        findUnique: jest.fn().mockResolvedValue({
          isActive: true,
          branches: [{ id: BRANCH_ID }],
        }),
      },
      workSchedule: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ branchId: BRANCH_ID, isActive: true }),
      },
      attendanceZone: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        create: jest.fn(({ data }: { data: unknown }) => Promise.resolve(data)),
        update: jest.fn(({ data }: { data: unknown }) => Promise.resolve(data)),
      },
      workAssignment: {
        findFirst: jest.fn().mockResolvedValue(null),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ id: 'wa-1', effectiveTo: null, ...data }),
        ),
      },
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        AttendanceConfigService,
        { provide: PrismaService, useValue: prisma },
        { provide: AttendanceContextService, useValue: {} },
        { provide: AttendanceQueryService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(AttendanceConfigService);
  });

  describe('zones', () => {
    it('creates a branch site', async () => {
      const zone = await service.createZone(zoneDto, actor);
      expect(zone).toMatchObject({
        kind: 'BRANCH_SITE',
        userId: null,
        createdById: actor.id,
      });
    });

    it('rejects a zone of a foreign branch (403)', async () => {
      await expect(
        service.createZone({ ...zoneDto, branchId: OTHER_BRANCH_ID }, actor),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects a branch site tied to a user (400)', async () => {
      await expect(
        service.createZone({ ...zoneDto, userId: TARGET_ID }, actor),
      ).rejects.toThrow(BadRequestException);
    });

    it('requires a remote base owner from the branch', async () => {
      const remote = { ...zoneDto, kind: 'REMOTE_BASE' as const };
      await expect(service.createZone(remote, actor)).rejects.toThrow(
        BadRequestException,
      );
      prisma.user.findUnique.mockResolvedValue({
        isActive: true,
        branches: [{ id: OTHER_BRANCH_ID }],
      });
      await expect(
        service.createZone({ ...remote, userId: TARGET_ID }, actor),
      ).rejects.toThrow('El colaborador no pertenece a esta sucursal');
    });

    it('forbids registering an own remote base', async () => {
      await expect(
        service.createZone(
          { ...zoneDto, kind: 'REMOTE_BASE', userId: actor.id },
          actor,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects editing a zone of a foreign branch (403)', async () => {
      prisma.attendanceZone.findUnique.mockResolvedValue({
        branchId: OTHER_BRANCH_ID,
        userId: null,
      });
      await expect(
        service.updateZone(ZONE_ID, { radiusM: 300 }, actor),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.attendanceZone.update).not.toHaveBeenCalled();
    });
  });

  describe('assignments', () => {
    it('closes the current assignment the day before and opens a new one', async () => {
      const from = localDay(2);
      const result = await service.setAssignment(
        TARGET_ID,
        { workMode: 'HYBRID', remoteWeekdays: [5, 1], effectiveFrom: from },
        actor,
      );
      expect(result).toMatchObject({
        workMode: 'HYBRID',
        remoteWeekdays: [1, 5],
        effectiveFrom: from,
        effectiveTo: null,
      });
      const fromDate = new Date(`${from}T00:00:00.000Z`);
      expect(prisma.workAssignment.deleteMany).toHaveBeenCalledWith({
        where: { userId: TARGET_ID, effectiveFrom: { gte: fromDate } },
      });
      expect(prisma.workAssignment.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { effectiveTo: new Date(fromDate.getTime() - DAY_MS) },
        }),
      );
    });

    it('drops remote weekdays outside HYBRID', async () => {
      const result = await service.setAssignment(
        TARGET_ID,
        { workMode: 'REMOTE', remoteWeekdays: [1] },
        actor,
      );
      expect(result).toMatchObject({ workMode: 'REMOTE', remoteWeekdays: [] });
    });

    it('accepts a start up to 31 days back (late setup)', async () => {
      await expect(
        service.setAssignment(
          TARGET_ID,
          { workMode: 'REMOTE', effectiveFrom: localDay(-31) },
          actor,
        ),
      ).resolves.toMatchObject({ workMode: 'REMOTE' });
    });

    it('rejects a start more than 31 days back (400)', async () => {
      await expect(
        service.setAssignment(
          TARGET_ID,
          { workMode: 'REMOTE', effectiveFrom: localDay(-32) },
          actor,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects HYBRID without remote days (400)', async () => {
      await expect(
        service.setAssignment(TARGET_ID, { workMode: 'HYBRID' }, actor),
      ).rejects.toThrow(BadRequestException);
    });

    it('forbids changing the own work mode (403)', async () => {
      await expect(
        service.setAssignment(actor.id, { workMode: 'REMOTE' }, actor),
      ).rejects.toThrow(ForbiddenException);
    });

    it('hides users of foreign branches (404)', async () => {
      prisma.user.findUnique.mockResolvedValue({
        isActive: true,
        branches: [{ id: OTHER_BRANCH_ID }],
      });
      await expect(
        service.setAssignment(TARGET_ID, { workMode: 'REMOTE' }, actor),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.workAssignment.create).not.toHaveBeenCalled();
    });

    it('stores the schedule of the assignment', async () => {
      const result = await service.setAssignment(
        TARGET_ID,
        { workMode: 'ONSITE', scheduleId: ZONE_ID },
        actor,
      );
      expect(prisma.workAssignment.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ scheduleId: ZONE_ID }),
        }),
      );
      expect(result).toMatchObject({ scheduleId: ZONE_ID });
    });

    it('rejects an inactive schedule (404)', async () => {
      prisma.workSchedule.findUnique.mockResolvedValue({
        branchId: BRANCH_ID,
        isActive: false,
      });
      await expect(
        service.setAssignment(
          TARGET_ID,
          { workMode: 'ONSITE', scheduleId: ZONE_ID },
          actor,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('rejects a schedule of a foreign branch (403)', async () => {
      prisma.workSchedule.findUnique.mockResolvedValue({
        branchId: OTHER_BRANCH_ID,
        isActive: true,
      });
      await expect(
        service.setAssignment(
          TARGET_ID,
          { workMode: 'ONSITE', scheduleId: ZONE_ID },
          actor,
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.workAssignment.create).not.toHaveBeenCalled();
    });

    it('rejects a schedule of a branch the user is not in (400)', async () => {
      const actorTwoBranches = {
        ...actor,
        branches: [...actor.branches, { id: OTHER_BRANCH_ID, name: 'Norte' }],
      } as RequestUser;
      prisma.workSchedule.findUnique.mockResolvedValue({
        branchId: OTHER_BRANCH_ID,
        isActive: true,
      });
      await expect(
        service.setAssignment(
          TARGET_ID,
          { workMode: 'ONSITE', scheduleId: ZONE_ID },
          actorTwoBranches,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it("never replaces a shift of a branch the actor doesn't manage (403)", async () => {
      prisma.workAssignment.findFirst.mockResolvedValue({
        user: { name: 'Ana' },
      });
      const change = { workMode: 'REMOTE' as const };
      await expect(
        service.setAssignment(TARGET_ID, change, actor),
      ).rejects.toThrow(/Ana tiene un turno de otra sucursal/);
      await expect(
        service.setAssignments({ ...change, userIds: [TARGET_ID] }, actor),
      ).rejects.toThrow(ForbiddenException);
      const { where } = prisma.workAssignment.findFirst.mock.calls[0][0];
      expect(where.schedule).toEqual({ branchId: { notIn: [BRANCH_ID] } });
      expect(prisma.workAssignment.deleteMany).not.toHaveBeenCalled();
      expect(prisma.workAssignment.updateMany).not.toHaveBeenCalled();
    });

    it('lets a global actor replace any shift', async () => {
      prisma.workAssignment.findFirst.mockResolvedValue({
        user: { name: 'Ana' },
      });
      await expect(
        service.setAssignment(
          TARGET_ID,
          { workMode: 'REMOTE' },
          { ...actor, branches: [] },
        ),
      ).resolves.toMatchObject({ workMode: 'REMOTE' });
    });

    it('validates every user of a bulk assignment before writing', async () => {
      prisma.user.findUnique
        .mockResolvedValueOnce({
          isActive: true,
          branches: [{ id: BRANCH_ID }],
        })
        .mockResolvedValueOnce(null);
      await expect(
        service.setAssignments(
          { userIds: [TARGET_ID, ZONE_ID], workMode: 'REMOTE' },
          actor,
        ),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });
});

describe('AttendanceEvidenceService', () => {
  let service: AttendanceEvidenceService;
  let findUnique: jest.Mock;
  let cloudinary: {
    generateSignedPrivateImageUploadParams: jest.Mock;
    getSignedImageUrl: jest.Mock;
  };

  beforeEach(async () => {
    findUnique = jest.fn();
    cloudinary = {
      generateSignedPrivateImageUploadParams: jest.fn((publicId: string) => ({
        publicId,
      })),
      getSignedImageUrl: jest.fn().mockReturnValue({ url: 'https://x' }),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        AttendanceEvidenceService,
        {
          provide: PrismaService,
          useValue: { attendanceRecord: { findUnique } },
        },
        { provide: CloudinaryService, useValue: cloudinary },
      ],
    }).compile();
    service = moduleRef.get(AttendanceEvidenceService);
  });

  it('signs a selfie under the user folder', () => {
    const params = service.createPhotoSignature(actor) as {
      publicId: string;
    };
    expect(params.publicId).toMatch(
      new RegExp(`^attendance/${actor.id}/[0-9a-f-]{36}$`),
    );
  });

  it('serves the photo of a record of the actor branches', async () => {
    findUnique.mockResolvedValue({
      userId: 'user-1',
      branchId: BRANCH_ID,
      photoPublicId: 'attendance/user-1/7c9e6679-7425-40de-944b-e07fc1f90ae7',
    });
    await expect(service.getPhotoUrl(RECORD_ID, actor)).resolves.toEqual({
      url: 'https://x',
    });
  });

  it('rejects a record of a foreign branch (403)', async () => {
    findUnique.mockResolvedValue({
      userId: 'user-1',
      branchId: OTHER_BRANCH_ID,
      photoPublicId: 'attendance/user-1/7c9e6679-7425-40de-944b-e07fc1f90ae7',
    });
    await expect(service.getPhotoUrl(RECORD_ID, actor)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('never signs a stored id outside the owner folder (404)', async () => {
    findUnique.mockResolvedValue({
      userId: 'user-1',
      branchId: BRANCH_ID,
      photoPublicId: 'safeguards/device-1-signed',
    });
    await expect(service.getPhotoUrl(RECORD_ID, actor)).rejects.toThrow(
      NotFoundException,
    );
    expect(cloudinary.getSignedImageUrl).not.toHaveBeenCalled();
  });
});
