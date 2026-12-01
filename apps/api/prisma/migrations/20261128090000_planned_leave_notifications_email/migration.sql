-- Change request #2: planned leave, notifications, email log. Additive only: new enums and
-- tables, nullable columns, Approval.approverId and AuditLog.actorId become nullable (system
-- decisions). No existing row is changed except the Notification.title backfill.

-- CreateEnum
CREATE TYPE "PlanStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "EmailStatus" AS ENUM ('QUEUED', 'SENDING', 'SENT', 'FAILED');

-- AlterTable
ALTER TABLE "Approval" ADD COLUMN     "isAutomatic" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "planId" TEXT,
ALTER COLUMN "approverId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "AuditLog" ALTER COLUMN "actorId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "data" JSONB,
ADD COLUMN     "dedupeKey" TEXT,
ADD COLUMN     "link" TEXT,
ADD COLUMN     "planId" TEXT,
ADD COLUMN     "readAt" TIMESTAMP(3),
ADD COLUMN     "title" TEXT;

-- Backfill existing rows (title from type, e.g. "request.approved" -> "Request approved"), then
-- require it.
UPDATE "Notification"
SET "title" = initcap(replace(split_part("type", '.', 1), '_', ' ')) || ' ' ||
              replace(split_part("type", '.', 2), '_', ' ')
WHERE "title" IS NULL;
ALTER TABLE "Notification" ALTER COLUMN "title" SET NOT NULL;

-- AlterTable
ALTER TABLE "Request" ADD COLUMN     "planId" TEXT;

-- CreateTable
CREATE TABLE "LeavePlan" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reason" TEXT,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "status" "PlanStatus" NOT NULL DEFAULT 'PENDING',
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "autoApproveAt" TIMESTAMP(3),
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "autoApproved" BOOLEAN NOT NULL DEFAULT false,
    "decisionNote" TEXT,
    "autoApproveSkippedReason" TEXT,

    CONSTRAINT "LeavePlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailLog" (
    "id" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "toAddresses" TEXT[],
    "bccAddresses" TEXT[],
    "subject" TEXT NOT NULL,
    "status" "EmailStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "providerMessageId" TEXT,
    "requestId" TEXT,
    "planId" TEXT,
    "payload" JSONB NOT NULL,
    "queuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "EmailLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LeavePlan_status_autoApproveAt_idx" ON "LeavePlan"("status", "autoApproveAt");

-- CreateIndex
CREATE INDEX "LeavePlan_userId_status_idx" ON "LeavePlan"("userId", "status");

-- CreateIndex
CREATE INDEX "EmailLog_status_queuedAt_idx" ON "EmailLog"("status", "queuedAt");

-- CreateIndex
CREATE INDEX "Approval_planId_idx" ON "Approval"("planId");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_dedupeKey_key" ON "Notification"("dedupeKey");

-- CreateIndex
CREATE INDEX "Notification_recipientId_isRead_createdAt_idx" ON "Notification"("recipientId", "isRead", "createdAt");

-- CreateIndex
CREATE INDEX "Request_planId_idx" ON "Request"("planId");

-- AddForeignKey
ALTER TABLE "Request" ADD CONSTRAINT "Request_planId_fkey" FOREIGN KEY ("planId") REFERENCES "LeavePlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Approval" ADD CONSTRAINT "Approval_planId_fkey" FOREIGN KEY ("planId") REFERENCES "LeavePlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeavePlan" ADD CONSTRAINT "LeavePlan_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeavePlan" ADD CONSTRAINT "LeavePlan_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

