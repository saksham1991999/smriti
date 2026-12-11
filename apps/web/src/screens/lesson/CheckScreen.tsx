import { useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAppStore } from "@smriti/app-core/react";
import { type EventEnvelope, type LessonSession, type LessonState } from "@smriti/lesson-core";
import { LessonPlayer, contentUrl } from "@smriti/lesson-player-web";
import { Button, Chip, ChoiceChips, Dialog, IconButton, PetAvatar, Text, PageMain } from "@smriti/ui-web";
import { useServices } from "../../boot/context";
import { type CheckKind, type CheckOutcome, type PreparedCheck, PLACEMENT_PLAN_KEY, placementResultKey, saveCheck, suggestedChapter, undoCheck, usePlacementSubjects, usePreparedCheck } from "../../lib/checks";
import { lessonConfigFrom, useCatalog, type CatalogSubject, type LoadedManifest } from "../../lib/content";
import { useI18n } from "../../lib/i18n";
import { recordLessonEvent } from "../../lib/learner";
import { useOnline } from "../../lib/network";
import { LOCAL_KEYS, qk, useTopicStatuses } from "../../lib/queries";
import { timeZone } from "../../platform/web";
import { LoadError, NotFound, RouteLoading } from "../../shell/States";

/** HOME-08 / LRN-06 and LES-12/13 use the shared question player. */
export function CheckScreen() {
  const { kind, scopeId } = useParams({ strict: false }) as { kind: string; scopeId: string };
  const { t } = useI18n();
  const navigate = useNavigate();
  const { topic } = useSearch({ strict: false }) as { topic?: string };
  const valid = kind === "placement" || kind === "test-out";
  const catalog = useCatalog();
  const check = usePreparedCheck(valid ? kind as CheckKind : "placement", valid ? scopeId : null, true, kind === "test-out" ? topic : undefined);
  if (!valid) return <NotFound />;
  if (catalog.isPending) return <RouteLoading />;
  if (catalog.isError) return <LoadError onRetry={() => void catalog.refetch()} />;
  const exists = kind === "placement" ? catalog.subjects.some((subject) => subject.id === scopeId) : catalog.subjects.some((subject) => subject.chapters.some((chapter) => chapter.id === scopeId));
  if (!exists) return <NotFound />;
  if (check.isPending) return <RouteLoading />;
  if (check.isError) return <LoadError onRetry={() => void check.refetch()} />;
  if (!check.data) return <PageMain id="main" className="mx-auto flex min-h-[50dvh] max-w-[520px] flex-col justify-center gap-4 px-4" data-testid="check-empty"><Text>{t(kind === "placement" ? "learn:HOME-08.no_questions" : "learn:LRN-06.no_questions")}</Text><Button variant="secondary" label={t("ui:common.back")} onPress={() => void navigate({ to: "/learn" })} /></PageMain>;
  return <CheckRun key={`${kind}:${scopeId}:${topic ?? ""}`} prepared={check.data} subjects={catalog.subjects} loaded={catalog.data} />;
}

function CheckRun({ prepared, subjects, loaded }: { prepared: PreparedCheck; subjects: CatalogSubject[]; loaded: LoadedManifest | null | undefined }) {
  const s = useServices();
  const { t } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const online = useOnline();
  const pet = useAppStore((store) => store.pet);
  const statuses = useTopicStatuses().data;
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<CheckOutcome | null>(null);
  const [exit, setExit] = useState(false);
  const [undo, setUndo] = useState(false);
  const [undone, setUndone] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const placementSubjects = usePlacementSubjects(s, loaded, subjects, prepared.subject.id, prepared.kind === "placement" && !running && !outcome);
  const finishing = useRef(false);
  const didSave = useRef(false);
  const completed = useRef<LessonState | null>(null);
  const session = useRef<LessonSession | null>(null);
  const config = useMemo(() => lessonConfigFrom(s.flags), [s.flags]);
  const queue = useMemo(() => {
    const waiting: EventEnvelope[] = [];
    let active: Promise<void> | null = null;
    const drain = () => {
      if (!active) active = (async () => {
        while (waiting.length) { await recordLessonEvent(s, waiting[0]!, prepared.plan); waiting.shift(); }
      })().finally(() => { active = null; });
      return active;
    };
    return { push(event: EventEnvelope) { waiting.push(event); void drain().catch(() => undefined); }, drain };
  }, [s, prepared]);
  const lastResult = useQuery({
    queryKey: ["local", "placement-result", prepared.subject.id], enabled: prepared.kind === "placement",
    queryFn: async () => (await s.storage.session_state.get(placementResultKey(prepared.subject.id))) ?? null,
  });
  const back = () => {
    if (window.history.length > 1) window.history.back();
    else void navigate({ to: "/learn" });
  };
  const goHome = () => void navigate({ to: "/learn", replace: true });
  const goChapter = () => void navigate({ to: "/learn/chapter/$chapterId", params: { chapterId: prepared.chapters[0]!.id }, replace: true });
  const count = prepared.plan.cards.length;
  const last = lastResult.data?.data;
  const lastId = last && typeof last === "object" && !Array.isArray(last) ? last.suggestedChapter : null;
  const lastName = typeof lastId === "string" ? prepared.subject.chapters.find((c) => c.id === lastId)?.name : null;

  if (!running && !outcome) return (
    <PageMain id="main" className="mx-auto flex min-h-dvh max-w-[520px] flex-col gap-5 px-4 py-6" data-testid="check-intro">
      <IconButton icon="CaretLeft" label={t("ui:common.back")} onPress={back} />
      {pet && <PetAvatar species={pet.species as "cat" | "dog"} size={72} alt={pet.name} />}
      <Text variant="title" heading as="h1">{t(prepared.kind === "placement" ? "learn:HOME-08.title" : "learn:LRN-06.test_out")}</Text>
      <Text>{prepared.kind === "placement" ? t("learn:HOME-08.body.1", { count }) : t("learn:LRN-06.test_out_meta.1", { n: count })}</Text>
      <Text tone="muted">{t(prepared.kind === "placement" ? "learn:HOME-08.reassurance" : "learn:LRN-06.test_out_line")}</Text>
      {prepared.kind === "placement" && placementSubjects.length > 1 && <ChoiceChips label={t("learn:HOME-08.subject_label")} options={placementSubjects.map((subject) => ({ value: subject.id, label: subject.name }))} value={[prepared.subject.id]} onChange={(values) => { if (values[0] && values[0] !== prepared.subject.id) void navigate({ to: "/check/$kind/$scopeId", params: { kind: "placement", scopeId: values[0] }, replace: true }); }} testID="placement-subjects" />}
      {lastName && <Text variant="caption" tone="muted">{t("learn:HOME-08.last_result", { chapter_title: lastName })}</Text>}
      <div className="mt-auto flex flex-col gap-2">
        <Button label={t(prepared.kind === "placement" ? "learn:HOME-08.start" : "learn:LRN-06.buttons.1")} onPress={() => setRunning(true)} testID="check-start" />
        <Button variant="ghost" label={t("learn:HOME-08.not_now")} onPress={back} />
      </div>
    </PageMain>
  );

  if (outcome) {
    const result = outcome.result;
    const passed = new Set(result.kind === "placement" ? result.premarkTopics : result.passed);
    const hasPassed = passed.size > 0 && !undone;
    const recommendation = result.kind === "placement" ? suggestedChapter(prepared, result) : null;
    const rows = result.kind === "placement" ? prepared.chapters.map((c) => ({ id: c.id, name: c.name, passed: passed.has(c.topics[0]?.id ?? ""), checked: true })) : prepared.chapters[0]!.topics.filter((topic) => !prepared.topicId || topic.id === prepared.topicId).map((topic) => ({ id: topic.id, name: topic.name, passed: passed.has(topic.id), checked: prepared.plan.cards.some((c) => c.topicId === topic.id) }));
    const next = result.kind === "test_out" ? prepared.chapters[0]!.topics.find((topic) => (!prepared.topicId || topic.id === prepared.topicId) && !passed.has(topic.id) && prepared.plan.cards.some((card) => card.topicId === topic.id) && statuses?.get(topic.id)?.status !== "learned") : undefined;
    const placementDone = async (action: "use" | "keep" | "begin") => {
      if (busy) return;
      setBusy(true);
      setError(false);
      try {
      const chapter = action === "use" ? recommendation : action === "begin" ? prepared.subject.chapters[0] : null;
      if (chapter) await s.storage.session_state.put({ key: PLACEMENT_PLAN_KEY, data: chapter.id, updated_at: new Date().toISOString() });
      await queryClient.invalidateQueries({ queryKey: qk.placementPlan });
      try { s.analytics.track("find_level_result_action", action === "keep" ? { keep: "keep" } : { use: action }); } catch { /* The plan is already saved. */ }
      goHome();
      } catch { setError(true); setBusy(false); }
    };
    return (
      <PageMain id="main" className="mx-auto flex min-h-dvh max-w-[520px] flex-col gap-4 px-4 py-6" data-testid="check-result">
        {pet && <PetAvatar species={pet.species as "cat" | "dog"} size={96} alt={pet.name} />}
        <Text variant="title" heading as="h1">{result.kind === "placement" && recommendation ? t("learn:LES-13.placement_title", { chapter_title: recommendation.name }) : hasPassed ? t("learn:LES-13.test_out_title", { n: passed.size }) : t("learn:LES-13.test_out_title_none")}</Text>
        <Text tone="muted">{t(result.kind === "placement" ? (hasPassed ? "learn:LES-13.placement_line" : "learn:LES-13.placement_line_none") : (hasPassed ? "learn:LES-13.test_out_line" : "learn:LES-13.test_out_line_none"))}</Text>
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {rows.map((row) => <li key={row.id} className="flex min-h-12 items-center justify-between gap-3"><Text variant="label">{row.name}</Text><Chip icon={row.passed && !undone ? "Check" : row.checked ? "BookOpen" : "Minus"} tone={row.passed && !undone ? "success" : "sunken"} label={t(row.passed && !undone ? (result.kind === "placement" ? "learn:LES-13.chips.1" : "learn:LES-13.chips.3") : row.checked ? "learn:LES-13.chips.2" : "learn:LES-13.chips.4")} /></li>)}
        </ul>
        <div className="flex flex-wrap items-center gap-3"><Chip icon="Star" tone="primary" label={t("learn:LES-02.xp", { xp: outcome.xp })} /><Text variant="caption" tone="muted">{t("learn:LES-13.score", { correct: outcome.correct, total: outcome.total })}</Text></div>
        {error && <div role="alert"><Text tone="error">{t("learn:WEB-01.load_error")}</Text></div>}
        {result.kind === "placement" ? <Text variant="caption" tone="muted">{t("learn:LES-13.placement_note")}</Text> : outcome.marks.length > 0 && !undone ? <Button variant="ghost" label={t("learn:LES-13.undo")} onPress={() => setUndo(true)} testID="check-undo" /> : null}
        <div className="mt-auto flex flex-col gap-2">
          {result.kind === "placement" ? <>
            {hasPassed && recommendation && <Button label={t("learn:LES-13.placement_buttons.1")} disabled={busy} onPress={() => void placementDone("use")} testID="check-use" />}
            <Button variant={hasPassed ? "secondary" : "primary"} disabled={busy} label={t(hasPassed ? "learn:LES-13.placement_buttons.2" : "learn:LES-13.placement_button_none")} onPress={() => void placementDone(hasPassed ? "keep" : "begin")} testID="check-keep" />
          </> : <>
            <Button label={t("learn:LES-13.test_out_buttons.1")} onPress={goChapter} testID="check-continue" />
            {next && <Button variant="secondary" label={t("learn:LES-13.test_out_buttons.2", { topic_title: next.name })} onPress={() => void navigate({ to: "/lesson/$topicId", params: { topicId: next.id }, search: { mode: "deep_dive" }, replace: true })} />}
          </>}
        </div>
        <Dialog open={undo} onOpenChange={(open) => { if (!busy) { setUndo(open); setError(false); } }} title={t("learn:LES-13.undo_title")} description={t("learn:LES-13.undo_body")} confirm={{ label: t("learn:LES-13.undo"), onPress: () => {
          if (busy) return;
          setBusy(true); setError(false);
          void undoCheck(s, outcome).then(() => {
            setUndone(true); setUndo(false);
            void Promise.all(LOCAL_KEYS.map((key) => queryClient.invalidateQueries({ queryKey: key })));
          }).catch(() => setError(true)).finally(() => setBusy(false));
        } }} cancel={{ label: t("learn:LES-13.undo_keep"), onPress: () => { if (!busy) { setUndo(false); setError(false); } } }} testID="check-undo-dialog">
          {error && <div role="alert"><Text tone="error">{t("learn:WEB-01.load_error")}</Text></div>}
        </Dialog>
      </PageMain>
    );
  }

  const finish = async (state: LessonState) => {
    if (finishing.current || didSave.current) return;
    finishing.current = true;
    completed.current = state;
    setError(false);
    try {
      await queue.drain();
      const saved = await saveCheck(s, prepared, state);
      didSave.current = true;
      setOutcome(saved);
      void Promise.all([...LOCAL_KEYS.map((key) => queryClient.invalidateQueries({ queryKey: key })), queryClient.invalidateQueries({ queryKey: ["local", "placement-offer"] })]);
    } catch { setError(true); }
    finally { finishing.current = false; }
  };
  const leave = async () => {
    session.current?.dispatch({ type: "exit" });
    try { await queue.drain(); setExit(false); back(); } catch { setExit(false); setError(true); }
  };
  return (
    <PageMain id="main" className="mx-auto min-h-dvh max-w-[720px] bg-bg" data-testid="check-player">
      <div className="px-4 pt-3"><Chip icon="Rocket" tone="primary" label={t(prepared.kind === "placement" ? "learn:LES-12.placement_chip.1" : "learn:LRN-06.test_out")} /></div>
      {error && !completed.current && <div role="alert"><Text tone="error">{t("learn:WEB-01.load_error")}</Text></div>}
      {error && completed.current ? <LoadError onRetry={() => void finish(completed.current!)} /> : <LessonPlayer plan={prepared.plan} bundle={prepared.bundle} config={config} tz={timeZone()} t={t} contentBaseUrl={contentUrl(prepared.baseUrl, "")} subject={prepared.subject.family} online={online} sessionRef={session} onEvent={queue.push} onComplete={(state) => void finish(state)} onPreviewEnd={() => undefined} onRequestExit={() => setExit(true)} />}
      <Dialog open={exit} onOpenChange={setExit} title={t("learn:LES-05.check_title")} description={t("learn:LES-05.check_line")} confirm={{ label: t("learn:LES-05.check_buttons.1"), onPress: () => setExit(false) }} cancel={{ label: t("learn:LES-05.check_buttons.2"), onPress: () => void leave() }} />
    </PageMain>
  );
}
