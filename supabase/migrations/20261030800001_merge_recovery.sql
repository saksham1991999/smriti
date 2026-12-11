-- Keep the data-copy checkpoint and request identity in Postgres so a lost queue response or
-- worker restart cannot duplicate progress or strand a consumed merge intent.
alter table app.account_merges
  add column data_merged_at timestamptz,
  add column intent_hash text,
  add column request_key_hash text;

create unique index account_merges_intent_hash_idx
  on app.account_merges (intent_hash) where intent_hash is not null;
