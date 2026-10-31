import { useAppStore } from '@smriti/app-core/react';
import { type LessonSession, type LessonState } from '@smriti/lesson-core';
import { LessonPlayer } from '@smriti/lesson-player-native';
import { Button, Chip, ChoiceChips, Dialog, EmptyState, IconButton, PetAvatar, Text, useTheme } from '@smriti/ui-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { checkMinutes, placementResultKey, preparePlacement, savePlacement, suggestedPlacementChapter, type PlacementOutcome } from '../../src/services/checks';
import { useApp, useT, useUiState } from '../../src/services/context';
import { eventSink } from '../../src/services/lessons';
import { PLACEMENT_PLAN_KEY } from '../../src/services/progress';
import { useHaptics } from '../../src/ui/hooks';
import { Screen } from '../../src/ui/Screen';

/** HOME-08 and LES-12/13: a reversible placement check for one subject. */
export default function Placement() {
  const app = useApp();
  const t = useT();
  const haptics = useHaptics();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const locale = useUiState((s) => s.locale);
  const online = useUiState(() => app.deps.network.isOnline());
  const pet = useAppStore((s) => s.pet);
  const onboardingPet = useUiState((s) => s.onboarding.pet);
  const { subjectId } = useLocalSearchParams<{ subjectId: string }>();
  const [selected, setSelected] = useState(subjectId);
  const [running, setRunning] = useState(false);
  const [index, setIndex] = useState(0);
  const [exitAsk, setExitAsk] = useState(false);
  const [outcome, setOutcome] = useState<PlacementOutcome | null>(null);
  const [lastChapter, setLastChapter] = useState<string | null>(null);
  const [saveError, setSaveError] = useState(false);
  const finishing = useRef(false);
  const didSave = useRef(false);
  const completedState = useRef<LessonState | null>(null);
  const sessionRef = useRef<LessonSession | null>(null);
  const sink = useMemo(() => eventSink(app), [app]);
  const choices = useMemo(() => app.deps.content.subjects(locale, app.examProfileId()).map((s) => preparePlacement(app, s.id)).filter((s) => s !== null), [app, locale]);
  const prepared = choices.find((s) => s.subject.id === selected) ?? choices[0] ?? null;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/learn' as Href));
  const home = () => router.replace('/learn' as Href);

  useEffect(() => {
    let active = true;
    if (!prepared) return;
    setLastChapter(null);
    void app.deps.stores.storage.session_state.get(placementResultKey(prepared.subject.id)).then((row) => {
      const data = row?.data;
      const id = data && typeof data === 'object' && !Array.isArray(data) ? data.suggestedChapter : null;
      if (active && typeof id === 'string') setLastChapter(prepared.subject.chapters.find((c) => c.id === id)?.name ?? null);
    });
    return () => { active = false; };
  }, [app, prepared]);

  if (!prepared) return <Screen testID="HOME-08-empty" footer={<Button label={t('ui:common.back')} onPress={back} fullWidth />}><EmptyState illustration="ui-offline" text={t('learn:HOME-08.no_questions')} /></Screen>;

  const questions = prepared.plan.cards.length;
  const minutes = checkMinutes(prepared.plan.cards.filter((c) => c.question).map((c) => ({ question: c.question!, topicId: c.topicId, chapterId: c.chapterId ?? '' })));
  if (!running && !outcome) return (
    <Screen testID="HOME-08" footer={<><Button label={t('learn:HOME-08.start')} onPress={() => setRunning(true)} fullWidth testID="placement-start" /><Button variant="ghost" label={t('learn:HOME-08.not_now')} onPress={back} fullWidth /></>}>
      <IconButton icon="CaretLeft" label={t('ui:common.back')} onPress={back} />
      <PetAvatar species={pet?.species ?? onboardingPet?.species ?? 'cat'} mood="curious" size={72} />
      <Text variant="caption" tone="muted">{t('learn:HOME-08.pet_line')}</Text>
      <Text variant="title" heading>{t('learn:HOME-08.title')}</Text>
      <Text variant="body">{minutes ? t('learn:HOME-08.body', { count: questions, minutes }) : t('learn:HOME-08.body.1', { count: questions })}</Text>
      <Text variant="body">{t('learn:HOME-08.reassurance')}</Text>
      {choices.length > 1 ? <ChoiceChips label={t('learn:HOME-08.subject_label')} options={choices.map((s) => ({ value: s.subject.id, label: s.subject.name }))} value={[prepared.subject.id]} onChange={(v) => setSelected(v[0] ?? prepared.subject.id)} /> : null}
      {lastChapter ? <Text variant="caption" tone="muted">{t('learn:HOME-08.last_result', { chapter_title: lastChapter })}</Text> : null}
    </Screen>
  );

  if (outcome) {
    const recommendation = suggestedPlacementChapter(prepared, outcome.result);
    const passed = new Set(outcome.result.premarkTopics);
    const hasPassed = passed.size > 0;
    const done = async (action: 'use' | 'keep' | 'begin') => {
      const chapter = action === 'use' ? recommendation : action === 'begin' ? prepared.subject.chapters[0] : null;
      if (chapter) await app.deps.stores.storage.session_state.put({ key: PLACEMENT_PLAN_KEY, data: chapter.id, updated_at: new Date(app.now()).toISOString() });
      app.track('find_level_result_action', action === 'keep' ? { keep: 'keep' } : { use: action });
      home();
    };
    return (
      <Screen testID="LES-13-placement" footer={<>
        {hasPassed && recommendation ? <Button label={t('learn:LES-13.placement_buttons.1')} onPress={() => void done('use')} fullWidth testID="placement-use" /> : null}
        <Button variant={hasPassed ? 'secondary' : 'primary'} label={t(hasPassed ? 'learn:LES-13.placement_buttons.2' : 'learn:LES-13.placement_button_none')} onPress={() => void done(hasPassed ? 'keep' : 'begin')} fullWidth testID="placement-keep" />
      </>}>
        <PetAvatar species={pet?.species ?? onboardingPet?.species ?? 'cat'} mood={hasPassed ? 'proud' : 'curious'} size={96} />
        <Text variant="title" heading>{recommendation ? t('learn:LES-13.placement_title', { chapter_title: recommendation.name }) : t('learn:LES-13.test_out_title_none')}</Text>
        <Text variant="body">{t(hasPassed ? 'learn:LES-13.placement_line' : 'learn:LES-13.placement_line_none')}</Text>
        {prepared.chapters.map((chapter) => <View key={chapter.id} style={styles.row} testID={`placement-row-${chapter.id}`}>
          <Text variant="label" style={styles.grow}>{chapter.name}</Text>
          <Chip icon={passed.has(chapter.topics[0]?.id ?? '') ? 'Check' : 'BookOpen'} tone={passed.has(chapter.topics[0]?.id ?? '') ? 'success' : 'sunken'} label={t(passed.has(chapter.topics[0]?.id ?? '') ? 'learn:LES-13.chips.1' : 'learn:LES-13.chips.2')} />
        </View>)}
        <View style={styles.row}><Chip tone="primary" icon="Star" label={t('learn:LES-02.xp', { xp: outcome.xp })} /><Text variant="caption" tone="muted">{t('learn:LES-13.score', { correct: outcome.correct, total: outcome.total })}</Text></View>
        <Text variant="caption" tone="muted">{t('learn:LES-13.placement_note')}</Text>
      </Screen>
    );
  }

  const complete = async (state: LessonState) => {
    if (finishing.current || didSave.current) return;
    finishing.current = true;
    completedState.current = state;
    setSaveError(false);
    try {
      await sink.drain();
      const saved = await savePlacement(app, prepared, state);
      if (saved.result.premarkTopics.length) haptics.success();
      didSave.current = true;
      setOutcome(saved);
    } catch { setSaveError(true); }
    finally { finishing.current = false; }
  };
  const leave = async () => {
    setExitAsk(false);
    const session = sessionRef.current;
    if (session) { session.dispatch({ type: 'exit' }); for (const event of session.emitted) sink.push(event); }
    await sink.drain();
    back();
  };
  return (
    <View style={[styles.root, { backgroundColor: theme.colors.bg, paddingTop: insets.top, paddingBottom: insets.bottom }]} testID="LES-12-placement">
      <View style={styles.band}>
        <Chip icon="Rocket" tone="primary" label={t('learn:LES-12.placement_chip', { n: Math.min(index + 1, questions), count: questions })} />
        {index === 0 ? <Text variant="caption" tone="muted">{t('learn:LES-12.confidence_note_first_card')}</Text> : null}
      </View>
      {saveError ? <ScrollView contentContainerStyle={styles.band}><Text>{t('learn:WEB-01.load_error')}</Text><Button label={t('learn:WEB-01.retry')} onPress={() => { if (completedState.current) void complete(completedState.current); }} /></ScrollView> :
        <LessonPlayer plan={prepared.plan} bundle={prepared.bundle} config={prepared.config} tz={app.deps.timeZone()} t={t} subject={prepared.subject.colorFamily} online={online} resolveMedia={(url) => app.deps.content.asset(locale, url)} onEvent={sink.push} onProgress={(p) => setIndex(p.lastCardIndex)} onComplete={(s) => void complete(s)} onPreviewEnd={() => undefined} onRequestExit={() => setExitAsk(true)} haptics={{ tap: haptics.tap, success: haptics.success, error: haptics.warning }} clock={() => app.now()} newId={app.newId} sessionRef={sessionRef} />}
      <Dialog open={exitAsk} onOpenChange={(o) => { if (!o) setExitAsk(false); }} title={t('learn:LES-05.check_title')} description={t('learn:LES-05.check_line')} confirm={{ label: t('learn:LES-05.check_buttons.1'), onPress: () => setExitAsk(false) }} cancel={{ label: t('learn:LES-05.check_buttons.2'), onPress: () => void leave() }} />
    </View>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 }, band: { paddingHorizontal: 16, paddingTop: 8, gap: 6, alignItems: 'flex-start' }, row: { flexDirection: 'row', alignItems: 'center', gap: 12 }, grow: { flex: 1 } });
