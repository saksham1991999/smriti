/**
 * Sign-in actions (auth flow §6): link a guest to Google, the `identity_already_exists` merge,
 * sign-in on a new device, sign-out and account deletion. Locally a dev identity (an email the
 * tester types) stands in for Google; with AUTH_MODE=supabase the same calls take a real ID token.
 */
import { AuthError, unsyncedSummary } from "@smriti/app-core";
import { ApiError, newIdempotencyKey, unwrap } from "@smriti/api-client";
import type { Services } from "../boot/services";
import { useOnboarding } from "./onboarding";
import { prefs } from "../platform/web";
import type { MergeResult } from "./merge";
import { googleCredential, type GoogleIdentity } from "./googleIdentity";
import { withWebMergeLock } from "./mergeAccount";
import { resetPlan } from "./plan";
import { clearAccountQueries } from "./queries";

export type ConnectOutcome =
  | { path: "link"; consentNeeded: boolean }
  | { path: "merge"; merge: MergeResult }
  | { path: "restore" };

const idem = () => ({ header: { "Idempotency-Key": newIdempotencyKey() } });

/** Remembers the signed-in email for the save-state chip (on this device only, never logged). */
export const savedEmail = {
  get: () => prefs.get("account_email"),
  set: (email: string | null) => prefs.set("account_email", email),
};

async function finishSignIn(s: Services, userId: string) {
  // Another account than the one on screen: drop its plan, done ids and queued offline plan changes.
  if (s.store.getState().session.userId !== userId) {
    await resetPlan(s);
    clearAccountQueries();
  }
  s.store.getState().setSession({ status: "signed_in", userId, isGuest: false });
  await s.softPrompt.clear();
  void s.sync.resume();
  await s.refreshState(true);
}

/**
 * The Google button. A guest is linked in place (their user id stays); if that Google account
 * already has a Smriti account, the guest proves control with a merge intent, signs in to the
 * existing account and asks the server to merge (flow §6.4). Without a session it is a plain sign-in.
 */
export async function connectGoogle(
  s: Services,
  identity: GoogleIdentity,
  reason: string,
): Promise<ConnectOutcome> {
  const cred = googleCredential(identity);
  const current = await s.auth.getSession().catch(() => null);
  if (!current || !current.user.isAnonymous) {
    const session = await s.auth.signInWithIdToken(cred);
    savedEmail.set(identity.email || null);
    await finishSignIn(s, session.user.id);
    s.analytics.track("auth_linked", { provider: "google", path: "restore", reason });
    return { path: "restore" };
  }
  // Push the guest's unsent events first, so a merge carries everything.
  await s.sync.flush().catch(() => undefined);
  await s.prepareLinkFinalisation(current.user.id);
  const r = await s.auth.linkIdentity(cred);
  if (r.status === "linked") {
    savedEmail.set(identity.email || null);
    const consentNeeded = (await s.finalisePendingLink(r.session))?.consent_needed ?? false;
    await finishSignIn(s, r.session.user.id);
    s.analytics.track("auth_linked", { provider: "google", path: "link", reason });
    return { path: "link", consentNeeded };
  }

  // Ask whose progress is on this device before the separate account is signed in.
  throw new AuthError("identity_already_exists");
}

export function readMerge(s: Services, mergeId: string) {
  return unwrap(
    s.client.GET("/v1/account/merges/{merge_id}", { params: { path: { merge_id: mergeId } } }),
    s.client,
  ).catch(() => null);
}

/** The message for a failed sign-in (the code only; no details reach the screen or the logs). */
export function signInErrorCode(err: unknown): string {
  if (err instanceof AuthError) return err.code;
  if (err instanceof ApiError) return err.code ?? `http_${err.status}`;
  return "unknown";
}

/**
 * AUTH-12: sign-out clears this browser, so lessons and reviews that have not reached the server
 * are sent first. Returns what is still unsent, or null when nothing is left to lose.
 */
export async function unsentBeforeSignOut(s: Services): Promise<{ lessons: number; reviews: number } | null> {
  await s.sync.flush().catch(() => undefined);
  const left = await unsyncedSummary(s.storage);
  return left.total > 0 ? { lessons: left.lessons, reviews: left.reviews } : null;
}

/** AUTH-12: sign out and clear this browser for the next person. */
async function signOutLocked(s: Services) {
  if (await s.merge.hasPending()) throw new AuthError("unknown", "merge in progress");
  await s.sync.pause();
  s.sync.stop();
  await s.auth.signOut();
  await s.storage.wipe();
  await resetPlan(s);
  clearAccountQueries();
  await s.storage.session_state.put({ key: "device.id", data: s.deviceId, updated_at: new Date().toISOString() });
  s.kv.clearAll();
  savedEmail.set(null);
  useOnboarding.getState().reset();
  s.store.getState().reset();
  await s.sync.unpause();
  s.sync.start();
  void s.ensureSession();
}

export async function signOut(s: Services) {
  await withWebMergeLock(() => signOutLocked(s));
}

/** AUTH-12 guest variant: erase this guest's progress on the server, then here. */
export async function eraseGuest(s: Services) {
  await withWebMergeLock(async () => {
    if (await s.merge.hasPending()) throw new AuthError("unknown", "merge in progress");
    await unwrap(s.client.DELETE("/v1/account", {}), s.client);
    await signOutLocked(s);
  });
}

/** AUTH-13: schedule deletion (the server asks for a fresh sign-in; the caller handles `reauth_required`). */
export async function requestDeletion(s: Services) {
  return unwrap(s.client.POST("/v1/account/deletion", { params: idem() }), s.client);
}
