import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { ProfilePlan } from "../src/plan.js";
import { ALL_SEED_MAX_BYTES, variantSeedSpecs } from "../src/seed.js";

const repoRoot = join(import.meta.dirname, "..", "..", "..");

describe("variantSeedSpecs", () => {
  it("ships manifests only, and gives the all-exams app the larger limit", () => {
    const plans = new Map([["ssc-cgl-2026", { locales: ["en", "hi"] } as unknown as ProfilePlan]]);
    const specs = variantSeedSpecs(repoRoot, [], plans, "2026-11-08T00:00:00Z", () => {});
    const all = specs.find((s) => s.variant_id === "all");
    const ssc = specs.find((s) => s.variant_id === "ssc");
    expect(all).toMatchObject({ chapters: [], include_placement: false, max_bytes: ALL_SEED_MAX_BYTES });
    expect(ssc).toMatchObject({ chapters: [], include_placement: false });
    expect(ssc?.max_bytes).toBeUndefined();
  });
});

describe("iconLoopAssets", () => {
  it("lists every 3D icon loop as an immutable content-hashed asset", async () => {
    const { iconLoopAssets } = await import("../src/media.js");
    const loops = JSON.parse((await import("node:fs")).readFileSync(join(repoRoot, "tools", "icon3d", "loops.json"), "utf8")) as Record<string, string>;
    const assets = iconLoopAssets(repoRoot);
    expect(assets.map((a) => a.key).sort()).toEqual(Object.values(loops).map((s) => `assets/${s}.webp`).sort());
    expect(assets.every((a) => a.mime === "image/webp")).toBe(true);
  });
});
