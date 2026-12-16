-- CreateEnum
CREATE TYPE "AttendanceReviewerRole" AS ENUM ('MANAGER', 'HR');

-- AlterTable
ALTER TABLE "attendance_requests" ADD COLUMN     "reviewed_as" "AttendanceReviewerRole";
