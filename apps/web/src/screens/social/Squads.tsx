/**
 * Squads (B9): SOC-13 create or join (by code, or the squad link `/squad/{code}`), and SOC-14 the
 * squad home with the quest, who studied today, this week's board, cheer and invite. Names come
 * from the config word list (no free text); minors join by link or QR only. Adults and teens.
 */
import { useMemo, useState } from "react";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { unwrap, type Schemas } from "@smriti/api-client";
import { Button, Card, ChoiceChips, Dialog, EmptyState, FriendRow, Icon, Illustration, ProgressBar, Switch, Text, TextField, cx } from "@smriti/ui-web";
import { useServices } from "../../boot/context";
import { useAgeBand } from "../../components/SignIn";
import { useI18n } from "../../lib/i18n";
import { useOnline } from "../../lib/network";
import { useExams, useProfileIds } from "../../lib/queries";
import { SQUAD_CRESTS, errorLine, has, personName, sk, speciesOf, squadCrest, useSocialGate, useSocialQuery, usePending, type Person } from "../../lib/social";
import { toast } from "../../lib/toast";
import { LoadError, RouteLoading } from "../../shell/States";
import { errorCode } from "../phase2/shared/errors";
import { BoardRow, PersonSheet, Section, SocialPage, useInvalidateSocial, type PersonTarget } from "./parts";
import { InviteQr } from "./qr";

type Squad = Schemas["SquadOut"];
type Words = { first: { id: string; en: string; hi: string }[]; second: { id: string; en: string; hi: string }[] } | null;

export const squadLink = (code: string) => `${location.origin}/squad/${code}`;

/** Share sheet where there is one, else the link is copied. */
async function shareLink(link: string, copied: string) {
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ text: link });
      return;
    } catch {
      // Cancelled or not available: copy instead.
    }
  }
  try {
    await navigator.clipboard.writeText(link);
    toast.show(copied, { icon: "Check" });
  } catch {
    toast.show(link);
  }
}

const memberName = (p: Person, t: ReturnType<typeof useI18n>["t"]) => (p.name.kind === "hidden" ? t("tutor_social:SOC-14.hidden_member") : personName(p, t));

// ── SOC-13 · Create or join ────────────────────────────────────────────────

export function SquadNew() {
  const { t } = useI18n();
  return (
    <SocialPage title={t("tutor_social:SOC-01.squads")} testID="soc-13" entry="squad_new">
      <NewBody />
    </SocialPage>
  );
}

function NewBody() {
  const { t } = useI18n();
  const { tab: initial } = useSearch({ from: "/friends/squads/new" });
  const { gate } = useSocialGate();
  const [tab, setTab] = useState<"create" | "join">(initial === "join" ? "join" : "create");
  if (!has(gate, "squad")) return <EmptyState illustration="ui-search-empty" text={t("tutor_social:SOC-04.link_invalid")} testID="soc-13-unavailable" />;
  return (
    <div className="mx-auto flex w-full max-w-[560px] flex-col gap-4">
      <ChoiceChips label={t("tutor_social:SOC-13.tabs")} hideLabel options={[{ value: "create", label: t("tutor_social:SOC-13.tabs.1") }, { value: "join", label: t("tutor_social:SOC-13.tabs.2") }]} value={[tab]} onChange={([v]) => setTab(v === "join" ? "join" : "create")} testID="soc-13-tabs" />
      {tab === "create" ? <Create /> : <JoinByCode />}
    </div>
  );
}

function Create() {
  const s = useServices();
  const { t, locale } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const online = useOnline();
  const invalidate = useInvalidateSocial();
  const exam = useProfileIds()[0] ?? null;
  const examName = useExams().data?.flatMap((e) => e.profiles).find((x) => x.id === exam)?.name[locale] ?? null;
  const words = s.flags.get("social.squad_name_words") as Words;
  const pick = () => (words?.first.length && words.second.length ? [words.first[Math.floor(Math.random() * words.first.length)]!, words.second[Math.floor(Math.random() * words.second.length)]!] : null);
  const [name, setName] = useState(pick);
  const [crest, setCrest] = useState<string>(SQUAD_CRESTS[0]);
  const [examOnly, setExamOnly] = useState(true);
  const id = useMemo(() => crypto.randomUUID(), []);
  const max = s.flags.get("social.squad_max_members");
  const create = useMutation({
    mutationFn: () => unwrap(s.client.POST("/v1/squads", { body: { squad_id: id, name_word_ids: name ? name.map((w) => w.id) : [], crest_id: crest, exam: examOnly ? exam : null } }), s.client),
    onSuccess: () => {
      s.analytics.track("squad_created", { size_bucket: "1" });
      invalidate();
    },
    onError: (e) => toast.show(errorCode(e) === "squad_limit_reached" ? t("tutor_social:SOC-13.too_many_squads", { n: s.flags.get("social.squads_per_user") }) : errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  if (create.data) {
    const sq = create.data;
    return (
      <div className="flex flex-col items-center gap-4 text-center" data-testid="soc-13-created" role="status">
        <Illustration name={squadCrest(sq.crest_id)} alt={sq.name} width={96} height={96} />
        <h2 className="m-0 text-title">{t("tutor_social:SOC-13.created", { squad_name: sq.name })}</h2>
        {sq.invite_code && <Invite squad={sq} />}
        <Button label={t("tutor_social:SOC-09.continue")} variant="ghost" onPress={() => void navigate({ to: "/friends/squads/$squadId", params: { squadId: sq.id } })} testID="soc-13-open" />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4" data-testid="soc-13-create">
      {name && (
        <Card tone="tint">
          <div className="flex items-center gap-3">
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-caption text-ink-muted">{t("tutor_social:SOC-13.pick_a_name")}</span>
              <span className="text-title text-ink" aria-live="polite" data-testid="soc-13-name">{name.map((w) => w[locale]).join(" ")}</span>
            </div>
            <Button label={t("tutor_social:SOC-13.shuffle")} variant="secondary" size="sm" icon="Shuffle" onPress={() => setName(pick())} testID="soc-13-shuffle" />
          </div>
        </Card>
      )}
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="mb-2 text-label text-ink-muted">{t("tutor_social:SOC-13.pick_a_crest")}</legend>
        <div role="radiogroup" className="grid max-w-[360px] grid-cols-3 gap-3" aria-label={t("tutor_social:SOC-13.pick_a_crest")}>
          {SQUAD_CRESTS.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={crest === c} onClick={() => setCrest(c)} data-testid={`soc-13-crest-${c}`} className={cx("relative grid aspect-square w-full place-items-center rounded-card bg-surface ring-inset focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-primary", crest === c ? "ring-2 ring-primary" : "ring-1 ring-line")}>
              <Illustration name={c} width={72} height={72} className="max-w-[80%]" />
              {crest === c && <Icon name="CheckCircle" weight="fill" size={20} className="absolute top-1 right-1 text-primary-text" />}
            </button>
          ))}
        </div>
      </fieldset>
      {examName && <Switch checked={examOnly} onCheckedChange={setExamOnly} label={t("tutor_social:SOC-13.exam_toggle", { exam: examName })} className="justify-between text-start" testID="soc-13-exam" />}
      <Text variant="caption" tone="muted">{t("tutor_social:SOC-13.size_line", { max })}</Text>
      <Button label={online ? t("tutor_social:SOC-13.create") : t("learn:LRN-15.offline")} disabled={!online} loading={create.isPending} onPress={() => create.mutate()} testID="soc-13-create-go" />
    </div>
  );
}

/** The invite card after create, and in the squad home: share the link, the code, the QR. */
function Invite({ squad }: { squad: Squad }) {
  const { t } = useI18n();
  const p = usePending();
  const code = squad.invite_code ?? "";
  const link = squadLink(code);
  return (
    <Card tone="tint" testID="soc-13-invite">
      <div className="flex flex-col items-center gap-3">
        <InviteQr value={link} label={p("SOC-05.qr_label", { code })} />
        <span className="text-heading text-ink tabular-nums" data-testid="soc-13-code">{code}</span>
        <Button label={t("tutor_social:SOC-13.share_invite")} icon="ShareNetwork" onPress={() => void shareLink(link, t("tutor_social:SOC-04.copied"))} testID="soc-13-share" />
      </div>
    </Card>
  );
}

function JoinByCode() {
  const { t } = useI18n();
  const p = usePending();
  const minor = useAgeBand() !== "18p";
  const [code, setCode] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  if (minor)
    return (
      <p className="m-0 flex items-center gap-2 text-body text-ink" data-testid="soc-13-minor">
        <Icon name="ShieldCheck" className="shrink-0 text-primary-text" />
        {p("SOC-13.minor_code_note")}
      </p>
    );
  return (
    <div className="flex flex-col gap-4" data-testid="soc-13-join">
      <div className="flex items-end gap-2">
        <TextField label={t("tutor_social:SOC-13.enter_code")} value={code} onChange={(v) => { setCode(v.trim()); setAsked(null); }} maxLength={40} className="flex-1" onSubmit={() => setAsked(code)} testID="soc-13-code-field" />
        <Button label={t("tutor_social:SOC-13.join")} size="sm" className="mb-1" disabled={!/^[A-Za-z0-9_-]{4,40}$/.test(code)} onPress={() => setAsked(code)} testID="soc-13-code-go" />
      </div>
      {asked && <JoinPreview code={asked} via="code" />}
    </div>
  );
}

/** "Join {squad}?" with members and the join button; the link and QR use `via` link. */
function JoinPreview({ code, via }: { code: string; via: "code" | "link" }) {
  const s = useServices();
  const { t } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const online = useOnline();
  const minor = useAgeBand() !== "18p";
  const invalidate = useInvalidateSocial();
  const preview = useSocialQuery([...sk.squads, "preview", code], (c) => unwrap(c.GET("/v1/squads/join/{code}", { params: { path: { code } } }), c));
  const join = useMutation({
    mutationFn: () => unwrap(s.client.POST("/v1/squads/join/{code}", { params: { path: { code } }, body: { via } }), s.client),
    onSuccess: (sq) => {
      s.analytics.track("squad_joined", { join_method: via, size_bucket: String(sq.member_count) });
      invalidate();
      void navigate({ to: "/friends/squads/$squadId", params: { squadId: sq.id } });
    },
    onError: (e) => {
      const c = errorCode(e);
      toast.show(c === "squad_full" ? t("tutor_social:SOC-13.full") : c === "squad_limit_reached" ? t("tutor_social:SOC-13.too_many_squads", { n: s.flags.get("social.squads_per_user") }) : c === "invite_only" ? p("SOC-13.minor_code_note") : errorLine(c, t, p), { tone: "error" });
    },
  });
  if (preview.isPending) return <RouteLoading />;
  if (preview.isError) return <p className="m-0 text-body text-ink-muted" data-testid="soc-13-invalid">{t("tutor_social:SOC-04.link_invalid")}</p>;
  const v = preview.data;
  const full = v.member_count >= v.max_members;
  return (
    <Card testID="soc-13-preview">
      <div className="flex flex-col items-center gap-3 text-center">
        <Illustration name={squadCrest(v.crest_id)} alt={v.name} width={72} height={72} />
        <h2 className="m-0 text-heading">{t("tutor_social:SOC-13.join_confirm", { squad_name: v.name })}</h2>
        <span className="text-caption text-ink-muted tabular-nums">{t("tutor_social:SOC-13.members_line", { n: v.member_count, max: v.max_members })}</span>
        {minor && <span className="text-caption text-ink-muted">{t("tutor_social:SOC-13.minor_join_note")}</span>}
        {v.already_member ? (
          <Button label={t("tutor_social:SOC-09.continue")} onPress={() => void navigate({ to: "/friends/squads/$squadId", params: { squadId: v.id } })} testID="soc-13-open" />
        ) : full ? (
          <Text tone="muted">{t("tutor_social:SOC-13.full")}</Text>
        ) : (
          <Button label={online ? t("tutor_social:SOC-13.join") : t("learn:LRN-15.offline")} disabled={!online} loading={join.isPending} onPress={() => join.mutate()} testID="soc-13-join-go" />
        )}
      </div>
    </Card>
  );
}

/** The squad link (`/squad/{code}`): a preview, then join (minors may join this way). */
export function SquadLink() {
  const { t } = useI18n();
  const { code } = useParams({ from: "/squad/$code" });
  return (
    <SocialPage title={t("tutor_social:SOC-01.squads")} testID="soc-13-link" entry="squad_link">
      <div className="mx-auto flex w-full max-w-[480px] flex-col gap-4">
        <JoinPreview code={code} via="link" />
      </div>
    </SocialPage>
  );
}

// ── SOC-14 · Squad home ────────────────────────────────────────────────────

export function SquadHome() {
  const { t } = useI18n();
  return (
    <SocialPage title={t("tutor_social:SOC-01.squads")} testID="soc-14" entry="squad" width="lg">
      <HomeBody />
    </SocialPage>
  );
}

function HomeBody() {
  const s = useServices();
  const { t } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const online = useOnline();
  const invalidate = useInvalidateSocial();
  const { squadId } = useParams({ from: "/friends/squads/$squadId" });
  const q = useSocialQuery(sk.squad(squadId), (c) => unwrap(c.GET("/v1/squads/{squad_id}", { params: { path: { squad_id: squadId } } }), c));
  const [person, setPerson] = useState<PersonTarget | null>(null);
  const [confirm, setConfirm] = useState<{ kind: "leave" } | { kind: "remove"; id: string; name: string } | null>(null);
  const cheer = useMutation({
    mutationFn: () => unwrap(s.client.POST("/v1/squads/{squad_id}/cheer", { params: { path: { squad_id: squadId } }, body: { preset_id: "squad_message" } }), s.client),
    onSuccess: () => {
      s.analytics.track("preset_message_sent", { message_id: "squad_message", kind: "cheer" });
      toast.show(t("tutor_social:SOC-22.sent"), { icon: "Check" });
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  const remove = useMutation({
    mutationFn: (userId: string) => unwrap(s.client.DELETE("/v1/squads/{squad_id}/members/{user_id}", { params: { path: { squad_id: squadId, user_id: userId } } }), s.client),
    onSuccess: (_r, userId) => {
      const me = (q.data?.members ?? []).find((m) => m.person.is_self)?.person.user_id;
      if (userId === me) {
        s.analytics.track("squad_left", { size_bucket: String(q.data?.member_count ?? 0) });
        invalidate();
        void navigate({ to: "/friends" });
      } else invalidate();
      setConfirm(null);
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  const newCode = useMutation({
    mutationFn: () => unwrap(s.client.POST("/v1/squads/{squad_id}/code", { params: { path: { squad_id: squadId } } }), s.client),
    onSuccess: () => invalidate(),
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  if (q.isPending) return <RouteLoading />;
  if (q.isError) return errorCode(q.error) === "not_found" ? <EmptyState illustration="ui-search-empty" text={t("tutor_social:SOC-04.link_invalid")} testID="soc-14-gone" /> : <LoadError onRetry={() => void q.refetch()} />;
  const sq = q.data;
  const members = sq.members ?? [];
  const me = members.find((m) => m.person.is_self);
  const manager = sq.my_role === "owner" || sq.my_role === "admin";
  const quest = sq.quest;
  const board = [...members].sort((a, b) => b.week_xp - a.week_xp);
  const left = (
    <>
      <div className="flex items-center gap-4">
        <Illustration name={squadCrest(sq.crest_id)} alt={sq.name} width={72} height={72} />
        <div className="flex min-w-0 flex-col">
          <h2 className="m-0 text-title" data-testid="soc-14-name">{sq.name}</h2>
          <span className="text-caption text-ink-muted tabular-nums">{t("tutor_social:SOC-14.members", { n: sq.member_count })}</span>
        </div>
      </div>
      {quest && (
        <div className="flex flex-col gap-3 rounded-card-large bg-streak-tint p-4" data-testid="soc-14-quest">
          <h3 className="m-0 text-heading">{t("tutor_social:SOC-14.quest_header")}</h3>
          <ProgressBar value={quest.target ? Math.min(1, quest.progress / quest.target) : 0} tone="streak" label={t("tutor_social:SOC-14.quest_progress", { done: quest.progress, target: quest.target })} />
          <span className="text-label text-ink tabular-nums">{t("tutor_social:SOC-14.quest_progress", { done: quest.progress, target: quest.target })}</span>
          {quest.completed ? <Text>{t("tutor_social:SOC-14.quest_done")}</Text> : <Button label={t("tutor_social:SOC-14.start_a_lesson")} size="sm" className="self-start" onPress={() => void navigate({ to: "/learn" })} testID="soc-14-lesson" />}
        </div>
      )}
      <Section id="soc-14-today" title={t("tutor_social:SOC-14.today")} testID="soc-14-today">
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {members.map((m) => (
            <li key={m.person.user_id ?? memberName(m.person, t)} className="flex items-center gap-2">
              <FriendRow
                name={m.person.is_self ? t("tutor_social:SOC-08.you") : memberName(m.person, t)}
                avatar={{ species: speciesOf(m.person) }}
                studiedToday={m.studied_today}
                onPress={m.person.is_self || !m.person.user_id ? undefined : () => setPerson({ person: m.person, context: "squad_member" })}
                className="flex-1"
                testID={`soc-14-member-${m.person.user_id}`}
              />
              {manager && !m.person.is_self && m.person.user_id && (
                <Button label={p("SOC-14.remove_member")} variant="destructive" size="sm" disabled={!online} onPress={() => setConfirm({ kind: "remove", id: m.person.user_id ?? "", name: memberName(m.person, t) })} testID={`soc-14-remove-${m.person.user_id}`} />
              )}
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
  const right = (
    <>
      <Section id="soc-14-week" title={t("tutor_social:SOC-14.this_week")} testID="soc-14-board">
        <ol className="m-0 flex list-none flex-col overflow-hidden rounded-card bg-surface p-0 shadow-card">
          {board.map((m, i) => (
            <li key={m.person.user_id ?? i}>
              <BoardRow rank={i + 1} person={m.person.name.kind === "hidden" ? { ...m.person, name: { kind: "display_name", text: t("tutor_social:SOC-14.hidden_member") } } : m.person} score={t("tutor_social:SOC-01.rank_line.2", { xp: m.week_xp })} onPress={() => setPerson({ person: m.person, context: "squad_member" })} />
            </li>
          ))}
        </ol>
      </Section>
      <Button label={online ? t("tutor_social:SOC-14.cheer_the_squad") : t("learn:LRN-15.offline")} variant="secondary" icon="HandsClapping" disabled={!online || cheer.isSuccess} loading={cheer.isPending} onPress={() => cheer.mutate()} testID="soc-14-cheer" />
      {sq.invite_code && <Invite squad={sq} />}
      <div className="flex flex-wrap gap-2">
        {manager && <Button label={p("SOC-14.new_code")} variant="ghost" size="sm" icon="ArrowCounterClockwise" disabled={!online} loading={newCode.isPending} onPress={() => newCode.mutate()} testID="soc-14-new-code" />}
        {me && <Button label={t("tutor_social:SOC-14.leave_squad")} variant="destructive" size="sm" icon="SignOut" disabled={!online} onPress={() => setConfirm({ kind: "leave" })} testID="soc-14-leave" />}
      </div>
    </>
  );
  return (
    <>
      <div className="grid gap-6 min-[600px]:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-5">{left}</div>
        <div className="flex min-w-0 flex-col gap-5">{right}</div>
      </div>
      <PersonSheet target={person} onClose={() => setPerson(null)} />
      <Dialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm?.kind === "remove" ? p("SOC-14.remove_title", { name: confirm.name }) : t("tutor_social:SOC-14.leave_confirm", { squad_name: sq.name })}
        confirm={{ label: confirm?.kind === "remove" ? p("SOC-14.remove_member") : t("tutor_social:SOC-14.leave_squad"), destructive: true, onPress: () => confirm && remove.mutate(confirm.kind === "remove" ? confirm.id : (me?.person.user_id ?? "")) }}
        cancel={{ label: t("tutor_social:SOC-23.cancel"), onPress: () => setConfirm(null) }}
        testID="soc-14-confirm"
      />
    </>
  );
}
