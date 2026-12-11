import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const workflow = (name: string) => readFileSync(new URL(`../../../.github/workflows/${name}`, import.meta.url), "utf8");

test("a sim-only change runs Content, which deploy-content.yml follows", () => {
  const content = workflow("content.yml");
  // Both triggers (push to main, pull_request) list the sims and their copy step.
  for (const path of ['- "sims/**"', '- "apps/web/scripts/copy-sims.mjs"']) assert.equal(content.split(path).length - 1, 2, path);
  assert.match(workflow("deploy-content.yml"), /workflows: \[Content\]/);
});

test("sims are uploaded as versioned folders with a short cache and never deleted", () => {
  const deploy = workflow("deploy-content.yml");
  const step = deploy
    .slice(deploy.indexOf("- name: Sync sims to R2"), deploy.indexOf("- name: Report"))
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n");
  assert.match(step, /aws s3 sync apps\/web\/public\/sims "s3:\/\/\$\{R2_BUCKET_ASSETS\}\/sims"/);
  assert.match(step, /--cache-control "public, max-age=300"/);
  assert.ok(!step.includes("immutable"));
  assert.ok(!step.includes("--delete"));
});
