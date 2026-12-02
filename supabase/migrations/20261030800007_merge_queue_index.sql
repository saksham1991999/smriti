create index account_merges_queued_at_idx on app.account_merges (created_at) where status = 'queued';
