/**
 * HOME-02 Today's plan and HOME-03 Change plan on the fake API: the plan row and the inline top 3
 * on Home, the /plan deep link (full page below 600 px, right panel above), a time change and a
 * swap that persist, an offline change that applies to the device plan and syncs when back online,
 * starting the first item and seeing its check, Hindi at 360 px with no overflow.
 * PLAN_SHOTS=<dir> also writes the screenshots (light and dark, 360 and 1280, EN and HI).
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { expectAccessible, playLesson } from "./journey";
import { seedStudent, type Locale } from "./phase2";

const NARROW = { width: 360, height: 740 };
const WIDE = { width: 1280, height: 800 };
const TOPIC_A = "learn:fx.chapter-a.topic-a";
const TOPIC_B = "learn:fx.chapter-a.topic-b";

const SHOTS = process.env.PLAN_SHOTS;
async function shot(page: Page, locale: Locale, name: string) {
  if (!SHOTS) return;
  const dir = join(SHOTS, locale);
  mkdirSync(dir, { recursive: true });
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(dir, `${name}-${page.viewportSize()?.width}-${theme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
}

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

/** The fake server's stored plan for this browser (`smriti.fake-api.plan.v1`). */
async function serverPlan(page: Page): Promise<{ minutes: number | null; items: { id: string }[] } | undefined> {
  return page.evaluate(() => Object.values(JSON.parse(localStorage.getItem("smriti.fake-api.plan.v1") ?? "{}"))[0] as never);
}

test("today's plan: home row and inline top 3, /plan, change, offline, start and done (en)", async ({ page, context }) => {
  await page.setViewportSize(WIDE);
  await seedStudent(page, "en");

  // Wide Home: the plan card with the top items inline; "See all" opens the right panel.
  await page.goto("/learn");
  const inline = page.getByTestId("plan-inline");
  await expect(inline.getByTestId(`plan-item-${TOPIC_A}`)).toBeVisible();
  await expect(inline.getByTestId("plan-progress")).toHaveText("0 of 1 done");
  await shot(page, "en", "HOME-01-plan");
  await inline.getByTestId("plan-see-all").click();
  await expect(page).toHaveURL(/\/plan$/);
  const panel = page.getByTestId("home-02-panel");
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId(`plan-item-${TOPIC_A}`)).toBeFocused();
  await expect(panel.getByTestId(`plan-item-${TOPIC_A}`)).toHaveAttribute("aria-label", /Learn Fixture topic A, \d+ min · Fixture subject, Start/);
  await expect(panel.getByTestId("plan-local")).toHaveCount(0);
  await expectAccessible(page, "HOME-02 panel");
  await shot(page, "en", "HOME-02-panel");
  // Empty space inside the panel keeps it open; the backdrop beside it closes it.
  await page.mouse.click(WIDE.width - 200, WIDE.height - 40);
  await expect(panel).toBeVisible();
  await page.mouse.click(200, 400);
  await expect(page).toHaveURL(/\/learn$/);

  // Narrow: the plan row on Home opens the full page.
  await page.setViewportSize(NARROW);
  await expect(page.getByTestId("plan-row")).toBeVisible();
  await page.getByTestId("plan-row").click();
  await expect(page).toHaveURL(/\/plan$/);
  await expect(page.getByTestId("home-02")).toBeVisible();
  await noSideScroll(page);
  await expectAccessible(page, "HOME-02");
  await shot(page, "en", "HOME-02");

  // HOME-03: the plan's time is preselected; pick 5, then 10, and swap topic A for topic B.
  await page.getByTestId("plan-change").click();
  const sheet = page.getByTestId("home-03-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("radio", { name: "10 minutes" })).toBeChecked();
  await expectAccessible(page, "HOME-03");
  await shot(page, "en", "HOME-03");
  await sheet.getByTestId("plan-time-5").click();
  await expect(sheet.getByRole("radio", { name: "5 minutes" })).toBeChecked();
  await sheet.getByTestId("plan-time-10").click();
  await sheet.getByTestId(`plan-swap-${TOPIC_A}`).click();
  await expect(sheet.getByRole("radiogroup", { name: /3 options/ })).toBeVisible();
  await sheet.getByTestId(`plan-alt-${TOPIC_B}`).click();
  await shot(page, "en", "HOME-03-swap");
  await sheet.getByTestId("plan-update").click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId(`plan-item-${TOPIC_B}`)).toBeVisible();
  await expect.poll(async () => (await serverPlan(page))?.items[0]?.id).toBe(TOPIC_B);
  await page.reload();
  await expect(page.getByTestId(`plan-item-${TOPIC_B}`)).toBeVisible();

  // Offline: a time change applies to the device plan ("Plan made on this device"), then syncs.
  // The content (and so the device facts) loads first, as the service worker has it in the app.
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await page.getByTestId("plan-change").click();
  await page.getByTestId("home-03-sheet").getByTestId("plan-time-20").click();
  await page.getByTestId("plan-update").click();
  await expect(page.getByTestId("plan-local")).toBeVisible();
  await shot(page, "en", "HOME-02-offline");
  await context.setOffline(false);
  await expect(page.getByTestId("plan-local")).toBeHidden();
  await expect.poll(async () => (await serverPlan(page))?.minutes).toBe(20);

  // Start the first item, finish the lesson, come back: its check shows.
  await page.getByTestId(`plan-item-${TOPIC_B}`).click();
  await expect(page).toHaveURL(/\/lesson\/fx\.chapter-a\.topic-b/);
  await playLesson(page, /\/lesson-complete/);
  await page.goto("/plan");
  const row = page.getByTestId(`plan-item-${TOPIC_B}`);
  await expect(row).toHaveAttribute("data-state", "done");
  await expect(row.getByTestId("plan-item-done")).toBeVisible();
  await expect(page.getByTestId("plan-done")).toBeVisible();
  await shot(page, "en", "HOME-02-done");
});

test("today's plan in Hindi at 360 px and 1280 px, and the device plan when the server has none (hi)", async ({ page }) => {
  await page.setViewportSize(NARROW);
  await seedStudent(page, "hi");
  // `extra` adds today's challenge and a countdown; the fake builds today's plan again without its row.
  await page.evaluate(() => {
    localStorage.setItem("smriti.fake-api.plan", "extra");
    localStorage.removeItem("smriti.fake-api.plan.v1");
  });
  await page.goto("/plan");
  await expect(page.getByTestId("home-02")).toBeVisible();
  await expect(page.getByTestId("plan-countdown-text")).toContainText("152 दिन बाकी");
  await expect(page.getByTestId("plan-item-daily_challenge")).toContainText("आज का चैलेंज");
  await noSideScroll(page);
  await expectAccessible(page, "HOME-02 hi");
  await shot(page, "hi", "HOME-02");
  await page.getByTestId("plan-change").click();
  await expect(page.getByTestId("home-03-sheet")).toBeVisible();
  await noSideScroll(page);
  await shot(page, "hi", "HOME-03");
  await page.keyboard.press("Escape");

  await page.setViewportSize(WIDE);
  await page.goto("/learn");
  await expect(page.getByTestId("plan-inline")).toBeVisible();
  await shot(page, "hi", "HOME-01-plan");
  await page.goto("/plan");
  await expect(page.getByTestId("home-02-panel")).toBeVisible();
  await shot(page, "hi", "HOME-02-panel");
  await page.getByTestId("home-02-panel").getByTestId("plan-change").click();
  await expect(page.getByTestId("home-03-dialog")).toBeVisible();
  await expectAccessible(page, "HOME-03 dialog hi");
  await shot(page, "hi", "HOME-03-dialog");
  await page.getByTestId("home-03-close").click();
  await expect(page.getByTestId("home-03-dialog")).toBeHidden();

  // No items from the server: the plan made on this device, never an empty screen.
  await page.evaluate(() => {
    localStorage.setItem("smriti.fake-api.plan", "empty");
  });
  await page.setViewportSize(NARROW);
  await page.goto("/plan");
  await expect(page.getByTestId("plan-local")).toHaveText("यह योजना इस डिवाइस पर बनी है");
  await expect(page.getByTestId("plan-list").getByRole("listitem")).not.toHaveCount(0);
});
