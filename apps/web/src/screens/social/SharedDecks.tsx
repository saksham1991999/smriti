/**
 * SOC-21 shared decks (B12): find decks friends shared (and, behind `social.deck_listing`, decks
 * listed for the exam), preview one with three sample cards, vote helpful, report it, and add a
 * copy the student owns. Authors are never named (R20). "Share one of yours" shares a deck of the
 * student's own through `/v1/decks/{id}/share` (MEM-11 copy), moderated before the link works.
 */
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { unwrap } from "@smriti/api-client";
import type { DeckRow } from "@smriti/app-core";
import { Banner, Button, ChoiceChips, EmptyState, Icon, Sheet, Text, TextField, cx } from "@smriti/ui-web";
import { useServices } from "../../boot/context";
import { findTopic, useCatalog } from "../../lib/content";
import { useI18n } from "../../lib/i18n";
import { useOnline } from "../../lib/network";
import { useProfileIds } from "../../lib/queries";
import { errorLine, sk, useSocialQuery, usePending } from "../../lib/social";
import { toast } from "../../lib/toast";
import { LoadError, RouteLoading } from "../../shell/States";
import { errorCode } from "../phase2/shared/errors";
import { ReportSheet, SocialPage, useInvalidateSocial } from "./parts";
import { InviteQr } from "./qr";

type Scope = "friends" | "exam";

function useTopicName() {
  const { subjects } = useCatalog();
  return (id: string | null | undefined) => (id ? (findTopic(subjects, id)?.topic.name ?? null) : null);
}

export function SharedDecks() {
  const { t } = useI18n();
  return (
    <SocialPage title={t("tutor_social:SOC-21.title")} testID="soc-21" entry="shared_decks" width="lg">
      <ListBody />
    </SocialPage>
  );
}

function ListBody() {
  const s = useServices();
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const topicName = useTopicName();
  const exam = useProfileIds()[0] ?? null;
  const listing = s.flags.get("social.deck_listing");
  const [scope, setScope] = useState<Scope>("friends");
  const [find, setFind] = useState("");
  const [sharing, setSharing] = useState(false);
  const q = useSocialQuery(sk.decks(scope), (c) => unwrap(c.GET("/v1/shared-decks", { params: { query: scope === "exam" && exam ? { scope, exam } : { scope } } }), c));
  useEffect(() => {
    s.analytics.track("shared_decks_viewed", { scope, entry: "list" });
  }, [scope, s]);
  const rows = (q.data ?? []).filter((r) => !find.trim() || r.title.toLocaleLowerCase(locale).includes(find.trim().toLocaleLowerCase(locale)));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        {listing && (
          <ChoiceChips label={t("tutor_social:SOC-21.title")} hideLabel options={[{ value: "friends", label: t("tutor_social:SOC-21.scopes.1") }, { value: "exam", label: t("tutor_social:SOC-21.scopes.2", { exam: exam ?? "" }) }]} value={[scope]} onChange={([v]) => setScope(v === "exam" ? "exam" : "friends")} testID="soc-21-scope" />
        )}
        <TextField label={t("tutor_social:SOC-04.search")} value={find} onChange={setFind} maxLength={80} className="min-w-[12rem] flex-1" testID="soc-21-find" />
      </div>
      {q.isPending ? (
        <RouteLoading />
      ) : q.isError ? (
        <LoadError onRetry={() => void q.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState illustration="ui-search-empty" text={find ? t("memory_labs:MEM-07.search_none") : t("tutor_social:SOC-21.empty_friends")} action={{ label: t("tutor_social:SOC-21.empty_action"), onPress: () => setSharing(true) }} testID="soc-21-empty" />
      ) : (
        <ul className="m-0 grid list-none gap-3 p-0 min-[600px]:grid-cols-2" data-testid="soc-21-list">
          {rows.map((r) => {
            const topic = topicName(r.topic_id);
            return (
              <li key={r.code}>
                <button type="button" onClick={() => void navigate({ to: "/friends/decks/$code", params: { code: r.code } })} data-testid={`soc-21-row-${r.code}`} className="flex min-h-20 w-full items-center gap-3 rounded-card bg-surface p-4 text-start shadow-card focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-primary">
                  <Icon name="Cards" className="shrink-0 text-primary-text" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="break-words text-label font-bold text-ink">{r.title}</span>
                    <span className="text-caption text-ink-muted tabular-nums">{topic ? t("tutor_social:SOC-21.row_meta", { n: r.card_count, topic_title: topic }) : t("tutor_social:SOC-21.row_meta.1", { n: r.card_count })}</span>
                    <span className="text-caption text-ink-muted">{r.shared_by === "friend" ? t("tutor_social:SOC-21.by_a_friend") : t("tutor_social:SOC-21.by_a_student")}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1 text-label text-ink tabular-nums" aria-label={t("tutor_social:SOC-21.helpful", { n: r.helpful })}>
                    <Icon name="ThumbsUp" size={20} className="text-ink-muted" />
                    <span aria-hidden>{r.helpful}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Button label={t("tutor_social:SOC-21.share_yours")} variant="secondary" icon="ShareNetwork" className="min-[600px]:w-auto min-[600px]:self-start min-[600px]:px-8" onPress={() => setSharing(true)} testID="soc-21-share-yours" />
      <p className="m-0 flex items-center gap-2 text-caption text-ink-muted">
        <Icon name="Info" size={16} className="shrink-0" />
        {t("tutor_social:SOC-21.disclaimer")}
      </p>
      {sharing && <ShareSheet onClose={() => setSharing(false)} />}
    </div>
  );
}

/** "Share one of yours": pick a deck, then the MEM-11 states (checking, ready with link and QR, blocked). */
function ShareSheet({ onClose }: { onClose: () => void }) {
  const s = useServices();
  const { t } = useI18n();
  const p = usePending();
  const online = useOnline();
  const own = useQuery({ queryKey: ["decks", "local"], queryFn: () => s.storage.decks.all() });
  const decks = (own.data ?? []).filter((d: DeckRow) => !d.deleted_at && d.source !== "shared_copy" && d.source !== "system");
  const share = useMutation({
    mutationFn: (d: DeckRow) => unwrap(s.client.POST("/v1/decks/{deck_id}/share", { params: { path: { deck_id: d.id } }, body: { title: d.title } }), s.client),
    onError: (e) => toast.show(errorCode(e) === "guardian_consent_required" ? t("memory_labs:MEM-11.need_consent") : errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  const stop = useMutation({
    mutationFn: (id: string) => unwrap(s.client.DELETE("/v1/decks/{deck_id}/share", { params: { path: { deck_id: id } } }), s.client),
    onSuccess: () => {
      share.reset();
      toast.show(t("memory_labs:MEM-11.stop_note"), { icon: "Check" });
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  const out = share.data;
  const link = out?.share_code ? `${location.origin}/deck/${out.share_code}` : null;
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={t("memory_labs:MEM-11.title")} description={t("memory_labs:MEM-11.line")} testID="soc-21-share">
      {out ? (
        <div className="flex flex-col items-center gap-3 text-center" role="status" aria-live="polite" data-testid="soc-21-share-state" data-state={out.share_status}>
          {out.share_status === "shared" && link ? (
            <>
              <Text variant="heading">{t("memory_labs:MEM-11.ready")}</Text>
              <InviteQr value={link} label={p("SOC-05.qr_label", { code: out.share_code ?? "" })} size={176} />
              <span className="text-label text-ink tabular-nums">{t("memory_labs:MEM-11.code")}: {out.share_code}</span>
              <Button
                label={t("memory_labs:MEM-11.share")}
                icon="ShareNetwork"
                onPress={async () => {
                  if (typeof navigator.share === "function") {
                    try {
                      await navigator.share({ text: link });
                      return;
                    } catch {
                      // Cancelled: copy instead.
                    }
                  }
                  await navigator.clipboard?.writeText(link).catch(() => undefined);
                  toast.show(t("memory_labs:MEM-11.copy_done"), { icon: "Check" });
                }}
                testID="soc-21-share-link"
              />
            </>
          ) : out.share_status === "checking" ? (
            <Text>{t("memory_labs:MEM-11.checking")}</Text>
          ) : out.share_status === "blocked" ? (
            <Banner tone="warning" icon="WarningCircle" text={t("memory_labs:MEM-11.blocked")} />
          ) : null}
          {out.share_status !== "stopped" && <Button label={t("memory_labs:MEM-11.stop")} variant="ghost" disabled={!online} loading={stop.isPending} onPress={() => stop.mutate(out.deck_id)} testID="soc-21-share-stop" />}
        </div>
      ) : own.isPending ? (
        <RouteLoading />
      ) : decks.length === 0 ? (
        <Text tone="muted">{t("memory_labs:MEM-07.empty_mine")}</Text>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label={t("memory_labs:MEM-07.mine")}>
          {decks.map((d) => (
            <li key={d.id}>
              <button type="button" disabled={!online || share.isPending} onClick={() => share.mutate(d)} data-testid={`soc-21-share-${d.id}`} className="flex min-h-14 w-full items-center gap-3 rounded-md bg-surface px-4 text-start ring-1 ring-inset ring-line focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60">
                <Icon name="Cards" className="shrink-0 text-ink-muted" />
                <span className="min-w-0 flex-1 break-words text-label text-ink">{d.title}</span>
                <Icon name="CaretRight" size={20} className="shrink-0 text-ink-muted" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

// ── Preview (a row, or the deck link `/deck/{code}`) ──────────────────────

export function SharedDeckPreview() {
  const { t } = useI18n();
  return (
    <SocialPage title={t("tutor_social:SOC-21.title")} testID="soc-21-preview" entry="shared_deck">
      <PreviewBody />
    </SocialPage>
  );
}

function PreviewBody() {
  const s = useServices();
  const { t } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const online = useOnline();
  const topicName = useTopicName();
  const invalidate = useInvalidateSocial();
  const params = useParams({ strict: false }) as { code?: string };
  const code = params.code ?? "";
  const entry = typeof location !== "undefined" && location.pathname.startsWith("/deck/") ? "link" : "list";
  const q = useSocialQuery(sk.deck(code), (c) => unwrap(c.GET("/v1/shared-decks/{code}", { params: { path: { code } } }), c));
  const [flipped, setFlipped] = useState<Record<number, boolean>>({});
  const [report, setReport] = useState(false);
  const sharedBy = q.data?.shared_by;
  useEffect(() => {
    if (sharedBy) s.analytics.track("shared_deck_opened", { entry, scope: sharedBy === "friend" ? "friends" : "exam" });
  }, [sharedBy, entry, s]);
  const helpful = useMutation({
    mutationFn: (on: boolean) => unwrap(s.client.PUT("/v1/shared-decks/{code}/helpful", { params: { path: { code } }, body: { on } }), s.client),
    onSuccess: (_r, on) => {
      s.analytics.track("shared_deck_helpful", { on, entry });
      invalidate();
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  const copy = useMutation({
    mutationFn: async () => {
      const out = await unwrap(s.client.POST("/v1/shared-decks/{code}/copy", { params: { path: { code } } }), s.client);
      // The copy is the student's own (`source = shared_copy`); the device keeps it like any deck.
      const now = new Date().toISOString();
      await s.storage.decks.put({ id: out.deck_id, owner_user_id: null, source: "shared_copy", title: out.title, topic_id: q.data?.topic_id ?? null, share_code: null, is_public: false, started_at: null, created_at: now, updated_at: now, deleted_at: null });
      for (const c of out.cards) await s.storage.cards.put({ id: c.id, deck_id: out.deck_id, kind: "basic", front: { text: c.front }, back: { text: c.back }, image_asset_id: null, concept_id: null, source_ref: `shared:${code}`, created_at: now, updated_at: now, deleted_at: null });
      return out;
    },
    onSuccess: (out) => {
      s.analytics.track("shared_deck_copied", { card_count: out.cards.length, entry });
      toast.show(t("tutor_social:SOC-21.added_toast"), { icon: "Check" });
      invalidate();
      void navigate({ to: "/memory/decks" });
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  if (q.isPending) return <RouteLoading />;
  if (q.isError) return <EmptyState illustration="ui-search-empty" text={t("tutor_social:SOC-21.link_not_working")} action={{ label: t("tutor_social:SOC-21.title"), onPress: () => void navigate({ to: "/friends/decks" }) }} testID="soc-21-gone" />;
  const d = q.data;
  const topic = topicName(d.topic_id);
  const mine = d.i_found_helpful ?? false;
  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-4">
      <div className="flex flex-col gap-2 rounded-card-large bg-primary-tint p-5" data-testid="soc-21-header">
        <h2 className="m-0 text-title">{d.title}</h2>
        <span className="text-label text-ink tabular-nums">{topic ? t("tutor_social:SOC-21.row_meta", { n: d.card_count, topic_title: topic }) : t("tutor_social:SOC-21.row_meta.1", { n: d.card_count })}</span>
        <span className="text-caption text-ink-muted">{d.shared_by === "friend" ? t("tutor_social:SOC-21.by_a_friend") : t("tutor_social:SOC-21.by_a_student")}</span>
        <span className="flex items-center gap-1 text-caption text-ink-muted tabular-nums">
          <Icon name="ThumbsUp" size={16} />
          {t("tutor_social:SOC-21.helpful", { n: d.helpful })}
        </span>
      </div>
      <h3 className="m-0 text-heading">{t("tutor_social:SOC-21.sample_header")}</h3>
      <ul className="m-0 grid list-none gap-3 p-0 min-[600px]:grid-cols-3" data-testid="soc-21-samples">
        {d.sample_cards.slice(0, 3).map((c, i) => (
          <li key={i}>
            <button type="button" aria-pressed={Boolean(flipped[i])} onClick={() => setFlipped((f) => ({ ...f, [i]: !f[i] }))} data-testid={`soc-21-card-${i}`} className={cx("flex min-h-28 w-full items-center justify-center rounded-card p-4 text-center text-body shadow-card focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-primary", flipped[i] ? "bg-surface-sunken text-ink" : "bg-surface text-ink")}>
              {flipped[i] ? c.back : c.front}
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" aria-pressed={mine} disabled={!online || helpful.isPending} onClick={() => helpful.mutate(!mine)} data-testid="soc-21-helpful" className={cx("inline-flex h-10 items-center gap-2 rounded-full px-4 text-label font-bold focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60", mine ? "bg-primary-tint text-primary-text" : "bg-surface-raised text-ink ring-1 ring-inset ring-line")}>
          <Icon name="ThumbsUp" size={20} weight={mine ? "fill" : "bold"} />
          {t("tutor_social:SOC-21.mark_helpful")}
        </button>
        <Button label={t("tutor_social:SOC-21.report_deck")} variant="ghost" size="sm" icon="Flag" onPress={() => setReport(true)} testID="soc-21-report" />
      </div>
      <p className="m-0 flex items-center gap-2 text-caption text-ink-muted">
        <Icon name="Info" size={16} className="shrink-0" />
        {t("tutor_social:SOC-21.disclaimer")}
      </p>
      {d.is_mine ? null : d.can_copy ? (
        <Button label={online ? t("tutor_social:SOC-21.add_a_copy") : t("learn:LRN-15.offline")} icon="Plus" disabled={!online} loading={copy.isPending} onPress={() => copy.mutate()} testID="soc-21-copy" />
      ) : (
        <Button label={t("tutor_social:SOC-21.open_my_copy")} variant="secondary" onPress={() => void navigate({ to: "/memory/decks" })} testID="soc-21-open-copy" />
      )}
      {report && (
        <ReportSheet
          target={{ kind: "deck", code }}
          onClose={() => {
            setReport(false);
          }}
        />
      )}
    </div>
  );
}
