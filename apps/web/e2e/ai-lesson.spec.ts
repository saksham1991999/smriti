/**
 * In-lesson AI and labs on the fake API: AI-21 role play hosted on the LES-01.16 card (chip, typed
 * reply, wrap up, summary, continue; offline read-only with [Skip for now] and the "to revisit"
 * mark; the daily cap), LES-01 narration with a fixture narration track, and the LES-01.7 sim card
 * on lesson-core's SimSlot (a real sim's reading checked pass and fail, skip, offline fallback).
 *
 * No narration audio or ready sim ships with the fixture content, so the tests patch the fixture
 * bundles in flight: the narration ref and the sim ref are marked ready, the narration url answers
 * with a silent WAV made here, and the sim ref points at the built ohms-law-circuit sim.
 * AI_SHOTS=<dir> also writes screenshots (light and dark, 360 and 1280, EN and HI).
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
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
  for (const size of [NARROW, WIDE]) {
    await page.setViewportSize(size);
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await page.waitForTimeout(250);
      await page.screenshot({ path: join(dir, `${name}-${size.width}-${theme}.png`), fullPage: true });
    }
  }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
}

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

/** A silent mono 8-bit WAV of `seconds` (made here; no audio file is added to the repo). */
function silentWav(seconds: number): Buffer {
  const rate = 8000;
  const n = rate * seconds;
  const b = Buffer.alloc(44 + n, 128);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate, 28);
  b.writeUInt16LE(1, 32);
  b.writeUInt16LE(8, 34);
  b.write("data", 36);
  b.writeUInt32LE(n, 40);
  return b;
}

type Bundle = { media: Record<string, Record<string, unknown>>; cards: { id: string; params?: Record<string, unknown> }[] };

/** Rewrites a fixture deep dive bundle as it loads. */
async function patchBundle(page: Page, topic: string, patch: (b: Bundle) => void) {
  await page.route(new RegExp(`/c/bundles/fx\\.chapter-a\\.${topic}\\.deep_dive\\.(en|hi)\\.[0-9a-f]+\\.json$`), async (route) => {
    const res = await route.fetch();
    const json = (await res.json()) as Bundle;
    patch(json);
    await route.fulfill({ response: res, json });
  });
}

/** Moves through the lesson until `target` shows: Continue, or "I don't know yet" then "Got it". */
async function advanceTo(page: Page, target: Locator) {
  for (let i = 0; i < 20; i++) {
    if (await target.isVisible()) return;
    const counter = await page.getByTestId("lesson-counter").textContent();
    const dontKnow = page.getByTestId("lesson-dont-know");
    const skipOnline = page.getByTestId("lesson-skip-online");
    if (await skipOnline.isVisible()) await skipOnline.click();
    else if (await dontKnow.isVisible()) {
      await dontKnow.click();
      await page.getByTestId("lesson-continue").click();
    } else await page.getByTestId("lesson-continue").click();
    await expect(page.getByTestId("lesson-counter")).not.toHaveText(counter ?? "");
  }
  await expect(target).toBeVisible();
}

async function openTopicC(page: Page, locale: Locale = "en") {
  await page.goto("/lesson/fx.chapter-a.topic-c?mode=deep_dive&bite=bite-2");
  await expect(page.getByTestId("lesson-player")).toBeVisible();
  await advanceTo(page, page.getByTestId("ai-21"));
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
}

test("role play: chip, typed reply, wrap up, summary, continue (en)", async ({ page }) => {
  await page.setViewportSize(NARROW);
  await seedStudent(page, "en");
  await openTopicC(page);
  const rp = page.getByTestId("ai-21");
  // LES-01.16 before the chat: the opening line, the reply chip and the goals, with the AI line.
  await expect(rp.getByTestId("roleplay-character").first()).toContainText("Fixture line C10");
  await expect(rp.getByTestId("roleplay-ai-label")).toHaveText("AI character based on historical sources");
  await expect(rp.getByTestId("roleplay-goals-count")).toHaveText("0 of 2 goals");
  await expect(rp.getByTestId("roleplay-continue")).toHaveCount(0);
  // Reply chips are real 48 px touch targets.
  expect((await rp.getByTestId("roleplay-reply-0").boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await noSideScroll(page);
  await expectAccessible(page, "LES-01.16");
  await shot(page, "en", "AI-21-start");

  await rp.getByTestId("roleplay-reply-0").click();
  await expect(rp.getByTestId("roleplay-student")).toHaveText(/Fixture reply 1/);
  await expect(rp.getByTestId("roleplay-character").nth(1)).toContainText("Fixture character answer 1");
  await expect(rp.getByTestId("roleplay-reply-0")).toHaveCount(0);
  // [Continue lesson] after the first exchange, [Wrap up] after two.
  await expect(rp.getByTestId("roleplay-continue")).toBeVisible();
  await expect(rp.getByTestId("roleplay-wrap-up")).toHaveCount(0);

  await rp.getByTestId("roleplay-input").getByRole("textbox").fill("Why did that happen?");
  await rp.getByTestId("roleplay-input").getByRole("textbox").press("Enter");
  await expect(rp.getByTestId("roleplay-character").nth(2)).toContainText("Fixture character answer 2");
  await expect(rp.getByTestId("roleplay-goals-count")).toHaveText("1 of 2 goals");
  await shot(page, "en", "AI-21-chat");
  await rp.getByTestId("roleplay-wrap-up").click();
  await expect(rp.getByTestId("roleplay-summary")).toContainText("What you found out");
  await expect(rp.getByTestId("roleplay-summary")).toContainText("Fixture goal 1");
  await expect(rp.getByTestId("roleplay-input")).toHaveCount(0);
  await noSideScroll(page);
  await shot(page, "en", "AI-21-summary");
  await rp.getByTestId("roleplay-continue").click();
  await expect(page.getByTestId("ai-21")).toHaveCount(0);
  await expect(page.getByTestId("lesson-card-kind")).toHaveText("Experiment");
});

test("role play: step out and back; all goals met ends the chat (hi)", async ({ page }) => {
  await page.setViewportSize(NARROW);
  await seedStudent(page, "hi");
  await openTopicC(page, "hi");
  const rp = page.getByTestId("ai-21");
  const box = rp.getByTestId("roleplay-input").getByRole("textbox");
  await expect(rp.getByTestId("roleplay-goals-count")).toHaveText("2 में से 0 लक्ष्य");
  await box.fill("step out please");
  await box.press("Enter");
  await expect(rp.getByTestId("roleplay-step-out")).toContainText("एक पल के लिए कहानी से बाहर आते हैं।");
  await rp.getByTestId("roleplay-back").click();
  await expect(rp.getByTestId("roleplay-step-out")).toHaveCount(0);
  for (const text of ["पहला सवाल", "दूसरा सवाल", "तीसरा सवाल", "चौथा सवाल"]) {
    await box.fill(text);
    await box.press("Enter");
    await expect(rp.getByTestId("roleplay-student").last()).toHaveText(new RegExp(text));
  }
  await expect(rp.getByTestId("roleplay-summary")).toContainText("आपने क्या जाना");
  await expect(rp.getByTestId("roleplay-summary")).toContainText("फ़िक्स्चर लक्ष्य 1");
  await expect(rp.getByTestId("roleplay-goals-count")).toHaveText("2 में से 2 लक्ष्य");
  await noSideScroll(page);
  await shot(page, "hi", "AI-21-summary");
  await rp.getByTestId("roleplay-continue").click();
  await expect(page.getByTestId("ai-21")).toHaveCount(0);
});

test("role play: offline is read-only, [Skip for now] marks it to revisit", async ({ page, context }) => {
  await page.setViewportSize(WIDE);
  await seedStudent(page, "en");
  await page.goto("/lesson/fx.chapter-a.topic-c?mode=deep_dive&bite=bite-2");
  await expect(page.getByTestId("lesson-player")).toBeVisible();
  await context.setOffline(true);
  try {
    await advanceTo(page, page.getByTestId("ai-21"));
    const rp = page.getByTestId("ai-21");
    await expect(rp).toHaveAttribute("data-phase", "offline");
    await expect(rp.getByTestId("roleplay-offline")).toHaveText("This chat needs internet.");
    await expect(rp.getByTestId("roleplay-reply-0")).toBeDisabled();
    await expect(rp.getByTestId("roleplay-input")).toHaveCount(0);
    await shot(page, "en", "AI-21-offline");
    await rp.getByTestId("roleplay-skip").click();
    await expect(page.getByTestId("lesson-card-kind")).toHaveText("Experiment");
  } finally {
    await context.setOffline(false);
  }
  const revisit = await page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open("smriti-local");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const req = open.result.transaction("lesson_progress").objectStore("lesson_progress").getAll();
          req.onsuccess = () => resolve((req.result as { revisit_card_ids?: string[] }[]).flatMap((r) => r.revisit_card_ids ?? []));
        };
      }),
  );
  expect(revisit).toEqual(["fx.chapter-a.topic-c:dd:10"]);
});

test("role play: the free daily cap leaves the opening read-only with [Continue lesson]", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await seedStudent(page, "en");
  await page.evaluate(() => localStorage.setItem("smriti.fake-api.roleplay", "cap"));
  await openTopicC(page);
  const rp = page.getByTestId("ai-21");
  await rp.getByTestId("roleplay-reply-0").click();
  await expect(rp.getByTestId("roleplay-blocked")).toHaveText("That's today's free role plays. You can read the opening and carry on with the lesson.");
  await expect(rp.getByTestId("roleplay-reply-0")).toBeDisabled();
  await expect(rp.getByTestId("roleplay-skip")).toHaveCount(0);
  await shot(page, "en", "AI-21-cap");
  await rp.getByTestId("roleplay-continue").click();
  await expect(page.getByTestId("lesson-card-kind")).toHaveText("Experiment");
  await page.evaluate(() => localStorage.removeItem("smriti.fake-api.roleplay"));
});

test("narration: [Listen] plays and pauses a ready track; the Sounds setting persists", async ({ page }) => {
  await page.setViewportSize(NARROW);
  await patchBundle(page, "topic-a", (b) => {
    for (const ref of ["audio.chapter-a.fx-narration-a-en", "audio.chapter-a.fx-narration-a-hi"]) {
      if (b.media[ref]) b.media[ref] = { ...b.media[ref], status: "ready", url: "assets/fx-narration-test.wav", mime: "audio/wav" };
    }
  });
  await page.route("**/c/assets/fx-narration-test.wav", (route) => route.fulfill({ body: silentWav(5), contentType: "audio/wav" }));
  await seedStudent(page, "en");
  await page.goto("/lesson/fx.chapter-a.topic-a?mode=deep_dive&bite=bite-1");
  const listen = page.getByTestId("lesson-listen");
  await expect(listen).toHaveAttribute("aria-label", "Listen");
  await shot(page, "en", "LES-01-listen");
  await listen.click();
  await expect(listen).toHaveAttribute("aria-label", "Pause");
  await listen.click();
  await expect(listen).toHaveAttribute("aria-label", "Listen");
  // The next card has no narration: no control.
  await page.getByTestId("lesson-continue").click();
  await expect(page.getByTestId("lesson-listen")).toHaveCount(0);

  // SET-08 Sounds: off survives a reload.
  await page.goto("/me/settings");
  const sounds = page.getByTestId("set-sounds").getByRole("switch");
  await expect(sounds).toBeChecked();
  await sounds.click();
  await expect(sounds).not.toBeChecked();
  await page.reload();
  await expect(page.getByTestId("set-sounds").getByRole("switch")).not.toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem("smriti.pref.sound"))).toBe("off");
});

for (const pass of [true, false]) {
  test(`sim card: a recorded reading ${pass ? "passes" : "fails"} its task and unlocks Continue`, async ({ page }) => {
    await page.setViewportSize(WIDE);
    await patchBundle(page, "topic-b", (b) => {
      b.media["sim.chapter-a.fx-sim-b"] = { ...b.media["sim.chapter-a.fx-sim-b"], status: "ready", url: "sims/ohms-law-circuit/1.0.1/index.html" };
      const card = b.cards.find((c) => c.id === "fx.chapter-a.topic-b:dd:07");
      // 12 V across 6 Ω reads 2 A, the task's expected value; the sim's default reads 0.25 A.
      if (card) card.params = pass ? { voltage: 12, r1: 6 } : {};
    });
    await seedStudent(page, "en");
    await page.goto("/lesson/fx.chapter-a.topic-b?mode=deep_dive&bite=bite-2");
    await advanceTo(page, page.getByTestId("lesson-sim"));
    await expect(page.getByTestId("sim-frame")).toHaveAttribute("data-status", /running|complete/, { timeout: 20_000 });
    await expect(page.getByTestId("lesson-continue")).toBeDisabled();
    await page.getByTestId("sim-record").click();
    const result = page.getByTestId("sim-result").locator("[data-result]");
    await expect(result).toHaveAttribute("data-result", pass ? "correct" : "wrong");
    await expect(result).toContainText(pass ? "That's it!" : "Close, but outside the expected range.");
    await expect(page.getByTestId("lesson-continue")).toBeEnabled();
    if (!pass) await shot(page, "en", "LES-01.7-sim-wrong");
    await page.getByTestId("lesson-continue").click();
    await expect(page.getByTestId("lesson-sim")).toHaveCount(0);
  });
}

test("sim card: offline shows the static fallback, [Skip task] moves on", async ({ page, context }) => {
  await page.setViewportSize(NARROW);
  await patchBundle(page, "topic-b", (b) => {
    b.media["sim.chapter-a.fx-sim-b"] = { ...b.media["sim.chapter-a.fx-sim-b"], status: "ready", url: "sims/ohms-law-circuit/1.0.1/index.html" };
  });
  await seedStudent(page, "en");
  await page.goto("/lesson/fx.chapter-a.topic-b?mode=deep_dive&bite=bite-2");
  await expect(page.getByTestId("lesson-player")).toBeVisible();
  await context.setOffline(true);
  try {
    await advanceTo(page, page.getByTestId("lab-fallback"));
    await expect(page.getByTestId("lesson-sim")).toHaveCount(0);
    await expect(page.getByTestId("lesson-continue")).toBeDisabled();
    await page.getByTestId("lesson-skip-task").click();
    await expect(page.getByTestId("lesson-continue")).toBeEnabled();
    await noSideScroll(page);
  } finally {
    await context.setOffline(false);
  }
});

for (const pass of [true, false]) {
  test(`lab player: [Check task] asks the sim, the task ${pass ? "completes" : "is not quite right"}`, async ({ page }) => {
    await page.setViewportSize(WIDE);
    // The task asks for the plank at 15°: open the lab there (right), or at the default 0° (wrong).
    await page.route("**/sims/index.json", async (route) => {
      const res = await route.fetch();
      const json = (await res.json()) as { sims: { id: string; params: Record<string, { default: unknown }> }[] };
      const sim = json.sims.find((x) => x.id === "friction-incline");
      if (sim && pass) sim.params.angle!.default = 15;
      await route.fulfill({ response: res, json });
    });
    await seedStudent(page, "en");
    await page.goto("/labs/friction-incline");
    await expect(page.getByTestId("sim-frame")).toHaveAttribute("data-status", /running|complete/, { timeout: 20_000 });
    const task = page.getByTestId("task-friction-15");
    await expect(task).toHaveAttribute("data-current", "true");
    // The tutor button names the pet from onboarding (never "Ask , the tutor").
    await expect(page.getByTestId("ai-01")).toHaveAccessibleName("Ask Mitti, the tutor");
    await page.getByTestId("lab-check").click();
    if (pass) {
      await expect(task).toHaveAttribute("data-status", "correct");
      await expect(page.getByRole("heading", { name: "Tasks · 1 of 3" })).toBeVisible();
      await page.getByTestId("lab-next").click();
      await expect(page.getByTestId("task-friction-20")).toHaveAttribute("data-current", "true");
      await expect(page.getByTestId("lab-check")).toBeVisible();
      const saved = await page.evaluate(
        () =>
          new Promise<unknown[]>((resolve) => {
            const open = indexedDB.open("smriti-local");
            open.onsuccess = () => {
              const req = open.result.transaction("lab_progress").objectStore("lab_progress").getAll();
              req.onsuccess = () => resolve(req.result as unknown[]);
            };
          }),
      );
      expect(saved).toEqual([expect.objectContaining({ item_id: "friction-incline", tasks: expect.objectContaining({ "friction-15": "correct" }) })]);
    } else {
      await expect(task).toHaveAttribute("data-status", "wrong");
      await expect(page.getByTestId("lab-not-quite")).toContainText(/^Not quite\. Check .+ again\.$/);
      await shot(page, "en", "LAB-04-not-quite");
    }
  });
}

test("lab player: a wrong check names the reading by its label, and the tutor button covers no task (360 px)", async ({ page }) => {
  await page.setViewportSize(NARROW);
  await seedStudent(page, "en");
  await page.goto("/labs/collision-track");
  await expect(page.getByTestId("sim-frame")).toHaveAttribute("data-status", /running|complete/, { timeout: 20_000 });
  // The default second cart is 3 kg; the task wants 1 kg.
  await page.getByTestId("lab-check").click();
  await expect(page.getByTestId("lab-not-quite")).toHaveText("Not quite. Check Mass of cart 2 m2 again.");
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const button = (await page.getByTestId("ai-01").boundingBox())!;
  for (const row of await page.locator('[data-testid^="task-"] span.flex-1').all()) {
    const r = (await row.boundingBox())!;
    const overlaps = r.x < button.x + button.width && r.x + r.width > button.x && r.y < button.y + button.height && r.y + r.height > button.y;
    expect(overlaps).toBe(false);
  }
  await shot(page, "en", "LAB-04-360");
});

/** The sim's page inside the frame: its scroll and visible heights (equal = no hidden inner scroll). */
async function innerScroll(page: Page): Promise<{ scroll: number; client: number }> {
  const frame = page.frames().find((f) => /\/sims\/[a-z-]+\/[\d.]+\//.test(f.url()))!;
  return frame.evaluate(() => ({ scroll: document.documentElement.scrollHeight, client: document.documentElement.clientHeight }));
}

for (const locale of ["en", "hi"] as const) {
  for (const simId of ["friction-incline", "collision-track", "flywheel-cord", "ohms-law-circuit"]) {
    test(`sim frame: ${simId} grows to its content at 360 px, no inner scroll (${locale})`, async ({ page }) => {
      test.skip(locale === "hi" && simId === "ohms-law-circuit", "one language is enough for the older sim");
      await page.setViewportSize(NARROW);
      await seedStudent(page, locale);
      await page.goto(`/labs/${simId}`);
      const frame = page.getByTestId("sim-frame");
      await expect(frame).toHaveAttribute("data-status", /running|complete/, { timeout: 20_000 });
      await expect(frame).toHaveAttribute("data-height", /\d+/);
      await expect.poll(async () => { const s = await innerScroll(page); return s.scroll - s.client; }).toBeLessThanOrEqual(1);
      await noSideScroll(page);
      if (simId !== "ohms-law-circuit") await shot(page, locale, `LAB-04-${simId}`);
    });
  }
}

test("sim frame: the lesson sim card grows to its content too (360 px)", async ({ page }) => {
  await page.setViewportSize(NARROW);
  await patchBundle(page, "topic-b", (b) => {
    b.media["sim.chapter-a.fx-sim-b"] = { ...b.media["sim.chapter-a.fx-sim-b"], status: "ready", url: "sims/ohms-law-circuit/1.0.1/index.html" };
  });
  await seedStudent(page, "en");
  await page.goto("/lesson/fx.chapter-a.topic-b?mode=deep_dive&bite=bite-2");
  await advanceTo(page, page.getByTestId("lesson-sim"));
  await expect(page.getByTestId("sim-frame")).toHaveAttribute("data-height", /\d+/, { timeout: 20_000 });
  await expect.poll(async () => { const s = await innerScroll(page); return s.scroll - s.client; }).toBeLessThanOrEqual(1);
  await shot(page, "en", "LES-01.7-sim-card");
});
