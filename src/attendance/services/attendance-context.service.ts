import { Injectable } from '@nestjs/common';
import { AttendanceZoneKind, Prisma } from '@prisma/client';
import { PrismaService } from 'prisma/prisma/prisma.service';
import { ATTENDANCE_POLICY_DEFAULTS } from '../attendance.constants';
import { dateOnlyToDate } from '../utils/day-mode.util';
import { GeoZone } from '../utils/punch-rules.util';

type Db = PrismaService | Prisma.TransactionClient;

export const ZONE_SELECT = {
  id: true,
  kind: true,
  name: true,
  latitude: true,
  longitude: true,
  radiusM: true,
  branchId: true,
} satisfies Prisma.AttendanceZoneSelect;

export type ZoneRow = Prisma.AttendanceZoneGetPayload<{
  select: typeof ZONE_SELECT;
}>;

export const POLICY_SELECT = {
  photoMode: true,
  noteMode: true,
  remoteRequiresBase: true,
  overtimeThresholdMin: true,
} satisfies Prisma.AttendancePolicySelect;

export type EffectivePolicy = Prisma.AttendancePolicyGetPayload<{
  select: typeof POLICY_SELECT;
}>;

export const ASSIGNMENT_SELECT = {
  id: true,
  workMode: true,
  remoteWeekdays: true,
  effectiveFrom: true,
  effectiveTo: true,
  scheduleId: true,
  schedule: {
    select: {
      id: true,
      name: true,
      branchId: true,
      days: {
        select: {
          weekday: true,
          startMinute: true,
          endMinute: true,
          lateToleranceMin: true,
          breakMinutes: true,
        },
        orderBy: { weekday: 'asc' },
      },
    },
  },
} satisfies Prisma.WorkAssignmentSelect;

export type AssignmentWithSchedule = Prisma.WorkAssignmentGetPayload<{
  select: typeof ASSIGNMENT_SELECT;
}>;

export const toGeoZone = (zone: ZoneRow): GeoZone => ({
  id: zone.id,
  kind: zone.kind,
  name: zone.name,
  latitude: zone.latitude,
  longitude: zone.longitude,
  radiusM: zone.radiusM,
});

/** Reads the rules that apply to a punch: policy, zones and work mode. */
@Injectable()
export class AttendanceContextService {
  constructor(private readonly prisma: PrismaService) {}

  /** Branch policy, or ATTENDANCE_POLICY_DEFAULTS when it has none. */
  async getPolicy(branchId: string, db: Db = this.prisma) {
    const policy = await db.attendancePolicy.findUnique({
      where: { branchId },
      select: POLICY_SELECT,
    });
    return policy ?? { ...ATTENDANCE_POLICY_DEFAULTS };
  }

  /** Policies of several branches keyed by branch id (defaults filled in). */
  async getPolicies(
    branchIds: string[],
  ): Promise<Map<string, EffectivePolicy>> {
    const rows = await this.prisma.attendancePolicy.findMany({
      where: { branchId: { in: branchIds } },
      select: { branchId: true, ...POLICY_SELECT },
    });
    const byBranch = new Map<string, EffectivePolicy>(
      branchIds.map((id) => [id, { ...ATTENDANCE_POLICY_DEFAULTS }]),
    );
    for (const { branchId, ...policy } of rows) byBranch.set(branchId, policy);
    return byBranch;
  }

  /** Active BRANCH_SITE zones of the given branches. */
  findBranchSites(branchIds: string[], db: Db = this.prisma) {
    return db.attendanceZone.findMany({
      where: {
        kind: AttendanceZoneKind.BRANCH_SITE,
        isActive: true,
        branchId: { in: branchIds },
      },
      select: ZONE_SELECT,
      orderBy: { name: 'asc' },
    });
  }

  /** Active REMOTE_BASE zones of a user. */
  findRemoteBases(userId: string, db: Db = this.prisma) {
    return db.attendanceZone.findMany({
      where: {
        kind: AttendanceZoneKind.REMOTE_BASE,
        isActive: true,
        userId,
      },
      select: ZONE_SELECT,
      orderBy: { name: 'asc' },
    });
  }

  /** Assignments of several users overlapping [from, to] (date-only). */
  findAssignmentsInRange(userIds: string[], from: string, to: string) {
    return this.prisma.workAssignment.findMany({
      where: {
        userId: { in: userIds },
        effectiveFrom: { lte: dateOnlyToDate(to) },
        OR: [
          { effectiveTo: null },
          { effectiveTo: { gte: dateOnlyToDate(from) } },
        ],
      },
      select: { ...ASSIGNMENT_SELECT, userId: true },
      orderBy: { effectiveFrom: 'asc' },
    });
  }

  /** Assignment in force on a local day (`YYYY-MM-DD`), or null. */
  findAssignment(userId: string, dateOnly: string, db: Db = this.prisma) {
    const day = dateOnlyToDate(dateOnly);
    return db.workAssignment.findFirst({
      where: {
        userId,
        effectiveFrom: { lte: day },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: day } }],
      },
      orderBy: { effectiveFrom: 'desc' },
      select: ASSIGNMENT_SELECT,
    });
  }
}
