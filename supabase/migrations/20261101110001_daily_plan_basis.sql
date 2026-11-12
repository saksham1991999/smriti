-- Today's plan (docs/contracts/plan.md): what a stored plan was built for (exam, the time set
-- today, the daily goal, Pro), so GET /v1/plan/today knows when to rebuild it. Null on rows built
-- before this column and on rows copied by an account merge; both rebuild on the next read.
-- The table keeps its owner-only RLS (20261029000009_rls.sql).
alter table learn.daily_plans add column basis jsonb;
