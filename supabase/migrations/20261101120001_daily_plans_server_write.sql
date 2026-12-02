-- Today's plan is owner read, server write (docs/contracts/plan.md, DB_SCHEMA §12), like
-- learn.activity_days in 20261101100001. The API builds and stores the plan and trusts what it
-- stored, so a client must not write the row through the REST API. Every writer (services/plan.py
-- and the account merge in services/accounts.py) runs as service_role with an explicit user filter.
-- The grants go too, so a client write fails with "permission denied" instead of matching 0 rows.
drop policy if exists owner_all on learn.daily_plans;
create policy owner_read on learn.daily_plans for select to authenticated
  using (user_id = (select auth.uid()));

revoke insert, update, delete on learn.daily_plans from authenticated;
