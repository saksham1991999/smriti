// 3D icons (DESIGN.md §5 Icons): Agnes-made art that replaces a Phosphor icon where it is a feature
// icon (tab bar, rewards, stats, feature tiles, subjects). Controls keep Phosphor. Made by tools/icon3d.
import type { IconContract } from "./types";
import { icon3dByIcon, icon3dLoops, type Icon3dName } from "./icon3d.generated";

export * from "./icon3d.generated";

/** Icons drawn on a filled control (a primary button, a strong subject fill) stay Phosphor. */
const ON_FILL: ReadonlyArray<IconContract["color"]> = ["onPrimary", "subjectOnStrong"];

/** The 3D icon that replaces this Phosphor icon here, or undefined to keep the Phosphor icon. */
export function icon3dFor({ name, size = 24, color, look }: Pick<IconContract, "name" | "size" | "color" | "look">): Icon3dName | undefined {
  if (look === "line") return undefined;
  if (look !== "3d" && (size < 20 || ON_FILL.includes(color))) return undefined;
  return icon3dByIcon[name];
}

/** The bundled still of a 3D icon (an illustration name: icon3d-{name}.webp). */
export function icon3dStill(name: Icon3dName): string {
  return `icon3d-${name}`;
}

/** The loop URL on the content CDN, or undefined when no CDN root is set (then the still shows). */
export function icon3dLoopUrl(name: Icon3dName, contentBaseUrl: string | undefined): string | undefined {
  if (!contentBaseUrl) return undefined;
  return `${contentBaseUrl.replace(/\/+$/, "")}/assets/${icon3dLoops[name]}.webp`;
}

/** The 3D subject icon for a subject id (subject-{id}), when it is finished. */
export function subjectIcon3d(subjectId: string): Icon3dName | undefined {
  const n = `subject-${subjectId}`;
  return (n in icon3dLoops ? n : undefined) as Icon3dName | undefined;
}

/** The illustration name for a subject's art: its 3D icon still when finished, else the colour-family art. */
export function subjectArtName(subjectId: string, family: string): string {
  const three = subjectIcon3d(subjectId);
  return three ? icon3dStill(three) : `subject-${family}`;
}

/** "icon3d-{name}" of a finished 3D icon -> its name, so Illustration can play the loop. */
export function icon3dFromIllustration(illustration: string): Icon3dName | undefined {
  const n = illustration.startsWith("icon3d-") ? illustration.slice("icon3d-".length) : "";
  return (n in icon3dLoops ? n : undefined) as Icon3dName | undefined;
}
