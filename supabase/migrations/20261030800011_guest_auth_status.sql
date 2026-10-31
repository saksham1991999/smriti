-- Distinguish an already-erased guest from a guest token whose account was linked.
create function app.lock_guest_auth_status(guest_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare anonymous boolean;
begin
  select is_anonymous into anonymous from auth.users where id = guest_id for update;
  if not found then return 'missing'; end if;
  if anonymous then return 'guest'; end if;
  return 'registered';
end;
$$;

revoke all on function app.lock_guest_auth_status(uuid) from public;
grant execute on function app.lock_guest_auth_status(uuid) to service_role;
