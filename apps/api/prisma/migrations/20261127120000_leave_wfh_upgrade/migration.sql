-- Leave & WFH upgrade, part 1: schema + leave-type / balance / settings data.
-- Written to run on a database that already holds data. It never deletes requests, approvals,
-- audit entries or users. Role permissions and the approval-routing shape change in a later migration.

-- ---------------------------------------------------------------------------------------------
-- 1. Schema
-- ---------------------------------------------------------------------------------------------
ALTER TABLE "User" ADD COLUMN     "linkedUserId" TEXT;

ALTER TABLE "LeaveType" ADD COLUMN     "hasBalance" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "isPaid" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "Request" ADD COLUMN     "exceedsWfhLimit" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "User_linkedUserId_key" ON "User"("linkedUserId");

CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

ALTER TABLE "User" ADD CONSTRAINT "User_linkedUserId_fkey" FOREIGN KEY ("linkedUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- An account can never be linked to itself.
ALTER TABLE "User" ADD CONSTRAINT "User_linkedUserId_not_self" CHECK ("linkedUserId" IS NULL OR "linkedUserId" <> "id");

-- ---------------------------------------------------------------------------------------------
-- 2. Data
-- ---------------------------------------------------------------------------------------------
DO $$
DECLARE
  tz        TEXT;
  cur_year  INT;
  sick_id   INT;
  casual_id INT;
  paid_id   INT;
  r         RECORD;
BEGIN
  SELECT value #>> '{}' INTO tz FROM "Setting" WHERE key = 'companyTimezone';
  cur_year := EXTRACT(YEAR FROM (now() AT TIME ZONE COALESCE(tz, 'Asia/Kolkata')))::INT;

  -- 2a. Sick and Casual: 10 days each, unused days carry forward (global cap in settings).
  INSERT INTO "LeaveType" (name, "defaultDays", "carryForward") VALUES ('Sick', 10, true)
    ON CONFLICT (name) DO NOTHING;
  INSERT INTO "LeaveType" (name, "defaultDays", "carryForward") VALUES ('Casual', 10, true)
    ON CONFLICT (name) DO NOTHING;
  UPDATE "LeaveType"
     SET "defaultDays" = 10, "carryForward" = true, "hasBalance" = true, "isPaid" = true
   WHERE name IN ('Sick', 'Casual');
  SELECT id INTO sick_id FROM "LeaveType" WHERE name = 'Sick';
  SELECT id INTO casual_id FROM "LeaveType" WHERE name = 'Casual';

  -- 2b. "Paid" goes away. Its requests and balance usage are remapped to Casual (agreed mapping),
  --     then the type itself becomes "Unpaid". Stop if something cannot be mapped automatically.
  SELECT id INTO paid_id FROM "LeaveType" WHERE name = 'Paid';
  IF paid_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM "BalanceAdjustment" a JOIN "LeaveBalance" b ON b.id = a."balanceId"
       WHERE b."leaveTypeId" = paid_id
    ) THEN
      RAISE EXCEPTION 'Paid balances have manual adjustments; map them by hand before migrating';
    END IF;
    IF EXISTS (SELECT 1 FROM "LeaveBalance" WHERE "leaveTypeId" = paid_id AND "carriedForward" <> 0) THEN
      RAISE EXCEPTION 'Paid balances have carried-forward days; map them by hand before migrating';
    END IF;

    UPDATE "Request" SET "leaveTypeId" = casual_id WHERE "leaveTypeId" = paid_id;

    -- Users that already have a Casual row for that year: add the Paid usage to it.
    UPDATE "LeaveBalance" c
       SET used = c.used + p.used, pending = c.pending + p.pending
      FROM "LeaveBalance" p
     WHERE p."leaveTypeId" = paid_id AND c."leaveTypeId" = casual_id
       AND c."userId" = p."userId" AND c.year = p.year;
    -- Paid rows with no Casual row for that year become the Casual row.
    UPDATE "LeaveBalance" p
       SET "leaveTypeId" = casual_id, allocated = 10
     WHERE p."leaveTypeId" = paid_id
       AND NOT EXISTS (
         SELECT 1 FROM "LeaveBalance" c
          WHERE c."leaveTypeId" = casual_id AND c."userId" = p."userId" AND c.year = p.year
       );
    -- What is left are Paid rows already merged into Casual (no adjustments, checked above).
    DELETE FROM "LeaveBalance" WHERE "leaveTypeId" = paid_id;

    IF EXISTS (SELECT 1 FROM "LeaveType" WHERE name = 'Unpaid') THEN
      UPDATE "LeaveType" SET "isActive" = false WHERE id = paid_id;
    ELSE
      UPDATE "LeaveType" SET name = 'Unpaid' WHERE id = paid_id;
    END IF;
  END IF;

  -- 2c. Unpaid: no quota, never touches balances.
  INSERT INTO "LeaveType" (name, "defaultDays", "hasBalance", "isPaid", "carryForward")
    VALUES ('Unpaid', 0, false, false, false)
    ON CONFLICT (name) DO NOTHING;
  UPDATE "LeaveType"
     SET "defaultDays" = 0, "hasBalance" = false, "isPaid" = false,
         "carryForward" = false, "maxCarryDays" = 0, "isActive" = true
   WHERE name = 'Unpaid';
  IF EXISTS (
    SELECT 1 FROM "BalanceAdjustment" a JOIN "LeaveBalance" b ON b.id = a."balanceId"
      JOIN "LeaveType" t ON t.id = b."leaveTypeId"
     WHERE t.name = 'Unpaid'
  ) THEN
    RAISE EXCEPTION 'Unpaid balances have manual adjustments; resolve them by hand before migrating';
  END IF;
  DELETE FROM "LeaveBalance" b USING "LeaveType" t WHERE t.id = b."leaveTypeId" AND t.name = 'Unpaid';

  -- 2d. Current-year Sick/Casual: allocation becomes 10 (plus any manual adjustments already made),
  --     only where the days already used + pending still fit. The rest are kept and reported.
  UPDATE "LeaveBalance" b
     SET allocated = 10 + COALESCE((SELECT SUM(a.delta) FROM "BalanceAdjustment" a WHERE a."balanceId" = b.id), 0)
   WHERE b.year = cur_year
     AND b."leaveTypeId" IN (sick_id, casual_id)
     AND b.used + b.pending
         <= 10 + COALESCE((SELECT SUM(a.delta) FROM "BalanceAdjustment" a WHERE a."balanceId" = b.id), 0)
            + b."carriedForward";
  FOR r IN
    SELECT u.email, t.name AS leave_type, b.allocated, b.used, b.pending
      FROM "LeaveBalance" b
      JOIN "User" u ON u.id = b."userId"
      JOIN "LeaveType" t ON t.id = b."leaveTypeId"
     WHERE b.year = cur_year AND b."leaveTypeId" IN (sick_id, casual_id)
       AND b.used + b.pending > b.allocated + b."carriedForward"
  LOOP
    RAISE NOTICE 'Kept allocation for % (%): allocated %, used %, pending %',
      r.email, r.leave_type, r.allocated, r.used, r.pending;
  END LOOP;

  -- 2e. Settings: add the new keys (existing values are never overwritten).
  INSERT INTO "Setting" (key, value, "updatedAt") VALUES
    ('wfhLimitMode',                '"WARN"'::jsonb,        now()),
    ('carryForwardMaxDays',         '5'::jsonb,             now()),
    ('carryForwardMinDays',         '0'::jsonb,             now()),
    ('carryForwardTargetLeaveType', '"Casual"'::jsonb,      now()),
    ('employeePresenceVisibility',  '"TODAY_ONLY"'::jsonb,  now()),
    ('allowSoleAdminSelfApproval',  'true'::jsonb,          now()),
    ('pendingAlertDays',            '2'::jsonb,             now()),
    ('hotspotThresholdPercent',     '30'::jsonb,            now())
  ON CONFLICT (key) DO NOTHING;
  -- "No limit" (the old default) becomes the new default of 2; the WARN mode keeps it non-blocking.
  UPDATE "Setting" SET value = '2'::jsonb, "updatedAt" = now()
   WHERE key = 'wfhMonthlyLimit' AND value = 'null'::jsonb;
END $$;
