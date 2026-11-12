import { Icon, Text, useTheme } from "@smriti/ui-native";
import { ImageBrokenIcon } from "./phosphor";
import { useState } from "react";
import { Image, StyleSheet, View } from "react-native";

import { sharedKey, usePlayer } from "./context";

/**
 * A card picture from `bundle.media`. Pictures are Agnes art published with the bundle; when one is
 * not approved yet or not on the device, the alt text shows in a quiet box instead (never a
 * stand-in drawing). A picture that fails to load swaps to the same quiet box with the bare
 * Phosphor ImageBroken mark and its alt text, so a card never shows a broken or blank image.
 */
export function Media({ mediaRef, testID, maxHeight = 220 }: { mediaRef: string | null | undefined; testID?: string; maxHeight?: number }) {
  const { bundle, resolveMedia, t } = usePlayer();
  const theme = useTheme();
  const [failed, setFailed] = useState<string | null>(null);
  if (!mediaRef) return null;
  const m = bundle.media[mediaRef];
  if (!m) return null;
  const source = m.status === "ready" && m.url ? resolveMedia(m.url) : undefined;
  const ratio = m.width && m.height ? m.width / m.height : 4 / 3;
  const broken = failed !== null && failed === m.url;
  if (!source || broken) {
    // A decorative picture adds nothing, so it simply goes away.
    if (m.decorative) return null;
    const label = m.alt ?? t(sharedKey("media_missing"));
    return (
      <View testID={broken ? `${testID ?? "media"}-failed` : testID} accessible accessibilityRole="image" accessibilityLabel={label} style={[styles.missing, { backgroundColor: theme.colors.surfaceSunken, borderRadius: theme.radius.md }]}>
        {broken ? <ImageBrokenIcon size={20} weight="bold" color={theme.colors.inkMuted} /> : <Icon name="FileText" size={20} color="inkMuted" />}
        <Text variant="caption" tone="muted" style={styles.label}>
          {label}
        </Text>
      </View>
    );
  }
  return (
    <Image
      testID={testID}
      source={source}
      onError={() => setFailed(m.url)}
      accessible={!m.decorative}
      accessibilityLabel={m.decorative ? undefined : (m.alt ?? undefined)}
      accessibilityElementsHidden={m.decorative}
      importantForAccessibility={m.decorative ? "no-hide-descendants" : "yes"}
      resizeMode="contain"
      style={[styles.img, { aspectRatio: ratio, maxHeight, borderRadius: theme.radius.md }]}
    />
  );
}

const styles = StyleSheet.create({
  img: { width: "100%" },
  missing: { flexDirection: "row", alignItems: "center", gap: 8, padding: 12 },
  label: { flexShrink: 1 },
});
