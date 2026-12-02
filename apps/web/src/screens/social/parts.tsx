/**
 * Pieces every social screen shares: the gate (SOC-02 when it is closed), the page frame with the
 * offline banner, the person sheet (SOC-07 mini profile, where report and block are always one tap
 * away), preset cheers and nudges (SOC-22) and report and block (SOC-23). No free text between
 * students anywhere: messages are preset ids, and a report's note is for adults only (B11).
 */
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { unwrap, type Schemas } from "@smriti/api-client";
import { useAppStore, useStreak } from "@smriti/app-core/react";
import { Banner, Button, CheerButton, Dialog, Icon, Illustration, LeagueTierBadge, PetAvatar, Sheet, StatTile, Switch, Text, TextField, cx } from "@smriti/ui-web";
import { useServices } from "../../boot/context";
import { useAgeBand } from "../../components/SignIn";
import { useF1Text } from "../../lib/f1";
import { useI18n } from "../../lib/i18n";
import { useOnline } from "../../lib/network";
import { qk } from "../../lib/queries";
import { CHEERS, CHEER_ICONS, DECK_REASONS, NUDGES, PERSON_REASONS, crestFor, errorLine, has, personName, presetKey, sk, speciesOf, useSocialGate, useSocialQuery, usePending, type Gate, type Person } from "../../lib/social";
import { toast } from "../../lib/toast";
import { LoadError, RouteLoading } from "../../shell/States";
import { errorCode } from "../phase2/shared/errors";
import { useClose } from "../phase2/shared/nav";
import { Page } from "../phase2/shared/Page";

export const useInvalidateSocial = () => {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: qk.social, predicate: (x) => x.queryKey[1] !== "gate" });
};

/** The offline line every social screen shows; network-only buttons say "Needs internet". */
export function OfflineBanner() {
  const online = useOnline();
  const p = usePending();
  return online ? null : <Banner tone="offline" icon="WifiSlash" text={p("SOC.offline_banner")} testID="social-offline" />;
}

/**
 * Shows the screen only when the gate passed; SOC-02 otherwise. A route that renders it bare (the
 * duel links) gets the page gutter here; `SocialPage` already has one, so it passes `inset={false}`.
 */
export function Gated({ children, entry, inset = true }: { children: ReactNode; entry: string; inset?: boolean }) {
  const g = useSocialGate();
  if (g.isPending) return <RouteLoading />;
  if (g.isError || !g.gate) return <LoadError onRetry={() => void g.refetch()} />;
  if (!g.ok) return inset ? <div className="px-4 md:px-8"><Locked gate={g.gate} entry={entry} /></div> : <Locked gate={g.gate} entry={entry} />;
  return <>{children}</>;
}

/** A full-screen social page: back to Friends, the offline line, then the content behind the gate. */
export function SocialPage({ title, testID, children, footer, trailing, width = "md", entry }: { title: string; testID: string; children: ReactNode; footer?: ReactNode; trailing?: ReactNode; width?: "md" | "lg"; entry: string }) {
  const close = useClose("/friends");
  return (
    <Page title={title} onBack={close} testID={testID} footer={footer} trailing={trailing} width={width}>
      <h1 className="sr-only">{title}</h1>
      <Gated entry={entry} inset={false}>
        <OfflineBanner />
        {children}
      </Gated>
    </Page>
  );
}

// ── SOC-02: the locked states ─────────────────────────────────────────────

type LockCopy = { title: string; body: string; cta: string; why?: [string, string]; go: () => void; ctaKind: "sign_in" | "ask_parent" | "resend" };

export function Locked({ gate, entry }: { gate: Gate; entry: string }) {
  const s = useServices();
  const { t } = useI18n();
  const f1 = useF1Text();
  const navigate = useNavigate();
  const online = useOnline();
  const streak = useStreak();
  const xp = useAppStore((x) => x.wallet?.xp_total ?? 0);
  const [why, setWhy] = useState(false);
  const from = typeof location !== "undefined" ? location.pathname : "/friends";
  const ask = () => void navigate({ to: "/guardian/ask", search: { scope: "social", from } });
  const st = gate.state;
  const c: LockCopy =
    st === "guest"
      ? { title: t("tutor_social:SOC-02.guest_title"), body: t("tutor_social:SOC-02.guest_body"), cta: t("tutor_social:SOC-02.guest_cta"), why: [t("tutor_social:SOC-02.guest_why_link"), t("tutor_social:SOC-02.guest_why_sheet")], go: () => void navigate({ to: "/login", search: { reason: "social", next: from } }), ctaKind: "sign_in" }
      : st === "consent_pending"
        ? { title: t("tutor_social:SOC-02.pending_title"), body: t("tutor_social:SOC-02.pending_body"), cta: t("tutor_social:SOC-02.pending_cta"), go: ask, ctaKind: "resend" }
        : st === "consent_revoked" || st === "parent_off"
          ? { title: t("tutor_social:SOC-02.revoked_title"), body: t("tutor_social:SOC-02.revoked_body"), cta: t("tutor_social:SOC-02.revoked_cta"), go: ask, ctaKind: "ask_parent" }
          : st === "u13_no_scope" || st === "little_learner"
            ? { title: t("tutor_social:SOC-02.under_13_title"), body: t("tutor_social:SOC-02.under_13_body"), cta: t("tutor_social:SOC-02.under_13_cta"), go: () => void navigate({ to: "/parent" }), ctaKind: "ask_parent" }
            : { title: t("tutor_social:SOC-02.teen_title"), body: t("tutor_social:SOC-02.teen_body"), cta: t("tutor_social:SOC-02.teen_cta"), why: [t("tutor_social:SOC-02.teen_why_link"), t("tutor_social:SOC-02.teen_why_sheet")], go: st === "age_unknown" ? () => void navigate({ to: "/onboarding/$step", params: { step: "birth-year" } }) : ask, ctaKind: "ask_parent" };
  const shown = useRef(false);
  useEffect(() => {
    if (shown.current) return;
    shown.current = true;
    const state = st === "parent_off" ? "consent_revoked" : st === "little_learner" ? "u13_no_scope" : st === "ok" ? "first_visit" : st;
    s.analytics.track("social_gate_shown", { state, entry });
  }, [s, st, entry]);
  const little = st === "u13_no_scope" || st === "little_learner";
  const gets = little
    ? [{ icon: "Lightning" as const, text: t("tutor_social:SOC-02.what_you_get.2") }, { icon: "HandsClapping" as const, text: t("tutor_social:SOC-22.title") }]
    : [
        { icon: "Star" as const, text: t("tutor_social:SOC-02.what_you_get.1") },
        { icon: "Lightning" as const, text: t("tutor_social:SOC-02.what_you_get.2") },
        { icon: "Plant" as const, text: t("tutor_social:SOC-02.what_you_get.3") },
      ];
  return (
    <section className="mx-auto flex w-full max-w-[560px] flex-col gap-4 py-2 min-[1024px]:max-w-[960px] min-[1024px]:flex-row min-[1024px]:items-center min-[1024px]:gap-10" data-testid="soc-02" data-state={st} aria-labelledby="soc-02-title">
      <div className="flex justify-center min-[1024px]:flex-1">
        <Illustration name="scene-friends-locked" decorative width={280} height={210} className="max-w-full" />
      </div>
      <div className="flex flex-col gap-4 min-[1024px]:flex-1">
        <h2 id="soc-02-title" className="m-0 text-title">
          {c.title}
        </h2>
        <p className="m-0 text-body text-ink">{c.body}</p>
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {gets.map((g) => (
            <li key={g.text} className="flex items-center gap-3 text-label text-ink">
              <Icon name={g.icon} size={24} className="shrink-0 text-primary-text" />
              {g.text}
            </li>
          ))}
        </ul>
        <div className="grid grid-cols-2 gap-3" data-testid="soc-02-numbers">
          {/* The value carries the number; the label only names it. */}
          <StatTile value={String(streak?.current ?? 0)} label={f1("SOC-02.streak_label")} icon="Plant" />
          <StatTile value={String(xp)} label={t("learn:LES-08.stat_labels.1")} icon="Lightning" />
        </div>
        <Button
          label={online ? c.cta : t("learn:LRN-15.offline")}
          disabled={!online}
          onPress={() => {
            s.analytics.track("social_gate_cta_tapped", { state: st, cta: c.ctaKind });
            c.go();
          }}
          testID="soc-02-cta"
        />
        {st === "guest" && <p className="m-0 text-center text-caption text-ink-muted">{t("tutor_social:SOC-02.trust_line_r40")}</p>}
        {c.why && (
          <Button
            label={c.why[0]}
            variant="ghost"
            onPress={() => {
              s.analytics.track("social_gate_cta_tapped", { state: st, cta: "learn_more" });
              setWhy(true);
            }}
            testID="soc-02-why"
          />
        )}
      </div>
      {c.why && (
        <Sheet open={why} onOpenChange={setWhy} title={c.why[0]} height="40" testID="soc-02-why-sheet">
          <Text>{c.why[1]}</Text>
        </Sheet>
      )}
    </section>
  );
}

// ── SOC-07: the person sheet ──────────────────────────────────────────────

export interface PersonTarget {
  person: Person;
  /** Where the row was, for reports and analytics. */
  context: Schemas["ReportIn"]["context"];
  duoId?: string | null;
}

/** A person from any row: their pet, tier and streak, what you can do together, and safety. */
export function PersonSheet({ target, onClose }: { target: PersonTarget | null; onClose: () => void }) {
  const s = useServices();
  const { t, locale } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const online = useOnline();
  const { gate } = useSocialGate();
  const invalidate = useInvalidateSocial();
  const id = target?.person.user_id ?? null;
  const mini = useSocialQuery(sk.person(id ?? "none"), (c) => unwrap(c.GET("/v1/social/people/{user_id}", { params: { path: { user_id: id ?? "" } } }), c), { enabled: !!id });
  const [sheet, setSheet] = useState<"cheer" | "report" | "block" | "remove" | null>(null);
  const add = useMutation({
    mutationFn: () => unwrap(s.client.POST("/v1/friends/requests", { body: { user_id: id ?? "", source: target?.context === "league_row" ? "league_row" : target?.context === "duel" ? "duel" : target?.context === "squad_member" ? "squad" : "search" } }), s.client),
    onSuccess: () => {
      s.analytics.track("friend_request_sent", { method: target?.context ?? "profile" });
      toast.show(t("tutor_social:SOC-04.request_sent"), { icon: "Check" });
      invalidate();
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  const remove = useMutation({
    mutationFn: () => unwrap(s.client.DELETE("/v1/friends/{user_id}", { params: { path: { user_id: id ?? "" } } }), s.client),
    onSuccess: () => {
      s.analytics.track("friend_removed", {});
      invalidate();
      setSheet(null);
      onClose();
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  if (!target || !id) return null;
  const name = personName(target.person, t);
  const m = mini.data;
  const friend = m?.is_friend ?? false;
  const tierName = m?.tier ? (s.flags.get("league.tier_names") as { en: string; hi: string }[])[m.tier - 1]?.[locale] : null;
  const duoId = target.duoId ?? null;
  return (
    <>
      <Sheet open={sheet === null} onOpenChange={(o) => !o && onClose()} title={name} height="40" testID="soc-07">
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-4">
            <PetAvatar species={speciesOf(target.person)} size={64} />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              {m?.tier && tierName && (
                <span className="flex items-center gap-2 text-label text-ink">
                  <Illustration name={crestFor(m.tier)} decorative width={24} height={24} />
                  {t("tutor_social:SOC-07.league_tile", { tier_name: tierName })}
                </span>
              )}
              {m?.streak !== null && m?.streak !== undefined && (
                <span className="flex items-center gap-2 text-label text-ink tabular-nums">
                  <Icon name="Plant" weight="fill" size={20} color="streak" />
                  {t("tutor_social:SOC-07.streak_tile", { n: m.streak })}
                </span>
              )}
              {!friend && <span className="text-caption text-ink-muted">{target.context === "league_row" ? t("tutor_social:SOC-07.mini_in_your_league") : target.context === "duel" ? t("tutor_social:SOC-07.mini_random_opponent") : null}</span>}
            </div>
          </div>
          {mini.isError && <LoadError onRetry={() => void mini.refetch()} />}
          <div className="flex flex-wrap gap-2">
            {friend && has(gate, "friend_duel") && (
              <Button label={t("tutor_social:SOC-07.challenge")} size="sm" icon="Lightning" disabled={!online} onPress={() => void navigate({ to: "/friends/duel", search: { friend: id } })} testID="soc-07-challenge" />
            )}
            {friend && has(gate, "cheer") && <Button label={t("tutor_social:SOC-07.cheer")} size="sm" variant="secondary" icon="HandsClapping" disabled={!online} onPress={() => setSheet("cheer")} testID="soc-07-cheer" />}
            {friend && has(gate, "duo") && (
              <Button
                label={duoId ? t("tutor_social:SOC-07.duo.2") : t("tutor_social:SOC-07.duo.1")}
                size="sm"
                variant="secondary"
                icon="Plant"
                onPress={() => void (duoId ? navigate({ to: "/friends/duos/$duoId", params: { duoId } }) : navigate({ to: "/friends/duos", search: { start: id } }))}
                testID="soc-07-duo"
              />
            )}
            {!friend && m?.person.can_add_friend && !m.request_pending && !add.isSuccess && (
              <Button label={t("tutor_social:SOC-04.add_friend")} size="sm" icon="UserPlus" disabled={!online} loading={add.isPending} onPress={() => add.mutate()} testID="soc-07-add" />
            )}
            {!friend && (m?.request_pending || add.isSuccess) && <span className="flex items-center gap-1 text-label text-ink-muted"><Icon name="Check" size={20} />{t("tutor_social:SOC-04.request_sent")}</span>}
          </div>
          <div className="flex flex-wrap gap-2 pt-2" aria-label={p("SOC-07.more", { name })} role="group">
            <Button label={t("tutor_social:SOC-07.report_mini_profile")} size="sm" variant="ghost" icon="Flag" onPress={() => setSheet("report")} testID="soc-07-report" />
            <Button label={t("tutor_social:SOC-23.block")} size="sm" variant="destructive" icon="XCircle" onPress={() => setSheet("block")} testID="soc-07-block" />
            {friend && <Button label={t("tutor_social:SOC-07.remove")} size="sm" variant="destructive" icon="Trash" onPress={() => setSheet("remove")} testID="soc-07-remove" />}
          </div>
        </div>
      </Sheet>
      {sheet === "cheer" && <CheerSheet to={id} name={name} onClose={() => setSheet(null)} onSent={() => { setSheet(null); onClose(); }} />}
      {sheet === "report" && <ReportSheet target={{ kind: "person", userId: id, name, context: target.context }} onClose={() => setSheet(null)} onBlocked={() => { setSheet(null); onClose(); }} />}
      <BlockDialog open={sheet === "block"} userId={id} name={name} source={target.context} onClose={() => setSheet(null)} onBlocked={() => { setSheet(null); onClose(); }} />
      <Dialog
        open={sheet === "remove"}
        onOpenChange={(o) => !o && setSheet(null)}
        title={t("tutor_social:SOC-07.remove")}
        description={t("tutor_social:SOC-07.remove_confirm", { name })}
        confirm={{ label: t("tutor_social:SOC-07.remove"), destructive: true, onPress: () => remove.mutate() }}
        cancel={{ label: t("tutor_social:SOC-23.cancel"), onPress: () => setSheet(null) }}
        testID="soc-07-remove-confirm"
      />
    </>
  );
}

// ── SOC-22: preset cheers and nudges ──────────────────────────────────────

export function CheerSheet({ to, name, kind = "cheer", onClose, onSent, send }: { to: string; name: string; kind?: "cheer" | "nudge"; onClose: () => void; onSent?: () => void; send?: (preset: string) => Promise<unknown> }) {
  const s = useServices();
  const { t } = useI18n();
  const p = usePending();
  const online = useOnline();
  const [sent, setSent] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const presets = kind === "cheer" ? CHEERS : NUDGES;
  const go = async (preset: string) => {
    setProblem(null);
    try {
      await (send ? send(preset) : unwrap(s.client.POST("/v1/social/nudges", { body: { to_user_id: to, kind, preset_id: preset } }), s.client));
      setSent(preset);
      s.analytics.track("preset_message_sent", { message_id: preset, kind });
      toast.show(t("tutor_social:SOC-22.sent"), { icon: "Check" });
      // The sheet closes once the message is on its way (SOC-22).
      (onSent ?? onClose)();
    } catch (e) {
      setProblem(errorLine(errorCode(e), t, p, { name }));
    }
  };
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={kind === "cheer" ? t("tutor_social:SOC-22.title") : t("tutor_social:SOC-22.nudge_title", { name })} height="40" testID="soc-22">
      <div className="flex flex-col gap-3">
        {kind === "cheer" && <p className="m-0 text-label text-ink-muted">{name}</p>}
        <div className="grid gap-2 min-[480px]:grid-cols-2">
          {presets.map((id) => (
            <CheerButton key={id} kind="message" icon={CHEER_ICONS[id] ?? "Sparkle"} label={t(presetKey(id))} sent={sent === id} disabled={!online || (sent !== null && sent !== id)} onPress={() => void go(id)} testID={`soc-22-${id}`} />
          ))}
        </div>
        <div aria-live="polite">{problem && <p className="m-0 text-label text-ink-muted" data-testid="soc-22-problem">{problem}</p>}</div>
      </div>
    </Sheet>
  );
}

// ── SOC-23: report and block ──────────────────────────────────────────────

type ReportTarget = { kind: "person"; userId: string; name: string; context: Schemas["ReportIn"]["context"] } | { kind: "deck"; code: string };

export function ReportSheet({ target, onClose, onBlocked }: { target: ReportTarget; onClose: () => void; onBlocked?: () => void }) {
  const s = useServices();
  const { t } = useI18n();
  const p = usePending();
  const online = useOnline();
  const adult = useAgeBand() === "18p";
  const invalidate = useInvalidateSocial();
  const reasons = target.kind === "deck" ? DECK_REASONS : PERSON_REASONS;
  const [reason, setReason] = useState<Schemas["ReportIn"]["reason"] | null>(null);
  const [note, setNote] = useState("");
  const [block, setBlock] = useState(false);
  const name = target.kind === "person" ? target.name : "";
  const send = useMutation({
    mutationFn: async () => {
      if (!reason) return;
      // The note goes to the moderation team only (never to analytics), and only from adults.
      const body: Schemas["ReportIn"] =
        target.kind === "person"
          ? { target_kind: "person", user_id: target.userId, reason, context: target.context, note: adult && note.trim() ? note.trim() : null }
          : { target_kind: "deck", deck_code: target.code, reason, context: "deck", note: adult && note.trim() ? note.trim() : null };
      await unwrap(s.client.POST("/v1/social/reports", { body }), s.client);
      if (target.kind === "person" && block) await unwrap(s.client.POST("/v1/social/blocks", { body: { user_id: target.userId } }), s.client);
    },
    onSuccess: () => {
      const kind = target.kind === "deck" ? "deck" : target.context === "profile" ? "profile" : target.context;
      s.analytics.track("report_submitted", { target_kind: kind, reason: reason ?? "other", has_note: adult && note.trim().length > 0 });
      if (block) s.analytics.track("block_changed", { blocked: true, source: "report" });
      toast.show(target.kind === "person" ? t("tutor_social:SOC-23.report_sent", { name }) : t("tutor_social:SOC-23.report_sent", { name: t("tutor_social:SOC-23.report_deck_title") }), { icon: "Check" });
      invalidate();
      onClose();
      if (block) onBlocked?.();
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p, { name }), { tone: "error" }),
  });
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={target.kind === "person" ? t("tutor_social:SOC-23.report_title", { name }) : t("tutor_social:SOC-23.report_deck_title")}
      testID="soc-23"
      footer={<Button label={online ? t("tutor_social:SOC-23.send_report") : t("learn:LRN-15.offline")} disabled={!reason || !online} loading={send.isPending} onPress={() => send.mutate()} testID="soc-23-send" />}
    >
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="mb-2 text-label text-ink">{t("tutor_social:SOC-23.what_s_wrong")}</legend>
        {reasons.map(([code, key]) => (
          <label key={code} className={cx("flex min-h-12 cursor-pointer items-center gap-3 rounded-md bg-surface px-4 ring-inset", reason === code ? "ring-2 ring-primary" : "ring-1 ring-line")} data-testid={`soc-23-reason-${code}`}>
            <input type="radio" name="soc-23-reason" value={code} checked={reason === code} onChange={() => {
              setReason(code);
              if (code === "bullying" && target.kind === "person") setBlock(true);
            }} className="size-5 accent-primary" />
            <span className="text-label text-ink">{t(key)}</span>
          </label>
        ))}
      </fieldset>
      <div className="mt-4 flex flex-col gap-3">
        {adult ? <TextField label={t("tutor_social:SOC-23.note_18")} value={note} onChange={setNote} multiline lines={2} maxLength={280} testID="soc-23-note" /> : <p className="m-0 text-body text-ink-muted">{t("tutor_social:SOC-23.trusted_adult_minors")}</p>}
        {target.kind === "person" && <Switch checked={block} onCheckedChange={setBlock} label={t("tutor_social:SOC-23.also_block", { name })} className="justify-between text-start" testID="soc-23-block" />}
      </div>
    </Sheet>
  );
}

export function BlockDialog({ open, userId, name, source, onClose, onBlocked }: { open: boolean; userId: string; name: string; source: string; onClose: () => void; onBlocked?: () => void }) {
  const s = useServices();
  const { t } = useI18n();
  const p = usePending();
  const online = useOnline();
  const invalidate = useInvalidateSocial();
  const block = useMutation({
    mutationFn: () => unwrap(s.client.POST("/v1/social/blocks", { body: { user_id: userId } }), s.client),
    onSuccess: () => {
      s.analytics.track("block_changed", { blocked: true, source });
      toast.show(t("tutor_social:SOC-23.blocked_toast", { name }), { icon: "Check" });
      invalidate();
      onClose();
      onBlocked?.();
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={t("tutor_social:SOC-23.block_title", { name })}
      description={t("tutor_social:SOC-23.block_body")}
      confirm={{ label: online ? t("tutor_social:SOC-23.block") : t("learn:LRN-15.offline"), destructive: true, onPress: () => online && block.mutate() }}
      cancel={{ label: t("tutor_social:SOC-23.cancel"), onPress: onClose }}
      testID="soc-23-block-confirm"
    />
  );
}

/** A section with a heading and an optional link on the right ("See all"). */
export function Section({ id, title, action, children, testID }: { id: string; title: string; action?: { label: string; onPress: () => void; testID?: string }; children: ReactNode; testID?: string }) {
  return (
    <section className="flex flex-col gap-3" aria-labelledby={id} data-testid={testID}>
      <div className="flex min-h-10 items-center justify-between gap-3">
        <h2 id={id} className="m-0 text-heading">
          {title}
        </h2>
        {action && <Button label={action.label} variant="ghost" size="sm" onPress={action.onPress} testID={action.testID} />}
      </div>
      {children}
    </section>
  );
}

/**
 * One board row (SOC-08, SOC-10, SOC-14). Others open the person sheet; your own row is plain and
 * tinted. Every rank uses the same avatar size, so names line up down the list (V3).
 */
export function BoardRow({ rank, person, score, onPress, testID }: { rank: number; person: Person; score: string; onPress?: () => void; testID?: string }) {
  const { t } = useI18n();
  const name = person.is_self ? t("tutor_social:SOC-08.you") : personName(person, t);
  const body = (
    <>
      <span className={cx("w-8 shrink-0 text-center tabular-nums", rank <= 3 ? "text-heading font-extrabold" : "text-label font-bold")}>{rank}</span>
      <PetAvatar species={speciesOf(person)} size={32} />
      <span className={cx("min-w-0 flex-1 break-words text-label text-ink", person.is_self && "font-extrabold")}>{name}</span>
      <span className="shrink-0 text-label font-extrabold text-ink tabular-nums">{score}</span>
    </>
  );
  const cls = "flex min-h-14 w-full items-center gap-3 px-4 py-2 text-start text-ink";
  if (!person.is_self && onPress && person.user_id)
    return (
      <button type="button" onClick={onPress} data-testid={testID} className={cx(cls, "bg-surface hover:bg-surface-sunken focus-visible:outline-[3px] focus-visible:-outline-offset-2 focus-visible:outline-primary")}>
        {body}
      </button>
    );
  return (
    <div data-testid={testID} className={cx(cls, person.is_self ? "bg-primary-tint" : "bg-surface")}>
      {body}
    </div>
  );
}

/** The current tier's crest with its name from config (R30). */
export function TierCrest({ tier, size = "md" }: { tier: number; size?: "sm" | "md" | "lg" }) {
  const s = useServices();
  const { locale } = useI18n();
  const names = s.flags.get("league.tier_names") as { en: string; hi: string }[];
  return <LeagueTierBadge name={names[tier - 1]?.[locale] ?? ""} crest={crestFor(tier)} size={size} showName={false} />;
}

/** A link shown as text: it may break only after a slash, never inside the code (V3). */
export function LinkText({ link, testID }: { link: string; testID?: string }) {
  const parts = link.split("/");
  return (
    <p className="m-0 rounded-md bg-surface px-3 py-2 text-label break-normal text-ink" data-testid={testID}>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {part}
          {i < parts.length - 1 && (
            <>
              /<wbr />
            </>
          )}
        </Fragment>
      ))}
    </p>
  );
}
