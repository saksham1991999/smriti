/**
 * Social on the web (docs/flows/tutor-social.md Part B): the gate, query keys, how people are
 * named, preset messages and error copy. The gate runs first: a guest makes no social call at all,
 * and nothing else under `/v1/social`, `/v1/friends`, `/v1/leagues`, `/v1/duos`, `/v1/squads`,
 * `/v1/duels` or `/v1/shared-decks` is called (or kept in the cache) until it says "ok", so a minor
 * without the guardian's `social` scope never loads anyone's data (AGENTS rule 8).
 */
import { useEffect } from "react";
import { useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { unwrap, type ApiClient, type Schemas } from "@smriti/api-client";
import { useAppStore } from "@smriti/app-core/react";
import type { MessageKey } from "@smriti/i18n/core";
import type { IconName } from "@smriti/ui-web";
import { useServices } from "../boot/context";
import pending from "../i18n-pending/social.json";
import { useI18n, type T } from "./i18n";
import { qk, registerQueryClient } from "./queries";

export type Gate = Schemas["Gate"];
export type GateState = Gate["state"];
export type Feature = NonNullable<Gate["features"]>[number];
export type Person = Schemas["Person"];
export type FriendRow = Schemas["FriendRow"];

// ── Keys ─────────────────────────────────────────────────────────────────────

/** Every social key starts with `qk.social`, so one call clears them all. */
export const sk = {
  gate: (user: string | null) => [...qk.social, "gate", user] as const,
  overview: [...qk.social, "overview"] as const,
  me: [...qk.social, "me"] as const,
  friends: [...qk.social, "friends"] as const,
  invite: [...qk.social, "invite"] as const,
  inbox: [...qk.social, "inbox"] as const,
  feed: [...qk.social, "feed"] as const,
  blocks: [...qk.social, "blocks"] as const,
  person: (id: string) => [...qk.social, "person", id] as const,
  league: [...qk.social, "league"] as const,
  leagueResult: [...qk.social, "league-result"] as const,
  board: (scope: string, period: string, squad: string | null) => [...qk.social, "board", scope, period, squad] as const,
  duos: [...qk.social, "duos"] as const,
  squads: [...qk.social, "squads"] as const,
  squad: (id: string) => [...qk.social, "squad", id] as const,
  duel: (id: string) => [...qk.social, "duel", id] as const,
  /** `GET /v1/duels`, polled by the SOC-20 banner for a friend's live invite. */
  incoming: [...qk.social, "duels"] as const,
  queue: [...qk.social, "queue"] as const,
  decks: (scope: string) => [...qk.social, "decks", scope] as const,
  deck: (code: string) => [...qk.social, "deck", code] as const,
};

// ── The gate (B4) ──────────────────────────────────────────────────────────

/** A guest is "guest" without asking the server; anyone else asks `GET /v1/social/gate`. */
export function localGate(isGuest: boolean): Gate | null {
  return isGuest ? { state: "guest", features: [], first_visit: false } : null;
}

/** Social data may load only when the gate passed. */
export const socialAllowed = (gate: Gate | null | undefined): boolean => gate?.state === "ok";

export function useSocialGate() {
  const s = useServices();
  const qc = useQueryClient();
  const isGuest = useAppStore((x) => x.session.isGuest);
  const userId = useAppStore((x) => x.session.userId);
  const local = localGate(isGuest);
  registerQueryClient(qc);
  const q = useQuery({
    queryKey: sk.gate(userId),
    enabled: !local && !!userId,
    staleTime: 30_000,
    queryFn: () => unwrap(s.client.GET("/v1/social/gate"), s.client),
  });
  const gate = local ?? q.data ?? null;
  const ok = socialAllowed(gate);
  // Nothing social stays cached for someone the gate stopped (a revoked consent, a sign-out).
  useEffect(() => {
    if (gate && !ok) qc.removeQueries({ queryKey: qk.social, predicate: (x) => x.queryKey[1] !== "gate" });
  }, [gate, ok, qc]);
  return { gate, ok, isPending: !local && (q.isPending || !userId), isError: !local && q.isError, refetch: q.refetch };
}

/** A social read that waits for the gate. */
export function useSocialQuery<T>(key: QueryKey, fn: (c: ApiClient) => Promise<T>, opts: { enabled?: boolean; refetchInterval?: number | false } = {}) {
  const s = useServices();
  const { ok } = useSocialGate();
  // The account is part of every key, so a second account on this tab never sees the first one's data.
  const userId = useAppStore((x) => x.session.userId);
  return useQuery({ queryKey: [...key, userId], enabled: ok && (opts.enabled ?? true), refetchInterval: opts.refetchInterval, queryFn: () => fn(s.client) });
}

export const has = (gate: Gate | null, f: Feature) => gate?.features?.includes(f) ?? false;

// ── People (R31) ─────────────────────────────────────────────────────────────

/** The name exactly as the server chose it for this viewer: never a minor's real name. */
export function personName(p: Pick<Person, "name">, t: T): string {
  if (p.name.kind === "hidden") return t("tutor_social:SOC-08.hidden_row_blocked");
  if (p.name.kind === "deleted") return t("tutor_social:SOC-07.deleted_account");
  return p.name.text?.trim() || t("tutor_social:SOC-08.hidden_row_blocked");
}

export const speciesOf = (p: Pick<Person, "avatar"> | null | undefined): "cat" | "dog" => (p?.avatar?.species === "dog" ? "dog" : "cat");

const TIER_SLUGS = ["seed", "sprout", "leaf", "bud", "bloom", "lotus", "mango", "neem", "peepal", "banyan"] as const;
/** The `league-tier` crest for tier 1 to 10 (the art is per tier; names come from config). */
export const crestFor = (tier: number) => {
  const i = Math.min(10, Math.max(1, Math.round(tier))) - 1;
  return `league-${String(i + 1).padStart(2, "0")}-${TIER_SLUGS[i]}`;
};

export const SQUAD_CRESTS = ["squad-crest-tulsi", "squad-crest-marigold", "squad-crest-bamboo"] as const;
export const squadCrest = (id: string | null | undefined) => (id && (SQUAD_CRESTS as readonly string[]).includes(id) ? id : SQUAD_CRESTS[0]);

// ── Presets: never free text (B2) ──────────────────────────────────────────

export const CHEERS = ["message_1", "message_2", "message_3", "message_4", "message_5", "message_6"] as const;
export const NUDGES = ["nudge_1", "nudge_2", "nudge_3"] as const;
export const CHEER_ICONS: Record<string, IconName> = { message_1: "UsersThree", message_2: "Plant", message_3: "Star", message_4: "Lightning", message_5: "TrendUp", message_6: "Plant", nudge_1: "Plant", nudge_2: "CheckCircle", nudge_3: "Lightning", squad_message: "HandsClapping" };
export const presetKey = (id: string) => `tutor_social:SOC-22.${id}` as MessageKey;

export const REACTIONS = [
  { id: "clap", icon: "HandsClapping", key: "tutor_social:SOC-01.reactions.1" },
  { id: "star", icon: "Star", key: "tutor_social:SOC-01.reactions.2" },
  { id: "strong", icon: "Barbell", key: "tutor_social:SOC-01.reactions.3" },
  { id: "smile", icon: "Smiley", key: "tutor_social:SOC-01.reactions.4" },
] as const satisfies readonly { id: Schemas["ReactionIn"]["reaction"]; icon: IconName; key: MessageKey }[];

export const PERSON_REASONS = [
  ["inappropriate_username", "tutor_social:SOC-23.reasons.1"],
  ["cheating", "tutor_social:SOC-23.reasons.2"],
  ["bullying", "tutor_social:SOC-23.reasons.3"],
  ["impersonation", "tutor_social:SOC-23.reasons.4"],
  ["other", "tutor_social:SOC-23.reasons.5"],
] as const satisfies readonly (readonly [Schemas["ReportIn"]["reason"], MessageKey])[];
export const DECK_REASONS = [
  ["wrong_facts", "tutor_social:SOC-23.deck_reasons.1"],
  ["copied", "tutor_social:SOC-23.deck_reasons.2"],
  ["inappropriate_words", "tutor_social:SOC-23.deck_reasons.3"],
  ["spam", "tutor_social:SOC-23.deck_reasons.4"],
  ["other", "tutor_social:SOC-23.deck_reasons.5"],
] as const satisfies readonly (readonly [Schemas["ReportIn"]["reason"], MessageKey])[];

// ── Copy ─────────────────────────────────────────────────────────────────────

export type PendingKey = keyof (typeof pending)["en"];

/** Strings waiting for the catalogue (src/i18n-pending/social.json), with `{name}` filled. */
export function pendingText(locale: "en" | "hi", key: PendingKey, values: Record<string, string | number> = {}): string {
  return pending[locale][key].replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

export function usePending() {
  const { locale } = useI18n();
  return (key: PendingKey, values?: Record<string, string | number>) => pendingText(locale, key, values);
}

/** A server error code as the line the student sees (the catalogue's copy where one exists). */
export function errorLine(code: string | null, t: T, p: ReturnType<typeof usePending>, v: { name?: string; max?: number } = {}): string {
  const name = v.name ?? "";
  switch (code) {
    case "request_limit_reached":
      return t("tutor_social:SOC-04.daily_cap");
    case "already_friends":
      return t("tutor_social:SOC-04.already_friends");
    case "own_invite":
    case "own_account":
      return t("tutor_social:SOC-04.own_link");
    case "not_found":
    case "invite_only":
      return t("tutor_social:SOC-04.link_invalid");
    case "preset_limit_reached":
      return t("tutor_social:SOC-22.limit", { name });
    case "squad_full":
      return t("tutor_social:SOC-13.full");
    case "duo_cap_reached":
      return t("tutor_social:SOC-11.all_slots_used", { max: v.max ?? 0 });
    case "duel_not_pending":
    case "invite_timed_out":
    case "duel_not_found":
      return t("tutor_social:SOC-20.ended");
    case "network_error":
      return t("tutor_social:SOC-15.offline");
    default:
      return p("SOC.failed");
  }
}

/**
 * "Ends in 2 days 5 hours" / "2 दिन 5 घंटे में खत्म", then "Ends in 40 min" in the last hour
 * (SOC-01, SOC-08): whole units in the student's language, never "0d 17h".
 */
export function endsIn(closesAt: string, now: number, t: T, locale: "en" | "hi"): string {
  const ms = Math.max(0, Date.parse(closesAt) - now);
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return t("tutor_social:SOC-08.ends_soon", { m: minutes });
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const unit = (n: number, u: "day" | "hour") => new Intl.NumberFormat(locale === "hi" ? "hi-IN" : "en-IN", { style: "unit", unit: u, unitDisplay: "long" }).format(n);
  const time = d === 0 ? unit(h, "hour") : h === 0 ? unit(d, "day") : `${unit(d, "day")} ${unit(h, "hour")}`;
  return t("tutor_social:SOC-01.ends_in", { time });
}
