/**
 * A QR code for a link (SOC-04 invite, SOC-13 squad invite, SET-18 link a teen), encoded with the
 * MIT `toqr` encoder and drawn as one SVG path: a data mark made from the link, not an
 * illustration. Dark modules on a light ground in both themes (many scanners can't read an
 * inverted code), with the standard 4-module quiet zone. The label carries the short code, so a
 * friend can type it instead (SOC-05 accessibility).
 */
import { useMemo, useSyncExternalStore } from "react";
import { toQR } from "toqr";
import { useTheme } from "../../lib/theme";

const DARK = "(prefers-color-scheme: dark)";
/** The system's dark setting as React state, so the code follows a theme change at once. */
function useSystemDark(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia?.(DARK);
      m?.addEventListener("change", cb);
      return () => m?.removeEventListener("change", cb);
    },
    () => window.matchMedia?.(DARK).matches ?? false,
    () => false,
  );
}

const QUIET = 4;

export function qrPath(text: string): { size: number; d: string } {
  const data = toQR(text);
  const n = Math.sqrt(data.length) | 0;
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (data[y * n + x]) d += `M${x + QUIET} ${y + QUIET}h1v1h-1z`;
  return { size: n + QUIET * 2, d };
}

export function InviteQr({ value, label, size = 208, testID = "invite-qr" }: { value: string; label: string; size?: number; testID?: string }) {
  const mode = useTheme((x) => x.mode);
  const system = useSystemDark();
  const dark = mode === "dark" || (mode === "system" && system);
  const qr = useMemo(() => qrPath(value), [value]);
  return (
    <svg role="img" aria-label={label} data-testid={testID} width={size} height={size} viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges" className="block max-w-full rounded-md">
      <rect x={0} y={0} width={qr.size} height={qr.size} className={dark ? "fill-ink" : "fill-surface"} />
      <path d={qr.d} className={dark ? "fill-bg" : "fill-ink"} />
    </svg>
  );
}
