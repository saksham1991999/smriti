/**
 * Screenshot matrix for design review (not part of `pnpm e2e`; it runs only when SHOTS_DIR is set):
 * every built P0 screen at 390, 600, 1024 and 1440 px, light and Night Colour, in English and Hindi.
 *
 *   SHOTS_DIR=/abs/out pnpm exec playwright test e2e/screens.spec.ts --project=fake
 *
 * Writes <SHOTS_DIR>/<locale>/<SCREEN>-<width>-<light|dark>.png.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { devGoogle, finishFirstWin, onboard, playLesson, type Locale } from "./journey";

const OUT = process.env.SHOTS_DIR;
const SIZES = [
  { width: 390, height: 844 },
  { width: 600, height: 900 },
  { width: 1024, height: 900 },
  { width: 1440, height: 900 },
];
const THEMES = ["light", "dark"] as const;

async function shoot(page: Page, locale: Locale, screen: string) {
  if (!OUT) return;
  const dir = join(OUT, locale);
  mkdirSync(dir, { recursive: true });
  for (const size of SIZES) {
    await page.setViewportSize(size);
    for (const theme of THEMES) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await page.waitForTimeout(250);
      // Grow the window to the page's height so fixed bars sit at the bottom, as on a phone scroll.
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.setViewportSize({
        width: size.width,
        height: Math.max(size.height, Math.min(height, 4000)),
      });
      await page.waitForTimeout(100);
      await page.screenshot({ path: join(dir, `${screen}-${size.width}-${theme}.png`) });
      await page.setViewportSize(size);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
}

async function captureRoute(page: Page, locale: Locale, path: string, screen: string, testID: string) {
  await page.goto(path, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.locator("#root > *").first().waitFor({ state: "attached", timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(2_000);
  const target = page.getByTestId(testID);
  try {
    await expect(target).toBeVisible({ timeout: 15_000 });
  } catch {
    throw new Error(`[screens] ${screen} did not render at ${page.url()} body=${(await page.locator("body").innerText().catch(() => "")).slice(0, 120)}`);
  }
  console.log(`[screens] captured ${screen}`);
  await shoot(page, locale, screen);
  return true;
}

for (const locale of ["en", "hi"] as Locale[]) {
  test(`screens (${locale})`, async ({ page }) => {
    test.skip(!OUT, "set SHOTS_DIR to take the screenshot matrix");
    test.setTimeout(600_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page).toHaveURL(/\/welcome/);
    await page.evaluate((l) => localStorage.setItem("smriti.pref.locale", l), locale);
    await page.reload();
    await shoot(page, locale, "ONB-01");

    await onboard(page, locale, {
      exam: "fx-exam",
      petName: locale === "hi" ? "मिट्टी" : "Mitti",
    });
    await expect(page.getByTestId("lesson-player")).toBeVisible();
    await shoot(page, locale, "LES-01");
    await playLesson(page, /\/onboarding\/first-win/);
    await expect(page.getByTestId("onb-14")).toBeVisible();
    await shoot(page, locale, "ONB-14");
    await finishFirstWin(page);
    await shoot(page, locale, "HOME-01");

    // Learn: subject (LRN-01) -> chapter (LRN-02) -> topic (LRN-03), by the first card of each.
    await page.locator("[data-testid^=subject-]").first().click();
    await expect(page.getByTestId("lrn-01")).toBeVisible();
    await shoot(page, locale, "LRN-01");
    await page.locator("[data-testid^=chapter-]").first().click();
    await expect(page.getByTestId("lrn-02")).toBeVisible();
    await shoot(page, locale, "LRN-02");
    await page.locator("[data-testid^=topic-]").first().click();
    await expect(page.getByTestId("lrn-03")).toBeVisible();
    await shoot(page, locale, "LRN-03");

    await page.goto("/learn");
    await page.getByTestId("hero").getByRole("button").first().click();
    await playLesson(page, /\/lesson-complete/);
    await expect(page.getByTestId("les-08")).toBeVisible();
    await shoot(page, locale, "LES-08");
    if (await page.getByTestId("auth-01").isVisible()) await page.getByTestId("auth-later").click();
    await page.getByTestId("les-08-close").click();

    await page.goto("/practice");
    await expect(page.getByTestId("prc-01")).toBeVisible();
    await shoot(page, locale, "PRC-01");
    await page.locator("[data-testid^=drill-]").first().click();
    await expect(page.getByTestId("prc-03")).toBeVisible();
    await shoot(page, locale, "PRC-03");
    await page.getByTestId("drill-start").click();
    await expect(page.getByTestId("prc-04")).toBeVisible();
    await shoot(page, locale, "PRC-04");

    // Continue on a clean page. The active drill page can retain a pending local session while
    // the route sweep captures independent screen contracts.
    const sweep = await page.context().newPage();
    try {
      const routes = [
        ["/practice/mocks", "MOCK-01", "mock-01"],
        ["/practice/progress", "PRC-14", "prc-14-readiness"],
        ["/labs", "LAB-01", "lab-01"],
        ["/review", "MEM-03", "mem-03"],
        ["/login?reason=restore", "AUTH-02", "auth-02"],
        ["/me", "ME-01", "me-01"],
        ["/me/settings", "SET-01", "set-01"],
        ["/me/notifications", "SET-03", "set-03"],
        ["/memory/decks", "MEM-07", "mem-07"],
        ["/focus", "MEM-28", "mem-28"],
        ["/pro", "PAY-01", "pay-01"],
      ] as const;
      for (const [path, screen, testID] of routes) await captureRoute(sweep, locale, path, screen, testID);

      console.log("[screens] MOCK-06/07/08/16/19/22 require real API mock fixtures; fake project captures MOCK-01 contract only");

      await sweep.goto("/learn", { waitUntil: "domcontentloaded" });
      await sweep.locator("#root > *").first().waitFor({ state: "attached", timeout: 15_000 });
      await sweep.waitForTimeout(2_000);
      const savePlant = sweep.getByTestId("save-plant-link");
      await expect(savePlant).toBeVisible({ timeout: 15_000 });
      await savePlant.click();
      await expect(sweep.getByTestId("auth-01")).toBeVisible();
      await shoot(sweep, locale, "AUTH-01");
      await sweep.getByTestId("auth-later").click();

      await sweep.goto("/login?reason=restore", { waitUntil: "domcontentloaded" });
      await sweep.locator("#root > *").first().waitFor({ state: "attached", timeout: 15_000 });
      await sweep.waitForTimeout(2_000);
      await devGoogle(sweep, `shots-${locale}@example.test`, "Asha Verma");
      await sweep.waitForTimeout(2_000);

      await sweep.goto("/pro", { waitUntil: "domcontentloaded" });
      await sweep.locator("#root > *").first().waitFor({ state: "attached", timeout: 15_000 });
      await sweep.waitForTimeout(2_000);
      await expect(sweep.getByTestId("pay-01")).toBeVisible({ timeout: 15_000 });
      await sweep.getByTestId("pay-cta").click();
      await expect(sweep.getByTestId("pay-06")).toBeVisible({ timeout: 15_000 });
      await shoot(sweep, locale, "PAY-06");
      await sweep.getByTestId("pay-06-cta").click();
      await expect(sweep.getByTestId("fake-pay-approve")).toBeVisible({ timeout: 15_000 });
      await sweep.getByTestId("fake-pay-approve").click();
      await expect(sweep.getByTestId("pay-08")).toBeVisible({ timeout: 15_000 });
      await shoot(sweep, locale, "PAY-08");
      await expect(sweep.getByTestId("pay-09")).toBeVisible({ timeout: 30_000 });
      await shoot(sweep, locale, "PAY-09");
      await sweep.getByTestId("pay-09-continue").click();
      await sweep.goto("/me/plan", { waitUntil: "domcontentloaded" });
      await sweep.locator("#root > *").first().waitFor({ state: "attached", timeout: 15_000 });
      await sweep.waitForTimeout(2_000);
      await expect(sweep.getByTestId("pay-12")).toBeVisible({ timeout: 15_000 });
      await shoot(sweep, locale, "PAY-12");
    } finally {
      await sweep.close();
    }
  });
}
