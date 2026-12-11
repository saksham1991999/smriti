/**
 * HOME-02 Today's plan. Below 600 px `/plan` is a full page; from 600 px it is a right panel over
 * Home, which shows the top 3 items inline (`PlanCard`). The plan itself comes from the app-core
 * plan store (lib/plan.ts); HOME-03 (ChangePlan) changes it.
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { firstOpenItem, planDone, planItemCopy, showCountdown, type Plan, type PlanItem, type PlanItemKind } from "@smriti/app-core";
import { useAppStore } from "@smriti/app-core/react";
import { Button, Card, EmptyState, Icon, PetLine, ProgressRing, Text, TopBar, cx, focusRing, subjectAttr, type IconName } from "@smriti/ui-web";
import { useServices } from "../../boot/context";
import { placementResultKey } from "../../lib/checks";
import { catalogFrom, useCatalog } from "../../lib/content";
import { useHomeModel } from "../../lib/home";
import { useI18n } from "../../lib/i18n";
import { useOnline } from "../../lib/network";
import { useOnboarding } from "../../lib/onboarding";
import { needsInternet, openTarget, planLookup, planTarget, seenDoneIds, useLoadPlan, usePlan, useWide } from "../../lib/plan";
import { useTodayMinutes } from "../../lib/daily";
// Static, not lazy: HOME-03 must open offline (an offline change applies to the device plan).
import { ChangePlan } from "./ChangePlan";

const Home = lazy(() => import("./Home").then((m) => ({ default: m.Home })));

/** HOME-02 kind icons (Phosphor). ui-web has no CalendarStar, so the challenge uses Star. */
export const KIND_ICON: Record<PlanItemKind, IconName> = {
  review: "Cards",
  learn: "BookOpen",
  revise: "Lightning",
  drill: "Target",
  mock: "Timer",
  daily_challenge: "Star",
};

/**
 * The ring track in `inkMuted`: the shared `track` token is 1.04:1 on primaryTint, and DESIGN.md §10
 * needs 3:1 for non-text parts (inkMuted is 6.47:1 or more on bg, surface and primaryTint, light and dark).
 */
const RING_TRACK = "[--sm-track:var(--sm-ink-muted)]";

export interface RowView {
  item: PlanItem;
  /** 1-based place in the plan (`plan_item_started.position`). */
  position: number;
  title: string;
  meta: string;
  /** `next`: the first unfinished item, which gets the primary button. */
  state: "next" | "open" | "done" | "offline";
  family?: string;
}

/** The plan, its rows and their names, for HOME-02, the inline card and HOME-03. */
export function usePlanView() {
  const { t, locale } = useI18n();
  const catalog = useCatalog();
  const online = useOnline();
  const { plan, doneIds } = usePlan();
  const manifest = catalog.manifest;
  const lookup = useMemo(() => planLookup(catalogFrom(manifest), manifest, locale), [manifest, locale]);
  const rows = useMemo((): RowView[] => {
    if (!plan) return [];
    const next = plan.items.find((i) => !doneIds.has(i.id) && !needsInternet(i, online));
    return plan.items.flatMap((item, i) => {
      const copy = planItemCopy(item, locale, lookup.nameOf);
      if (!copy) return [];
      const subject = lookup.subjectOf(item);
      const meta = subject ? t("learn:HOME-02.meta", { minutes: item.minutes, subject_name: subject.name }) : t("learn:HOME-02.meta.1", { minutes: item.minutes });
      const state = doneIds.has(item.id) ? "done" : needsInternet(item, online) ? "offline" : item === next ? "next" : "open";
      return [{ item, position: i + 1, title: t(copy.key, copy.vars), meta, state, family: subject?.family }];
    });
  }, [plan, doneIds, online, locale, lookup, t]);
  return { plan, doneIds, rows, lookup, online };
}

/** Items finished since the plan was last shown: their check pops. */
function usePopIds(doneIds: ReadonlySet<string>): ReadonlySet<string> {
  const pop = useMemo(() => {
    const seen = seenDoneIds.get();
    return new Set(seen ? [...doneIds].filter((id) => !seen.has(id)) : []);
  }, [doneIds]);
  useEffect(() => seenDoneIds.set(doneIds), [doneIds]);
  return pop;
}

function useStartItem() {
  const s = useServices();
  const navigate = useNavigate();
  const manifest = useCatalog().manifest;
  return (row: RowView) => {
    s.analytics.track("plan_item_started", { item_kind: row.item.kind, position: row.position });
    openTarget(navigate, planTarget(row.item, manifest));
  };
}

const stateWord = (t: ReturnType<typeof useI18n>["t"], state: RowView["state"]) =>
  state === "done" ? t("learn:HOME-02.done") : state === "offline" ? t("learn:LRN-15.offline") : t("learn:HOME-02.start");

/** One plan item: the whole row is one button, "{title}, {meta}, {state}". */
export function PlanRow({ row, pop, onStart, buttonRef, primary = true }: { row: RowView; pop: boolean; onStart: () => void; buttonRef?: (el: HTMLButtonElement | null) => void; primary?: boolean }) {
  const { t } = useI18n();
  const tinted = row.item.kind === "learn" || row.item.kind === "revise";
  const actionable = row.state === "next" || row.state === "open";
  return (
    <li>
      <button
        type="button"
        ref={buttonRef}
        data-testid={`plan-item-${row.item.id}`}
        data-state={row.state}
        data-first-open={buttonRef ? true : undefined}
        aria-label={`${row.title}, ${row.meta}, ${stateWord(t, row.state)}`}
        aria-disabled={actionable ? undefined : true}
        onClick={actionable ? onStart : undefined}
        {...subjectAttr(tinted ? row.family : undefined)}
        className={cx("group flex min-h-[72px] w-full items-center gap-3 rounded-md bg-surface px-3 py-3 text-start text-ink shadow-card", focusRing, !actionable && "cursor-default")}
      >
        {/* Bare kind icon (owner-approved deviation from the spec's tint circle). */}
        <Icon name={KIND_ICON[row.item.kind]} size={32} color={tinted ? "subjectText" : "primary"} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-label break-words">{row.title}</span>
          <span className="text-caption text-ink-muted">{row.meta}</span>
        </span>
        {row.state === "done" ? (
          <span className="flex w-14 shrink-0 flex-col items-center gap-0.5" data-testid="plan-item-done">
            <span className={cx("grid size-8 place-items-center rounded-full bg-success-tint", pop && "motion-safe:animate-[sm-pop_var(--sm-duration-emphasis)_var(--sm-ease-standard)]")}>
              <Icon name="Check" size={20} weight="bold" color="successText" />
            </span>
            <span className="text-caption text-ink-muted">{t("learn:HOME-02.done")}</span>
          </span>
        ) : row.state === "offline" ? (
          <span className="flex shrink-0 items-center gap-1 text-caption text-ink-muted">
            <Icon name="CloudSlash" size={20} color="inkMuted" />
            {t("learn:LRN-15.offline")}
          </span>
        ) : (
          <span
            className={cx(
              "inline-flex h-10 shrink-0 items-center rounded-md px-3.5 text-label font-bold transition-colors duration-fast ease-standard",
              row.state === "next" && primary ? "bg-primary text-on-primary group-hover:bg-primary-pressed" : "bg-surface text-ink ring-[1.5px] ring-inset ring-line group-hover:bg-surface-sunken",
            )}
          >
            {t("learn:HOME-02.start")}
          </span>
        )}
      </button>
    </li>
  );
}

/** "{done} of {total} done" with its 24 px ring (HOME-01 plan row). */
function PlanProgress({ plan, doneIds }: { plan: Plan; doneIds: ReadonlySet<string> }) {
  const { t } = useI18n();
  const done = plan.items.filter((i) => doneIds.has(i.id)).length;
  const text = t("learn:HOME-01.plan_row.2", { done, total: plan.items.length });
  return (
    <span className="flex items-center gap-2">
      <ProgressRing className={RING_TRACK} value={plan.items.length ? done / plan.items.length : 0} size={24} stroke={4} tone="primary" label={t("learn:HOME-01.plan_row.1")} valueText={text} />
      <span className="text-caption text-ink-muted" data-testid="plan-progress">
        {text}
      </span>
    </span>
  );
}

/**
 * HOME-01's plan: a row that opens HOME-02 below 600 px; from 600 px the plan card with the top 3
 * items and "See all", which opens HOME-02 as a right panel.
 */
export function PlanCard() {
  const s = useServices();
  const { t } = useI18n();
  const navigate = useNavigate();
  const wide = useWide();
  const { plan, doneIds, rows, online } = usePlanView();
  useLoadPlan(online);
  const pop = usePopIds(doneIds);
  const start = useStartItem();
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setWaited(true), 1000);
    return () => clearTimeout(id);
  }, []);
  const viewed = useRef(false);
  useEffect(() => {
    if (!wide || !plan || viewed.current) return;
    viewed.current = true;
    s.analytics.track("plan_viewed", {});
  }, [wide, plan, s]);

  // Never a spinner: a short skeleton bar for at most a second, then nothing (HOME-01 Loading).
  if (!plan) return waited ? null : <span aria-hidden className="block h-4 w-40 rounded-xs bg-surface-sunken" data-testid="plan-skeleton" />;
  const open = () => void navigate({ to: "/plan" });

  if (!wide)
    return (
      <Card onPress={open} accessibilityLabel={`${t("learn:HOME-01.plan_row.1")}, ${t("learn:HOME-01.plan_row.2", { done: plan.items.filter((i) => doneIds.has(i.id)).length, total: plan.items.length })}`} testID="plan-row">
        <span className="flex items-center gap-3">
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <Text variant="label">{t("learn:HOME-01.plan_row.1")}</Text>
            <PlanProgress plan={plan} doneIds={doneIds} />
          </span>
          <Icon name="CaretRight" color="inkMuted" />
        </span>
      </Card>
    );

  return (
    <section className="flex flex-col gap-3" aria-labelledby="plan-inline-title" data-testid="plan-inline">
      <div className="flex items-center gap-3">
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <Text variant="heading" heading as="h2" id="plan-inline-title">
            {t("learn:HOME-01.plan_row.1")}
          </Text>
          <PlanProgress plan={plan} doneIds={doneIds} />
        </span>
        <Button variant="ghost" size="sm" label={t("learn:WEB-01.see_all")} onPress={open} testID="plan-see-all" className="-me-3.5" />
      </div>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {rows.slice(0, 3).map((row) => (
          <PlanRow key={row.item.id} row={row} pop={pop.has(row.item.id)} onStart={() => start(row)} primary={false} />
        ))}
      </ul>
    </section>
  );
}

/** The HOME-02 content, shared by the full page and the right panel. */
function PlanBody({ onBack, panel, portal }: { onBack: () => void; panel: boolean; portal?: HTMLElement | null }) {
  const s = useServices();
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const wide = useWide();
  const { plan, doneIds, rows, lookup, online } = usePlanView();
  useLoadPlan(online);
  // Publishes the device facts the offline plan is built from (a deep link may skip Home).
  useHomeModel();
  const pop = usePopIds(doneIds);
  const start = useStartItem();
  const pet = useAppStore((x) => x.pet);
  const goal = plan?.goalMinutes ?? 0;
  const minutesToday = useTodayMinutes();
  const level = useOnboarding((x) => x.level);
  const [changing, setChanging] = useState(false);

  const viewed = useRef(false);
  useEffect(() => {
    if (!plan || viewed.current) return;
    viewed.current = true;
    s.analytics.track("plan_viewed", {});
  }, [plan, s]);

  // Focus starts on the first unfinished item (HOME-02 accessibility).
  const focused = useRef(false);
  const firstRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (focused.current || !firstRef.current) return;
    focused.current = true;
    firstRef.current.focus({ preventScroll: true });
  });

  // "Find my level" for "Know the basics" and "Revising" students who have not done it yet.
  const topicRow = rows.find((r) => r.item.kind === "learn" || r.item.kind === "revise") ?? rows[0];
  const subjectId = topicRow ? lookup.subjectOf(topicRow.item)?.id ?? null : null;
  const placed = useQuery({
    queryKey: ["local", "placement-result", subjectId],
    enabled: Boolean(subjectId) && (level === "basics" || level === "revising"),
    queryFn: async () => Boolean(await s.storage.session_state.get(placementResultKey(subjectId ?? ""))),
  });

  const done = plan ? planDone(plan, doneIds) : false;
  const firstOpen = plan ? firstOpenItem(plan, doneIds) : null;
  const species = pet?.species === "dog" ? "dog" : "cat";
  const ringText = t("learn:HOME-01.daily_goal", { done: minutesToday, goal });

  return (
    <div className={cx("flex flex-col gap-4 pb-6", !panel && "min-h-dvh")} data-testid={panel ? "home-02-panel" : "home-02"}>
      <TopBar
        title={t("learn:HOME-02.title")}
        onBack={onBack}
        backIcon={panel ? "X" : "CaretLeft"}
        trailing={plan && plan.items.length > 0 ? <Button variant="ghost" size="sm" label={t("learn:HOME-02.change")} onPress={() => setChanging(true)} testID="plan-change" /> : undefined}
      />
      <div className="flex flex-col gap-4 px-4 md:px-6">
        {plan && (
          <div className="flex items-center gap-4 rounded-card bg-primary-tint p-4" data-testid="plan-countdown">
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              {showCountdown(plan) && plan.exam ? (
                <>
                  <Icon name="CalendarCheck" size={32} color="primary" />
                  <Text variant="heading" testID="plan-countdown-text">
                    {t("learn:HOME-02.countdown", { exam_name: plan.exam.examName[locale], days: plan.exam.daysLeft ?? 0 })}
                  </Text>
                </>
              ) : (
                <Text variant="heading">{ringText}</Text>
              )}
            </div>
            <div className="flex shrink-0 flex-col items-center gap-1">
              <ProgressRing className={RING_TRACK} value={goal ? Math.min(1, minutesToday / goal) : 0} size={56} stroke={10} tone="primary" label={ringText} valueText={ringText} testID="plan-goal-ring" />
              {showCountdown(plan) && (
                <span className="text-caption text-ink-muted tabular-nums" aria-hidden>
                  {t("learn:WEB-01.minutes", { n: `${minutesToday}/${goal}` })}
                </span>
              )}
            </div>
          </div>
        )}

        {done ? (
          <EmptyState
            pet={{ species, mood: "excited" }}
            text={t("learn:HOME-02.done_state.1")}
            action={{ label: t("learn:HOME-02.done_state.2"), onPress: () => (panel ? onBack() : void navigate({ to: "/learn" })) }}
            testID="plan-done"
          />
        ) : (
          pet && plan && <PetLine pet={{ species, mood: "happy" }} petName={pet.name} text={t("learn:HOME-02.pet_line")} live={false} />
        )}

        {plan && (
          <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="plan-list">
            {rows.map((row) => (
              <PlanRow
                key={row.item.id}
                row={row}
                pop={pop.has(row.item.id)}
                onStart={() => start(row)}
                buttonRef={row.item === firstOpen ? (el) => void (firstRef.current = el) : undefined}
              />
            ))}
          </ul>
        )}

        {(plan?.source === "local" || (placed.data === false && subjectId)) && (
          <footer className="flex flex-col items-start gap-2">
            {plan?.source === "local" && (
              <Text variant="caption" tone="muted" testID="plan-local">
                {t("learn:HOME-02.local_plan")}
              </Text>
            )}
            {placed.data === false && subjectId && (
              <Button
                variant="ghost"
                size="sm"
                label={t("learn:HOME-02.find_my_level_link")}
                onPress={() => void navigate({ to: "/check/$kind/$scopeId", params: { kind: "placement", scopeId: subjectId } })}
                testID="plan-find-level"
                className="-ms-3.5"
              />
            )}
          </footer>
        )}
      </div>
      {changing && plan && <ChangePlan open onOpenChange={setChanging} plan={plan} doneIds={doneIds} lookup={lookup} wide={wide} portal={portal} />}
    </div>
  );
}

/** From 600 px: HOME-02 as a right panel over Home (a native modal dialog: focus, Escape, inert page). */
function PlanPanel({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const [el, setEl] = useState<HTMLDialogElement | null>(null);
  useEffect(() => {
    if (!el || el.open) return;
    el.showModal?.();
    // showModal focuses the first control (close); HOME-02 starts on the first unfinished item.
    el.querySelector<HTMLElement>("[data-first-open]")?.focus({ preventScroll: true });
  }, [el]);
  return (
    <dialog
      ref={setEl}
      aria-label={t("learn:HOME-02.title")}
      onClose={onClose}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        if (e.target === e.currentTarget && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) el?.close();
      }}
      className="fixed inset-y-0 start-auto end-0 m-0 h-dvh max-h-dvh w-[min(100vw,440px)] max-w-none overflow-y-auto border-0 bg-bg p-0 text-ink shadow-raised backdrop:bg-scrim"
    >
      <PlanBody panel onBack={() => el?.close()} portal={el} />
    </dialog>
  );
}

/** `/plan` (deep link `smriti.app/plan`): a full page below 600 px, Home with the right panel from 600 px. */
export function PlanRoute() {
  const wide = useWide();
  const navigate = useNavigate();
  if (!wide) return <PlanBody panel={false} onBack={() => void navigate({ to: "/learn" })} />;
  return (
    <>
      <Suspense fallback={null}>
        <Home />
      </Suspense>
      <PlanPanel onClose={() => void navigate({ to: "/learn" })} />
    </>
  );
}
