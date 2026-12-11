import { expect, it, vi } from "vitest";
import type { Services } from "../src/boot/services";
import { connectGoogle, eraseGuest, signOut, unsentBeforeSignOut } from "../src/lib/auth";

it("preserves the guest when a production Google account already exists", async () => {
  const credential = { provider: "google" as const, idToken: "google-token", nonce: "raw-nonce" };
  const linkIdentity = vi.fn(async () => ({ status: "identity_already_exists" as const }));
  const signInWithIdToken = vi.fn();
  const post = vi.fn();
  const s = {
    auth: { getSession: async () => ({ user: { id: "guest", isAnonymous: true } }), linkIdentity, signInWithIdToken },
    sync: { flush: async () => undefined },
    prepareLinkFinalisation: async () => undefined,
    client: { POST: post },
  } as unknown as Services;
  await expect(connectGoogle(s, { email: "", name: "", credential }, "restore")).rejects.toMatchObject({ code: "identity_already_exists" });
  expect(linkIdentity).toHaveBeenCalledWith(credential);
  expect(signInWithIdToken).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

it("requires confirmation before switching a development account", async () => {
  const signInWithIdToken = vi.fn();
  const post = vi.fn();
  const s = {
    auth: {
      getSession: async () => ({ user: { id: "guest", isAnonymous: true } }),
      linkIdentity: async () => ({ status: "identity_already_exists" }),
      signInWithIdToken,
    },
    sync: { flush: async () => undefined },
    storage: { outbox: { count: async () => 1 } },
    prepareLinkFinalisation: async () => undefined,
    client: { POST: post },
  } as unknown as Services;
  await expect(connectGoogle(s, { email: "learner@example.test", name: "Learner" }, "restore")).rejects.toMatchObject({ code: "identity_already_exists" });
  expect(signInWithIdToken).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

it("keeps the guest session and local progress when erase fails", async () => {
  const signOut = vi.fn();
  const wipe = vi.fn();
  const stop = vi.fn();
  const s = {
    client: { DELETE: vi.fn().mockRejectedValue(new Error("network")) },
    merge: { hasPending: async () => false },
    auth: { signOut },
    storage: { wipe },
    sync: { stop },
  } as unknown as Services;
  await expect(eraseGuest(s)).rejects.toThrow("network");
  expect(signOut).not.toHaveBeenCalled();
  expect(wipe).not.toHaveBeenCalled();
  expect(stop).not.toHaveBeenCalled();
});

it("does not sign out or erase while account progress is moving", async () => {
  const signOutAuth = vi.fn();
  const erase = vi.fn();
  const wipe = vi.fn();
  const s = {
    merge: { hasPending: async () => true },
    auth: { signOut: signOutAuth },
    client: { DELETE: erase },
    storage: { wipe },
  } as unknown as Services;
  await expect(signOut(s)).rejects.toMatchObject({ message: "merge in progress" });
  await expect(eraseGuest(s)).rejects.toMatchObject({ message: "merge in progress" });
  expect(signOutAuth).not.toHaveBeenCalled();
  expect(erase).not.toHaveBeenCalled();
  expect(wipe).not.toHaveBeenCalled();
});

it("waits for sync before wiping a signed-out profile and starts a fresh session", async () => {
  const order: string[] = [];
  const put = vi.fn(async () => { order.push("device"); });
  const ensureSession = vi.fn(async () => { order.push("guest"); });
  const s = {
    deviceId: "device-id",
    merge: { hasPending: async () => false },
    sync: {
      pause: async () => { order.push("pause"); }, stop: () => { order.push("stop"); },
      unpause: async () => { order.push("unpause"); }, start: () => { order.push("start"); },
    },
    auth: { signOut: async () => { order.push("signout"); } },
    storage: { wipe: async () => { order.push("wipe"); }, session_state: { put } },
    kv: { clearAll: () => undefined },
    store: { getState: () => ({ reset: () => undefined }) },
    planStore: { getState: () => ({ reset: async () => { order.push("plan"); } }) },
    ensureSession,
  } as unknown as Services;
  await signOut(s);
  expect(order).toEqual(["pause", "stop", "signout", "wipe", "plan", "device", "unpause", "start", "guest"]);
  expect(put).toHaveBeenCalledWith(expect.objectContaining({ key: "device.id", data: "device-id" }));
});

it("keeps unsent lessons and reviews before sign-out, and allows sign-out when none are left", async () => {
  const counts = { lesson_completed: 2, review_rated: 1 } as Record<string, number>;
  const s = {
    sync: { flush: async () => undefined },
    storage: { outbox: { countByType: async () => counts } },
  } as unknown as Services;
  await expect(unsentBeforeSignOut(s)).resolves.toEqual({ lessons: 2, reviews: 1 });
  for (const key of Object.keys(counts)) delete counts[key];
  await expect(unsentBeforeSignOut(s)).resolves.toBeNull();
});
