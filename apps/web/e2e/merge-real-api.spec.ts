import { expect, test } from "@playwright/test";

const api = "http://127.0.0.1:58123";

test("adds guest progress to an existing account through the real API", async ({ page, request }) => {
  const identity = { email: `web-merge-${Date.now()}@example.test`, name: "Learner" };
  const created = await request.post(`${api}/v1/dev/auth/google`, { data: identity });
  expect(created.status()).toBe(200);
  const accountId = ((await created.json()) as { user: { id: string } }).user.id;
  await page.goto("/login");
  await page.waitForFunction(() => Boolean(localStorage.getItem("smriti.auth.dev.session")));
  const guestId = await page.evaluate(async (base) => {
    const guest = JSON.parse(localStorage.getItem("smriti.auth.dev.session") ?? "{}");
    const response = await fetch(`${base}/v1/sync/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${guest.accessToken}` },
      body: JSON.stringify({ device_id: crypto.randomUUID(), events: [{
        event_id: crypto.randomUUID(), type: "lesson_completed", occurred_at: new Date().toISOString(),
        tz: "Asia/Kolkata", payload: { topic_id: "merge-web-live", mode: "deep_dive", cards_seen: 4, correct: 3, total: 4, ms_total: 360_000, xp: 20 },
      }] }),
    });
    if (!response.ok) throw new Error(`sync failed: ${response.status}`);
    const body = await response.json() as { rejected: unknown[] };
    if (body.rejected.length) throw new Error("guest event rejected");
    return guest.user.id as string;
  }, api);
  await page.getByTestId("google-button").click();
  await page.getByTestId("dev-email").fill(identity.email);
  await page.getByTestId("dev-name").fill(identity.name);
  await page.getByTestId("dev-submit").click();
  await expect(page.getByTestId("auth-07")).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("smriti.auth.dev.session") ?? "{}").user?.id)).toBe(guestId);
  await page.getByTestId("auth-07-add").click();
  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem("smriti.auth.dev.session") ?? "{}").user?.id)).toBe(accountId);
  const streak = await page.evaluate(async (base) => {
    const session = JSON.parse(localStorage.getItem("smriti.auth.dev.session") ?? "{}");
    const response = await fetch(`${base}/v1/sync/state`, { headers: { Authorization: `Bearer ${session.accessToken}` } });
    return (await response.json() as { streak: { current: number } }).streak.current;
  }, api);
  expect(streak).toBeGreaterThanOrEqual(1);
});
