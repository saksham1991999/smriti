import type { PlanItem } from '@smriti/app-core';
import type { IconName } from '@smriti/tokens/ui';
import { Chip, Icon, Text, useSubject, useTheme, useUI, useWeight } from '@smriti/ui-native';
import { forwardRef, useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import { ArrowsLeftRightIcon, CalendarBlankIcon, CalendarStarIcon } from './phosphor';

/** Phosphor icons HOME-02 and HOME-03 use: ui-native's set plus three it does not have yet. */
const EXTRA = { ArrowsLeftRight: ArrowsLeftRightIcon, CalendarBlank: CalendarBlankIcon, CalendarStar: CalendarStarIcon } as const;
export type PlanIconName = IconName | keyof typeof EXTRA;

/** A Phosphor icon in a resolved token colour (decorative: the row or button carries the label). */
export function PlanIcon({ name, size = 24, color, weight = 'bold' }: { name: PlanIconName; size?: 16 | 20 | 24 | 32; color: string; weight?: 'bold' | 'fill' }) {
  if (name in EXTRA) {
    const C = EXTRA[name as keyof typeof EXTRA];
    return <C size={size} weight={weight} color={color} />;
  }
  return <Icon name={name as IconName} size={size} weight={weight} tint={color} />;
}

const KIND_ICON: Record<PlanItem['kind'], PlanIconName> = {
  review: 'Cards',
  learn: 'BookOpen',
  revise: 'Lightning',
  drill: 'Target',
  mock: 'Timer',
  daily_challenge: 'CalendarStar',
};

/**
 * HOME-02's kind icon: subject text colour for learn and revise, primary for the rest. Bare, with no
 * tint circle behind it (owner-approved change from the UX spec's "tint circle"); the 48 px slot
 * keeps the rows aligned.
 */
export function KindIcon({ kind, family }: { kind: PlanItem['kind']; family: string }) {
  const theme = useTheme();
  const s = useSubject(family);
  const subject = kind === 'learn' || kind === 'revise';
  return (
    <View style={styles.kind}>
      <PlanIcon name={KIND_ICON[kind]} size={32} color={subject ? s.text : theme.colors.primary} />
    </View>
  );
}

/** The done check in a successTint circle. Pops in (`pop` spring) when it appears on a visible screen. */
export function DoneCheck({ pop, label }: { pop: boolean; label: string }) {
  const theme = useTheme();
  const { reducedMotion } = useUI();
  // Never starts hidden: at worst the check stays a little smaller than full size.
  const scale = useSharedValue(1);
  useEffect(() => {
    if (!pop || reducedMotion) return;
    scale.value = 0.6;
    scale.value = withSpring(1, theme.motion.spring.pop);
  }, [pop, reducedMotion, scale, theme]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <View style={styles.done}>
      <Animated.View style={[styles.check, { backgroundColor: theme.colors.successTint }, style]}>
        <Icon name="Check" size={20} weight="bold" color="successText" />
      </Animated.View>
      <Text variant="caption" tone="success">
        {label}
      </Text>
    </View>
  );
}

export interface PlanItemRowProps {
  item: PlanItem;
  title: string;
  meta: string;
  family: string;
  /** done, start (primary on the first open item), or offline for "Needs internet". */
  state: 'done' | 'first' | 'open' | 'offline';
  labels: { start: string; done: string; offline: string };
  popCheck: boolean;
  onStart: () => void;
}

/** One HOME-02 row: 72 tall on `surface`, one button for screen readers ("{title}, {meta}, {state}"). */
export const PlanItemRow = forwardRef<View, PlanItemRowProps>(function PlanItemRow({ item, title, meta, family, state, labels, popCheck, onStart }, ref) {
  const theme = useTheme();
  const c = theme.colors;
  const stateWord = state === 'done' ? labels.done : state === 'offline' ? labels.offline : labels.start;
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${meta}, ${stateWord}`}
      accessibilityState={{ disabled: state === 'offline' }}
      disabled={state === 'offline'}
      onPress={onStart}
      testID={`plan-item-${item.id}`}
      style={({ pressed }) => [styles.row, { backgroundColor: pressed ? c.surfaceRaised : c.surface, borderRadius: theme.radius.md }]}
    >
      <KindIcon kind={item.kind} family={family} />
      <View style={styles.text}>
        <Text variant="label">{title}</Text>
        <Text variant="caption" tone="muted">
          {meta}
        </Text>
      </View>
      {state === 'done' ? (
        <DoneCheck pop={popCheck} label={labels.done} />
      ) : state === 'offline' ? (
        <Chip label={labels.offline} icon="CloudSlash" tone="sunken" testID={`plan-offline-${item.id}`} />
      ) : (
        <StartLook label={labels.start} primary={state === 'first'} testID={`plan-start-${item.id}`} />
      )}
    </Pressable>
  );
});

/**
 * The [Start] inside a row: the look of Button primary or secondary 40, but not a second touch
 * target (the whole row is the one button; a nested button is also invalid HTML on web).
 */
function StartLook({ label, primary, testID }: { label: string; primary: boolean; testID: string }) {
  const theme = useTheme();
  const c = theme.colors;
  const bold = useWeight(700, label);
  return (
    <View
      testID={testID}
      style={[styles.start, { borderRadius: theme.radius.md, backgroundColor: primary ? c.primary : c.surface, borderWidth: primary ? 0 : 1.5, borderColor: c.line }]}
    >
      <Text variant="label" style={[{ color: primary ? c.onPrimary : c.ink }, bold]}>
        {label}
      </Text>
    </View>
  );
}

/**
 * A goal or plan ring whose empty part clears 3:1 (DESIGN.md §10): a thin `inkMuted` track under a
 * thick `primary` arc, so empty and done differ in shape as well as colour.
 * ponytail: drawn here because ui-native's ProgressRing track uses the `track` token (1.04:1 on
 * primaryTint); go back to ProgressRing once that token clears 3:1.
 */
/** The ring track token: 6.5:1 on primaryTint and 7.5:1 on surface (light), 6.0:1 and 7.0:1 (dark). */
export const RING_TRACK = 'inkMuted' as const;

export function GoalRing({ value, size, stroke, label, valueText, testID }: { value: number; size: number; stroke: number; label: string; valueText: string; testID?: string }) {
  const theme = useTheme();
  const v = Math.max(0, Math.min(1, value));
  const r = (size - stroke) / 2;
  const length = 2 * Math.PI * r;
  return (
    <View testID={testID} accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: Math.round(v * 100), text: valueText }} style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={theme.colors[RING_TRACK]} strokeWidth={Math.max(1.5, stroke / 5)} />
        {v > 0 ? <Circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={theme.colors.primary} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${length}`} strokeDashoffset={length * (1 - v)} /> : null}
      </Svg>
    </View>
  );
}

/** HOME-01 plan row: a 24 ring and "{done} of {total} done". Opens HOME-02. */
export function PlanRow({ done, total, title, progress, onPress }: { done: number; total: number; title: string; progress: string; onPress: () => void }) {
  const theme = useTheme();
  const c = theme.colors;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${progress}`}
      onPress={onPress}
      testID="plan-row"
      style={({ pressed }) => [styles.planRow, { backgroundColor: pressed ? c.surfaceRaised : c.surface, borderRadius: theme.radius.md }]}
    >
      <GoalRing value={total > 0 ? done / total : 0} size={24} stroke={4} label={title} valueText={progress} />
      <View style={styles.text}>
        <Text variant="label">{title}</Text>
        <Text variant="caption" tone="muted" numeric>
          {progress}
        </Text>
      </View>
      <Icon name="CaretRight" size={20} color="inkMuted" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  kind: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  start: { height: 40, minWidth: 48, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  done: { alignItems: 'center', gap: 2, minWidth: 48 },
  check: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  row: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 12 },
  planRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 8 },
  text: { flex: 1, gap: 2 },
});
