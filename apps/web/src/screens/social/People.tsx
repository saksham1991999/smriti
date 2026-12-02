/**
 * People screens: SOC-03 your username and privacy (with the blocked list, SET-11), SOC-04 add
 * friends (invite link, a friend's code, exact username search), the invite confirm opened by
 * `/invite/{code}`, and SOC-06 the inbox. Contacts are never read; typed handles go to the server
 * only, never to analytics (AGENTS rule 6).
 */
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { unwrap, type Schemas } from "@smriti/api-client";
import { useAppStore } from "@smriti/app-core/react";
import { Button, Card, EmptyState, Icon, PetAvatar, Switch, Text, TextField } from "@smriti/ui-web";
import { useServices } from "../../boot/context";
import { useAgeBand } from "../../components/SignIn";
import { useF1Text } from "../../lib/f1";
import { useI18n } from "../../lib/i18n";
import { useOnline } from "../../lib/network";
import { qk } from "../../lib/queries";
import { errorLine, has, personName, presetKey, sk, speciesOf, useSocialGate, useSocialQuery, usePending, type Gate, type Person } from "../../lib/social";
import { toast } from "../../lib/toast";
import { LoadError, RouteLoading } from "../../shell/States";
import { errorCode } from "../phase2/shared/errors";
import { CheerSheet, LinkText, PersonSheet, Section, SocialPage, useInvalidateSocial, type PersonTarget } from "./parts";
import { InviteQr } from "./qr";

const HANDLE = /^[A-Za-z0-9_]{3,20}$/;

// ── SOC-03 · Your username (and privacy) ──────────────────────────────────

export function Username() {
  const { t } = useI18n();
  return (
    <SocialPage title={t("tutor_social:SOC-03.title")} testID="soc-03" entry="username">
      <UsernameBody />
    </SocialPage>
  );
}

function UsernameBody() {
  const s = useServices();
  const { t, locale } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const online = useOnline();
  const { first } = useSearch({ from: "/friends/username" });
  const f1 = useF1Text();
  const adult = useAgeBand() === "18p";
  const pet = useAppStore((x) => x.pet);
  const qc = useQueryClient();
  const invalidate = useInvalidateSocial();
  const me = useSocialQuery(sk.me, (c) => unwrap(c.GET("/v1/social/me"), c));
  const blocks = useSocialQuery(sk.blocks, (c) => unwrap(c.GET("/v1/social/blocks"), c));
  const [handle, setHandle] = useState<string | null>(null);
  const [discoverable, setDiscoverable] = useState<boolean | null>(null);
  const [check, setCheck] = useState<Schemas["HandleCheck"] | "checking" | null>(null);
  const [parentNote, setParentNote] = useState(false);
  const attempts = useRef(0);
  const current = me.data?.handle ?? "";
  const value = handle ?? current;
  const changed = adult && value !== current;

  // Availability, 400 ms after typing stops.
  useEffect(() => {
    if (!changed || !HANDLE.test(value)) return setCheck(null);
    setCheck("checking");
    const id = setTimeout(() => {
      unwrap(s.client.GET("/v1/social/handles/{handle}", { params: { path: { handle: value } } }), s.client)
        .then(setCheck)
        .catch(() => setCheck(null));
    }, 400);
    return () => clearTimeout(id);
  }, [value, changed, s]);

  const save = useMutation({
    mutationFn: async () => {
      if (changed) {
        attempts.current += 1;
        await unwrap(s.client.PUT("/v1/social/me/handle", { body: { handle: value } }), s.client);
      }
      if (discoverable !== null && discoverable !== me.data?.discoverable) await unwrap(s.client.PUT("/v1/social/me/privacy", { body: { discoverable } }), s.client);
      if (first) await unwrap(s.client.POST("/v1/social/me/first-visit"), s.client);
    },
    onSuccess: () => {
      if (changed) s.analytics.track("handle_set", { attempts: attempts.current, suggestion_used: false });
      qc.setQueriesData<Gate>({ queryKey: [...qk.social, "gate"] }, (g) => (g ? { ...g, first_visit: false } : g));
      invalidate();
      void navigate({ to: "/friends" });
    },
    onError: (e) => {
      const c = errorCode(e);
      if (c === "handle_taken" || c === "handle_reserved") setCheck({ handle: value, available: false, reason: "taken" });
      else if (c === "handle_blocked" || c === "handle_invalid" || c === "validation_error") setCheck({ handle: value, available: false, reason: "blocked" });
      else if (c === "not_allowed") {
        setDiscoverable(false);
        setParentNote(true);
      } else toast.show(errorLine(c, t, p), { tone: "error" });
    },
  });
  const unblock = useMutation({
    mutationFn: (who: Person) => unwrap(s.client.DELETE("/v1/social/blocks/{user_id}", { params: { path: { user_id: who.user_id ?? "" } } }), s.client),
    onSuccess: (_r, who) => {
      s.analytics.track("block_changed", { blocked: false, source: "privacy" });
      toast.show(p("SOC-03.unblocked_toast", { name: personName(who, t) }), { icon: "Check" });
      invalidate();
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });

  if (me.isPending) return <RouteLoading />;
  if (me.isError) return <LoadError onRetry={() => void me.refetch()} />;
  const m = me.data;
  const bad = changed && (!HANDLE.test(value) || (check !== null && check !== "checking" && !check.available));
  const status = !changed ? null : !HANDLE.test(value) || (check !== null && check !== "checking" && check.reason !== "ok" && check.reason !== "taken") ? t("tutor_social:SOC-03.not_allowed") : check === "checking" ? null : check?.available ? t("tutor_social:SOC-03.available") : check?.reason === "taken" ? t("tutor_social:SOC-03.not_allowed") : null;
  const on = discoverable ?? m.discoverable;
  const after = m.handle_change_after && Date.parse(m.handle_change_after) > Date.now() ? new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short" }).format(new Date(m.handle_change_after)) : null;
  return (
    <div className="mx-auto flex w-full max-w-[480px] flex-col gap-4">
      <div className="flex justify-center">
        <PetAvatar species={pet?.species === "dog" ? "dog" : "cat"} size={120} />
      </div>
      <Text>{adult ? t("tutor_social:SOC-03.keep_or_change") : ""} {t("tutor_social:SOC-03.helper")}</Text>
      {adult ? (
        <div className="flex flex-col gap-2">
          <TextField label={`${p("SOC-03.username_label")} (@)`} value={value} onChange={(v) => setHandle(v.replace(/^@/, ""))} maxLength={20} disabled={!!after} error={bad && status ? status : undefined} onSubmit={() => !bad && online && save.mutate()} testID="soc-03-handle" />
          <p className="m-0 flex items-center gap-2 text-caption text-ink-muted" aria-live="polite" data-testid="soc-03-status">
            {check === "checking" ? <Icon name="Clock" size={16} /> : status && !bad ? <Icon name="CheckCircle" size={16} weight="fill" className="text-success-text" /> : null}
            {!bad && status ? status : t("tutor_social:SOC-03.rule", { min: 3, max: 20 })}
          </p>
          {after && <p className="m-0 text-caption text-ink-muted">{p("SOC-03.change_after", { date: after })}</p>}
        </div>
      ) : (
        <Card testID="soc-03-minor">
          <div className="flex flex-col gap-2">
            {m.handle ? (
              <span className="text-label text-ink">{p("SOC-03.username_row", { handle: m.handle })}</span>
            ) : (
              <span className="text-label text-ink" data-testid="soc-03-no-handle">{f1("SOC-03.username_none")}</span>
            )}
            <span className="text-label text-ink">{t("tutor_social:SOC-03.nickname_row_minor", { public_nickname: m.public_name.text ?? "" })}</span>
            <span className="text-caption text-ink-muted">{p("SOC-03.minor_line", { pet_name: pet?.name ?? "", public_nickname: m.public_name.text ?? "" })}</span>
          </div>
        </Card>
      )}
      <Card>
        <div className="flex flex-col gap-1">
          <Switch checked={on} onCheckedChange={(v) => { setDiscoverable(v); setParentNote(false); }} label={t("tutor_social:SOC-03.discoverable_toggle")} className="justify-between text-start" testID="soc-03-discoverable" />
          <span className="text-caption text-ink-muted">{t("tutor_social:SOC-03.toggle_explainer")}</span>
          {parentNote && <span className="text-caption text-warning-text">{p("SOC-03.parent_can_change")}</span>}
        </div>
      </Card>
      <Button label={online ? t("tutor_social:SOC-03.continue") : t("learn:LRN-15.offline")} disabled={!online || bad || check === "checking"} loading={save.isPending} onPress={() => save.mutate()} testID="soc-03-continue" />
      {(blocks.data?.length ?? 0) > 0 && (
        <Section id="soc-03-blocked" title={p("SOC-03.blocked_header")} testID="soc-03-blocked">
          <ul className="m-0 flex list-none flex-col divide-y divide-line overflow-hidden rounded-card bg-surface p-0 shadow-card">
            {(blocks.data ?? []).map((b) => (
              <li key={b.user_id ?? ""} className="flex min-h-14 items-center gap-3 px-4 py-2">
                <PetAvatar species={speciesOf(b)} size={40} />
                <span className="min-w-0 flex-1 break-words text-label text-ink">{personName(b, t)}</span>
                <Button label={p("SOC-03.unblock")} size="sm" variant="secondary" disabled={!online} onPress={() => unblock.mutate(b)} testID={`soc-03-unblock-${b.user_id}`} />
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

// ── SOC-04 · Add friends ──────────────────────────────────────────────────

export function AddFriends() {
  const { t } = useI18n();
  return (
    <SocialPage title={t("tutor_social:SOC-04.title")} testID="soc-04" entry="add_friends" width="lg">
      <AddBody />
    </SocialPage>
  );
}

function AddBody() {
  const s = useServices();
  const { t, locale } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const online = useOnline();
  const { gate } = useSocialGate();
  const invite = useSocialQuery(sk.invite, (c) => unwrap(c.GET("/v1/friends/invite"), c));
  const [code, setCode] = useState("");
  const link = invite.data ? `${location.origin}${invite.data.path.startsWith("/") ? "" : "/"}${invite.data.path}` : "";
  const message = t("tutor_social:SOC-04.share_message", { app_name: s.variant.appName[locale], link });
  const [copied, setCopied] = useState(false);
  const share = async () => {
    s.analytics.track("friend_add_method", { method: "invite_share" });
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ text: message });
        return;
      } catch {
        // Cancelled or not available: copy instead.
      }
    }
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      toast.show(t("tutor_social:SOC-04.copied"), { icon: "Check" });
    } catch {
      toast.show(link);
    }
  };
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const left = (
    <Card tone="tint" size="lg" testID="soc-04-invite">
      <div className="flex flex-col gap-3">
        <h2 className="m-0 text-heading">{t("tutor_social:SOC-04.invite_heading")}</h2>
        {invite.isError ? (
          <LoadError onRetry={() => void invite.refetch()} />
        ) : (
          <>
            <LinkText link={link || "…"} testID="soc-04-link" />
            {link && invite.data && (
              <div className="flex flex-col items-center gap-2" data-testid="soc-04-qr">
                <InviteQr value={link} label={p("SOC-05.qr_label", { code: invite.data.code })} size={192} />
                <span className="text-heading text-ink tabular-nums">{invite.data.code}</span>
                <span className="text-caption text-ink-muted">{t("tutor_social:SOC-05.my_qr_hint")}</span>
              </div>
            )}
            <Button label={canShare ? t("tutor_social:SOC-04.share_link") : copied ? t("tutor_social:SOC-04.copied") : t("tutor_social:SOC-04.copy_link")} icon={canShare ? "ShareNetwork" : copied ? "Check" : undefined} disabled={!link} onPress={() => void share()} testID="soc-04-share" />
            {link && (
              <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer" className="self-center rounded-sm px-2 py-2 text-label font-bold text-primary-text hover:text-ink focus-visible:outline-[3px] focus-visible:outline-primary" data-testid="soc-04-whatsapp">
                {p("SOC-04.share_whatsapp")}
              </a>
            )}
          </>
        )}
      </div>
    </Card>
  );
  const right = (
    <>
      <Section id="soc-04-code" title={t("tutor_social:SOC-04.code_heading")} testID="soc-04-code">
        <div className="flex items-end gap-2">
          <TextField label={t("tutor_social:SOC-04.code_field")} value={code} onChange={(v) => setCode(v.trim())} maxLength={40} className="flex-1" onSubmit={() => code && void navigate({ to: "/invite/$code", params: { code } })} testID="soc-04-code-field" />
          <Button label={t("tutor_social:SOC-04.code_add")} size="sm" className="mb-1" disabled={!/^[A-Za-z0-9_-]{4,40}$/.test(code) || !online} onPress={() => void navigate({ to: "/invite/$code", params: { code } })} testID="soc-04-code-add" />
        </div>
      </Section>
      {has(gate, "search") && <Search />}
    </>
  );
  return (
    <>
      <div className="grid gap-6 min-[600px]:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">{left}</div>
        <div className="flex min-w-0 flex-col gap-6">{right}</div>
      </div>
      <p className="m-0 flex items-center gap-2 text-caption text-ink-muted">
        <Icon name="ShieldCheck" size={16} />
        {t("tutor_social:SOC-04.privacy")}
      </p>
    </>
  );
}

function Search() {
  const s = useServices();
  const { t } = useI18n();
  const p = usePending();
  const f1 = useF1Text();
  const online = useOnline();
  const adult = useAgeBand() === "18p";
  // Why "Add friend" is missing (the server only sends can_add_friend): only the friend list says "already friends".
  const friends = useSocialQuery(sk.friends, (c) => unwrap(c.GET("/v1/friends"), c));
  const invalidate = useInvalidateSocial();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Person | "none" | null>(null);
  const [sent, setSent] = useState(false);
  const search = useMutation({
    mutationFn: async () => {
      const res = await s.client.GET("/v1/friends/search", { params: { query: { handle: q.replace(/^@/, "") } } });
      if (res.response.status === 404) return "none" as const;
      return unwrap(Promise.resolve(res), s.client);
    },
    onSuccess: (r) => {
      setFound(r);
      setSent(false);
      s.analytics.track("friend_search_result", { found: r !== "none" });
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  const add = useMutation({
    mutationFn: (id: string) => unwrap(s.client.POST("/v1/friends/requests", { body: { user_id: id, source: "search" } }), s.client),
    onSuccess: () => {
      setSent(true);
      s.analytics.track("friend_add_method", { method: "username_search" });
      s.analytics.track("friend_request_sent", { method: "username_search" });
      invalidate();
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  const valid = HANDLE.test(q.replace(/^@/, ""));
  return (
    <Section id="soc-04-find" title={t("tutor_social:SOC-04.find_heading")} testID="soc-04-find">
      <div className="flex items-end gap-2">
        <TextField label={`${p("SOC-03.username_label")} (@)`} value={q} onChange={(v) => { setQ(v.trim()); setFound(null); }} maxLength={21} className="flex-1" onSubmit={() => valid && online && search.mutate()} testID="soc-04-search" />
        <Button label={t("tutor_social:SOC-04.search")} size="sm" className="mb-1" disabled={!valid || !online} loading={search.isPending} onPress={() => search.mutate()} testID="soc-04-search-go" />
      </div>
      <div aria-live="polite">
        {found === "none" && <p className="m-0 text-body text-ink-muted" data-testid="soc-04-not-found">{t("tutor_social:SOC-04.not_found")}</p>}
        {found && found !== "none" && (
          <Card testID="soc-04-result">
            <div className="flex items-center gap-3">
              <PetAvatar species={speciesOf(found)} size={56} />
              <span className="min-w-0 flex-1 break-words text-label font-bold text-ink">{personName(found, t)}</span>
              {sent ? (
                <span className="flex items-center gap-1 text-label text-ink-muted"><Icon name="Check" size={20} />{t("tutor_social:SOC-04.request_sent")}</span>
              ) : found.can_add_friend ? (
                <Button label={t("tutor_social:SOC-04.add_friend")} size="sm" icon="UserPlus" disabled={!online} loading={add.isPending} onPress={() => add.mutate(found.user_id ?? "")} testID="soc-04-add" />
              ) : (
                <span className="text-caption text-ink-muted" data-testid="soc-04-cant-add">
                  {found.is_self
                    ? f1("SOC-04.is_you")
                    : (friends.data ?? []).some((f) => f.person.user_id && f.person.user_id === found.user_id)
                      ? t("tutor_social:SOC-04.already_friends")
                      : !adult
                        ? f1("SOC-04.add_by_link")
                        : f1("SOC-04.cant_add")}
                </span>
              )}
            </div>
          </Card>
        )}
      </div>
    </Section>
  );
}

// ── Invite confirm (`/invite/{code}`, SOC-04 confirm variant) ─────────────

export function InviteConfirm() {
  const { t } = useI18n();
  return (
    <SocialPage title={t("tutor_social:SOC-04.title")} testID="soc-04-confirm" entry="invite_link">
      <InviteBody />
    </SocialPage>
  );
}

function InviteBody() {
  const s = useServices();
  const { t } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const online = useOnline();
  const adult = useAgeBand() === "18p";
  const { code } = useParams({ from: "/invite/$code" });
  const invalidate = useInvalidateSocial();
  const preview = useSocialQuery([...sk.invite, code], (c) => unwrap(c.GET("/v1/friends/invite/{code}", { params: { path: { code } } }), c));
  const accept = useMutation({
    mutationFn: () => unwrap(s.client.POST("/v1/friends/invite/{code}/accept", { params: { path: { code } }, body: { via: "link" } }), s.client),
    onSuccess: (row) => {
      s.analytics.track("friend_add_method", { method: "invite_open" });
      toast.show(t("tutor_social:SOC-04.added_toast", { name: personName(row.person, t) }), { icon: "Check" });
      invalidate();
      void navigate({ to: "/friends" });
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  if (preview.isPending) return <RouteLoading />;
  if (preview.isError) return <EmptyState illustration="ui-search-empty" text={t("tutor_social:SOC-04.link_invalid")} action={{ label: t("tutor_social:SOC-01.title"), onPress: () => void navigate({ to: "/friends" }) }} testID="soc-04-invalid" />;
  const v = preview.data;
  if (v.state !== "ok" || !v.inviter)
    return (
      <EmptyState
        illustration="ui-search-empty"
        text={v.state === "self" ? t("tutor_social:SOC-04.own_link") : v.state === "already_friends" ? t("tutor_social:SOC-04.already_friends") : t("tutor_social:SOC-04.link_invalid")}
        action={{ label: t("tutor_social:SOC-01.title"), onPress: () => void navigate({ to: "/friends" }) }}
        testID={`soc-04-${v.state}`}
      />
    );
  const name = personName(v.inviter, t);
  return (
    <div className="mx-auto flex w-full max-w-[480px] flex-col items-center gap-4 py-4 text-center">
      <PetAvatar species={speciesOf(v.inviter)} size={96} />
      <h2 className="m-0 text-title">{t("tutor_social:SOC-04.confirm_title", { name })}</h2>
      {!adult && <p className="m-0 flex items-center gap-2 text-body text-ink"><Icon name="ShieldCheck" size={20} className="shrink-0 text-primary-text" />{t("tutor_social:SOC-04.safety_line_minors")}</p>}
      <Button label={online ? t("tutor_social:SOC-04.add_friend") : t("learn:LRN-15.offline")} icon="UserPlus" disabled={!online} loading={accept.isPending} onPress={() => accept.mutate()} testID="soc-04-confirm-add" />
      <Button label={t("tutor_social:SOC-11.not_now")} variant="ghost" onPress={() => void navigate({ to: "/friends" })} testID="soc-04-confirm-later" />
    </div>
  );
}

// ── SOC-06 · Inbox ─────────────────────────────────────────────────────────

export function Inbox() {
  const { t } = useI18n();
  return (
    <SocialPage title={t("tutor_social:SOC-06.title")} testID="soc-06" entry="inbox">
      <InboxBody />
    </SocialPage>
  );
}

function InboxBody() {
  const s = useServices();
  const { t } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const online = useOnline();
  const adult = useAgeBand() === "18p";
  const invalidate = useInvalidateSocial();
  const inbox = useSocialQuery(sk.inbox, (c) => unwrap(c.GET("/v1/social/inbox"), c));
  const [person, setPerson] = useState<PersonTarget | null>(null);
  const [cheer, setCheer] = useState<Person | null>(null);
  const [gone, setGone] = useState<string[]>([]);
  const seen = useRef(false);
  useEffect(() => {
    if (!inbox.data || seen.current || inbox.data.unread === 0) return;
    seen.current = true;
    void s.client.POST("/v1/social/inbox/seen");
  }, [inbox.data, s]);
  const act = useMutation({
    mutationFn: async ({ item, yes }: { item: Schemas["InboxItem"]; yes: boolean }) => {
      const uid = item.sender.user_id ?? "";
      if (item.kind === "friend_request") {
        if (yes) await unwrap(s.client.POST("/v1/friends/requests/{user_id}/accept", { params: { path: { user_id: uid } } }), s.client);
        else await unwrap(s.client.POST("/v1/friends/requests/{user_id}/decline", { params: { path: { user_id: uid } } }), s.client);
      } else if (item.kind === "duo_invite") {
        if (yes) await unwrap(s.client.POST("/v1/duos/{duo_id}/accept", { params: { path: { duo_id: item.id } } }), s.client);
        else await unwrap(s.client.POST("/v1/duos/{duo_id}/decline", { params: { path: { duo_id: item.id } } }), s.client);
      } else if (item.kind === "duel_challenge") {
        if (yes) await unwrap(s.client.POST("/v1/duels/{duel_id}/accept", { params: { path: { duel_id: item.id } } }), s.client);
        else await unwrap(s.client.POST("/v1/duels/{duel_id}/decline", { params: { path: { duel_id: item.id } } }), s.client);
      }
    },
    onSuccess: (_r, { item, yes }) => {
      setGone((g) => [...g, item.id]);
      const name = personName(item.sender, t);
      if (item.kind === "friend_request") {
        s.analytics.track(yes ? "friend_request_accepted" : "friend_request_declined", { method: "inbox" });
        if (yes) toast.show(p("SOC-06.accepted_toast", { name }), { icon: "Check" });
      }
      if (item.kind === "duo_invite" && yes) {
        s.analytics.track("duo_started", { partners_count: 1 });
        void navigate({ to: "/friends/duos/$duoId", params: { duoId: item.id } });
      }
      if (item.kind === "duel_challenge" && yes) void navigate({ to: "/duel/$duelId", params: { duelId: item.id } });
      invalidate();
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  if (inbox.isPending) return <RouteLoading />;
  if (inbox.isError) return <LoadError onRetry={() => void inbox.refetch()} />;
  const items = inbox.data.items.filter((i) => !gone.includes(i.id));
  if (items.length === 0) return <EmptyState illustration="ui-all-caught-up" text={t("tutor_social:SOC-06.empty")} testID="soc-06-empty" />;
  const of = (k: Schemas["InboxItem"]["kind"][]) => items.filter((i) => k.includes(i.kind));
  const who = (i: Schemas["InboxItem"], line: string) => (
    <button type="button" onClick={() => setPerson({ person: i.sender, context: "profile" })} className="flex min-w-0 grow basis-56 items-center gap-3 text-start focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-primary">
      <PetAvatar species={speciesOf(i.sender)} size={40} />
      <span className="min-w-0 flex-1 text-label text-ink">{line}</span>
    </button>
  );
  const row = (i: Schemas["InboxItem"], line: string, actions: React.ReactNode, note?: string) => (
    <li key={`${i.kind}-${i.id}`} className="flex flex-col gap-2 rounded-card bg-surface p-4 shadow-card" data-testid={`soc-06-${i.kind}-${i.id}`}>
      <div className="flex flex-wrap items-center gap-3">
        {who(i, line)}
        <span className="flex shrink-0 flex-wrap gap-2">{actions}</span>
      </div>
      {note && <p className="m-0 flex items-center gap-2 text-caption text-ink-muted"><Icon name="ShieldCheck" size={16} />{note}</p>}
    </li>
  );
  const yesNo = (i: Schemas["InboxItem"], yes: string, no: string, name: string) => (
    <>
      <Button label={yes} size="sm" disabled={!online || act.isPending} accessibilityLabel={`${yes}, ${name}`} onPress={() => act.mutate({ item: i, yes: true })} testID={`soc-06-yes-${i.id}`} />
      <Button label={no} size="sm" variant="secondary" disabled={!online || act.isPending} accessibilityLabel={`${no}, ${name}`} onPress={() => act.mutate({ item: i, yes: false })} testID={`soc-06-no-${i.id}`} />
    </>
  );
  const groups: [string, Schemas["InboxItem"][], (i: Schemas["InboxItem"]) => React.ReactNode][] = [
    [t("tutor_social:SOC-06.requests_header"), of(["friend_request"]), (i) => { const name = personName(i.sender, t); return row(i, t("tutor_social:SOC-06.request_line", { name }), yesNo(i, t("tutor_social:SOC-06.accept"), t("tutor_social:SOC-06.decline"), name), adult ? undefined : t("tutor_social:SOC-04.safety_line_minors")); }],
    [t("tutor_social:SOC-06.challenges"), of(["duel_challenge"]), (i) => { const name = personName(i.sender, t); return row(i, t("tutor_social:SOC-06.challenge_line", { name }), yesNo(i, t("tutor_social:SOC-06.play"), t("tutor_social:SOC-20.not_now"), name)); }],
    [t("tutor_social:SOC-12.title"), of(["duo_invite"]), (i) => { const name = personName(i.sender, t); return row(i, t("tutor_social:SOC-06.duo_line", { name }), yesNo(i, t("tutor_social:SOC-11.accept"), t("tutor_social:SOC-11.not_now"), name)); }],
    [t("tutor_social:SOC-22.title"), of(["cheer", "nudge"]), (i) => { const name = personName(i.sender, t); return row(i, t("tutor_social:SOC-06.cheer_line", { name, preset_message: i.preset_id ? t(presetKey(i.preset_id)) : "" }), <Button label={t("tutor_social:SOC-06.cheer_back")} size="sm" variant="ghost" icon="HandsClapping" disabled={!online} onPress={() => setCheer(i.sender)} testID={`soc-06-cheer-${i.id}`} />); }],
  ];
  return (
    <>
      {groups.filter(([, list]) => list.length > 0).map(([title, list, render], n) => (
        <Section key={title} id={`soc-06-h${n}`} title={title}>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">{list.map(render)}</ul>
        </Section>
      ))}
      <PersonSheet target={person} onClose={() => setPerson(null)} />
      {cheer?.user_id && <CheerSheet to={cheer.user_id} name={personName(cheer, t)} onClose={() => setCheer(null)} />}
    </>
  );
}
