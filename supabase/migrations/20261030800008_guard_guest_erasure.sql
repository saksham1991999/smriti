-- A guest erase is performed through Auth after the database transaction commits.
-- Keep a durable claim so a linked identity cannot be added during that gap.
alter table app.profiles add column guest_erasure_started_at timestamptz;

create or replace function app.guard_merge_source_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.is_anonymous and not new.is_anonymous then
    if exists (
      select 1 from app.account_merges
      where source_user_id = old.id and status in ('queued', 'running', 'failed')
    ) then
      raise exception using errcode = 'P0001', message = 'guest_merge_in_progress';
    end if;
    if exists (
      select 1 from app.profiles
      where user_id = old.id and guest_erasure_started_at is not null
    ) then
      raise exception using errcode = 'P0001', message = 'guest_erasure_in_progress';
    end if;
  end if;
  return new;
end;
$$;
