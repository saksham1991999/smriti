-- Streak days and concept mastery are server-computed (DB_SCHEMA §12 "Owner read, server write").
-- Every writer (sync recompute, rest days, freezes, Feynman blend, guest merge, nightly roll-up)
-- runs as service_role with an explicit user filter, so a signed-in client only reads its own rows.
-- The grants go too, so a client write fails with "permission denied" instead of matching 0 rows.
drop policy if exists owner_all on learn.activity_days;
create policy owner_read on learn.activity_days for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists owner_all on learn.concept_mastery;
create policy owner_read on learn.concept_mastery for select to authenticated
  using (user_id = (select auth.uid()));

revoke insert, update, delete on learn.activity_days, learn.concept_mastery from authenticated;
