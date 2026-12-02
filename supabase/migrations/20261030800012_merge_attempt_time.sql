-- Recovery distinguishes a worker that died from one that is still processing a merge.
alter table app.account_merges add column last_attempt_at timestamptz;
create index account_merges_recovery_idx on app.account_merges (last_attempt_at)
  where status in ('running', 'failed');
