-- CreateEnum
CREATE TYPE "WorkMode" AS ENUM ('ONSITE', 'REMOTE', 'HYBRID');

-- CreateEnum
CREATE TYPE "DayWorkMode" AS ENUM ('ONSITE', 'REMOTE');

-- CreateEnum
CREATE TYPE "EvidenceMode" AS ENUM ('OFF', 'OPTIONAL', 'REQUIRED_WHEN_FLAGGED', 'ALWAYS');

-- CreateEnum
CREATE TYPE "AttendanceZoneKind" AS ENUM ('BRANCH_SITE', 'REMOTE_BASE');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AttendanceType" ADD VALUE 'BREAK_START';
ALTER TYPE "AttendanceType" ADD VALUE 'BREAK_END';

-- AlterEnum
ALTER TYPE "AttendanceFlag" ADD VALUE 'MISSING_EVIDENCE';

-- AlterTable
ALTER TABLE "attendance_records" ADD COLUMN     "photo_public_id" TEXT,
ADD COLUMN     "work_mode" "DayWorkMode",
ADD COLUMN     "zone_id" TEXT;

-- CreateTable
CREATE TABLE "attendance_zones" (
    "id" TEXT NOT NULL,
    "kind" "AttendanceZoneKind" NOT NULL,
    "name" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "radius_m" INTEGER NOT NULL DEFAULT 150,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "branch_id" TEXT NOT NULL,
    "user_id" TEXT,
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_zones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_policies" (
    "id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "photo_mode" "EvidenceMode" NOT NULL DEFAULT 'OFF',
    "note_mode" "EvidenceMode" NOT NULL DEFAULT 'REQUIRED_WHEN_FLAGGED',
    "remote_requires_base" BOOLEAN NOT NULL DEFAULT false,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_assignments" (
    "id" TEXT NOT NULL,
    "work_mode" "WorkMode" NOT NULL DEFAULT 'ONSITE',
    "remote_weekdays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "user_id" TEXT NOT NULL,
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "attendance_zones_branch_id_idx" ON "attendance_zones"("branch_id");

-- CreateIndex
CREATE INDEX "attendance_zones_user_id_idx" ON "attendance_zones"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_policies_branch_id_key" ON "attendance_policies"("branch_id");

-- CreateIndex
CREATE INDEX "work_assignments_user_id_effective_from_idx" ON "work_assignments"("user_id", "effective_from");

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_zone_id_fkey" FOREIGN KEY ("zone_id") REFERENCES "attendance_zones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_zones" ADD CONSTRAINT "attendance_zones_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_zones" ADD CONSTRAINT "attendance_zones_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_zones" ADD CONSTRAINT "attendance_zones_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_policies" ADD CONSTRAINT "attendance_policies_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_policies" ADD CONSTRAINT "attendance_policies_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_assignments" ADD CONSTRAINT "work_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_assignments" ADD CONSTRAINT "work_assignments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

