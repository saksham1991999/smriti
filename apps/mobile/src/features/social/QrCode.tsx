import { useTheme, useUI } from '@smriti/ui-native';
import { useMemo } from 'react';
import { View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { toQR } from 'toqr';

/** Modules of empty space around the code, as the QR standard asks (a scanner needs it). */
const QUIET = 4;

/** One SVG path for the dark modules: a data mark made from the link, not an illustration. */
export function qrPath(text: string): { size: number; d: string } {
  const data = toQR(text);
  const n = Math.sqrt(data.length) | 0;
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (data[y * n + x]) d += `M${x + QUIET} ${y + QUIET}h1v1h-1z`;
  return { size: n + QUIET * 2, d };
}

/**
 * A QR code for a link (SOC-05 My QR, AUTH-21, SET-18). Always dark modules on a light ground, in
 * both themes, because many scanners can't read an inverted code: light mode draws `ink` on
 * `surface`, Night Colour draws the dark `bg` on its light `ink`.
 */
export function QrCode({ value, size = 208, label, dimmed = false, testID }: { value: string; size?: number; label: string; dimmed?: boolean; testID?: string }) {
  const theme = useTheme();
  const { mode } = useUI();
  const qr = useMemo(() => qrPath(value), [value]);
  const ground = mode === 'dark' ? theme.colors.ink : theme.colors.surface;
  const ink = mode === 'dark' ? theme.colors.bg : theme.colors.ink;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} testID={testID} style={{ alignSelf: 'center', opacity: dimmed ? 0.3 : 1, borderRadius: theme.radius.md, overflow: 'hidden' }}>
      <Svg width={size} height={size} viewBox={`0 0 ${qr.size} ${qr.size}`}>
        <Rect x={0} y={0} width={qr.size} height={qr.size} fill={ground} />
        <Path d={qr.d} fill={ink} />
      </Svg>
    </View>
  );
}
