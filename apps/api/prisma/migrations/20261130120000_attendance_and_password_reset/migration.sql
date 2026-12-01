-- Change request #3: attendance (check-in / check-out), password reset links, session revocation.
-- ADDITIVE ONLY: three enums, two new tables, four new columns on "User" (all nullable or with a
-- default), and two permissions appended to the existing system roles. No row is deleted and no
-- existing value is changed.

-- CreateEnum
CREATE TYPE "LocationStatus" AS ENUM ('OK', 'DENIED', 'UNAVAILABLE', 'TIMEOUT');

-- CreateEnum
CREATE TYPE "DurationStatus" AS ENUM ('SHORT', 'EXACT', 'EXTRA');

-- CreateEnum
CREATE TYPE "DayType" AS ENUM ('WORKING', 'WEEKEND', 'HOLIDAY', 'LEAVE', 'WFH');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "attendanceConsentAt" TIMESTAMP(3),
ADD COLUMN     "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "passwordChangedAt" TIMESTAMP(3),
ADD COLUMN     "tokenVersion" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "AttendanceRecord" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "checkInAt" TIMESTAMP(3) NOT NULL,
    "checkInLat" DECIMAL(9,6),
    "checkInLng" DECIMAL(9,6),
    "checkInAccuracyM" DOUBLE PRECISION,
    "checkInLocationStatus" "LocationStatus" NOT NULL,
    "checkOutAt" TIMESTAMP(3),
    "checkOutLat" DECIMAL(9,6),
    "checkOutLng" DECIMAL(9,6),
    "checkOutAccuracyM" DOUBLE PRECISION,
    "checkOutLocationStatus" "LocationStatus",
    "workedMinutes" INTEGER,
    "requiredMinutes" INTEGER,
    "toleranceMinutes" INTEGER,
    "varianceMinutes" INTEGER,
    "durationStatus" "DurationStatus",
    "dayType" "DayType" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttendanceRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PasswordResetToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "requestedIp" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PasswordResetToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AttendanceRecord_date_idx" ON "AttendanceRecord"("date");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceRecord_userId_date_key" ON "AttendanceRecord"("userId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "PasswordResetToken_tokenHash_key" ON "PasswordResetToken"("tokenHash");

-- CreateIndex
CREATE INDEX "PasswordResetToken_userId_idx" ON "PasswordResetToken"("userId");

-- AddForeignKey
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PasswordResetToken" ADD CONSTRAINT "PasswordResetToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Permissions for the existing system roles (custom roles are left for an Admin to grant).
-- Idempotent: a role that already has the permission is not touched.
UPDATE "Role"
SET "permissions" = array_append("permissions", 'attendance.mark')
WHERE "name" = 'EMPLOYEE' AND NOT ('attendance.mark' = ANY("permissions"));

UPDATE "Role"
SET "permissions" = array_append("permissions", 'attendance.view_all')
WHERE "name" IN ('HR', 'ADMIN') AND NOT ('attendance.view_all' = ANY("permissions"));
