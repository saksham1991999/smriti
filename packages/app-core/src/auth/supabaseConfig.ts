// Kept apart from supabase.ts so the web first route does not load @supabase/supabase-js.
/** The Supabase project to sign in with, or null when the app runs on dev auth. */
export function supabaseConfig(env: { AUTH_MODE?: string; SUPABASE_URL?: string | undefined; SUPABASE_ANON_KEY?: string | undefined }): { url: string; anonKey: string } | null {
  return env.AUTH_MODE === 'supabase' && env.SUPABASE_URL && env.SUPABASE_ANON_KEY ? { url: env.SUPABASE_URL, anonKey: env.SUPABASE_ANON_KEY } : null;
}
