/**
 * SOC-08 the weekly league (with SOC-24 "How leagues work" and the SOC-09 week result, shown once
 * after a rollover), and SOC-10 leaderboards. The league refreshes on open; it doesn't stream.
 */
import { Fragment, useEffect, useRef, useState } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { unwrap, type Schemas } from "@smriti/api-client";
import { useAppStore } from "@smriti/app-core/react";
import { Button, ChoiceChips, Dialog, EmptyState, Icon, IconButton, LeagueTierBadge, PetLine, Sheet, Text, cx } from "@smriti/ui-web";
import { useServices } from "../../boot/context";
import { useI18n } from "../../lib/i18n";
import { useOnline } from "../../lib/network";
import { crestFor, endsIn, errorLine, has, sk, useSocialGate, useSocialQuery, usePending } from "../../lib/social";
import { toast } from "../../lib/toast";
import { LoadError, RouteLoading } from "../../shell/States";
import { errorCode } from "../phase2/shared/errors";
import { BoardRow, PersonSheet, SocialPage, useInvalidateSocial, type PersonTarget } from "./parts";

const TIERS = 10;

export function League() {
  const { t } = useI18n();
  return (
    <SocialPage title={t("tutor_social:SOC-02.what_you_get.1")} testID="soc-08" entry="league" width="lg">
      <LeagueBody />
    </SocialPage>
  );
}

function LeagueBody() {
  const s = useServices();
  const { t, locale } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const online = useOnline();
  const { rules: openRules } = useSearch({ from: "/friends/league" });
  const pet = useAppStore((x) => x.pet);
  const invalidate = useInvalidateSocial();
  const q = useSocialQuery(sk.league, (c) => unwrap(c.GET("/v1/leagues/current"), c));
  const result = useSocialQuery(sk.leagueResult, (c) => unwrap(c.GET("/v1/leagues/result"), c).catch(() => null));
  const [rules, setRules] = useState(Boolean(openRules));
  const [person, setPerson] = useState<PersonTarget | null>(null);
  const [showResult, setShowResult] = useState(true);
  const [breakAsk, setBreakAsk] = useState(false);
  const viewed = useRef(false);
  const optOut = useMutation({
    mutationFn: (on: boolean) => unwrap(s.client.PUT("/v1/leagues/opt-out", { body: { on } }), s.client),
    onSuccess: (_r, on) => {
      s.analytics.track("league_opt_out_changed", { on });
      setBreakAsk(false);
      invalidate();
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  const join = useMutation({
    mutationFn: () => unwrap(s.client.POST("/v1/leagues/join"), s.client),
    onSuccess: () => {
      s.analytics.track("league_joined", { source: "teen_card" });
      invalidate();
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  useEffect(() => {
    const l = q.data;
    if (!l || viewed.current || l.state !== "in_cohort") return;
    viewed.current = true;
    const mine = l.rows?.find((r) => r.person.is_self);
    const hours = Math.max(0, (Date.parse(l.closes_at) - Date.now()) / 3_600_000);
    s.analytics.track("league_viewed", { tier: String(l.tier), zone: mine?.zone ?? "safe", hours_left_bucket: hours < 1 ? "lt1" : hours < 24 ? "lt24" : "gte24" });
  }, [q.data, s]);
  useEffect(() => {
    if (result.data?.first_view) s.analytics.track("league_result_shown", { tier_before: String(result.data.tier_before), result: result.data.result });
  }, [result.data, s]);
  useEffect(() => {
    if (rules) s.analytics.track("league_rules_viewed", {});
  }, [rules, s]);

  if (q.isPending) return <RouteLoading />;
  if (q.isError) return <LoadError onRetry={() => void q.refetch()} />;
  const l = q.data;
  const names = s.flags.get("league.tier_names") as { en: string; hi: string }[];
  const tierName = l.tier_name[locale];
  const rows = l.rows ?? [];
  const mine = rows.find((r) => r.person.is_self);
  const zone = mine?.zone ?? "safe";
  const now = Date.now();
  const ended = Date.parse(l.closes_at) <= now;
  const updated = Math.max(0, Math.round((now - Date.parse(l.updated_at)) / 60_000));
  const species = pet?.species === "dog" ? "dog" : "cat";
  const nearDemotion = mine ? zone === "demote" || mine.rank >= rows.length - l.demote_count : false;
  const lastPromote = l.tier < TIERS ? l.promote_count : 0;
  const firstDemote = l.tier > 1 ? rows.length - l.demote_count + 1 : rows.length + 1;
  const best = l.best_week && typeof l.best_week.xp === "number" ? { xp: l.best_week.xp, tier: Number(l.best_week.tier ?? l.tier) } : null;

  const header = (
    <div className="flex flex-col gap-3 rounded-card-large bg-primary-tint p-4" data-testid="soc-08-header">
      <div className="flex items-center gap-3">
        <LeagueTierBadge name={tierName} crest={crestFor(l.tier)} size="lg" showName={false} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="m-0 text-title">{t("tutor_social:SOC-08.title", { tier_name: tierName })}</h2>
          <span className="flex items-center gap-2 text-heading text-ink tabular-nums">
            <Icon name="Timer" />
            {ended ? t("tutor_social:SOC-08.week_ended") : endsIn(l.closes_at, now, t, locale)}
          </span>
          <span className="text-caption text-ink-muted">{t("tutor_social:SOC-08.updated", { n: updated })}</span>
        </div>
        <IconButton icon="Info" label={t("tutor_social:SOC-24.title")} onPress={() => setRules(true)} testID="soc-08-info" />
      </div>
      {best && (
        <p className="m-0 flex items-center gap-2 text-label text-ink" data-testid="soc-08-best">
          <Icon name="Star" size={20} className="shrink-0 text-primary-text" />
          {t("tutor_social:SOC-08.best_week", { xp: best.xp, tier_name: names[best.tier - 1]?.[locale] ?? "" })}
        </p>
      )}
    </div>
  );
  const side = (
    <div className="flex flex-col gap-4 min-[600px]:sticky min-[600px]:top-4">
      {header}
      <ol className="m-0 flex list-none flex-wrap items-end justify-start gap-x-2 gap-y-3 p-0" aria-label={t("tutor_social:SOC-24.title")} data-testid="soc-08-tiers">
        {Array.from({ length: TIERS }, (_, i) => (
          <li key={i} className="shrink-0">
            <LeagueTierBadge name={names[i]?.[locale] ?? ""} crest={crestFor(i + 1)} size="sm" state={i + 1 < l.tier ? "past" : i + 1 === l.tier ? "current" : "future"} />
          </li>
        ))}
      </ol>
      {l.state === "in_cohort" && pet && (
        <PetLine pet={{ species, mood: zone === "demote" ? "curious" : "happy" }} petName={pet.name} text={t(zone === "promote" ? "tutor_social:SOC-08.pet_line_promotion" : zone === "demote" ? "tutor_social:SOC-08.pet_line_demotion" : "tutor_social:SOC-08.pet_line_safe")} />
      )}
      {l.state === "in_cohort" && nearDemotion && <Button label={t("tutor_social:SOC-08.start_a_lesson")} onPress={() => void navigate({ to: "/learn" })} testID="soc-08-lesson" />}
      {l.state === "in_cohort" && <Button label={t("tutor_social:SOC-08.leave_leagues")} variant="ghost" size="sm" className="self-start" disabled={!online} onPress={() => setBreakAsk(true)} testID="soc-08-break" />}
    </div>
  );
  let list;
  if (l.state === "join_available")
    list = (
      <div className="flex flex-col gap-3 rounded-card bg-surface p-4 shadow-card" data-testid="soc-08-join-card">
        <Text variant="heading">{t("tutor_social:SOC-08.teen_join.1")}</Text>
        <Text tone="muted">{t("tutor_social:SOC-24.join_teens")}</Text>
        <Button label={online ? t("tutor_social:SOC-08.teen_join.2") : t("learn:LRN-15.offline")} disabled={!online} loading={join.isPending} onPress={() => join.mutate()} testID="soc-08-join" />
      </div>
    );
  else if (l.state === "opted_out")
    list = (
      <div className="flex flex-col gap-3 rounded-card bg-surface p-4 shadow-card" data-testid="soc-08-opted-out">
        <Text>{t("tutor_social:SOC-08.opted_out")}</Text>
        <Button label={t("tutor_social:SOC-08.opted_out_cta")} variant="secondary" disabled={!online} loading={optOut.isPending} onPress={() => optOut.mutate(false)} testID="soc-08-rejoin" />
      </div>
    );
  else if (l.state !== "in_cohort") list = <EmptyState pet={{ species, mood: "curious" }} text={t("tutor_social:SOC-08.not_joined")} action={{ label: t("tutor_social:SOC-08.start_a_lesson"), onPress: () => void navigate({ to: "/learn" }) }} testID="soc-08-not-joined" />;
  else
    list = (
      <ol className="m-0 flex list-none flex-col overflow-hidden rounded-card bg-surface p-0 shadow-card" data-testid="soc-08-rows">
        {rows.map((r) => (
          <Fragment key={`${r.rank}-${r.person.user_id}`}>
            {r.rank === firstDemote && <ZoneDivider kind="demote" n={l.demote_count} />}
            <li data-testid={r.person.is_self ? "soc-08-me" : undefined}>
              <BoardRow rank={r.rank} person={r.person} score={t("tutor_social:SOC-01.rank_line.2", { xp: r.xp })} onPress={() => setPerson({ person: r.person, context: "league_row" })} testID={`soc-08-row-${r.rank}`} />
            </li>
            {r.rank === lastPromote && <ZoneDivider kind="promote" n={l.promote_count} />}
          </Fragment>
        ))}
      </ol>
    );

  const r = result.data;
  const resultTitle = r ? (r.result === "promoted" ? t("tutor_social:SOC-09.promoted_title", { tier_name: r.tier_name[locale] }) : r.result === "demoted" ? t("tutor_social:SOC-09.demoted_title", { tier_name: r.tier_name[locale] }) : r.tier_now === TIERS ? p("SOC-09.top_kept") : t("tutor_social:SOC-09.stayed_title", { tier_name: r.tier_name[locale] })) : "";
  return (
    <>
      <div className="grid gap-6 min-[600px]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="min-w-0">{side}</div>
        <div className="min-w-0">{list}</div>
      </div>
      <RulesSheet open={rules} onClose={() => setRules(false)} league={l} />
      <PersonSheet target={person} onClose={() => setPerson(null)} />
      <Dialog
        open={breakAsk}
        onOpenChange={setBreakAsk}
        title={t("tutor_social:SOC-08.leave_leagues")}
        description={t("tutor_social:SOC-24.opt_out")}
        confirm={{ label: t("tutor_social:SOC-08.leave_leagues"), onPress: () => optOut.mutate(true) }}
        cancel={{ label: t("tutor_social:SOC-23.cancel"), onPress: () => setBreakAsk(false) }}
        testID="soc-08-break-confirm"
      />
      {r?.first_view && (
        <Dialog
          open={showResult}
          onOpenChange={setShowResult}
          title={resultTitle}
          description={r.rank ? t("tutor_social:SOC-09.result_line", { rank: r.rank, xp: r.xp }) : t("tutor_social:SOC-09.result_line.2", { xp: r.xp })}
          confirm={{ label: t("tutor_social:SOC-09.continue"), onPress: () => setShowResult(false) }}
          testID="soc-09"
        >
          <div className="flex justify-center">
            <LeagueTierBadge name={r.tier_name[locale]} crest={crestFor(r.tier_now)} size="xl" showName={false} />
          </div>
          {r.result === "demoted" && pet && <PetLine pet={{ species, mood: "curious" }} petName={pet.name} text={t("tutor_social:SOC-09.pet_line_demoted")} />}
        </Dialog>
      )}
    </>
  );
}

function ZoneDivider({ kind, n }: { kind: "promote" | "demote"; n: number }) {
  const { t } = useI18n();
  return (
    <li className={cx("flex min-h-10 items-center gap-2 px-4 text-label font-bold", kind === "promote" ? "bg-success-tint text-success-text" : "bg-warning-tint text-warning-text")} data-testid={`soc-08-${kind}`}>
      <Icon name={kind === "promote" ? "ArrowUp" : "ArrowDown"} size={20} />
      <span role="heading" aria-level={3}>
        {kind === "promote" ? t("tutor_social:SOC-08.promotion_divider", { n }) : t("tutor_social:SOC-08.demotion_divider", { n })}
      </span>
    </li>
  );
}

/** SOC-24: the rules in plain words; numbers come from the league and config, never from code. */
function RulesSheet({ open, onClose, league }: { open: boolean; onClose: () => void; league: Schemas["League"] }) {
  const s = useServices();
  const { t } = useI18n();
  const adult = league.state !== "join_available";
  const close = String(s.flags.get("league.close_time"));
  const size = Number(s.flags.get("league.group_size"));
  const rows = [
    { icon: "Clock" as const, text: t("tutor_social:SOC-24.week", { close_time: close }) },
    { icon: "UsersThree" as const, text: t("tutor_social:SOC-24.groups", { size }) },
    { icon: "Lightning" as const, text: t("tutor_social:SOC-24.xp") },
    { icon: "TrendUp" as const, text: t("tutor_social:SOC-24.zones", { n: league.promote_count, m: league.demote_count }) },
    { icon: "ShieldCheck" as const, text: t("tutor_social:SOC-24.names") },
    { icon: "CloudArrowUp" as const, text: t("tutor_social:SOC-24.late_sync") },
    { icon: "Check" as const, text: t("tutor_social:SOC-24.fair_play") },
    { icon: "UserCircle" as const, text: adult ? t("tutor_social:SOC-24.join_adults") : t("tutor_social:SOC-24.join_teens") },
  ];
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()} title={t("tutor_social:SOC-24.title")} testID="soc-24" footer={<Button label={t("tutor_social:SOC-24.got_it")} onPress={onClose} testID="soc-24-ok" />}>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {rows.map((r) => (
          <li key={r.text} className="flex items-start gap-3 text-body text-ink">
            <Icon name={r.icon} className="mt-0.5 shrink-0 text-ink-muted" />
            {r.text}
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

// ── SOC-10 · Leaderboards ──────────────────────────────────────────────────

type Scope = "friends" | "squad" | "all_india";

export function Leaderboards() {
  const { t } = useI18n();
  return (
    <SocialPage title={t("tutor_social:SOC-10.title")} testID="soc-10" entry="leaderboards" width="lg">
      <BoardBody />
    </SocialPage>
  );
}

function BoardBody() {
  const s = useServices();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [scope, setScope] = useState<Scope>("friends");
  const [period, setPeriod] = useState<"week" | "all_time">("week");
  const [person, setPerson] = useState<PersonTarget | null>(null);
  const per = scope === "all_india" ? period : "week";
  const { gate } = useSocialGate();
  const squads = useSocialQuery(sk.squads, (c) => unwrap(c.GET("/v1/squads"), c), { enabled: has(gate, "squad") });
  const [squadPick, setSquadPick] = useState<string | null>(null);
  const squadId = scope === "squad" ? (squadPick ?? squads.data?.[0]?.id ?? null) : null;
  const b = useSocialQuery(sk.board(scope, per, squadId), (c) => unwrap(c.GET("/v1/leaderboards", { params: { query: { scope, period: per, ...(squadId ? { squad_id: squadId } : {}) } } }), c), { enabled: scope !== "squad" || !!squadId });
  useEffect(() => {
    s.analytics.track("leaderboard_viewed", { scope, period: per });
  }, [scope, per, s]);
  // School and city boards wait for the school directory (gap G-S4); squad boards for squads.
  const scopes: { value: Scope; label: string }[] = [
    { value: "friends", label: t("tutor_social:SOC-10.scopes.1") },
    ...(has(gate, "squad") ? [{ value: "squad" as const, label: t("tutor_social:SOC-10.scopes.2") }] : []),
    { value: "all_india", label: t("tutor_social:SOC-10.scopes.5") },
  ];
  const rows = b.data?.rows ?? [];
  const meRow = b.data?.me ?? null;
  const meShown = meRow ? rows.some((r) => r.person.is_self) : true;
  return (
    <div className="grid gap-6 min-[600px]:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
      <div className="flex flex-col gap-4">
        <ChoiceChips label={t("tutor_social:SOC-10.title")} hideLabel options={scopes} value={[scope]} onChange={([v]) => setScope(v === "all_india" || v === "squad" ? v : "friends")} testID="soc-10-scope" />
        {scope === "squad" && (squads.data?.length ?? 0) > 1 && <ChoiceChips label={t("tutor_social:SOC-01.squads")} options={(squads.data ?? []).map((x) => ({ value: x.id, label: x.name }))} value={squadId ? [squadId] : []} onChange={([v]) => setSquadPick(v ?? null)} testID="soc-10-squad" />}
        {scope === "all_india" && (
          <ChoiceChips
            label={t("tutor_social:SOC-10.periods")}
            hideLabel
            options={[
              { value: "week", label: t("tutor_social:SOC-10.periods.1") },
              { value: "all_time", label: t("tutor_social:SOC-10.periods.2") },
            ]}
            value={[period]}
            onChange={([v]) => setPeriod(v === "all_time" ? "all_time" : "week")}
            testID="soc-10-period"
          />
        )}
        {meRow && <Text variant="heading" numeric>{t("tutor_social:SOC-10.your_rank", { rank: meRow.rank })}</Text>}
      </div>
      <div className="min-w-0">
        {scope === "squad" && !squadId && !squads.isPending ? (
          <EmptyState illustration="ui-search-empty" text={t("tutor_social:SOC-10.not_in_a_squad")} action={{ label: t("tutor_social:SOC-13.join"), onPress: () => void navigate({ to: "/friends/squads/new", search: { tab: "join" } }) }} testID="soc-10-no-squad" />
        ) : b.isPending ? (
          <RouteLoading />
        ) : b.isError ? (
          <LoadError onRetry={() => void b.refetch()} />
        ) : rows.length <= 1 && scope === "friends" ? (
          <EmptyState illustration="ui-search-empty" text={t("tutor_social:SOC-10.empty_friends")} testID="soc-10-empty" />
        ) : (
          <ol className="m-0 flex list-none flex-col overflow-hidden rounded-card bg-surface p-0 shadow-card" data-testid="soc-10-rows">
            {rows.map((r) => (
              <li key={`${r.rank}-${r.person.user_id}`}>
                <BoardRow rank={r.rank} person={r.person} score={t("tutor_social:SOC-01.rank_line.2", { xp: r.xp })} onPress={() => setPerson({ person: r.person, context: scope === "friends" ? "profile" : scope === "squad" ? "squad_member" : "league_row" })} testID={`soc-10-row-${r.rank}`} />
              </li>
            ))}
            {meRow && !meShown && (
              <li>
                <BoardRow rank={meRow.rank} person={meRow.person} score={t("tutor_social:SOC-01.rank_line.2", { xp: meRow.xp })} />
              </li>
            )}
          </ol>
        )}
      </div>
      <PersonSheet target={person} onClose={() => setPerson(null)} />
    </div>
  );
}
