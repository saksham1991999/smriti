import { IconButton, Text, useTheme } from '@smriti/ui-native';
import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * The page frame every screen uses: token background, safe areas, a 16 px gutter, an optional
 * pinned footer for the primary action (DESIGN.md §8 "one primary action, at the bottom"), and an
 * `overlay` slot for a Toast: pinned over the content, just above the footer or the safe area, so
 * it is always on screen however far the page scrolls.
 */
export function Screen({
  children,
  footer,
  overlay,
  scroll = true,
  testID,
  contentStyle,
  edges = 'both',
}: {
  children: ReactNode;
  footer?: ReactNode;
  /** A Toast (DESIGN.md §5: bottom, above the tab bar). */
  overlay?: ReactNode;
  scroll?: boolean;
  testID?: string;
  contentStyle?: ViewStyle;
  /** `top` when a tab bar sits below the screen. */
  edges?: 'both' | 'top';
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  // The footer's (or the safe-area spacer's) height, so the overlay sits just above it.
  const [barHeight, setBarHeight] = useState(0);
  const bottom = edges === 'both' ? Math.max(insets.bottom, 16) : 16;
  const body = scroll ? (
    <ScrollView style={styles.grow} contentContainerStyle={[styles.content, contentStyle]} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.grow, styles.content, contentStyle]}>{children}</View>
  );
  return (
    <View testID={testID} style={[styles.root, { backgroundColor: theme.colors.bg, paddingTop: insets.top }]}>
      {body}
      <View onLayout={(e) => setBarHeight(e.nativeEvent.layout.height)} style={footer ? [styles.footer, { paddingBottom: bottom }] : { height: edges === 'both' ? insets.bottom : 0 }}>
        {footer}
      </View>
      {overlay ? (
        <View pointerEvents="box-none" style={[styles.overlay, { bottom: barHeight + 12 }]}>
          {overlay}
        </View>
      ) : null}
    </View>
  );
}

export function Stack({ gap = 12, children, style, row }: { gap?: number; children: ReactNode; style?: ViewStyle; row?: boolean }) {
  return <View style={[{ gap, flexDirection: row ? 'row' : 'column' }, row ? styles.rowAlign : null, style]}>{children}</View>;
}

/** Back button and title for pushed screens. */
export function BackHeader({ title, backLabel, onBack, trailing }: { title: string; backLabel: string; onBack: () => void; trailing?: ReactNode }) {
  return (
    <View style={styles.header}>
      <IconButton icon="CaretLeft" label={backLabel} onPress={onBack} testID="back" />
      <Text variant="title" heading style={styles.grow}>
        {title}
      </Text>
      {trailing}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  root: { flex: 1 },
  grow: { flex: 1 },
  content: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 24, gap: 16 },
  footer: { paddingHorizontal: 16, paddingTop: 8, gap: 8 },
  overlay: { position: 'absolute', left: 16, right: 16 },
  rowAlign: { alignItems: 'center' },
});
