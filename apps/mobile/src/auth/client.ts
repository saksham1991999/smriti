import { DevAuthClient, SupabaseAuthClient, createSupabaseClientForProfile, supabaseConfig, type KeyValueStore } from '@smriti/app-core';

import type { AppDeps } from '../services/app';
import { withDevLinkFlag } from './devLinkFetch';

/** Supabase in supabase mode, else the dev client. Every separate sign-in on mobile is built here. */
export function createAuthClient(
  deps: Pick<AppDeps, 'env' | 'fetch' | 'clock'>,
  o: { storage: KeyValueStore; storageKey: string; devStore?: KeyValueStore; autoRefreshToken?: false },
): DevAuthClient | SupabaseAuthClient {
  const sb = supabaseConfig(deps.env);
  return sb
    ? new SupabaseAuthClient(createSupabaseClientForProfile({ ...sb, storage: o.storage, storageKey: o.storageKey, ...(o.autoRefreshToken === false ? { autoRefreshToken: false } : {}), fetch: deps.fetch as never }))
    : new DevAuthClient({ baseUrl: deps.env.API_BASE_URL, fetch: withDevLinkFlag(deps.fetch), store: o.devStore ?? o.storage, clock: deps.clock });
}
