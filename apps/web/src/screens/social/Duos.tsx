/**
 * Duos (R32): SOC-12 the list, SOC-11 start a Duo (a sheet over the list; the receiver accepts in
 * the inbox) and SOC-25 one Duo with a preset nudge and cheer. A student's own streak is never
 * touched by a Duo. Adults and teens only (the gate's `duo` feature).
 */
import { useState } from "react";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { unwrap, type Schemas } from "@smriti/api-client";
import { useAppStore } from "@smriti/app-core/react";
import { Button, Dialog, EmptyState, FriendRow, Icon, PetAvatar, PetLine, Sheet, Text, cx } from "@smriti/ui-web";
import { useServices } from "../../boot/context";
import { useI18n } from "../../lib/i18n";
import { useOnline } from "../../lib/network";
import { errorLine, has, personName, sk, speciesOf, useSocialGate, useSocialQuery, usePending } from "../../lib/social";
import { toast } from "../../lib/toast";
import { LoadError, RouteLoading } from "../../shell/States";
import { errorCode } from "../phase2/shared/errors";
import { CheerSheet, PersonSheet, SocialPage, useInvalidateSocial, type PersonTarget } from "./parts";

type Duo = Schemas["DuoOut"];
const live = (d: Duo) => d.status !== "ended";

export function Duos() {
  const { t } = useI18n();
  return (
    <SocialPage title={t("tutor_social:SOC-12.title")} testID="soc-12" entry="duos" width="lg">
      <DuosBody />
    </SocialPage>
  );
}

function DuosBody() {
  const s = useServices();
  const { t } = useI18n();
  const navigate = useNavigate();
  const { start } = useSearch({ from: "/friends/duos" });
  const { gate } = useSocialGate();
  const pet = useAppStore((x) => x.pet);
  const q = useSocialQuery(sk.duos, (c) => unwrap(c.GET("/v1/duos"), c));
  const [picking, setPicking] = useState<string | null>(start ?? null);
  const max = s.flags.get("social.duo_max_partners");
  if (!has(gate, "duo")) return <EmptyState illustration="ui-search-empty" text={t("tutor_social:SOC-04.link_invalid")} testID="soc-12-unavailable" />;
  if (q.isPending) return <RouteLoading />;
  if (q.isError) return <LoadError onRetry={() => void q.refetch()} />;
  const duos = q.data.filter(live);
  const active = duos.filter((d) => d.status === "active");
  const done = active.filter((d) => d.me_today && d.partner_today).length;
  const used = duos.length;
  const species = pet?.species === "dog" ? "dog" : "cat";
  const line = active.length === 0 ? null : done === active.length ? t("tutor_social:SOC-12.pet_line_all_done") : done === 0 ? t("tutor_social:SOC-12.pet_line_none_yet") : t("tutor_social:SOC-12.pet_line_mixed", { done, total: active.length });
  return (
    <>
      <p className="m-0 text-caption text-ink-muted tabular-nums" data-testid="soc-12-slots">
        {t("tutor_social:SOC-12.slots", { used, max })}
      </p>
      {duos.length === 0 ? (
        <EmptyState pet={{ species, mood: "happy" }} text={`${t("tutor_social:SOC-12.empty_title")}. ${t("tutor_social:SOC-12.empty_body")}`} action={{ label: t("tutor_social:SOC-12.start_a_duo"), onPress: () => setPicking("") }} testID="soc-12-empty" />
      ) : (
        <>
          {line && pet && <PetLine pet={{ species, mood: "happy" }} petName={pet.name} text={line} />}
          <ul className="m-0 grid list-none auto-rows-fr gap-3 p-0 min-[600px]:grid-cols-2" data-testid="soc-12-list">
            {duos.map((d) => (
              <li key={d.id} className="flex">
                <DuoCard duo={d} onPress={() => void navigate({ to: "/friends/duos/$duoId", params: { duoId: d.id } })} />
              </li>
            ))}
            {used < max && (
              <li className="flex">
                <button type="button" onClick={() => setPicking("")} data-testid="soc-12-add" className="flex min-h-24 w-full items-center justify-center gap-2 rounded-card border-2 border-dashed border-line text-label font-bold text-ink-muted hover:text-ink focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-primary">
                  <Icon name="Plus" size={20} />
                  {t("tutor_social:SOC-12.start_a_duo")}
                </button>
              </li>
            )}
          </ul>
          <p className="m-0 text-caption text-ink-muted">{t("tutor_social:SOC-12.footer")}</p>
        </>
      )}
      {picking !== null && <StartDuo preselect={picking} used={used} max={max} onClose={() => setPicking(null)} />}
    </>
  );
}

function Status({ done, who }: { done: boolean; who: string }) {
  const { t } = useI18n();
  return (
    <span className={cx("inline-flex items-center gap-1 text-caption", done ? "text-success-text" : "text-ink-muted")}>
      <Icon name={done ? "CheckCircle" : "Circle"} size={16} weight={done ? "fill" : "bold"} />
      {who} · {done ? t("tutor_social:SOC-12.done") : t("tutor_social:SOC-12.not_yet")}
    </span>
  );
}

function DuoCard({ duo, onPress }: { duo: Duo; onPress: () => void }) {
  const { t } = useI18n();
  const name = personName(duo.partner, t);
  const pet = useAppStore((x) => x.pet);
  const invited = duo.status === "invited";
  return (
    <button type="button" onClick={onPress} data-testid={`soc-12-duo-${duo.id}`} className="flex min-h-24 w-full items-center gap-3 rounded-card bg-streak-tint p-4 text-start focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-primary">
      <span className="flex shrink-0 -space-x-3" aria-hidden>
        <PetAvatar species={pet?.species === "dog" ? "dog" : "cat"} size={40} className="ring-2 ring-streak-tint" />
        <PetAvatar species={speciesOf(duo.partner)} size={40} className="ring-2 ring-streak-tint" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="break-words text-label font-bold text-ink">{name}</span>
        {invited ? (
          <span className="text-caption text-ink-muted">{duo.invited_by_me ? t("tutor_social:SOC-11.sent_toast") : t("tutor_social:SOC-06.duo_line", { name })}</span>
        ) : (
          <>
            <span className="flex items-center gap-1 text-heading text-ink tabular-nums">
              <Icon name="Plant" size={20} weight="fill" color="streak" />
              {t("tutor_social:SOC-12.card_streak", { n: duo.shared_streak })}
            </span>
            <span className="flex flex-wrap gap-x-3">
              <Status done={duo.me_today} who={t("tutor_social:SOC-12.you")} />
              <Status done={duo.partner_today} who={name} />
            </span>
          </>
        )}
      </span>
      <Icon name="CaretRight" size={20} className="shrink-0 text-ink-muted" />
    </button>
  );
}

/** SOC-11 sender: pick friends who aren't in a Duo with you yet, up to the free slots. */
function StartDuo({ preselect, used, max, onClose }: { preselect: string; used: number; max: number; onClose: () => void }) {
  const s = useServices();
  const { t } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const online = useOnline();
  const invalidate = useInvalidateSocial();
  const friends = useSocialQuery(sk.friends, (c) => unwrap(c.GET("/v1/friends"), c));
  const free = Math.max(0, max - used);
  const [picked, setPicked] = useState<string[]>(preselect ? [preselect] : []);
  const send = useMutation({
    mutationFn: () => unwrap(s.client.POST("/v1/duos", { body: { friend_ids: picked } }), s.client),
    onSuccess: (r) => {
      s.analytics.track("duo_invited", { partners_count: r.invited.length });
      if (r.failed.length) toast.show(errorLine(r.failed[0]?.code ?? null, t, p, { max: r.max }), { tone: "error" });
      else toast.show(t("tutor_social:SOC-11.sent_toast"), { icon: "Check" });
      invalidate();
      onClose();
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p, { max }), { tone: "error" }),
  });
  const options = (friends.data ?? []).filter((f) => !f.duo_id && f.person.user_id);
  const toggle = (id: string) => setPicked((x) => (x.includes(id) ? x.filter((y) => y !== id) : x.length < free ? [...x, id] : x));
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("tutor_social:SOC-11.sender_title")}
      description={t("tutor_social:SOC-11.body")}
      testID="soc-11"
      footer={
        free === 0 ? (
          <Text tone="muted">{t("tutor_social:SOC-11.all_slots_used", { max })}</Text>
        ) : (
          <Button label={online ? t("tutor_social:SOC-11.send", { n: picked.length }) : t("learn:LRN-15.offline")} disabled={!online || picked.length === 0} loading={send.isPending} onPress={() => send.mutate()} testID="soc-11-send" />
        )
      }
    >
      <div className="flex flex-col gap-4">
        <p className="m-0 flex items-center gap-2 text-caption text-ink-muted tabular-nums">
          <Icon name="Plant" size={16} weight="fill" color="streak" />
          {t("tutor_social:SOC-11.slots", { used, max })}
        </p>
        {friends.isPending ? (
          <RouteLoading />
        ) : options.length === 0 ? (
          <Button label={t("tutor_social:SOC-01.empty_cta")} variant="secondary" onPress={() => void navigate({ to: "/friends/add" })} testID="soc-11-add-friends" />
        ) : (
          <div role="group" aria-label={t("tutor_social:SOC-11.picker_header")} className="flex flex-col gap-1">
            <span className="text-label text-ink">{t("tutor_social:SOC-11.picker_header")}</span>
            {options.map((f) => {
              const id = f.person.user_id ?? "";
              const on = picked.includes(id);
              return (
                <label key={id} className={cx("flex cursor-pointer items-center gap-2 rounded-card pe-3", on && "bg-primary-tint")} data-testid={`soc-11-friend-${id}`}>
                  <FriendRow name={personName(f.person, t)} avatar={{ species: speciesOf(f.person) }} note={f.streak > 0 ? t("tutor_social:SOC-07.streak_tile", { n: f.streak }) : undefined} className="flex-1" />
                  <input type="checkbox" checked={on} disabled={!on && picked.length >= free} onChange={() => toggle(id)} className="size-5 shrink-0 accent-primary" aria-label={personName(f.person, t)} />
                </label>
              );
            })}
          </div>
        )}
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {(["rule_1", "rule_2", "rule_3"] as const).map((k) => (
            <li key={k} className="flex items-center gap-2 text-body text-ink">
              <Icon name={k === "rule_3" ? "Snowflake" : "Plant"} size={20} className="shrink-0 text-ink-muted" />
              {t(`tutor_social:SOC-11.${k}`)}
            </li>
          ))}
        </ul>
        <Button label={t("tutor_social:SOC-11.not_now")} variant="ghost" onPress={onClose} />
      </div>
    </Sheet>
  );
}

// ── SOC-25 · Duo detail ────────────────────────────────────────────────────

export function DuoDetail() {
  const { t } = useI18n();
  return (
    <SocialPage title={t("tutor_social:SOC-12.title")} testID="soc-25" entry="duo" width="lg">
      <DuoBody />
    </SocialPage>
  );
}

function DuoBody() {
  const s = useServices();
  const { t } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const online = useOnline();
  const { duoId } = useParams({ from: "/friends/duos/$duoId" });
  const pet = useAppStore((x) => x.pet);
  const invalidate = useInvalidateSocial();
  const q = useSocialQuery(sk.duos, (c) => unwrap(c.GET("/v1/duos"), c));
  const [sheet, setSheet] = useState<"nudge" | "cheer" | "end" | null>(null);
  const [nudged, setNudged] = useState(false);
  const [person, setPerson] = useState<PersonTarget | null>(null);
  const end = useMutation({
    mutationFn: () => unwrap(s.client.DELETE("/v1/duos/{duo_id}", { params: { path: { duo_id: duoId } } }), s.client),
    onSuccess: () => {
      s.analytics.track("duo_ended", { end_reason: "ended_by_me" });
      invalidate();
      void navigate({ to: "/friends/duos" });
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  if (q.isPending) return <RouteLoading />;
  if (q.isError) return <LoadError onRetry={() => void q.refetch()} />;
  const d = q.data.find((x) => x.id === duoId);
  if (!d || d.status === "ended") return <EmptyState illustration="ui-search-empty" text={t("tutor_social:SOC-25.ended_by_partner", { name: d ? personName(d.partner, t) : "" })} action={{ label: t("tutor_social:SOC-12.title"), onPress: () => void navigate({ to: "/friends/duos" }) }} testID="soc-25-ended" />;
  const name = personName(d.partner, t);
  const id = d.partner.user_id ?? "";
  const species = pet?.species === "dog" ? "dog" : "cat";
  const line = d.me_today && d.partner_today ? t("tutor_social:SOC-25.pet_line_both_done") : d.me_today ? t("tutor_social:SOC-25.pet_line_you_done", { name }) : d.shared_streak === 0 && d.best_streak > 0 ? t("tutor_social:SOC-25.streak_reset") : t("tutor_social:SOC-25.pet_line_neither");
  const tile = (done: boolean, who: string, testID: string) => (
    <div className="flex flex-1 flex-col items-center gap-1 rounded-card bg-surface p-4 text-center shadow-card" data-testid={testID}>
      <span className="text-label font-bold text-ink">{who}</span>
      <span className={cx("inline-flex items-center gap-1 text-label", done ? "text-success-text" : "text-ink-muted")}>
        <Icon name={done ? "CheckCircle" : "Circle"} size={20} weight={done ? "fill" : "bold"} />
        {done ? t("tutor_social:SOC-25.done") : t("tutor_social:SOC-25.not_yet")}
      </span>
    </div>
  );
  return (
    <>
      <h2 className="m-0 text-title">{t("tutor_social:SOC-25.title", { name })}</h2>
      <div className="grid gap-6 min-[600px]:grid-cols-2">
        <div className="flex flex-col items-center gap-3 self-start rounded-card-large bg-streak-tint p-6 text-center" data-testid="soc-25-hero">
          <span className="flex items-center gap-4 leading-none">
            <span className="grid">
              <PetAvatar species={species} size={72} />
            </span>
            <button type="button" onClick={() => setPerson({ person: d.partner, context: "duo", duoId: d.id })} aria-label={name} className="grid rounded-full leading-none focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-primary">
              <PetAvatar species={speciesOf(d.partner)} size={72} />
            </button>
          </span>
          <span className="flex items-center gap-2 text-display text-ink tabular-nums">
            <Icon name="Plant" size={32} weight="fill" color="streak" />
            {d.status === "invited" ? 0 : d.shared_streak}
          </span>
          <span className="text-label text-ink">{t("tutor_social:SOC-25.streak", { n: d.shared_streak })}</span>
          <span className="text-caption text-ink-muted">{t("tutor_social:SOC-25.best", { best: d.best_streak })}</span>
        </div>
        <div className="flex flex-col gap-4">
          {d.status === "invited" ? (
            <Text tone="muted">{d.invited_by_me ? t("tutor_social:SOC-11.sent_toast") : t("tutor_social:SOC-06.duo_line", { name })}</Text>
          ) : (
            <>
              <h3 className="m-0 text-heading">{t("tutor_social:SOC-25.today")}</h3>
              <div className="flex gap-3">
                {tile(d.me_today, t("tutor_social:SOC-25.you"), "soc-25-me")}
                {tile(d.partner_today, name, "soc-25-partner")}
              </div>
              {pet && <PetLine pet={{ species, mood: "happy" }} petName={pet.name} text={line} />}
              {!d.partner_today && (
                <Button label={nudged ? t("tutor_social:SOC-25.nudged") : online ? t("tutor_social:SOC-25.nudge", { name }) : t("learn:LRN-15.offline")} icon="PaperPlaneRight" disabled={!online || nudged} onPress={() => setSheet("nudge")} testID="soc-25-nudge" />
              )}
              <Button label={t("tutor_social:SOC-25.cheer")} variant="secondary" icon="HandsClapping" disabled={!online} onPress={() => setSheet("cheer")} testID="soc-25-cheer" />
            </>
          )}
          <Button label={t("tutor_social:SOC-25.end_duo")} variant="destructive" size="sm" className="self-start" disabled={!online} onPress={() => setSheet("end")} testID="soc-25-end" />
        </div>
      </div>
      {sheet === "cheer" && <CheerSheet to={id} name={name} onClose={() => setSheet(null)} />}
      {sheet === "nudge" && (
        <CheerSheet
          to={id}
          name={name}
          kind="nudge"
          onClose={() => setSheet(null)}
          send={async (preset) => {
            await unwrap(s.client.POST("/v1/duos/{duo_id}/nudge", { params: { path: { duo_id: d.id } }, body: { preset_id: preset } }), s.client);
            setNudged(true);
          }}
        />
      )}
      <Dialog
        open={sheet === "end"}
        onOpenChange={(o) => !o && setSheet(null)}
        title={t("tutor_social:SOC-25.end_duo")}
        description={t("tutor_social:SOC-25.end_confirm", { name })}
        confirm={{ label: t("tutor_social:SOC-25.end_duo"), destructive: true, onPress: () => end.mutate() }}
        cancel={{ label: t("tutor_social:SOC-23.cancel"), onPress: () => setSheet(null) }}
        testID="soc-25-end-confirm"
      />
      <PersonSheet target={person} onClose={() => setPerson(null)} />
    </>
  );
}
