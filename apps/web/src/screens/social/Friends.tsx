/**
 * SOC-01, the Friends tab (and SOC-02 when the gate is closed). One call (`/v1/social/overview`)
 * fills the league card, friends today, Duos and squads; the friend activity has its own call.
 * Names arrive already resolved for this viewer (R31). Web: two columns from 600 px.
 */
import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { unwrap, type Schemas } from "@smriti/api-client";
import { useAppStore } from "@smriti/app-core/react";
import { Button, Card, CheerButton, EmptyState, FriendRow, Icon, IconButton, PetAvatar, PetLine, SquadCard, Text, cx } from "@smriti/ui-web";
import { useServices } from "../../boot/context";
import { useI18n } from "../../lib/i18n";
import { useOnline } from "../../lib/network";
import { REACTIONS, endsIn, errorLine, has, personName, sk, speciesOf, squadCrest, useSocialGate, useSocialQuery, usePending, type FriendRow as Friend } from "../../lib/social";
import { toast } from "../../lib/toast";
import { LoadError, RouteLoading } from "../../shell/States";
import { errorCode } from "../phase2/shared/errors";
import { BoardRow, Locked, OfflineBanner, PersonSheet, Section, TierCrest, useInvalidateSocial, type PersonTarget } from "./parts";

/** Accounts that already saw SOC-03 in this tab (each account gets it once). */
const firstVisitShown = new Set<string>();

export function Friends() {
  const { t } = useI18n();
  const g = useSocialGate();
  const state = g.isPending ? "loading" : g.isError ? "error" : !g.gate ? "notFound" : g.gate.state === "guest" ? "signedOut" : g.ok ? "ready" : "minorGuardianGate";
  return (
    <div className="flex flex-col gap-4 px-4 pt-3 pb-8 min-[600px]:px-6" data-testid="soc-01" data-id="SOC-01" data-state={state}>
      <header className="flex min-h-14 items-center gap-2">
        <h1 className="m-0 flex-1 text-title">{t("tutor_social:SOC-01.title")}</h1>
        {g.ok && <HeaderActions />}
      </header>
      {g.isPending ? <RouteLoading /> : g.isError || !g.gate ? <LoadError onRetry={() => void g.refetch()} /> : g.ok ? <Hub /> : <Locked gate={g.gate} entry="tab" />}
    </div>
  );
}

function HeaderActions() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const o = useSocialQuery(sk.overview, (c) => unwrap(c.GET("/v1/social/overview"), c));
  const n = o.data?.inbox_unread ?? 0;
  return (
    <span className="flex items-center gap-1">
      <span className="relative inline-flex">
        <IconButton icon="Bell" label={n ? `${t("tutor_social:SOC-06.title")}, ${n}` : t("tutor_social:SOC-06.title")} onPress={() => void navigate({ to: "/friends/inbox" })} testID="soc-01-inbox" />
        {n > 0 && (
          <span aria-hidden className="pointer-events-none absolute top-1 right-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-caption leading-none font-bold text-on-primary tabular-nums ring-2 ring-bg">
            {n > 9 ? "9+" : n}
          </span>
        )}
      </span>
      <IconButton icon="UserPlus" label={t("tutor_social:SOC-04.title")} onPress={() => void navigate({ to: "/friends/add" })} testID="soc-01-add" />
    </span>
  );
}

function Hub() {
  const s = useServices();
  const { t } = useI18n();
  const navigate = useNavigate();
  const { gate } = useSocialGate();
  const o = useSocialQuery(sk.overview, (c) => unwrap(c.GET("/v1/social/overview"), c));
  const pet = useAppStore((x) => x.pet);
  const [person, setPerson] = useState<PersonTarget | null>(null);
  // SOC-03 is shown once, on the first visit (B4); going back from it doesn't bounce again.
  const userId = useAppStore((x) => x.session.userId);
  useEffect(() => {
    if (!gate?.first_visit || !userId || firstVisitShown.has(userId)) return;
    firstVisitShown.add(userId);
    void navigate({ to: "/friends/username", search: { first: true }, replace: true });
  }, [gate?.first_visit, userId, navigate]);
  useEffect(() => {
    if (o.data) s.analytics.track("screen_view", { screen: "soc_01" });
  }, [o.data, s]);
  if (o.isPending) return <RouteLoading />;
  if (o.isError) return <LoadError onRetry={() => void o.refetch()} />;
  const { league, friends_today: friends = [], duos = [], squads = [] } = o.data;
  const allStudied = friends.length > 0 && friends.every((f) => f.studied_today);
  const maxDuos = s.flags.get("social.duo_max_partners");
  const open = (f: Friend) => setPerson({ person: f.person, context: "profile", duoId: f.duo_id ?? null });
  const species = pet?.species === "dog" ? "dog" : "cat";

  const left = (
    <>
      {league && has(gate, "league") ? <LeagueCard league={league} /> : has(gate, "friends") && !has(gate, "league") ? <FriendsBoard onPerson={setPerson} /> : null}
      {friends.length === 0 ? (
        <EmptyState pet={{ species, mood: "curious" }} text={`${t("tutor_social:SOC-01.empty_no_friends_title")} ${t("tutor_social:SOC-01.empty_body")}`} action={{ label: t("tutor_social:SOC-01.empty_cta"), onPress: () => void navigate({ to: "/friends/add" }) }} testID="soc-01-empty" />
      ) : (
        <Section id="soc-01-today" title={t("tutor_social:SOC-01.friends_today")} testID="soc-01-friends">
          <ul className="m-0 grid list-none gap-1 p-0 min-[600px]:grid-cols-2">
            {friends.map((f) => (
              <li key={f.person.user_id ?? personName(f.person, t)}>
                <FriendRow name={personName(f.person, t)} avatar={{ species: speciesOf(f.person) }} studiedToday={f.studied_today} note={f.streak > 0 ? t("tutor_social:SOC-07.streak_tile", { n: f.streak }) : undefined} onPress={() => open(f)} testID={`soc-01-friend-${f.person.user_id}`} />
              </li>
            ))}
          </ul>
          {allStudied && pet && <PetLine pet={{ species, mood: "happy" }} petName={pet.name} text={t("tutor_social:SOC-01.pet_line_all_friends_studied")} />}
        </Section>
      )}
      {has(gate, "duo") && friends.length > 0 && (
        <Section id="soc-01-duos" title={t("tutor_social:SOC-01.duos_header", { used: duos.length, max: maxDuos })} action={{ label: t("tutor_social:SOC-01.see_all"), onPress: () => void navigate({ to: "/friends/duos" }), testID: "soc-01-duos-all" }} testID="soc-01-duos">
          {duos.length === 0 ? (
            <Card tone="tint" onPress={() => void navigate({ to: "/friends/duos", search: { start: "" } })} accessibilityLabel={t("tutor_social:SOC-01.start_a_duo")} testID="soc-01-start-duo">
              <span className="flex items-center gap-3">
                <Icon name="Plant" weight="fill" color="streak" />
                <span className="flex flex-col">
                  <span className="text-label font-bold text-ink">{t("tutor_social:SOC-01.start_a_duo")}</span>
                  <span className="text-caption text-ink-muted">{t("tutor_social:SOC-01.start_a_duo_explainer")}</span>
                </span>
              </span>
            </Card>
          ) : (
            <ul className="m-0 grid list-none gap-2 p-0 min-[480px]:grid-cols-2">
              {duos.map((d) => (
                <li key={d.id}>
                  <DuoChip duo={d} onPress={() => void navigate({ to: "/friends/duos/$duoId", params: { duoId: d.id } })} />
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
      {(has(gate, "friend_duel") || has(gate, "random_duel")) && (
        <Card testID="soc-01-challenge">
          <div className="flex flex-wrap items-center gap-3">
            <Text variant="heading" className="min-w-[10rem] flex-1">
              {t("tutor_social:SOC-01.challenge")}
            </Text>
            <Button label={t("tutor_social:SOC-01.duel_button")} size="sm" icon="Lightning" onPress={() => void navigate({ to: "/friends/duel" })} testID="soc-01-duel" />
          </div>
        </Card>
      )}
    </>
  );
  const right = (
    <>
      {has(gate, "squad") && (
        <Section id="soc-01-squads" title={t("tutor_social:SOC-01.squads")} testID="soc-01-squads">
          <div className="-mt-1 flex gap-2">
            <Button label={t("tutor_social:SOC-01.create")} variant="secondary" size="sm" icon="Plus" onPress={() => void navigate({ to: "/friends/squads/new", search: { tab: "create" } })} testID="soc-01-squad-create" />
            <Button label={t("tutor_social:SOC-01.join")} variant="secondary" size="sm" onPress={() => void navigate({ to: "/friends/squads/new", search: { tab: "join" } })} testID="soc-01-squad-join" />
          </div>
          {squads.map((sq) => (
            <SquadCard key={sq.id} name={sq.name} crest={squadCrest(sq.crest_id)} done={sq.quest?.progress ?? 0} target={sq.quest?.target ?? 0} onPress={() => void navigate({ to: "/friends/squads/$squadId", params: { squadId: sq.id } })} testID={`soc-01-squad-${sq.id}`} />
          ))}
        </Section>
      )}
      {friends.length > 0 && <Activity onPerson={setPerson} />}
      <nav aria-label={t("tutor_social:SOC-01.title")} className="flex flex-col overflow-hidden rounded-card bg-surface shadow-card">
        <LinkRow icon="TrendUp" label={t("tutor_social:SOC-01.leaderboards")} onPress={() => void navigate({ to: "/friends/leaderboards" })} testID="soc-01-boards" />
        {has(gate, "share_deck") && <LinkRow icon="Cards" label={t("tutor_social:SOC-01.shared_decks")} onPress={() => void navigate({ to: "/friends/decks" })} testID="soc-01-decks" />}
        <LinkRow icon="ShieldCheck" label={<PrivacyLabel />} onPress={() => void navigate({ to: "/friends/username" })} testID="soc-01-privacy" />
      </nav>
    </>
  );
  return (
    <>
      <OfflineBanner />
      <div className="grid gap-6 min-[600px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">{left}</div>
        <div className="flex min-w-0 flex-col gap-6">{right}</div>
      </div>
      <PersonSheet target={person} onClose={() => setPerson(null)} />
    </>
  );
}

function PrivacyLabel() {
  const p = usePending();
  return <>{p("SOC-03.open")}</>;
}

function LinkRow({ icon, label, onPress, testID }: { icon: "TrendUp" | "Cards" | "ShieldCheck"; label: ReactNode; onPress: () => void; testID: string }) {
  return (
    <button type="button" onClick={onPress} data-testid={testID} className="flex min-h-14 items-center gap-3 border-b border-line px-4 text-start last:border-b-0 hover:bg-surface-sunken focus-visible:outline-[3px] focus-visible:-outline-offset-2 focus-visible:outline-primary">
      <Icon name={icon} className="shrink-0 text-ink-muted" />
      <span className="flex-1 text-label text-ink">{label}</span>
      <Icon name="CaretRight" size={20} className="shrink-0 text-ink-muted" />
    </button>
  );
}

/** SOC-01 league card: rank and zone, or the join, break and results states. */
function LeagueCard({ league }: { league: Schemas["League"] }) {
  const s = useServices();
  const { t, locale } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const online = useOnline();
  const invalidate = useInvalidateSocial();
  const tierName = league.tier_name[locale];
  const now = Date.now();
  const ended = Date.parse(league.closes_at) <= now;
  const join = useMutation({
    mutationFn: () => unwrap(s.client.POST("/v1/leagues/join"), s.client),
    onSuccess: () => {
      s.analytics.track("league_joined", { source: "teen_card" });
      invalidate();
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  const back = useMutation({
    mutationFn: () => unwrap(s.client.PUT("/v1/leagues/opt-out", { body: { on: false } }), s.client),
    onSuccess: () => {
      s.analytics.track("league_opt_out_changed", { on: false });
      invalidate();
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  const mine = league.rows?.find((r) => r.person.is_self);
  const zone = mine?.zone ?? "safe";
  const head = (
    <span className="flex items-center gap-3">
      <TierCrest tier={league.tier} size="sm" />
      <span className="text-heading text-ink">{t("tutor_social:SOC-01.league_card", { tier_name: tierName })}</span>
    </span>
  );
  if (league.state === "in_cohort" && !ended)
    return (
      <Card tone="tint" size="lg" onPress={() => void navigate({ to: "/friends/league" })} accessibilityLabel={`${t("tutor_social:SOC-01.league_card", { tier_name: tierName })}, ${league.my_rank ? t("tutor_social:SOC-01.rank_line", { rank: league.my_rank, xp: league.my_xp }) : ""}, ${endsIn(league.closes_at, now, t, locale)}`} testID="soc-01-league">
        <span className="flex flex-col gap-2">
          {head}
          {league.my_rank && (
            <span className="text-title text-ink tabular-nums" data-testid="soc-01-rank">
              {t("tutor_social:SOC-01.rank_line", { rank: league.my_rank, xp: league.my_xp })}
            </span>
          )}
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-label">
            <span className={cx("inline-flex items-center gap-1", zone === "promote" ? "text-success-text" : zone === "demote" ? "text-warning-text" : "text-ink-muted")}>
              <Icon name={zone === "promote" ? "ArrowUp" : zone === "demote" ? "ArrowDown" : "Minus"} size={20} />
              {t(zone === "promote" ? "tutor_social:SOC-01.zones.1" : zone === "demote" ? "tutor_social:SOC-01.zones.3" : "tutor_social:SOC-01.zones.2")}
            </span>
            <span className="inline-flex items-center gap-1 text-caption text-ink-muted tabular-nums">
              <Icon name="Timer" size={16} />
              {endsIn(league.closes_at, now, t, locale)}
            </span>
          </span>
        </span>
      </Card>
    );
  return (
    <Card tone="tint" size="lg" testID="soc-01-league" accessibilityLabel={t("tutor_social:SOC-01.league_card", { tier_name: tierName })}>
      <div className="flex flex-col gap-3" data-state={ended ? "ended" : league.state}>
        {head}
        {ended ? (
          <Text>{t("tutor_social:SOC-01.results_pending")}</Text>
        ) : league.state === "join_available" ? (
          <>
            <Text>{t("tutor_social:SOC-01.teen_join_card")}</Text>
            <div className="flex flex-wrap gap-2">
              <Button label={online ? t("tutor_social:SOC-01.teen_join_button") : t("learn:LRN-15.offline")} size="sm" disabled={!online} loading={join.isPending} onPress={() => join.mutate()} testID="soc-01-join" />
              <Button label={t("tutor_social:SOC-24.title")} size="sm" variant="ghost" onPress={() => void navigate({ to: "/friends/league", search: { rules: true } })} testID="soc-01-rules" />
            </div>
          </>
        ) : league.state === "opted_out" ? (
          <>
            <Text>{t("tutor_social:SOC-01.opted_out")}</Text>
            <Button label={t("tutor_social:SOC-01.join_again")} size="sm" variant="secondary" className="self-start" disabled={!online} loading={back.isPending} onPress={() => back.mutate()} testID="soc-01-join-again" />
          </>
        ) : (
          <>
            <Text>{t("tutor_social:SOC-01.not_in_league_yet")}</Text>
            <Button label={t("tutor_social:SOC-08.start_a_lesson")} size="sm" className="self-start" onPress={() => void navigate({ to: "/learn" })} testID="soc-01-start-lesson" />
          </>
        )}
      </div>
    </Card>
  );
}

/** Under-13s (10 to 12): the friends board instead of a league (SOC-01 under-13 variant). */
function FriendsBoard({ onPerson }: { onPerson: (p: PersonTarget) => void }) {
  const { t } = useI18n();
  const b = useSocialQuery(sk.board("friends", "week", null), (c) => unwrap(c.GET("/v1/leaderboards", { params: { query: { scope: "friends", period: "week" } } }), c));
  return (
    <Section id="soc-01-board" title={t("tutor_social:SOC-01.friends_board_under_13")} testID="soc-01-board">
      {b.isError ? (
        <LoadError onRetry={() => void b.refetch()} />
      ) : (
        <ol className="m-0 flex list-none flex-col overflow-hidden rounded-card p-0 shadow-card">
          {(b.data?.rows ?? []).slice(0, 5).map((r) => (
            <li key={`${r.rank}-${r.person.user_id}`}>
              <BoardRow rank={r.rank} person={r.person} score={t("tutor_social:SOC-01.rank_line.2", { xp: r.xp })} onPress={() => onPerson({ person: r.person, context: "profile" })} />
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

function DuoChip({ duo, onPress }: { duo: Schemas["DuoOut"]; onPress: () => void }) {
  const { t } = useI18n();
  const name = personName(duo.partner, t);
  const status = (done: boolean) => <Icon name={done ? "CheckCircle" : "Circle"} size={16} weight={done ? "fill" : "bold"} className={done ? "text-success-text" : "text-ink-muted"} />;
  return (
    <button type="button" onClick={onPress} data-testid={`soc-01-duo-${duo.id}`} aria-label={`${t("tutor_social:SOC-25.title", { name })}, ${t("tutor_social:SOC-01.duo_chip", { n: duo.shared_streak })}`} className="flex min-h-[72px] w-full items-center gap-3 rounded-md bg-streak-tint px-3 text-start focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-primary">
      <PetAvatar species={speciesOf(duo.partner)} size={40} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="break-words text-label font-bold text-ink">{name}</span>
        <span className="flex items-center gap-1 text-caption text-streak-text tabular-nums">
          <Icon name="Plant" size={16} weight="fill" />
          {t("tutor_social:SOC-01.duo_chip", { n: duo.shared_streak })}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1" aria-hidden>
        {status(duo.me_today)}
        {status(duo.partner_today)}
      </span>
    </button>
  );
}

/** SOC-01 friend activity with preset reactions: one per item, never free text. */
function Activity({ onPerson }: { onPerson: (p: PersonTarget) => void }) {
  const s = useServices();
  const { t, locale } = useI18n();
  const p = usePending();
  const online = useOnline();
  const feed = useSocialQuery(sk.feed, (c) => unwrap(c.GET("/v1/social/feed"), c));
  const invalidate = useInvalidateSocial();
  const [sent, setSent] = useState<Record<string, string>>({});
  const react = useMutation({
    mutationFn: (v: { item: string; reaction: Schemas["ReactionIn"]["reaction"] }) => unwrap(s.client.POST("/v1/social/reactions", { body: { item_id: v.item, reaction: v.reaction } }), s.client),
    onMutate: (v) => setSent((x) => ({ ...x, [v.item]: v.reaction })),
    onSuccess: (_r, v) => {
      s.analytics.track("reaction_sent", { reaction_id: v.reaction });
      invalidate();
    },
    onError: (e, v) => {
      setSent((x) => Object.fromEntries(Object.entries(x).filter(([k]) => k !== v.item)));
      toast.show(errorLine(errorCode(e), t, p), { tone: "error" });
    },
  });
  const names = s.flags.get("league.tier_names") as { en: string; hi: string }[];
  const line = (i: Schemas["FeedItem"]): string | null => {
    const name = personName(i.person, t);
    if (i.kind === "streak_milestone") return t("tutor_social:SOC-01.activity_streak", { name, n: Number(i.ref?.split(":")[0] ?? 0) });
    if (i.kind === "league_promoted") {
      const tier = Number(/tier:(\d+)/.exec(i.ref ?? "")?.[1] ?? 0);
      return tier ? t("tutor_social:SOC-01.activity_promotion", { name, tier_name: names[tier - 1]?.[locale] ?? "" }) : null;
    }
    // Badge names and Duo milestones have no catalogue line yet, so they aren't shown.
    return null;
  };
  const items = (feed.data ?? []).map((i) => ({ i, text: line(i) })).filter((x): x is { i: Schemas["FeedItem"]; text: string } => x.text !== null).slice(0, 10);
  if (feed.isError) return <LoadError onRetry={() => void feed.refetch()} />;
  if (items.length === 0) return null;
  const when = (iso: string) => new Intl.RelativeTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", { numeric: "auto" }).format(-Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 3_600_000)), "hour");
  return (
    <Section id="soc-01-activity" title={t("tutor_social:SOC-01.activity_header")} testID="soc-01-activity">
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {items.map(({ i, text }) => {
          const mine = sent[i.id] ?? i.mine ?? null;
          return (
            <li key={i.id} className="flex flex-col gap-3 rounded-card bg-surface p-4 shadow-card" data-testid={`soc-01-item-${i.id}`}>
              <button type="button" onClick={() => onPerson({ person: i.person, context: "profile" })} className="flex items-center gap-3 text-start focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-primary">
                <PetAvatar species={speciesOf(i.person)} size={40} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-label text-ink">{text}</span>
                  <span className="text-caption text-ink-muted">{when(i.created_at)}</span>
                </span>
              </button>
              <div className="flex flex-wrap gap-2" role="group" aria-label={text}>
                {REACTIONS.map((r) => {
                  const base = i.reactions[r.id] ?? 0;
                  const count = base + (sent[i.id] === r.id && i.mine !== r.id ? 1 : 0);
                  return <CheerButton key={r.id} icon={r.icon} label={t(r.key)} count={count > 0 ? count : undefined} sent={mine === r.id} disabled={!online || (mine !== null && mine !== r.id)} onPress={() => react.mutate({ item: i.id, reaction: r.id })} testID={`soc-01-react-${i.id}-${r.id}`} />;
                })}
              </div>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
