import { PlanChangeError, alternativeToItem, fittingIds, type Plan, type PlanItem } from '@smriti/app-core';
import type { MessageKey, MessageValues } from '@smriti/i18n';
import { Button, Icon, PressableScale, Sheet, Text, useTheme, useUI } from '@smriti/ui-native';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { LinearTransition, useAnimatedStyle, withTiming } from 'react-native-reanimated';

import { useApp, useT } from '../../services/context';
import { useHaptics } from '../../ui/hooks';
import { itemMeta, itemTitle } from './model';
import { PlanIcon } from './ui';

/** HOME-03 keys typed by hand. The shared catalogue has them now, so this type and its cast can go. */
type PendingKey = 'HOME-03.later' | 'HOME-03.minutes_a11y' | 'HOME-03.swap_options_a11y';

/**
 * HOME-03, change today's plan (sheet, 60%): the time I have today and swaps. [Update plan] sends
 * the time change first, then each swap (contract "POST /v1/plan/today/changes"); offline, the
 * store changes the device plan and queues them.
 */
export function ChangePlanSheet({ open, onOpenChange, plan, doneIds }: { open: boolean; onOpenChange: (open: boolean) => void; plan: Plan; doneIds: ReadonlySet<string> }) {
  const app = useApp();
  const t = useT();
  const tp = (key: PendingKey, values?: MessageValues) => app.t(`learn:${key}` as MessageKey, values);
  const haptics = useHaptics();
  const options = plan.timeOptions ?? app.flags.get('plan.time_options');
  const current = plan.minutes ?? plan.goalMinutes;
  // Contract: preselect the plan's minutes only when it is one of the options.
  const initial = options.includes(current) ? current : null;
  const [minutes, setMinutes] = useState<number | null>(initial);
  const [swaps, setSwaps] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setMinutes(initial);
    setSwaps({});
    setExpanded(null);
  }, [open, initial]);

  const fits = useMemo(() => (minutes === null ? null : fittingIds(plan, minutes, doneIds)), [plan, minutes, doneIds]);
  const max = app.flags.get('plan.swap_alternatives_max');

  const pick = (n: number) => {
    if (n === minutes) return;
    haptics.tap();
    setMinutes(n);
  };

  const update = async () => {
    setBusy(true);
    const store = app.planStore.getState();
    try {
      if (minutes !== null && minutes !== current) await store.changeTime(minutes);
      for (const [itemId, alternativeId] of Object.entries(swaps)) {
        try {
          await app.planStore.getState().swap(itemId, alternativeId);
        } catch (e) {
          // The time change rebuilt the plan without this item: nothing to swap.
          if (!(e instanceof PlanChangeError)) throw e;
        }
      }
    } finally {
      setBusy(false);
      onOpenChange(false);
    }
  };

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={t('learn:HOME-03.title')}
      height="60"
      testID="HOME-03"
      footer={<Button label={t('learn:HOME-03.update')} loading={busy} onPress={() => void update()} fullWidth testID="plan-update" />}
    >
      <View style={styles.gap}>
        <MinutesControl label={t('learn:HOME-03.time_label')} options={options} value={minutes} onChange={pick} visible={(n) => t('learn:HOME-03.minutes', { n })} spoken={(n) => tp('HOME-03.minutes_a11y', { n })} />
        <Text variant="caption" tone="muted">
          {t('learn:HOME-03.note')}
        </Text>
        <View style={styles.list}>
          {plan.items.map((item) => {
            const done = doneIds.has(item.id);
            const alts = done ? [] : (item.alternatives ?? []).slice(0, max);
            return (
              <SheetItem
                key={item.id}
                item={item}
                later={fits !== null && !fits.has(item.id)}
                laterLabel={tp('HOME-03.later')}
                swapLabel={t('learn:HOME-03.swap')}
                optionsLabel={tp('HOME-03.swap_options_a11y', { n: alts.length + 1 })}
                choices={alts.length ? [item, ...alts.map(alternativeToItem)] : []}
                choiceIds={alts.length ? [item.id, ...alts.map((a) => a.alternativeId)] : []}
                chosen={swaps[item.id] ?? item.id}
                expanded={expanded === item.id}
                onToggle={() => setExpanded((e) => (e === item.id ? null : item.id))}
                onChoose={(id) =>
                  setSwaps((s) => {
                    const { [item.id]: _, ...rest } = s;
                    return id === item.id ? rest : { ...rest, [item.id]: id };
                  })
                }
              />
            );
          })}
        </View>
      </View>
    </Sheet>
  );
}

/** "Time I have today": a segmented radio group on a `surfaceSunken` track, "minutes" in each label. */
function MinutesControl({ label, options, value, onChange, visible, spoken }: { label: string; options: number[]; value: number | null; onChange: (n: number) => void; visible: (n: number) => string; spoken: (n: number) => string }) {
  const theme = useTheme();
  const c = theme.colors;
  return (
    <View style={styles.gapSm}>
      <Text variant="label" tone="muted">
        {label}
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[styles.track, { backgroundColor: c.surfaceSunken, borderRadius: theme.radius.md }]}>
        {options.map((n) => {
          const on = n === value;
          return (
            <PressableScale
              key={n}
              accessibilityRole="radio"
              accessibilityLabel={spoken(n)}
              accessibilityState={{ checked: on, selected: on }}
              onPress={() => onChange(n)}
              testID={`plan-time-${n}`}
              style={[styles.segment, { borderRadius: theme.radius.sm, backgroundColor: on ? c.surfaceRaised : 'transparent', borderWidth: on ? 2 : 0, borderColor: c.primary }]}
            >
              <Text variant="label" tone={on ? 'primary' : 'muted'} numeric>
                {visible(n)}
              </Text>
            </PressableScale>
          );
        })}
      </View>
    </View>
  );
}

function SheetItem({
  item,
  later,
  laterLabel,
  swapLabel,
  optionsLabel,
  choices,
  choiceIds,
  chosen,
  expanded,
  onToggle,
  onChoose,
}: {
  item: PlanItem;
  later: boolean;
  laterLabel: string;
  swapLabel: string;
  optionsLabel: string;
  choices: PlanItem[];
  choiceIds: string[];
  chosen: string;
  expanded: boolean;
  onToggle: () => void;
  onChoose: (id: string) => void;
}) {
  const app = useApp();
  const theme = useTheme();
  const { reducedMotion } = useUI();
  const c = theme.colors;
  const shown = choices[choiceIds.indexOf(chosen)] ?? item;
  const title = itemTitle(app, shown);
  const fade = useAnimatedStyle(() => ({ opacity: reducedMotion ? (later ? 0.4 : 1) : withTiming(later ? 0.4 : 1, { duration: theme.motion.duration.base }) }), [later, reducedMotion]);
  const spring = theme.motion.spring.gentle;
  return (
    <Animated.View layout={reducedMotion ? undefined : LinearTransition.springify().damping(spring.damping).stiffness(spring.stiffness)} style={[styles.item, { backgroundColor: c.surface, borderRadius: theme.radius.md }]} testID={`plan-sheet-item-${item.id}`}>
      <View style={styles.itemRow}>
        <View style={styles.grow}>
          <Animated.View style={fade}>
            <Text variant="label">{title}</Text>
            <Text variant="caption" tone="muted">
              {itemMeta(app, shown)}
            </Text>
          </Animated.View>
          {later ? (
            <Text variant="caption" tone="ink" testID={`plan-later-${item.id}`}>
              {laterLabel}
            </Text>
          ) : null}
        </View>
        {choices.length ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={`${swapLabel}, ${itemTitle(app, item)}`}
            accessibilityState={{ expanded }}
            onPress={onToggle}
            testID={`plan-swap-${item.id}`}
            style={[styles.swap, { borderRadius: theme.radius.sm }]}
          >
            <PlanIcon name="ArrowsLeftRight" size={20} color={c.primaryText} />
            <Text variant="label" tone="primary">
              {swapLabel}
            </Text>
          </PressableScale>
        ) : null}
      </View>
      {expanded ? (
        <View accessibilityRole="radiogroup" accessibilityLabel={optionsLabel} style={styles.choices}>
          {choices.map((choice, i) => {
            const id = choiceIds[i]!;
            const on = id === chosen;
            return (
              <Pressable
                key={id}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${itemTitle(app, choice)}, ${itemMeta(app, choice)}`}
                onPress={() => onChoose(id)}
                testID={`plan-choice-${id}`}
                style={({ pressed }) => [styles.choice, { borderRadius: theme.radius.sm, backgroundColor: pressed ? c.surfaceSunken : 'transparent' }]}
              >
                <Icon name={on ? 'CheckCircle' : 'Circle'} weight={on ? 'fill' : 'bold'} size={24} color={on ? 'primary' : 'inkMuted'} />
                <View style={styles.grow}>
                  <Text variant="label">{itemTitle(app, choice)}</Text>
                  <Text variant="caption" tone="muted">
                    {itemMeta(app, choice)}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 16, paddingBottom: 8 },
  gapSm: { gap: 8 },
  list: { gap: 8 },
  track: { flexDirection: 'row', padding: 4, gap: 4 },
  segment: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  item: { paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1, gap: 2 },
  swap: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8 },
  choices: { gap: 4 },
  choice: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 8, paddingVertical: 6 },
});
