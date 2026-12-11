-- Live mock broadcasts (review thread 25). The server sends the start signal and the results on
-- channel mock:{id} as private Supabase Realtime broadcasts (apps/api integrations/realtime.py).
-- A student may listen only while they have an attempt for that mock (DB_SCHEMA §12). The check
-- runs in a security definer function, so the policy does not depend on the caller's RLS on
-- learn.mock_attempts. The realtime schema exists on Supabase only: a plain local Postgres skips
-- the policy, and only the function is created there.

create function learn.has_mock_attempt(m text, u uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from learn.mock_attempts a where a.mock_id = m and a.user_id = u)
$$;
revoke execute on function learn.has_mock_attempt(text, uuid) from public;
grant execute on function learn.has_mock_attempt(text, uuid) to authenticated;

do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists mock_broadcast_listen on realtime.messages';
    execute $p$
      create policy mock_broadcast_listen on realtime.messages for select to authenticated
      using (
        realtime.messages.extension = 'broadcast'
        and (select realtime.topic()) like 'mock:%'
        and learn.has_mock_attempt(substr((select realtime.topic()), 6), (select auth.uid()))
      )
    $p$;
  end if;
end
$$;
