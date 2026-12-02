/**
 * Links the OS hands to the app before Expo Router resolves them. The Supabase Google sign-in
 * returns to `{scheme}://auth/callback` (SmritiApp.continueWithGoogle). expo-web-browser's auth
 * session reads that URL itself; on Android the same URL also reaches the router, which would
 * open the unmatched-route screen over sign-in. So the router stays where it is (null), or starts
 * at the launch route on a cold start. Every other link resolves as before (app/ routes,
 * including /invite/{code} and /duel/{code}).
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  if (!/^(?:[a-z][a-z0-9+.-]*:)?\/*auth\/callback(?:[/?#]|$)/i.test(path)) return path;
  return initial ? '/' : null;
}
