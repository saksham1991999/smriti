/**
 * Parent mode on this browser: the optional 4-digit parent PIN (SET-13, SET-14) and whether Parent
 * mode is open in this tab, plus the child's side of a parent's time limit (SET-19).
 *
 * The API has no PIN endpoint. me-money SET-13 says the PIN opens Parent mode "on this phone, even
 * offline", so it is a per-device secret: app-core hashes it with a random salt and only the salt
 * and hash are kept here (never the PIN, never synced). It guards a remembered ("stay signed in")
 * guardian session; Parent mode stays open in this tab until [Exit].
 */
import { useQuery } from "@tanstack/react-query";
import { create } from "zustand";
import { hashParentPin, verifyParentPin, type CryptoLike, type PinAttempts, type StoredParentPin } from "@smriti/app-core";
import { unwrap, type Schemas } from "@smriti/api-client";
import { useAppStore } from "@smriti/app-core/react";
import { useServices } from "../boot/context";
import { prefs } from "../platform/web";
import { useI18n } from "./i18n";
import pending from "../i18n-pending/w3.json";

const PIN_KEY = "parent_pin";
const ATTEMPTS_KEY = "parent_pin_attempts";
const NAME_KEY = "parent_name";
const OPEN_KEY = "smriti.parent.open";
/** proposed (R56, the same as mobile): 5 wrong tries lock the PIN for 5 minutes. */
const PIN_LIMITS = { maxFailures: 5, lockMs: 5 * 60_000 };
const NO_ATTEMPTS: PinAttempts = { failures: 0, lockedUntilMs: null };
/** WebCrypto, typed as the slice app-core uses (its digest takes any Uint8Array). */
const webCrypto = globalThis.crypto as unknown as CryptoLike;

function read<T>(key: string): T | null {
  try {
    const raw = prefs.get(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function session(get: boolean, value?: boolean): boolean {
  try {
    if (get) return sessionStorage.getItem(OPEN_KEY) === "1";
    if (value) sessionStorage.setItem(OPEN_KEY, "1");
    else sessionStorage.removeItem(OPEN_KEY);
  } catch {
    /* blocked storage: Parent mode stays open only in memory */
  }
  return value ?? false;
}

export type PinResult = { kind: "ok" } | { kind: "wrong" } | { kind: "locked"; minutes: number };

interface ParentLockState {
  /** Parent mode is open in this tab (a fresh sign-in, the PIN or a Google re-confirm). */
  open: boolean;
  pinSet: boolean;
  /** The grown-up's first name for [Continue as {parent}], when known. */
  name: string | null;
  /** SET-13 "Choose a 4-digit parent PIN" is showing (after a kept sign-in, or from SET-14). */
  choosingPin: boolean;
}

export const useParentLock = create<ParentLockState>(() => ({
  open: session(true),
  pinSet: prefs.get(PIN_KEY) !== null,
  name: prefs.get(NAME_KEY),
  choosingPin: false,
}));

export const parentLock = {
  unlock(): void {
    useParentLock.setState({ open: session(false, true) });
  },
  /** SET-14 [Exit]: a kept session asks for the PIN or Google next time. */
  lock(): void {
    useParentLock.setState({ open: session(false, false), choosingPin: false });
  },
  rememberName(name: string | null | undefined): void {
    const first = (name ?? "").trim().split(/\s+/)[0] || null;
    prefs.set(NAME_KEY, first);
    useParentLock.setState({ name: first });
  },
  choosePin(on: boolean): void {
    useParentLock.setState({ choosingPin: on });
  },
  async setPin(pin: string): Promise<void> {
    prefs.set(PIN_KEY, JSON.stringify(await hashParentPin(webCrypto, pin)));
    prefs.set(ATTEMPTS_KEY, null);
    useParentLock.setState({ pinSet: true, choosingPin: false });
  },
  async checkPin(pin: string): Promise<PinResult> {
    const stored = read<StoredParentPin>(PIN_KEY);
    if (!stored) return { kind: "wrong" };
    const now = Date.now();
    const r = await verifyParentPin(webCrypto, stored, pin, read<PinAttempts>(ATTEMPTS_KEY) ?? NO_ATTEMPTS, now, PIN_LIMITS);
    prefs.set(ATTEMPTS_KEY, JSON.stringify(r.attempts));
    if (r.ok) {
      parentLock.unlock();
      return { kind: "ok" };
    }
    if (r.locked) return { kind: "locked", minutes: Math.max(1, Math.ceil(((r.attempts.lockedUntilMs ?? now) - now) / 60_000)) };
    return { kind: "wrong" };
  },
  /** Signing the grown-up out of this browser also forgets the PIN and the name. */
  forget(): void {
    for (const k of [PIN_KEY, ATTEMPTS_KEY, NAME_KEY]) prefs.set(k, null);
    useParentLock.setState({ open: session(false, false), pinSet: false, name: null, choosingPin: false });
  },
};

// ── SET-19: the child's side of a time limit ────────────────────────────────

export type MyLimits = Schemas["MyLimits"];

/** `GET /v1/me/limits`: the parent's limits and today's minutes, counted by the server. */
export function useMyLimits(opts: { pollMs?: number | false } = {}) {
  const s = useServices();
  const userId = useAppStore((x) => x.session.userId);
  return useQuery({
    queryKey: ["me", "limits", userId],
    enabled: !!userId,
    refetchInterval: opts.pollMs ?? false,
    queryFn: () => unwrap(s.client.GET("/v1/me/limits"), s.client),
  });
}

/** Why study time is over now, or null while it is not. */
export function timesUp(l: MyLimits | undefined): "daily_limit" | "outside_hours" | null {
  if (!l?.controlled) return null;
  if (!l.within_hours) return "outside_hours";
  return l.remaining_minutes !== null && l.remaining_minutes !== undefined && l.remaining_minutes <= 0 ? "daily_limit" : null;
}

// ── Strings waiting for the catalogue (src/i18n-pending/w3.json) ─────────────

export type W3Key = keyof (typeof pending)["en"];

/** Parent mode, labs and role-play strings not yet in the catalogues, with `{name}` values filled. */
export function useW3() {
  const { locale } = useI18n();
  return (key: W3Key, values: Record<string, string | number> = {}) =>
    pending[locale][key].replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}
