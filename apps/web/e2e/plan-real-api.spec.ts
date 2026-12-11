/**
 * Today's plan against the real apps/api (real-api project): after onboarding, Home's inline plan
 * and /plan show the server's items (`source: server`, no "Plan made on this device"), and a time
 * change from HOME-03 is kept by the server across a reload. Start the API as e2e/real-api.spec.ts
 * says, then: pnpm --filter @smriti/web build:e2e-real && playwright test --project=real-api plan-real-api
 */
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { finishFirstWin, onboard, playLesson } from "./journey";

const API = "http://127.0.0.1:8000";
const DB_URL = process.env.SMRITI_DEV_DB_URL ?? "postgres://postgres@127.0.0.1:54322/smriti";
const METADATA = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "tools", "content-publish", "out", "metadata.sql");

test.beforeAll(async ({ request }) => {
  const r = await request.get(`${API}/healthz`).catch(() => null);
  test.skip(!r || !r.ok(), `apps/api is not running on ${API}`);
  const exams = (await (await request.get(`${API}/v1/catalog/exams`)).json()) as { id: string }[];
  if (!exams.some((e) => e.id === "fx-exam")) execFileSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-q", "-f", METADATA], { stdio: "inherit" });
});

interface PlanBody {
  source: string;
  minutes: number;
  items: { id: string }[];
}

test("today's plan from the server: Home, /plan, and a time change that persists (en)", async ({ page }) => {
  const plans: PlanBody[] = [];
  page.on("response", async (r) => {
    if (new URL(r.url()).pathname === "/v1/plan/today" && r.request().method() === "GET" && r.status() === 200) plans.push((await r.json()) as PlanBody);
  });

  await onboard(page, "en", { petName: "Mitti" });
  await playLesson(page, /\/onboarding\/first-win/);
  await finishFirstWin(page);

  // Home (1280 px): the inline plan is the server's.
  await expect(page.getByTestId("plan-inline")).toBeVisible();
  await expect.poll(() => plans.at(-1)?.items.length ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
  expect(plans.at(-1)?.source).toBe("server");
  const first = plans.at(-1)?.items[0]?.id ?? "";
  await expect(page.getByTestId("plan-inline").getByTestId(`plan-item-${first}`)).toBeVisible();

  // /plan: the right panel lists the same items, with no device-plan footer.
  await page.goto("/plan");
  const panel = page.getByTestId("home-02-panel");
  await expect(panel.getByTestId(`plan-item-${first}`)).toBeVisible();
  await expect(panel.getByTestId("plan-local")).toHaveCount(0);

  // HOME-03: 20 minutes, kept by the server after a reload.
  await panel.getByTestId("plan-change").click();
  const dialog = page.getByTestId("home-03-dialog");
  await dialog.getByTestId("plan-time-20").click();
  await dialog.getByTestId("plan-update").click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect.poll(() => plans.at(-1)?.minutes, { timeout: 30_000 }).toBe(20);
  await page.getByTestId("home-02-panel").getByTestId("plan-change").click();
  await expect(page.getByTestId("home-03-dialog").getByRole("radio", { name: "20 minutes" })).toBeChecked();
  await expect(page.getByTestId("home-02-panel").getByTestId("plan-local")).toHaveCount(0);
});
