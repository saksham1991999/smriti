-- A guest must not acquire an identity while its data is being moved to another account.
create function app.guard_merge_source_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.is_anonymous and not new.is_anonymous and exists (
    select 1 from app.account_merges
    where source_user_id = old.id and status in ('queued', 'running', 'failed')
  ) then
    raise exception using errcode = 'P0001', message = 'guest_merge_in_progress';
  end if;
  return new;
end;
$$;

revoke all on function app.guard_merge_source_identity() from public;

create trigger guard_merge_source_identity
before update of is_anonymous on auth.users
for each row execute function app.guard_merge_source_identity();
