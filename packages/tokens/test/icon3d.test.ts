import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { icon3dByIcon, icon3dFor, icon3dLoopUrl, icon3dLoops, icon3dNames, iconNames, subjectIcon3d } from "../src/ui";

const registry = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "..", "tools", "icon3d", "icons.json"), "utf8")) as {
  icons: { name: string; phosphor?: string }[];
};

describe("3D icons", () => {
  it("lists only registered icons, each replacing a known Phosphor name", () => {
    const names = new Set(registry.icons.map((i) => i.name));
    for (const n of icon3dNames) expect(names.has(n)).toBe(true);
    for (const p of Object.keys(icon3dByIcon)) expect(iconNames).toContain(p);
    for (const n of icon3dNames) expect(icon3dLoops[n]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("swaps feature icons only, never on a filled control or below 20 px", () => {
    const [phosphor, name] = Object.entries(icon3dByIcon)[0] as [Parameters<typeof icon3dFor>[0]["name"], string];
    expect(icon3dFor({ name: phosphor, size: 24 })).toBe(name);
    expect(icon3dFor({ name: phosphor, size: 16 })).toBeUndefined();
    expect(icon3dFor({ name: phosphor, size: 24, color: "onPrimary" })).toBeUndefined();
    expect(icon3dFor({ name: phosphor, size: 24, look: "line" })).toBeUndefined();
    expect(icon3dFor({ name: phosphor, size: 16, look: "3d" })).toBe(name);
    expect(icon3dFor({ name: "X", size: 32 })).toBeUndefined();
  });

  it("builds the CDN loop URL from the content root", () => {
    const n = icon3dNames[0];
    expect(icon3dLoopUrl(n, "https://cdn.example/c/")).toBe(`https://cdn.example/c/assets/${icon3dLoops[n]}.webp`);
    expect(icon3dLoopUrl(n, undefined)).toBeUndefined();
    expect(subjectIcon3d("no-such-subject")).toBeUndefined();
  });
});
