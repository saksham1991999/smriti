-- Signed-in users do not need an Auth row lock for ordinary sync batches.
create or replace function app.lock_merge_guest(guest_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare anonymous boolean;
begin
  select true into anonymous from auth.users where id = guest_id and is_anonymous for update;
  return coalesce(anonymous, false);
end;
$$;
