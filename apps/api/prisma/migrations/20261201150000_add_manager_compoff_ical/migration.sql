-- CreateEnum
CREATE TYPE "CompOffStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "icalToken" TEXT,
ADD COLUMN     "managerId" TEXT;

-- CreateTable
CREATE TABLE "CompOffGrant" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "workDate" DATE NOT NULL,
    "days" DECIMAL(4,1) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "CompOffStatus" NOT NULL DEFAULT 'PENDING',
    "leaveTypeId" INTEGER,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompOffGrant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CompOffGrant_userId_status_idx" ON "CompOffGrant"("userId", "status");

-- CreateIndex
CREATE INDEX "CompOffGrant_status_createdAt_idx" ON "CompOffGrant"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CompOffGrant_userId_workDate_key" ON "CompOffGrant"("userId", "workDate");

-- CreateIndex
CREATE UNIQUE INDEX "User_icalToken_key" ON "User"("icalToken");

-- CreateIndex
CREATE INDEX "User_managerId_idx" ON "User"("managerId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompOffGrant" ADD CONSTRAINT "CompOffGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompOffGrant" ADD CONSTRAINT "CompOffGrant_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Seed default setting for pro-rated new-joiner balances
INSERT INTO "Setting" ("key", "value", "updatedAt")
VALUES ('prorateNewJoinerBalances', 'false'::jsonb, NOW())
ON CONFLICT ("key") DO NOTHING;

