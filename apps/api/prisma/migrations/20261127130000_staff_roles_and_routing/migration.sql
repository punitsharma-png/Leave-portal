-- Leave & WFH upgrade, part 2: data only (no schema change).
--  - System role permissions: only EMPLOYEE applies for leave; HR/Admin gain the staff dashboard
--    and presence history; HR loses balances.manage (Admin only).
--  - approvalRouting: { routes, fallback } keyed by role -> keyed by requester group.
--  - Staff accounts (roles without leave.apply) no longer hold balances: unused rows are removed.
DO $$
DECLARE
  r RECORD;
BEGIN
  UPDATE "Role" SET permissions = ARRAY['dashboard.view', 'leave.apply', 'request.view_own']
   WHERE name = 'EMPLOYEE' AND "isSystem";
  UPDATE "Role" SET permissions = ARRAY['dashboard.view', 'dashboard.insights', 'approvals.manage',
                                        'holidays.manage', 'presence.view_history']
   WHERE name = 'HR' AND "isSystem";
  UPDATE "Role" SET permissions = ARRAY['dashboard.view', 'dashboard.insights', 'approvals.manage',
                                        'holidays.manage', 'presence.view_history', 'users.manage',
                                        'roles.manage', 'settings.manage', 'balances.manage']
   WHERE name = 'ADMIN' AND "isSystem";

  -- Old EMPLOYEE / HR / ADMIN routes map to the EMPLOYEE / LINKED_HR / LINKED_ADMIN groups.
  UPDATE "Setting"
     SET value = jsonb_build_object(
           'EMPLOYEE',     COALESCE(value -> 'routes' -> 'EMPLOYEE', '["HR","ADMIN"]'::jsonb),
           'LINKED_HR',    COALESCE(value -> 'routes' -> 'HR',       '["ADMIN"]'::jsonb),
           'LINKED_ADMIN', COALESCE(value -> 'routes' -> 'ADMIN',    '["ADMIN"]'::jsonb)),
         "updatedAt" = now()
   WHERE key = 'approvalRouting' AND value ? 'routes';

  -- Staff-account balances that were never used are removed; any with history are kept and listed.
  DELETE FROM "LeaveBalance" b
   USING "User" u, "Role" ro
   WHERE b."userId" = u.id AND u."roleId" = ro.id
     AND NOT ('leave.apply' = ANY (ro.permissions))
     AND b.used = 0 AND b.pending = 0 AND b."carriedForward" = 0
     AND NOT EXISTS (SELECT 1 FROM "BalanceAdjustment" a WHERE a."balanceId" = b.id);
  FOR r IN
    SELECT u.email, COUNT(*) AS n
      FROM "LeaveBalance" b JOIN "User" u ON u.id = b."userId" JOIN "Role" ro ON ro.id = u."roleId"
     WHERE NOT ('leave.apply' = ANY (ro.permissions))
     GROUP BY u.email
  LOOP
    RAISE NOTICE 'Staff account % keeps % balance row(s) with history', r.email, r.n;
  END LOOP;
  FOR r IN
    SELECT u.email, COUNT(*) AS n
      FROM "Request" q JOIN "User" u ON u.id = q."userId" JOIN "Role" ro ON ro.id = u."roleId"
     WHERE q.status = 'PENDING' AND NOT ('leave.apply' = ANY (ro.permissions))
     GROUP BY u.email
  LOOP
    RAISE NOTICE 'Staff account % has % pending request(s); Admin can still decide them', r.email, r.n;
  END LOOP;
END $$;
