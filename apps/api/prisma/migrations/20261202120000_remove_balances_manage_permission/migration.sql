-- Balance adjustments (increase / decrease by hand) are gone, and so is the `balances.manage`
-- permission. Viewing an employee's balances now needs `users.manage`.
--
-- Only role rows change: `balances.manage` is taken out of every role that still lists it.
-- Safe to run more than once. No table, column, balance, adjustment or user row is touched or
-- deleted: past BalanceAdjustment rows stay exactly as they are.
UPDATE "Role"
SET "permissions" = array_remove("permissions", 'balances.manage')
WHERE 'balances.manage' = ANY ("permissions");
