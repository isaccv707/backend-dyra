-- AlterEnum
ALTER TYPE "AttendanceFlag" ADD VALUE 'SUSPICIOUS_LOCATION';

-- AlterTable
ALTER TABLE "attendance_requests" ADD COLUMN "requested_end_at" TIMESTAMP(3);
