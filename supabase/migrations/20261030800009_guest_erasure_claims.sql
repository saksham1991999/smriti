-- Only the service may create or remove an erase claim. Profile rows are writable
-- by their owners, so they must not be the authority for this protection.
create table app.guest_erasure_claims (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table app.guest_erasure_claims enable row level security;
grant all on app.guest_erasure_claims to service_role;
comment on column app.profiles.guest_erasure_started_at is 'Reserved; erase claims are stored in app.guest_erasure_claims.';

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
    if exists (select 1 from app.guest_erasure_claims where user_id = old.id) then
      raise exception using errcode = 'P0001', message = 'guest_erasure_in_progress';
    end if;
  end if;
  return new;
end;
$$;
