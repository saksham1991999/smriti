/**
 * SET-18 path 2 (AUTH-27, the grown-up's side): ask to link an existing teen by their sign-in
 * email, their invite code, or an open code the teen types or opens; list the requests; withdraw
 * an open one. Every call goes through Parent mode's client (the grown-up's own session), and the
 * answer never says whether an account matched (`POST /v1/guardian/link-requests`).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import { newIdempotencyKey, unwrap, type Schemas } from "@smriti/api-client";
import { useParentClient, useParentSession } from "./parentSession";
import { useAppStore } from "@smriti/app-core/react";
import { LINK_CODES_KEY, qk, registerQueryClient } from "./queries";

export type LinkRequest = Schemas["GuardianLinkRequestOut"];
export type LinkCreated = Schemas["LinkRequestCreated"];
export type LinkScope = Schemas["LinkRequestCreate"]["scopes"][number];
export type LinkTarget = "email" | "code" | "open";

/** The scopes a grown-up can pick here ("account" is always added by the server). */
export const LINK_SCOPES: readonly Exclude<LinkScope, "account">[] = ["social", "community", "voice", "uploads"];

// Same rules as the API's `Email` and `ReferralCode` fields.
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const CODE = /^[A-Za-z0-9]{4,16}$/;

export function targetValid(target: LinkTarget, value: string): boolean {
  const v = value.trim();
  if (target === "open") return true;
  return target === "email" ? v.length >= 3 && v.length <= 254 && EMAIL.test(v) : CODE.test(v);
}

/** The request body: at most one of email and code; neither means the teen claims the code. */
export function linkBody(target: LinkTarget, value: string, scopes: readonly LinkScope[]): Schemas["LinkRequestCreate"] {
  const v = value.trim();
  return {
    scopes: [...new Set(scopes)],
    ...(target === "email" ? { teen_email: v } : {}),
    ...(target === "code" ? { teen_code: v } : {}),
  };
}

/** What a failed claim of a grown-up's link means for whoever opened it (AUTH-27). */
export function claimOutcome(code: string | null): "guardian" | "teen_only" | "expired" | "failed" {
  // An adult opened the teen's link: most likely the grown-up who made it, so AUTH-22 follows.
  if (code === "consent_not_needed") return "guardian";
  if (code === "teen_only") return "teen_only";
  if (code === "not_found" || code === "link_request_expired" || code === "link_request_answered") return "expired";
  return "failed";
}

export const isOpen = (r: Pick<LinkRequest, "status" | "expires_at">, now = Date.now()) => r.status === "pending" && Date.parse(r.expires_at) > now;

/** What a failed create or cancel tells the grown-up (catalogue keys; generic for the rest). */
export function linkErrorKey(code: string | null): "rate_limited" | "is_minor" | "bad_target" | "gone" | "sign_in" | "failed" {
  switch (code) {
    case "rate_limited":
      return "rate_limited";
    case "guardian_is_minor":
      return "is_minor";
    case "one_target":
    case "validation_error":
    case "invalid_payload":
      return "bad_target";
    case "not_found":
      return "gone";
    case "login_required":
      return "sign_in";
    default:
      return "failed";
  }
}

/**
 * The codes of requests this grown-up made on this browser: the list API doesn't return them, but
 * the grown-up needs the code to finish on AUTH-20 (`/guardian/{code}`) once the teen says yes,
 * which can be days later in a new tab. Kept in localStorage by the grown-up's user id, and
 * removed at sign-out (`clearAccountQueries`, and Parent mode's own sign-out).
 */
type Codes = Record<string, { code: string; link: string }>;
function readCodes(): Record<string, Codes> {
  try {
    return JSON.parse(localStorage.getItem(LINK_CODES_KEY) ?? "{}") as Record<string, Codes>;
  } catch {
    return {};
  }
}
export const linkCodes = {
  get: (guardian: string | null): Codes => (guardian ? (readCodes()[guardian] ?? {}) : {}),
  keep(guardian: string, id: string, code: string, link: string) {
    const all = readCodes();
    all[guardian] = { ...all[guardian], [id]: { code, link } };
    try {
      localStorage.setItem(LINK_CODES_KEY, JSON.stringify(all));
    } catch {
      /* storage blocked: the code shows only until this screen closes */
    }
    useCodesVersion.getState().bump();
  },
  forget(guardian?: string) {
    try {
      if (!guardian) localStorage.removeItem(LINK_CODES_KEY);
      else {
        const all = readCodes();
        delete all[guardian];
        localStorage.setItem(LINK_CODES_KEY, JSON.stringify(all));
      }
    } catch {
      /* nothing kept */
    }
    useCodesVersion.getState().bump();
  },
};
const useCodesVersion = create<{ v: number; bump(): void }>((set) => ({ v: 0, bump: () => set((x) => ({ v: x.v + 1 })) }));

/** The grown-up's user id: the Parent mode session's, else the app's own adult account. */
export function useGuardianId(): string | null {
  const session = useParentSession((x) => x.session);
  const own = useAppStore((x) => x.session.userId);
  const q = useQuery({ queryKey: [...qk.linkRequests, "who"], enabled: !!session, queryFn: async () => (await session?.auth.getSession())?.user.id ?? null });
  return session ? (q.data ?? null) : own;
}

/** This grown-up's codes, re-read whenever one is kept or forgotten. */
export function useLinkCodes(guardian: string | null): Codes {
  useCodesVersion((x) => x.v);
  return linkCodes.get(guardian);
}

const listKey = (guardian: boolean) => [...qk.linkRequests, guardian ? "guardian" : "own"] as const;

export function useLinkRequests(enabled = true) {
  const pc = useParentClient();
  const session = useParentSession((x) => x.session);
  return useQuery({
    queryKey: listKey(Boolean(session)),
    enabled,
    queryFn: () => unwrap(pc.GET("/v1/guardian/link-requests"), pc),
  });
}

export function useCreateLinkRequest(guardian: string | null) {
  const pc = useParentClient();
  const qc = useQueryClient();
  registerQueryClient(qc);
  return useMutation({
    mutationFn: (body: Schemas["LinkRequestCreate"]) =>
      unwrap(pc.POST("/v1/guardian/link-requests", { params: { header: { "Idempotency-Key": newIdempotencyKey() } }, body }), pc),
    onSuccess: (out) => {
      if (guardian) linkCodes.keep(guardian, out.id, out.code, out.link);
      void qc.invalidateQueries({ queryKey: qk.linkRequests });
    },
  });
}

export function useCancelLinkRequest() {
  const pc = useParentClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(pc.DELETE("/v1/guardian/link-requests/{request_id}", { params: { path: { request_id: id } } }), pc),
    onSettled: () => void qc.invalidateQueries({ queryKey: qk.linkRequests }),
  });
}
