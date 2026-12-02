/**
 * LAB-01 Labs hub and LAB-04 lab screen: the sim bundles from sims/ (built by sim-builder and
 * copied to /sims/ by scripts/copy-sims.mjs), each run in a sandboxed iframe through sim-bridge.
 * LAB-04 adds the live readings strip, [Record reading], LAB-06 (a sheet, or the right column from
 * 1024 px), [Skip task] after the hint, and full screen (the Fullscreen API, with a page-filling
 * layer where the browser has none). The same iframe stays mounted, so the sim keeps its state.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import type { ParamValues, Reading, TaskProgress, TaskSpec } from "@smriti/sim-bridge";
import { Button, Card, Chip, ChoiceChips, Dialog, Icon, IconButton, Illustration, PetLine, Sheet, Text, Toast, TopBar, cx, focusRing } from "@smriti/ui-web";
import { useAppStore } from "@smriti/app-core/react";
import { TutorButton } from "../tutor/TutorButton";
import { useServices } from "../../boot/context";
import { SimFrame, type SimControl } from "../../components/SimFrame";
import { useI18n } from "../../lib/i18n";
import { useW3 } from "../../lib/parent";
import { toast } from "../../lib/toast";
import { LoadError, NotFound, RouteLoading } from "../../shell/States";

interface SimEntry {
  id: string;
  version: string;
  entry: string;
  title: { en: string; hi: string };
  subject: string;
  aspect: string;
  params: Record<string, { default: number | string | boolean }>;
  tasks: TaskSpec[];
  /** Reading names and their labels (scripts/copy-sims.mjs, from each sim's manifest). */
  readings?: { id: string; label: { en: string; hi: string } }[];
}

/** Lab cover art per sim: Agnes images from the illustration kit (none is drawn in code). */
const COVER: Record<string, string> = {
  "acid-base-titration": "lab-titration",
  "convex-lens-bench": "lab-optics",
  "ohms-law-circuit": "lab-circuit",
  "simple-pendulum": "scene-student-laptop",
};

function useSims() {
  const s = useServices();
  return useQuery({
    queryKey: ["sims", "index"],
    staleTime: Infinity,
    queryFn: async () => {
      const r = await s.fetch("/sims/index.json");
      if (!r.ok) throw new Error(`sims ${r.status}`);
      return ((await r.json()) as { sims: SimEntry[] }).sims;
    },
  });
}

/** Tasks done per lab, from this device's saved lab progress (LabProgressRow, written by LAB-04). */
function useLabsDone() {
  const s = useServices();
  return useQuery({
    queryKey: ["labs", "progress"],
    queryFn: async () => Object.fromEntries((await s.storage.lab_progress.all()).map((r) => [r.item_id, Object.values(r.tasks).filter((v) => v === "correct").length])),
  });
}

/**
 * Labs that run offline: the service worker caches a sim's folder when it is first opened
 * (vite.config.ts `sims` cache), and only a page it controls can use that cache.
 */
function useOfflineSims(sims: SimEntry[] | undefined) {
  return useQuery({
    queryKey: ["sims", "offline", sims?.map((x) => `${x.id}@${x.version}`).join()],
    enabled: !!sims,
    queryFn: async () => {
      if (typeof caches === "undefined" || !navigator.serviceWorker?.controller || !(await caches.has("sims"))) return [];
      const cache = await caches.open("sims");
      const hits = await Promise.all((sims ?? []).map(async (x) => ((await cache.match(`/sims/${x.id}/${x.version}/${x.entry}`)) ? x.id : null)));
      return hits.filter((id): id is string => id !== null);
    },
  });
}

const SUBJECTS = ["all", "phy", "chem"] as const;

export function LabsHub() {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const sims = useSims();
  const doneBy = useLabsDone().data ?? {};
  const offline = useOfflineSims(sims.data).data ?? [];
  const pet = useAppStore((x) => x.pet);
  const [filter, setFilter] = useState<string>("all");
  if (sims.isError) return <LoadError onRetry={() => void sims.refetch()} />;
  if (sims.isPending) return <RouteLoading />;
  const shown = sims.data.filter((x) => filter === "all" || x.subject === filter);
  return (
    <div className="flex flex-col gap-4 px-4 pt-3 pb-6 md:px-8 md:pt-6" data-testid="lab-01">
      <Text variant="title" heading as="h1">
        {t("memory_labs:LAB-01.title")}
      </Text>
      {pet && <PetLine pet={{ species: pet.species as "cat" | "dog" }} petName={pet.name} text={t("memory_labs:LAB-01.pet")} />}
      <ChoiceChips
        label={t("memory_labs:LAB-01.title")}
        hideLabel
        options={SUBJECTS.map((v) => ({ value: v, label: v === "all" ? t("memory_labs:LAB-01.all") : v === "phy" ? t("memory_labs:WEB-04.subject_physics") : t("memory_labs:WEB-04.subject_chemistry") }))}
        value={[filter]}
        onChange={(v) => setFilter(v[0] ?? "all")}
        testID="lab-filter"
      />
      {shown.length === 0 && <Text tone="muted">{t("memory_labs:LAB-01.empty_filter")}</Text>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((sim) => (
          <Card key={sim.id} onPress={() => void navigate({ to: "/labs/$simId", params: { simId: sim.id } })} subject={sim.subject} tone="tint" testID={`lab-${sim.id}`}>
            <span className="flex flex-col gap-2">
              {/* No width/height props: an inline width would beat `w-full` and push the art off the card. */}
              <Illustration name={COVER[sim.id] ?? "scene-student-laptop"} fit="cover" className="h-[140px] w-full overflow-hidden rounded-md" decorative />
              <Text variant="heading">{sim.title[locale]}</Text>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="flex items-center gap-1.5 text-caption text-ink-muted tabular-nums" data-testid={`lab-${sim.id}-progress`}>
                  <Icon name="Flask" size={16} />
                  {t("memory_labs:LAB-01.tasks_progress", { done: Math.min(doneBy[sim.id] ?? 0, sim.tasks.length), total: sim.tasks.length })}
                </span>
                {offline.includes(sim.id) && <Chip kind="status" tone="success" icon="WifiSlash" label={t("memory_labs:LAB-01.offline_chip")} testID={`lab-${sim.id}-offline`} />}
              </span>
            </span>
          </Card>
        ))}
      </div>
      <Text variant="caption" tone="muted">
        {t("memory_labs:LAB-01.coming")}
      </Text>
    </div>
  );
}

/** A recorded reading (LAB-06 row): the measured value and the readouts at that moment. */
interface ReadingRow {
  id: string;
  name: string;
  value: number;
  unit: string;
  taskId?: string;
  context?: Reading[];
}

/** True at the desktop breakpoint (DESIGN.md §4, ≥ 1024): LAB-06 sits in the right column there. */
function useWide(): boolean {
  const query = "(min-width: 1024px)";
  const [wide, setWide] = useState(() => typeof matchMedia === "function" && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const m = matchMedia(query);
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

export function LabScreen() {
  const { simId } = useParams({ strict: false }) as { simId: string };
  const { t, locale } = useI18n();
  const w3 = useW3();
  const navigate = useNavigate();
  const s = useServices();
  const sims = useSims();
  const wide = useWide();
  const [progress, setProgress] = useState<Record<string, TaskProgress>>({});
  const [current, setCurrent] = useState(0);
  const [running, setRunning] = useState(false);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [canRecord, setCanRecord] = useState(false);
  const [live, setLive] = useState<Reading[]>([]);
  const [rows, setRows] = useState<ReadingRow[]>([]);
  const [sheet, setSheet] = useState(false);
  const [full, setFull] = useState(false);
  // "Reading saved" shows above the action bar (never over it), and inside the full-screen stage.
  const [recorded, setRecorded] = useState<number | null>(null);
  const hideRecorded = useCallback(() => setRecorded(null), []);
  const control = useRef<SimControl | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const opened = useRef(Date.now());
  const latest = useRef({ progress, rows });
  latest.current = { progress, rows };

  // This device's earlier task results (the hub's "{done} of {total} tasks"): a new visit keeps them,
  // so the next save never drops them. Readings start fresh each visit.
  const saved = useQuery({ queryKey: ["labs", "progress", simId], queryFn: async () => (await s.storage.lab_progress.get(simId))?.tasks ?? null });
  useEffect(() => {
    if (!saved.data) return;
    const kept = Object.entries(saved.data).filter(([, v]) => v === "correct" || v === "skipped");
    setProgress((x) => ({ ...Object.fromEntries(kept.map(([id, v]) => [id, { taskId: id, status: v as "correct" | "skipped", tries: 0 }])), ...x }));
  }, [saved.data]);

  // The browser's own full screen ends with Esc: follow it.
  useEffect(() => {
    const off = () => !document.fullscreenElement && setFull(false);
    document.addEventListener("fullscreenchange", off);
    return () => document.removeEventListener("fullscreenchange", off);
  }, []);

  if (sims.isError) return <LoadError onRetry={() => void sims.refetch()} />;
  if (sims.isPending) return <RouteLoading />;
  const sim = sims.data.find((x) => x.id === simId);
  if (!sim) return <NotFound />;
  const params: ParamValues = Object.fromEntries(Object.entries(sim.params).map(([k, v]) => [k, v.default]));
  const settledIds = (all: Record<string, TaskProgress>) => sim.tasks.filter((x) => all[x.id]?.status === "correct" || all[x.id]?.status === "skipped").map((x) => x.id);
  const done = Object.values(progress).filter((p) => p.status === "correct").length;
  const task = sim.tasks[current];
  const status = task ? progress[task.id]?.status : undefined;
  const allSettled = settledIds(progress).length === sim.tasks.length;
  const taskRows = rows.filter((r) => !r.taskId || r.taskId === task?.id);
  const inlineTable = wide && !full;
  const tag = locale === "hi" ? "hi-IN" : "en-IN";
  const num = (v: number, places?: number) => new Intl.NumberFormat(tag, places === undefined ? { maximumFractionDigits: 4 } : { minimumFractionDigits: places, maximumFractionDigits: places }).format(v);

  // The device keeps each lab's task results and readings (LabProgressRow); the sim checks the task itself.
  const save = (all: Record<string, TaskProgress>, readings: ReadingRow[], completed: boolean) =>
    void s.storage.lab_progress
      .put({
        item_id: sim.id,
        last_opened_at: new Date().toISOString(),
        tasks: Object.fromEntries(Object.values(all).map((p) => [p.taskId, p.status])),
        readings: { rows: readings.map((r) => ({ name: r.name, value: r.value, unit: r.unit, task_id: r.taskId ?? null })) },
        completed_at: completed ? new Date().toISOString() : null,
      })
      .catch(() => undefined);
  const setTask = (taskId: string, p: TaskProgress) =>
    setProgress((x) => {
      const all = { ...x, [taskId]: p };
      save(all, latest.current.rows, false);
      return all;
    });
  const setReadings = (next: ReadingRow[]) => {
    setRows(next);
    save(latest.current.progress, next, false);
  };
  const select = (i: number) => {
    setCurrent(i);
    const id = sim.tasks[i]?.id;
    if (id) control.current?.setActiveTask(id);
  };
  const next = () => {
    const ids = settledIds(progress);
    const later = sim.tasks.findIndex((x, i) => i > current && !ids.includes(x.id));
    select(later >= 0 ? later : sim.tasks.findIndex((x) => !ids.includes(x.id)));
  };
  const finish = () => {
    void (document.fullscreenElement ? document.exitFullscreen().catch(() => undefined) : undefined);
    save(progress, rows, true);
    s.analytics.track("lab_completed", { lab_id: sim.id, tasks_done: String(done), tasks_skipped: String(Object.values(progress).filter((p) => p.status === "skipped").length), duration_ms: Date.now() - opened.current });
    void navigate({ to: "/labs" });
  };
  const toggleFull = () => {
    const on = !full;
    setFull(on);
    // The Fullscreen API where the browser has it (web LAB-04); otherwise the page-filling layer alone.
    if (on) void stage.current?.requestFullscreen?.().catch(() => undefined);
    else if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    s.analytics.track("sim_expanded", { sim_id: sim.id, orientation: innerWidth >= innerHeight ? "landscape" : "portrait", on });
  };
  // "Check {quantity} again": the manifest's label for this language, else the sim's, else the name.
  const quantity = (q: string | undefined) => (q ? (sim.readings?.find((r) => r.id === q)?.label[locale] ?? labels[q] ?? q) : "");
  const [w, h] = (sim.aspect || "4:3").split(":").map(Number);

  const readingsTable = (
    <ReadingsTable
      rows={taskRows}
      taskNo={current + 1}
      quantity={quantity}
      num={num}
      onDelete={(id) => {
        setReadings(rows.filter((r) => r.id !== id));
        toast.show(t("memory_labs:LAB-06.deleted"));
      }}
      onClear={() => setReadings(rows.filter((r) => !taskRows.includes(r)))}
      portal={full ? stage.current : null}
    />
  );

  // The task action and the tutor share one pinned bar, so neither covers the lab. In full screen it
  // is the side panel's foot, without the tutor (its panel opens outside the full-screen stage);
  // otherwise a page-level footer above the phone tab bar (the shell keeps 104 px for it below
  // 768 px), lined up with the task column on wide screens.
  const actionBar = (className: string) => (
    <div className={cx("sticky z-10 flex items-center gap-3 bg-bg py-2", className)} data-testid="lab-action-bar">
      <div className="pointer-events-none absolute inset-x-0 bottom-full flex justify-center px-4 pb-2">
        <Toast key={recorded} open={recorded !== null} message={t("memory_labs:LAB-04.recorded")} icon="CheckCircle" onDismiss={hideRecorded} className="pointer-events-auto w-full max-w-[420px]" testID="lab-recorded-toast" />
      </div>
      {allSettled ? (
        <Button label={t("memory_labs:LAB-04.finish")} icon="Check" onPress={finish} className="min-w-0 flex-1" testID="lab-finish" />
      ) : status === "correct" || status === "skipped" ? (
        <Button label={t("memory_labs:LAB-04.next")} icon="ArrowRight" iconPosition="end" onPress={next} className="min-w-0 flex-1" testID="lab-next" />
      ) : (
        <Button label={t("memory_labs:LAB-04.check")} disabled={!running || !task} onPress={() => task && control.current?.check(task.id)} className="min-w-0 flex-1" testID="lab-check" />
      )}
      {!full && <TutorButton docked context={{ ref: `lab:${sim.id}`, kind: "lab", title: sim.title[locale] }} />}
    </div>
  );

  return (
    <div className="flex flex-col gap-3 pb-6" data-subject={sim.subject} data-testid="lab-04">
      <TopBar title={sim.title[locale]} onBack={() => void navigate({ to: "/labs" })} />
      {/* One tree for both layouts, so going full screen never reloads the running sim. */}
      <div
        ref={stage}
        data-subject={sim.subject}
        data-full={full || undefined}
        className={cx(
          full
            ? "fixed inset-0 z-50 flex flex-col gap-3 overflow-y-auto bg-bg p-3 min-[600px]:flex-row min-[600px]:overflow-hidden"
            : "grid gap-3 px-4 md:px-8 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start",
        )}
        data-testid="lab-stage"
      >
        <div className={cx("relative min-w-0", full && "flex flex-1 items-start justify-center min-[600px]:overflow-auto")}>
          <div className="relative w-full" style={full ? { maxWidth: `calc((100dvh - 24px) * ${w || 4} / ${h || 3})` } : undefined}>
            <SimFrame
              simId={sim.id}
              title={sim.title[locale]}
              aspect={sim.aspect}
              params={params}
              tasks={sim.tasks}
              controlRef={control}
              onReady={(p) => {
                setLabels(Object.fromEntries(p.readings.map((r) => [r.name, r.label?.[locale] ?? r.name])));
                setLive(p.readings);
                setCanRecord(p.capabilities.includes("record"));
              }}
              onState={setLive}
              onMeasurement={(m) => {
                setReadings([...latest.current.rows, { id: crypto.randomUUID(), ...m }]);
                setRecorded(Date.now());
                s.analytics.track("lab_reading_recorded", { lab_id: sim.id, quantity: m.name, unit: m.unit || "none" });
              }}
              onTask={(p) => {
                // A skipped task stays skipped unless the student gets it right after all.
                if (latest.current.progress[p.taskId]?.status === "skipped" && p.status !== "correct") return;
                setTask(p.taskId, p);
                if (p.status === "correct" || p.status === "wrong")
                  s.analytics.track("lab_task_result", { lab_id: sim.id, task_id: p.taskId, correct: p.status === "correct" ? 1 : 0, tries: String(p.tries), checked_by: p.checkedBy ?? "sim" });
              }}
              onStatus={(st) => {
                setRunning(st === "running" || st === "complete");
                if (st === "running") s.analytics.track("lab_opened", { lab_id: sim.id, kind: "sim", entry: "hub" });
              }}
            />
            {/* The only control over the sim: its top-right corner (LAB-04 layout 2). */}
            <IconButton
              icon={full ? "ArrowsIn" : "ArrowsOut"}
              label={full ? t("memory_labs:LAB-04.collapse") : t("memory_labs:LAB-04.expand")}
              onPress={toggleFull}
              size={48}
              className="absolute! top-2 right-2 bg-surface/90"
              testID="lab-expand"
            />
          </div>
        </div>

        <div className={cx("flex min-w-0 flex-col gap-3", full && "min-[600px]:w-[320px] min-[600px]:shrink-0 min-[600px]:overflow-y-auto")}>
          {live.length > 0 && (
            <section aria-label={w3("LAB-04.live")} className="flex flex-col gap-3 rounded-card bg-surface p-4" data-testid="lab-readings-strip">
              <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-1 p-0">
                {live.map((r) => (
                  <li key={r.name} className="text-label text-ink tabular-nums" data-testid={`lab-reading-${r.name}`}>
                    {t("memory_labs:LAB-04.reading_chip", { quantity: r.label?.[locale] ?? quantity(r.name), value: num(r.value, r.precision), unit: r.unit })}
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center gap-2">
                {canRecord && <Button label={t("memory_labs:LAB-04.record")} icon="Plus" variant="secondary" size="sm" disabled={!running} onPress={() => control.current?.record(task?.id)} testID="lab-record" />}
                {!inlineTable && <Button label={t("memory_labs:LAB-04.readings_link", { n: taskRows.length })} variant="ghost" size="sm" onPress={() => setSheet(true)} testID="lab-readings-link" />}
              </div>
            </section>
          )}
          <Text variant="heading" heading as="h2" numeric>
            {t("memory_labs:LAB-04.tasks", { done, total: sim.tasks.length })}
          </Text>
          <ol className="m-0 flex list-none flex-col gap-2 p-0">
            {sim.tasks.map((x, i) => {
              const p = progress[x.id];
              const isCurrent = i === current;
              const hinted = p?.status === "wrong" && p.tries >= 2;
              return (
                <li key={x.id} data-testid={`task-${x.id}`} data-status={p?.status ?? "pending"} data-current={isCurrent || undefined}>
                  <button
                    type="button"
                    aria-current={isCurrent ? "step" : undefined}
                    onClick={() => select(i)}
                    className={cx("flex w-full gap-2 rounded-md bg-subject-tint p-3 text-start", isCurrent && "ring-2 ring-primary ring-inset", focusRing)}
                  >
                    <Icon
                      name={p?.status === "correct" ? "CheckCircle" : p?.status === "skipped" ? "ArrowRight" : "Circle"}
                      weight={p?.status === "correct" ? "fill" : "bold"}
                      color={p?.status === "correct" ? "success" : isCurrent ? "primary" : "subjectText"}
                      label={p?.status === "correct" ? t("memory_labs:LAB-04.right") : p?.status === "skipped" ? w3("LAB-04.skipped") : undefined}
                    />
                    <span className="flex flex-1 flex-col gap-1">
                      <Text variant={isCurrent ? "label" : "body"}>{x.prompt[locale]}</Text>
                      {isCurrent && p?.status === "correct" && (
                        <Text variant="caption" tone="success">
                          {t("memory_labs:LAB-04.right")}
                        </Text>
                      )}
                      {p?.status === "skipped" && (
                        <Text variant="caption" tone="muted">
                          {w3("LAB-04.skipped")}
                        </Text>
                      )}
                      {hinted && x.hint && (
                        <Text variant="caption" tone="muted">
                          {t("memory_labs:LAB-04.hint", { task_hint: x.hint[locale] })}
                        </Text>
                      )}
                    </span>
                  </button>
                  {isCurrent && p?.status === "wrong" && (
                    <p role="status" className="m-0 mt-2 flex items-start gap-2 rounded-md bg-warning-tint p-3 text-label text-warning-text" data-testid="lab-not-quite">
                      <Icon name="WarningCircle" size={20} className="mt-0.5" />
                      {t("memory_labs:LAB-04.not_quite", { quantity: quantity(p.quantity) })}
                    </p>
                  )}
                  {/* LAB-04: [Skip task] after the hint. Skipped is never wrong. */}
                  {isCurrent && hinted && (
                    <Button label={t("memory_labs:LAB-04.skip")} variant="ghost" size="sm" onPress={() => setTask(x.id, { ...p, status: "skipped" })} className="mt-1" testID="lab-skip" />
                  )}
                </li>
              );
            })}
          </ol>
          {inlineTable && <section className="flex flex-col gap-3 rounded-card bg-surface-raised p-4" data-testid="lab-06-inline">{readingsTable}</section>}
          {full && actionBar("bottom-0 mt-auto")}
        </div>
        <Sheet open={sheet && !inlineTable} onOpenChange={setSheet} title={t("memory_labs:LAB-06.title")} hideTitle height="60" portalContainer={full ? stage.current : null} testID="lab-06">
          {readingsTable}
        </Sheet>
      </div>
      {/* Flush on the phone tab bar (ui-web TabBar: 8 px + 49 px + max(22 px, safe area)), so no content shows between them. */}
      {!full && actionBar("bottom-[calc(57px+max(22px,env(safe-area-inset-bottom)))] px-4 md:bottom-0 md:px-8 md:pb-4 lg:w-[424px] lg:self-end")}
    </div>
  );
}

/**
 * LAB-06 readings, like a lab notebook: one row per recorded reading for the current task, the
 * measured quantity first, then the readouts at that moment. A real table with header cells.
 */
function ReadingsTable({ rows, taskNo, quantity, num, onDelete, onClear, portal }: { rows: ReadingRow[]; taskNo: number; quantity: (q: string) => string; num: (v: number) => string; onDelete: (id: string) => void; onClear: () => void; portal: HTMLElement | null }) {
  const { t } = useI18n();
  const w3 = useW3();
  const [confirm, setConfirm] = useState(false);
  const first = rows[0];
  const columns = first ? [{ name: first.name, unit: first.unit }, ...(first.context ?? []).filter((c) => c.name !== first.name).map((c) => ({ name: c.name, unit: c.unit }))] : [];
  const cell = (r: ReadingRow, name: string) => (name === r.name ? r.value : r.context?.find((c) => c.name === name)?.value);
  return (
    <div className="flex flex-col gap-3" data-testid="lab-06-table">
      <div className="flex flex-col">
        <h2 className="m-0 text-heading">{t("memory_labs:LAB-06.title")}</h2>
        <p className="m-0 text-caption text-ink-muted">{t("memory_labs:LAB-06.for_task", { n: taskNo })}</p>
      </div>
      {rows.length === 0 ? (
        <p className="m-0 text-body text-ink-muted" data-testid="lab-06-empty">
          {t("memory_labs:LAB-06.empty")}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-body tabular-nums">
            <thead>
              <tr className="text-caption text-ink-muted">
                <th scope="col" className="py-2 pe-2 text-start align-bottom font-bold">
                  {w3("LAB-06.row")}
                </th>
                {columns.map((c) => (
                  <th key={c.name} scope="col" className="py-2 pe-2 text-end align-bottom font-bold">
                    {quantity(c.name)}
                    {c.unit ? ` (${c.unit})` : ""}
                  </th>
                ))}
                <th scope="col" className="sticky right-0 w-12 bg-surface-raised py-2">
                  <span className="sr-only">{t("memory_labs:LAB-06.clear")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id} className="border-t border-line" data-testid="lab-06-row">
                  <th scope="row" className="py-1 pe-2 text-start font-normal text-ink-muted">
                    {i + 1}
                  </th>
                  {columns.map((c) => {
                    const v = cell(r, c.name);
                    return (
                      <td key={c.name} className={cx("py-1 pe-2 text-end", c.name === r.name && "font-bold text-ink")}>
                        {v === undefined ? "" : num(v)}
                      </td>
                    );
                  })}
                  <td className="sticky right-0 bg-surface-raised py-1 text-end">
                    <IconButton icon="Trash" label={w3("LAB-06.delete", { n: i + 1 })} onPress={() => onDelete(r.id)} testID={`lab-06-delete-${i + 1}`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > 0 && <Button label={t("memory_labs:LAB-06.clear")} variant="ghost" size="sm" onPress={() => setConfirm(true)} className="-ms-3.5 self-start text-error-text!" testID="lab-06-clear" />}
      <Dialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t("memory_labs:LAB-06.clear_confirm")}
        confirm={{
          label: t("memory_labs:LAB-06.clear"),
          destructive: true,
          onPress: () => {
            setConfirm(false);
            onClear();
          },
        }}
        cancel={{ label: w3("LAB-06.cancel"), onPress: () => setConfirm(false) }}
        portalContainer={portal}
        testID="lab-06-confirm"
      />
    </div>
  );
}
