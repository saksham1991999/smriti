-- Hold the Auth row lock until the merge record or data checkpoint commits. Auth owns this
-- table, so expose only the anonymous-state check to the API's service role.
create function app.lock_merge_guest(guest_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare anonymous boolean;
begin
  select is_anonymous into anonymous from auth.users where id = guest_id for update;
  return coalesce(anonymous, false);
end;
$$;

revoke all on function app.lock_merge_guest(uuid) from public;
grant execute on function app.lock_merge_guest(uuid) to service_role;
