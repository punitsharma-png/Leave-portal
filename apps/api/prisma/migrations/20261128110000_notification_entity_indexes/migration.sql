-- Look up the notifications an event created (live delivery, cleanup).
-- CreateIndex
CREATE INDEX "Notification_requestId_idx" ON "Notification"("requestId");

-- CreateIndex
CREATE INDEX "Notification_planId_idx" ON "Notification"("planId");

