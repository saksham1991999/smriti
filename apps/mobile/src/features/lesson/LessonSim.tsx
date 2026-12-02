import type { MessageKey } from '@smriti/i18n';
import type { SimSlot } from '@smriti/lesson-core';
import { Media, RichText, type SimCardData } from '@smriti/lesson-player-native';
import type { HostEvent, HostSession, ParamValues } from '@smriti/sim-bridge';
import { Banner, Button, Icon, Spinner, Text, useTheme, useUI } from '@smriti/ui-native';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, StyleSheet, View, useWindowDimensions } from 'react-native';

import { LABS, labAspect, type LabEntry } from '../../content/labs';
import { allowRotation } from '../../platform/orientation';
import type { SmritiApp } from '../../services/app';
import { useApp, useT, useUiState } from '../../services/context';
import { sameSim, simCache, type SimLocation } from '../../services/labs';
import { SimView } from '../../ui/SimView';

type Phase = 'preparing' | 'loading' | 'running' | 'failed';
type Result = { taskId: string; correct: boolean; value: number; unit: string; name: string };

/**
 * The player's `renderSim` (LES-01.7 on lesson-core's SimSlot). Null shows the card's static
 * fallback: the card names no sim on this device, or the sim is not cached and the phone is
 * offline (the player then offers [Skip task]). A cached sim runs offline.
 */
export function renderLessonSim(app: SmritiApp, card: SimCardData, slot: SimSlot): ReactNode | null {
  const lab = LABS.find((l) => sameSim(card.sim, l.id));
  if (!lab) return null;
  const cache = simCache(app);
  const local = cache.local(lab);
  if (local ? !local.cached && !slot.online : !slot.online || !cache.configured()) return null;
  return <LessonSim lab={lab} card={card} slot={slot} />;
}

function LessonSim({ lab, card, slot }: { lab: LabEntry; card: SimCardData; slot: SimSlot }) {
  const app = useApp();
  const t = useT();
  const theme = useTheme();
  const ui = useUI();
  const locale = useUiState((s) => s.locale);
  const window = useWindowDimensions();
  const [phase, setPhase] = useState<Phase>('preparing');
  const [location, setLocation] = useState<SimLocation | null>(null);
  const [mount, setMount] = useState(0);
  const [right, setRight] = useState<string[]>([]);
  const [last, setLast] = useState<Result | null>(null);
  const [rotateHint, setRotateHint] = useState(lab.preferredOrientation === 'landscape');
  const session = useRef<HostSession | null>(null);
  const active = card.tasks.find((x) => !right.includes(x.id)) ?? null;

  // Find the cached sim or download it (online only; renderLessonSim checked that).
  useEffect(() => {
    if (phase !== 'preparing') return;
    let alive = true;
    void simCache(app)
      .prepare(lab, slot.online)
      .then((r) => {
        if (!alive) return;
        if (typeof r === 'string') {
          setPhase('failed');
          app.track('sim_load_failed', { sim_id: lab.id, reason: r === 'offline' ? 'offline' : r === 'download' ? 'download' : 'unsupported' });
          return;
        }
        setLocation(r);
        setPhase('loading');
      });
    return () => {
      alive = false;
    };
  }, [app, lab, phase, slot.online]);

  // A sim that wants landscape may rotate while its card is on screen; portrait comes back after.
  useEffect(() => {
    if (lab.preferredOrientation !== 'landscape') return;
    allowRotation(true);
    return () => allowRotation(false);
  }, [lab.preferredOrientation]);

  // The sim pauses while the app is in the background.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      const live = session.current;
      if (!live) return;
      if (s !== 'active' && live.status === 'running') live.pause();
      if (s === 'active' && live.status === 'paused') live.resume();
    });
    return () => sub.remove();
  }, []);

  const result = useCallback(
    (taskId: string, correct: boolean, m: Omit<Result, 'taskId' | 'correct'>) => {
      setLast({ taskId, correct, ...m });
      if (correct) setRight((xs) => (xs.includes(taskId) ? xs : [...xs, taskId]));
      app.track('sim_task_result', { card_id: card.id, sim_id: lab.id, task_id: taskId, result: correct ? 'correct' : 'wrong' });
    },
    [app, card.id, lab.id],
  );

  const onEvent = useCallback(
    (e: HostEvent) => {
      switch (e.kind) {
        case 'ready':
          setPhase('running');
          return;
        case 'timeout':
        case 'crashed':
          setPhase('failed');
          app.track('sim_load_failed', { sim_id: lab.id, reason: e.kind === 'timeout' ? 'timeout' : 'crash' });
          return;
        case 'message': {
          if (e.message.type !== 'measurement') return;
          const m = e.message.payload;
          // The task the reading is for: named by the sim, or by its quantity, or the open one.
          const task = card.tasks.find((x) => x.id === m.taskId) ?? card.tasks.find((x) => x.measurement === m.name && !right.includes(x.id)) ?? active;
          if (!task) return;
          const r = slot.onMeasurement(task.id, { value: m.value, unit: m.unit || null });
          if (r) result(task.id, r.correct, { value: m.value, unit: m.unit, name: m.name });
          return;
        }
        case 'task':
          // A sim that checks its own tasks; the slot ignores ids the card does not have.
          if (e.progress.status === 'correct' || e.progress.status === 'wrong') slot.onTaskResult(e.progress.taskId, e.progress.status === 'correct');
          return;
        default:
          return;
      }
    },
    [active, app, card.tasks, lab.id, result, right, slot],
  );

  const dark = ui.mode === 'dark';
  useEffect(() => {
    session.current?.setParams({ locale, theme: dark ? 'dark' : 'light', reducedMotion: ui.reducedMotion });
  }, [locale, dark, ui.reducedMotion]);

  const params = Object.fromEntries(Object.entries(slot.params).filter(([, v]) => ['number', 'string', 'boolean'].includes(typeof v))) as ParamValues;
  const label = card.title ?? lab.title[locale];
  const portrait = window.height > window.width;

  return (
    <View style={styles.stack} testID="lesson-sim">
      {rotateHint && portrait ? (
        <Banner tone="info" text={t('memory_labs:LAB-04.rotate')} action={{ label: t('memory_labs:LAB-04.not_now'), onPress: () => setRotateHint(false) }} testID="lesson-sim-rotate" />
      ) : null}
      <View style={[styles.viewport, { aspectRatio: labAspect(lab), backgroundColor: theme.colors.surfaceSunken, borderRadius: theme.radius.card }]} testID="lesson-sim-viewport">
        {location && phase !== 'failed' ? (
          <SimView
            key={`${location.indexUrl}#${mount}`}
            lab={lab}
            location={location}
            init={{ locale, theme: dark ? 'dark' : 'light', reducedMotion: ui.reducedMotion, lowPower: app.isLittleLearner(), params, tasks: lab.taskSpecs }}
            readyTimeoutMs={app.flags.get('sim.ready_timeout_ms')}
            maxStateHz={app.flags.get('sim.max_state_hz')}
            maxErrors={app.flags.get('sim.max_errors')}
            label={label}
            onHost={(s) => (session.current = s)}
            onEvent={onEvent}
            testID="lesson-sim-view"
          />
        ) : null}
        {phase === 'preparing' || phase === 'loading' ? (
          <View style={[StyleSheet.absoluteFill, styles.center]} testID="lesson-sim-loading">
            <Spinner label={t('memory_labs:LAB-04.setting_up')} />
          </View>
        ) : null}
        {phase === 'failed' ? (
          <View style={[StyleSheet.absoluteFill, styles.center, styles.pad]} testID="lesson-sim-failed">
            <Text variant="label" align="center">
              {t('memory_labs:LAB-05.reason_failed')}
            </Text>
            <Button
              variant="secondary"
              label={t('memory_labs:LAB-05.try_again')}
              onPress={() => {
                setMount((n) => n + 1);
                setPhase(location ? 'loading' : 'preparing');
              }}
              testID="lesson-sim-retry"
            />
          </View>
        ) : null}
      </View>
      {phase === 'failed' ? (
        <View style={styles.stack}>
          <Media mediaRef={card.fallback.media ?? null} />
          <RichText text={card.fallback.body} />
        </View>
      ) : null}
      {active && phase === 'running' ? (
        <Button variant="secondary" icon="Plus" label={t('memory_labs:LAB-04.record')} onPress={() => session.current?.record(active.id)} testID="lesson-sim-record" />
      ) : null}
      <View accessibilityLiveRegion="polite" testID="lesson-sim-result">
        {last ? (
          <View style={[styles.result, { backgroundColor: last.correct ? theme.colors.successTint : theme.colors.errorTint, borderRadius: theme.radius.md }]}>
            <Icon name={last.correct ? 'CheckCircle' : 'XCircle'} weight="fill" color={last.correct ? 'successText' : 'errorText'} />
            <View style={styles.grow}>
              <Text variant="label" tone={last.correct ? 'success' : 'error'}>
                {last.correct ? t('memory_labs:LAB-04.right') : t('learn:LES-01.7.close' as MessageKey)}
              </Text>
              <Text variant="caption" tone="muted" numeric>
                {t('memory_labs:LAB-04.reading_chip', { quantity: last.name, value: last.value, unit: last.unit })}
              </Text>
            </View>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  viewport: { width: '100%', overflow: 'hidden' },
  center: { alignItems: 'center', justifyContent: 'center', gap: 12 },
  pad: { padding: 16 },
  result: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, padding: 12 },
  grow: { flex: 1 },
});
