import { firstOpenItem, planDone, showCountdown, type PlanItem } from '@smriti/app-core';
import { useAppStore } from '@smriti/app-core/react';
import { Button, EmptyState, PetLine, Text, useTheme } from '@smriti/ui-native';
import { Redirect, router, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, View } from 'react-native';

import { ChangePlanSheet } from '../src/features/plan/ChangePlanSheet';
import { itemHref, itemMeta, itemTitle, needsInternet, subjectOfItem } from '../src/features/plan/model';
import { GoalRing, PlanIcon, PlanItemRow } from '../src/features/plan/ui';
import { usePlan } from '../src/features/plan/usePlan';
import { preparePlacement, placementResultKey } from '../src/services/checks';
import { useApp, useT, useUiState } from '../src/services/context';
import { BackHeader, Screen } from '../src/ui/Screen';

/**
 * HOME-02, today's plan (docs/ux/learn.md; contract docs/contracts/plan.md). The plan comes from
 * the plan store (cache, server, else the device plan); Home's hero follows the same plan.
 * Little learners never see it (HOME-06 has no plan screen).
 */
export default function PlanScreen() {
  const app = useApp();
  if (app.isLittleLearner() || app.ageBand() === 'u10') return <Redirect href={'/learn' as Href} />;
  return <TodayPlan />;
}

function TodayPlan() {
  const app = useApp();
  const t = useT();
  const theme = useTheme();
  const c = theme.colors;
  const locale = useUiState((s) => s.locale);
  const level = useUiState((s) => s.onboarding.level);
  const pet = useAppStore((s) => s.pet);
  const { plan, doneIds } = usePlan();
  const [online, setOnline] = useState(app.deps.network.isOnline());
  const [changing, setChanging] = useState(false);
  const [findLevel, setFindLevel] = useState<string | null>(null);
  const firstRef = useRef<View>(null);
  const focused = useRef(false);
  // Done ids seen on the last render: a check that appears after that pops (`pop` spring).
  const seen = useRef<ReadonlySet<string> | null>(null);

  useEffect(() => app.deps.network.subscribe(setOnline), [app]);
  useEffect(() => {
    app.track('plan_viewed', {});
  }, [app]);
  useEffect(() => {
    if (plan) seen.current = doneIds;
  }, [plan, doneIds]);

  // Footer link for "Know the basics" and "Revising" students who have not found their level.
  const topicId = plan?.items.find((i) => i.ref.topicId)?.ref.topicId;
  const subjectId = (topicId ? app.deps.content.subjectOf(locale, topicId, app.examProfileId())?.id : null) ?? app.deps.content.subjects(locale, app.examProfileId())[0]?.id ?? null;
  useEffect(() => {
    let alive = true;
    if (!subjectId || (level !== 'basics' && level !== 'revising') || !preparePlacement(app, subjectId)) {
      setFindLevel(null);
      return;
    }
    void app.deps.stores.storage.session_state.get(placementResultKey(subjectId)).then((done) => alive && setFindLevel(done ? null : subjectId));
    return () => {
      alive = false;
    };
  }, [app, level, subjectId]);

  const first = plan ? firstOpenItem(plan, doneIds) : null;
  // Focus starts on the first unfinished item (once).
  useEffect(() => {
    if (focused.current || !first || !firstRef.current) return;
    focused.current = true;
    // react-native-web has no sendAccessibilityEvent; the web tab order already starts at the top.
    if (Platform.OS !== 'web') AccessibilityInfo.sendAccessibilityEvent(firstRef.current, 'focus');
  }, [first]);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/learn' as Href));
  const start = (item: PlanItem, position: number) => {
    app.track('plan_item_started', { item_kind: item.kind, position });
    router.push(itemHref(item) as Href);
  };

  const all = plan?.items ?? [];
  const goal = plan?.goalMinutes ?? 0;
  // ponytail: minutes of finished plan items stand in for "minutes studied today" until the device keeps a real count.
  const doneMinutes = Math.min(goal, all.filter((i) => doneIds.has(i.id)).reduce((n, i) => n + i.minutes, 0));
  const goalText = t('learn:HOME-01.daily_goal', { done: doneMinutes, goal });
  const finished = plan ? planDone(plan, doneIds) : false;

  return (
    <Screen testID="HOME-02">
      <BackHeader
        title={t('learn:HOME-02.title')}
        backLabel={t('ui:common.back')}
        onBack={back}
        trailing={plan ? <Button variant="ghost" size="sm" label={t('learn:HOME-02.change')} onPress={() => setChanging(true)} testID="plan-change" /> : null}
      />

      {plan ? (
        <View style={[styles.card, { backgroundColor: c.primaryTint, borderRadius: theme.radius.card }]} testID="plan-goal-card">
          {showCountdown(plan) && plan.exam ? (
            <View style={styles.cardRow} testID="plan-countdown">
              <PlanIcon name="CalendarBlank" size={32} color={c.primary} />
              <Text variant="heading" style={styles.grow}>
                {t('learn:HOME-02.countdown', { exam_name: plan.exam.examName[locale], days: plan.exam.daysLeft ?? 0 })}
              </Text>
            </View>
          ) : null}
          <View style={styles.cardRow}>
            <GoalRing value={goal > 0 ? doneMinutes / goal : 0} size={56} stroke={10} label={goalText} valueText={goalText} testID="plan-goal-ring" />
            <Text variant="label" numeric style={styles.grow} importantForAccessibility="no">
              {goalText}
            </Text>
          </View>
        </View>
      ) : null}

      {plan && finished ? (
        <EmptyState
          {...(pet ? { pet: { species: pet.species, mood: 'excited' as const } } : {})}
          text={t('learn:HOME-02.done_state.1')}
          action={{ label: t('learn:HOME-02.done_state.2'), onPress: () => router.replace('/learn' as Href) }}
          testID="plan-done"
        />
      ) : plan && pet ? (
        <PetLine pet={{ species: pet.species, mood: 'happy' }} petName={pet.name} text={t('learn:HOME-02.pet_line')} />
      ) : null}

      <View style={styles.list}>
        {all.map((item, i) => {
          const done = doneIds.has(item.id);
          const offline = !done && !online && needsInternet(app, item);
          const isFirst = item === first;
          return (
            <PlanItemRow
              key={item.id}
              ref={isFirst ? firstRef : undefined}
              item={item}
              title={itemTitle(app, item)}
              meta={itemMeta(app, item)}
              family={subjectOfItem(app, item).family}
              state={done ? 'done' : offline ? 'offline' : isFirst ? 'first' : 'open'}
              labels={{ start: t('learn:HOME-02.start'), done: t('learn:HOME-02.done'), offline: t('learn:LRN-15.offline') }}
              popCheck={done && seen.current !== null && !seen.current.has(item.id)}
              onStart={() => start(item, i + 1)}
            />
          );
        })}
      </View>

      {plan?.source === 'local' || findLevel ? (
        <View style={styles.footer}>
          {plan?.source === 'local' ? (
            <Text variant="caption" tone="muted" align="center" testID="plan-local">
              {t('learn:HOME-02.local_plan')}
            </Text>
          ) : null}
          {findLevel ? (
            <Pressable accessibilityRole="link" onPress={() => router.push({ pathname: '/placement/[subjectId]', params: { subjectId: findLevel } })} style={styles.link} testID="plan-find-level">
              <Text variant="label" tone="primary">
                {t('learn:HOME-02.find_my_level_link')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {plan ? <ChangePlanSheet open={changing} onOpenChange={setChanging} plan={plan} doneIds={doneIds} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { padding: 16, gap: 12 },
  cardRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1 },
  list: { gap: 8 },
  footer: { alignItems: 'center', gap: 8, paddingTop: 4 },
  link: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 12 },
});
