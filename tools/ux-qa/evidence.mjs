#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(join(fileURLToPath(new URL(".", import.meta.url)), "../.."));
const maestroDir = join(root, "apps", "mobile", "maestro");
const playwrightDir = join(root, "apps", "web", "e2e");
const maestroFlows = existsSync(maestroDir) ? readdirSync(maestroDir).filter((file) => (file.endsWith(".yaml") || file.endsWith(".yml")) && file !== "config.yaml").sort() : [];
const playwrightSpecs = existsSync(playwrightDir) ? readdirSync(playwrightDir).filter((file) => file.endsWith(".spec.ts")).sort() : [];
const screenshotRoot = process.env.SHOTS_DIR || "work/ux-qa/screens";
const report = {
  generatedBy: "node tools/ux-qa/evidence.mjs",
  artifacts: {
    screenshotRoot,
    screenQualityMatrix: "docs/screen-quality-matrix.json",
    contractFrames: "docs/ux-contract-frames.html",
    deviceEvidenceRoot: "work/ux-qa/device",
  },
  screenshotMatrix: { viewports: [390, 600, 1024, 1440], locales: ["en", "hi"], themes: ["light", "dark"], command: `SHOTS_DIR="${resolve(root, screenshotRoot)}" pnpm --dir apps/web exec playwright test e2e/screens.spec.ts --project=fake` },
  playwright: { specCount: playwrightSpecs.length, specs: playwrightSpecs, screenshotSpec: "apps/web/e2e/screens.spec.ts" },
  maestro: { flowCount: maestroFlows.length, flows: maestroFlows, directory: "apps/mobile/maestro" },
  providers: { camera: "manual_required", microphone: "manual_required", nativeAudio: "manual_required", revenueCat: "manual_required", widgets: "manual_required", rotation: "manual_required", webPush: "manual_required" },
};
const json = JSON.stringify(report, null, 2);
mkdirSync(join(root, "work", "ux-qa"), { recursive: true });
writeFileSync(join(root, "work", "ux-qa", "evidence.json"), `${json}\n`);
console.log(json);
