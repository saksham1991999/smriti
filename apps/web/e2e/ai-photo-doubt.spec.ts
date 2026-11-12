/**
 * AI-16 to AI-19 photo doubt on the fake API: the Practice "Snap a doubt" entry, pick a file,
 * confirm and edit the read question, the hint streams first, [Show full solution], similar
 * questions open practice; an unreadable photo with [Retake]; a teen without the guardian's
 * `uploads` scope gets the AUTH-18 ask; a free student gets AI-07; under-13s see no entry.
 * `feature.photo_doubt` is off by default, so the fake's dev flag switch turns it on.
 * AI_SHOTS=<dir> also writes screenshots (light and dark, 360 and 1280, EN and HI).
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { expectAccessible } from "./journey";
import { seedStudent, type Locale } from "./phase2";

test.use({ serviceWorkers: "block" });

const NARROW = { width: 360, height: 740 };
const WIDE = { width: 1280, height: 800 };
const SHOTS = process.env.AI_SHOTS;

async function shot(page: Page, locale: Locale, name: string) {
  if (!SHOTS) return;
  const dir = join(SHOTS, locale);
  mkdirSync(dir, { recursive: true });
  const original = page.viewportSize();
  for (const size of [NARROW, WIDE]) {
    await page.setViewportSize(size);
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await page.waitForTimeout(250);
      await page.screenshot({ path: join(dir, `${name}-${size.width}-${theme}.png`), fullPage: true });
    }
  }
  if (original) await page.setViewportSize(original);
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
}

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

/** The owner flag, switched on in the fake's `/v1/config`; a reload picks it up. */
async function photoFlagOn(page: Page) {
  await page.evaluate(() => localStorage.setItem("smriti.fake-api.flags", JSON.stringify({ "feature.photo_doubt": true })));
}

/** A plain test image (one flat colour) drawn by the browser, as a PNG file for the picker. */
async function testPhoto(page: Page): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const data = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 640;
    c.height = 480;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#808080";
    ctx.fillRect(0, 0, 640, 480);
    return c.toDataURL("image/png").split(",")[1]!;
  });
  return { name: "question.png", mimeType: "image/png", buffer: Buffer.from(data, "base64") };
}

async function pick(page: Page) {
  await page.getByTestId("photo-file").setInputFiles(await testPhoto(page));
  await expect(page.getByTestId("ai-17")).toBeVisible();
  await expect(page.getByTestId("photo-preview")).toBeVisible();
}

for (const locale of ["en", "hi"] as const) {
  test(`photo doubt: pick, confirm, hint first, full solution, similar questions (${locale})`, async ({ page }) => {
    await page.setViewportSize(locale === "en" ? WIDE : NARROW);
    await seedStudent(page, locale, { pro: true });
    await photoFlagOn(page);
    await page.goto("/practice");
    await page.getByTestId("snap-doubt").click();
    await expect(page).toHaveURL(/\/tutor\/photo$/);
    await expect(page.getByTestId("ai-16")).toBeVisible();
    await expect(page.getByTestId("photo-tips").locator("li")).toHaveCount(3);
    await noSideScroll(page);
    if (locale === "en") await expectAccessible(page, "AI-16");
    await shot(page, locale, "AI-16");

    await pick(page);
    await shot(page, locale, "AI-17");
    await page.getByTestId("photo-use").click();
    await expect(page.getByTestId("ai-18")).toBeVisible();
    await expect(page.getByTestId("photo-question")).toContainText("Fixture question read from the photo (test data).");
    await page.getByTestId("photo-edit").click();
    await page.getByTestId("photo-question-edit").fill("Fixture question, edited by the student");
    if (locale === "en") await expectAccessible(page, "AI-18");
    await shot(page, locale, "AI-18");
    await page.getByTestId("photo-solve").click();
    const answer = page.getByTestId("photo-answer");
    await expect(answer).toContainText("Fixture hint (test data)");
    await expect(page.getByTestId("photo-question")).toContainText("Fixture question, edited by the student");
    await expect(page.getByTestId("photo-reveal")).toBeVisible();
    await expect(page.getByTestId("photo-similar")).toBeVisible();
    await shot(page, locale, "AI-19-hint");
    await page.getByTestId("photo-reveal").click();
    await expect(answer).toContainText("Fixture full solution (test data)");
    await expect(page.getByTestId("photo-reveal")).toHaveCount(0);
    await noSideScroll(page);
    if (locale === "en") await expectAccessible(page, "AI-19");
    await shot(page, locale, "AI-19");
    await expect(page.getByTestId("photo-similar")).toHaveText(locale === "en" ? "Similar questions (5)" : "ऐसे ही और सवाल (5)");
    await page.getByTestId("photo-similar").click();
    // PRC-03 with exactly the similar questions (a fixed set), not the whole topic.
    await expect(page).toHaveURL(/\/practice\/drill\/fx\.chapter-a\.topic-a\?questions=[^&]+(%2C|,)/);
    await expect(page.getByTestId("prc-03")).toContainText(locale === "en" ? "Similar questions (5)" : "ऐसे ही और सवाल (5)");
  });
}

test("photo doubt: an unreadable photo asks for a retake; a non-image file is refused", async ({ page }) => {
  await page.setViewportSize(NARROW);
  await seedStudent(page, "en", { pro: true });
  await photoFlagOn(page);
  await page.evaluate(() => localStorage.setItem("smriti.fake-api.photo_doubt", "unreadable"));
  await page.goto("/tutor/photo");
  await page.getByTestId("photo-file").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("not a photo") });
  await expect(page.getByTestId("photo-file-error")).toHaveText("This file isn't a photo. Choose a JPEG, PNG or WebP image.");
  await pick(page);
  await page.getByTestId("photo-use").click();
  await expect(page.getByTestId("photo-unreadable")).toContainText("This photo is a bit blurry.");
  await shot(page, "en", "AI-18-unreadable");
  await page.getByTestId("photo-retake").click();
  await expect(page.getByTestId("ai-16")).toBeVisible();
  await page.evaluate(() => localStorage.removeItem("smriti.fake-api.photo_doubt"));
});

test("photo doubt: a teen without the uploads scope gets the grown-up ask", async ({ page }) => {
  await page.setViewportSize(NARROW);
  await seedStudent(page, "en", { pro: true, birthYear: 2010 });
  await photoFlagOn(page);
  await page.goto("/tutor/photo");
  await expect(page.getByTestId("photo-consent")).toContainText("a parent or guardian needs to say yes to photo doubts");
  await noSideScroll(page);
  await shot(page, "en", "AI-16-consent");
  await page.getByTestId("photo-consent-ask").click();
  await expect(page).toHaveURL(/\/guardian\/ask\?scope=uploads/);
  await expect(page.getByTestId("auth-18")).toBeVisible();
});

test("photo doubt: a free student sees the Pro teaser; under-13s see no entry", async ({ page }) => {
  await page.setViewportSize(NARROW);
  await seedStudent(page, "en");
  await photoFlagOn(page);
  await page.goto("/practice");
  await page.getByTestId("snap-doubt").click();
  await expect(page.getByTestId("ai-07")).toContainText("Snap a doubt");
  await shot(page, "en", "AI-07-photo");
  await page.getByTestId("ai-07-see-pro").click();
  await expect(page).toHaveURL(/\/pro\?source=tutor_photo/);

  await page.evaluate(() => {
    const o = JSON.parse(localStorage.getItem("smriti.onboarding.v1") ?? "{}");
    localStorage.setItem("smriti.onboarding.v1", JSON.stringify({ ...o, birthYear: 2016 }));
  });
  await page.goto("/practice");
  await expect(page.getByTestId("prc-01")).toBeVisible();
  await expect(page.getByTestId("snap-doubt")).toHaveCount(0);
});

test("photo doubt: a server block shows its own copy without [Try again]; a consent block opens the ask", async ({ page }) => {
  await page.setViewportSize(NARROW);
  await seedStudent(page, "en", { pro: true });
  await photoFlagOn(page);
  for (const [mode, code, text] of [
    ["parent_off", "parent_turned_off", "A parent or guardian turned this off in Parent mode."],
    ["time_limit", "time_limit_reached", "That's today's study time. Let's stop here."],
  ] as const) {
    await page.evaluate((m) => localStorage.setItem("smriti.fake-api.photo_doubt", m), mode);
    await page.goto("/tutor/photo");
    await pick(page);
    await page.getByTestId("photo-use").click();
    const blocked = page.getByTestId("photo-blocked");
    await expect(blocked).toHaveAttribute("data-code", code);
    await expect(blocked).toContainText(text);
    await expect(blocked).not.toContainText("We've done a lot today!");
    await expect(page.getByTestId("photo-retry")).toHaveCount(0);
    if (mode === "parent_off") await shot(page, "en", "AI-18-blocked");
  }
  await page.evaluate(() => localStorage.setItem("smriti.fake-api.photo_doubt", "consent"));
  await page.goto("/tutor/photo");
  await pick(page);
  await page.getByTestId("photo-use").click();
  await expect(page.getByTestId("photo-consent")).toBeVisible();
  await page.getByTestId("photo-consent-ask").click();
  await expect(page).toHaveURL(/\/guardian\/ask\?scope=uploads/);
  await page.evaluate(() => localStorage.removeItem("smriti.fake-api.photo_doubt"));
});
