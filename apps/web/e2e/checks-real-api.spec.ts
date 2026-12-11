import { expect, test } from "@playwright/test";

const api = "http://127.0.0.1:58123";

test("placement and its review cards reach the real API without qualifying the streak", async ({ page }) => {
  const rejected: string[] = [];
  const answers: unknown[] = [];
  page.on("response", async (response) => {
    if (response.url() !== `${api}/v1/sync/events` || response.request().method() !== "POST") return;
    const request = response.request().postDataJSON() as { events: { type: string; payload: { response?: unknown } }[] };
    for (const event of request.events) if (event.type === "answer_submitted") answers.push(event.payload.response);
    const body = await response.json().catch(() => null) as { rejected?: { code: string }[] } | null;
    rejected.push(...(body?.rejected ?? []).map((item) => item.code));
  });
  await page.goto("/welcome");
  await page.evaluate(() => {
    const now = new Date().toISOString();
    localStorage.setItem("smriti.onboarding.v1", JSON.stringify({ goals: ["fx-exam-2027"], level: "starting", firstWinAt: now, completedAt: now, lessonsCompleted: 0 }));
  });
  await page.goto("/learn/subject/fx");
  await page.getByTestId("subject-find-level").click();
  await page.getByTestId("check-start").click();
  await page.getByTestId("numeric-input").fill("7");
  await page.getByTestId("confidence-row").getByRole("radio").first().click();
  await page.getByTestId("lesson-check").click();
  await page.getByTestId("lesson-continue").click();
  await expect(page.getByTestId("check-result")).toBeVisible();
  await expect.poll(async () => page.evaluate(async (base) => {
    const raw = localStorage.getItem("smriti.auth.dev.session");
    if (!raw) return null;
    const token = (JSON.parse(raw) as { accessToken: string }).accessToken;
    const response = await fetch(`${base}/v1/sync/state`, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) return null;
    const state = await response.json() as { topic_progress: { topic_id: string; learned_via: string | null }[]; srs: { cards: { card_ref: string }[] }; streak: { today_qualified: boolean } };
    return { learned: state.topic_progress.find((row) => row.topic_id === "fx.chapter-a.topic-a")?.learned_via, cards: state.srs.cards.some((row) => row.card_ref.startsWith("c:fx.chapter-a.topic-a:")), qualified: state.streak.today_qualified };
  }, api), { timeout: 20_000 }).toEqual({ learned: "placement", cards: true, qualified: false });
  expect(answers).toContain(7);
  expect(rejected).toEqual([]);
  const session = await page.evaluate(() => ({ auth: localStorage.getItem("smriti.auth.dev.session"), onboarding: localStorage.getItem("smriti.onboarding.v1") }));
  const other = await page.context().browser()!.newContext();
  try {
    await other.addInitScript((saved) => {
      if (saved.auth) localStorage.setItem("smriti.auth.dev.session", saved.auth);
      if (saved.onboarding) localStorage.setItem("smriti.onboarding.v1", saved.onboarding);
    }, session);
    const second = await other.newPage();
    await second.goto("/learn");
    await expect(second.getByTestId("home-01")).toBeVisible();
    await expect.poll(async () => second.evaluate(async (base) => {
      const raw = localStorage.getItem("smriti.auth.dev.session");
      if (!raw) return false;
      const response = await fetch(`${base}/v1/sync/state`, { headers: { Authorization: `Bearer ${(JSON.parse(raw) as { accessToken: string }).accessToken}` } });
      const state = await response.json() as { srs?: { cards: { topic_id: string | null }[] } };
      return state.srs?.cards.some((card) => card.topic_id === "fx.chapter-a.topic-a") ?? false;
    }, api)).toBe(true);
    await expect.poll(async () => second.evaluate(() => new Promise<boolean>((resolve) => {
      const request = indexedDB.open("smriti-local");
      request.onerror = () => resolve(false);
      request.onsuccess = () => {
        const db = request.result;
        const get = db.transaction("srs_cards").objectStore("srs_cards").getAll();
        get.onsuccess = () => { resolve((get.result as { topic_id?: string }[]).some((card) => card.topic_id === "fx.chapter-a.topic-a")); db.close(); };
        get.onerror = () => { resolve(false); db.close(); };
      };
    }))).toBe(true);
    await second.goto("/review");
    await expect(second.getByTestId("review-card")).toBeVisible();
  } finally { await other.close(); }
});

test("a chapter test and undo sync to the real API while keeping the streak", async ({ page }) => {
  const rejected: string[] = [];
  page.on("response", async (response) => {
    if (response.url() !== `${api}/v1/sync/events` || response.request().method() !== "POST") return;
    const body = await response.json().catch(() => null) as { rejected?: { code: string }[] } | null;
    rejected.push(...(body?.rejected ?? []).map((item) => item.code));
  });
  await page.goto("/welcome");
  await page.evaluate(() => {
    const now = new Date().toISOString();
    localStorage.setItem("smriti.onboarding.v1", JSON.stringify({ goals: ["fx-exam-2027"], level: "starting", firstWinAt: now, completedAt: now, lessonsCompleted: 0 }));
  });
  await page.goto("/learn/chapter/fx.chapter-a");
  await page.getByTestId("chapter-test-out").click();
  await page.getByTestId("check-start").click();
  for (const answer of ["c", "2.5", "a", "7", "b"]) {
    if (answer === "2.5" || answer === "7") await page.getByTestId("numeric-input").fill(answer);
    else await page.getByTestId(`option-${answer}`).click();
    await page.getByTestId("confidence-row").getByRole("radio").first().click();
    await page.getByTestId("lesson-check").click();
    await page.getByTestId("lesson-continue").click();
  }
  for (let i = 0; i < 25; i++) {
    await page.getByTestId("lesson-dont-know").or(page.getByTestId("check-result")).first().waitFor({ state: "visible" });
    if (await page.getByTestId("check-result").isVisible()) break;
    await page.getByTestId("lesson-dont-know").click();
    await page.getByTestId("lesson-continue").click();
  }
  await expect(page.getByTestId("check-undo")).toBeVisible();
  const state = async () => page.evaluate(async (base) => {
    const raw = localStorage.getItem("smriti.auth.dev.session");
    if (!raw) return null;
    const response = await fetch(`${base}/v1/sync/state`, { headers: { Authorization: `Bearer ${(JSON.parse(raw) as { accessToken: string }).accessToken}` } });
    if (!response.ok) return null;
    const data = await response.json() as { topic_progress: { topic_id: string; status: string; learned_via: string | null }[]; streak: { today_qualified: boolean } };
    const topic = data.topic_progress.find((item) => item.topic_id === "fx.chapter-a.topic-a");
    return { status: topic?.status, via: topic?.learned_via, qualified: data.streak.today_qualified };
  }, api);
  await expect.poll(state).toEqual({ status: "learned", via: "test_out", qualified: true });
  await page.getByTestId("check-undo").click();
  await page.getByTestId("check-undo-dialog").getByRole("button", { name: "Undo this", exact: true }).click();
  await expect.poll(state).toEqual({ status: "not_started", via: null, qualified: true });
  await page.goto("/learn/topic/fx.chapter-a.topic-a");
  await page.getByTestId("topic-test-out").click();
  await page.getByTestId("check-start").click();
  for (const answer of ["c", "2.5", "a", "7", "b"]) {
    if (answer === "2.5" || answer === "7") await page.getByTestId("numeric-input").fill(answer);
    else await page.getByTestId(`option-${answer}`).click();
    await page.getByTestId("confidence-row").getByRole("radio").first().click();
    await page.getByTestId("lesson-check").click();
    await page.getByTestId("lesson-continue").click();
  }
  await expect(page.getByTestId("check-result")).toBeVisible();
  await expect.poll(state).toEqual({ status: "learned", via: "test_out", qualified: true });
  await page.getByTestId("check-continue").click();
  await page.getByTestId("chapter-reset").click();
  await page.getByTestId("chapter-reset-dialog").getByRole("button", { name: "Reset", exact: true }).click();
  await expect.poll(state).toEqual({ status: "not_started", via: null, qualified: true });
  expect(rejected).toEqual([]);
});
