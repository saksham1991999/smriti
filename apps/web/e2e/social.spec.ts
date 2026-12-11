/**
 * Social on the fake API (screens/social): the gate for a guest and for a teen without a parent's
 * yes, a friend added by invite link, a request accepted in the inbox, a preset cheer, blocking a
 * person from a row, the league (join, then the week result), a Duo started from the list, and a
 * friend duel from setup to result. Other people are the fake's labelled fixtures.
 */
import { expect, test, type Page } from "@playwright/test";
import { devGoogle, expectAccessible } from "./journey";
import { seedStudent, shoot, type Locale } from "./phase2";

const FRIEND_1 = "00000000-0000-4000-8000-000000000101";
const FRIEND_2 = "00000000-0000-4000-8000-000000000102";
const REQUESTER = "00000000-0000-4000-8000-000000000103";

/** Signs the guest in (the dev Google form links it), and gives the fake server its birth year. */
async function signIn(page: Page, who: string, birthYear = 1998) {
  await page.goto("/login?next=/friends");
  await devGoogle(page, `${who}-${Date.now()}@example.test`, "E2E Learner");
  await page.waitForURL((u) => u.pathname.startsWith("/friends"), { timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => Object.values(JSON.parse(localStorage.getItem("smriti.fake-api.v1") ?? "{}").users ?? {}).some((u) => !(u as { isAnonymous: boolean }).isAnonymous))).toBe(true);
  await page.evaluate((year) => {
    const db = JSON.parse(localStorage.getItem("smriti.fake-api.v1") ?? "{}");
    for (const u of Object.values(db.users ?? {}) as { isAnonymous: boolean; events: unknown[] }[])
      if (!u.isAnonymous) u.events.push({ event_id: crypto.randomUUID(), type: "onboarding_answer", payload: { step: "birth_year", value: year }, occurred_at: new Date().toISOString(), tz: "Asia/Kolkata" });
    localStorage.setItem("smriti.fake-api.v1", JSON.stringify(db));
  }, birthYear);
  await page.reload();
}

/** Nothing scrolls sideways at 360 px. */
async function fits360(page: Page) {
  const size = page.viewportSize();
  await page.setViewportSize({ width: 360, height: 740 });
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  if (size) await page.setViewportSize(size);
}

test("the gate: a guest sees the sign-in state, a teen the parent's-yes state", async ({ page }) => {
  await seedStudent(page, "en");
  await page.goto("/friends");
  await expect(page.getByTestId("soc-02")).toHaveAttribute("data-state", "guest");
  await expectAccessible(page, "SOC-02 guest");

  await page.evaluate(() => localStorage.clear());
  await seedStudent(page, "hi", { birthYear: 2011 });
  await signIn(page, "teen", 2011);
  await expect(page.getByTestId("soc-02")).toHaveAttribute("data-state", "minor_no_consent");
  await expect(page.getByTestId("soc-01-inbox")).toHaveCount(0);
  await expectAccessible(page, "SOC-02 teen");
  await fits360(page);
  await shoot(page, "hi", "SOC-02");
  await page.getByTestId("soc-02-cta").click();
  await expect(page).toHaveURL(/\/guardian\/ask\?/);
});

for (const locale of ["en", "hi"] as Locale[]) {
  test(`friends: invite, inbox, cheer, block (${locale})`, async ({ page }) => {
    await seedStudent(page, locale);
    await signIn(page, `adult-${locale}`);
    // SOC-03 comes first, once.
    await expect(page.getByTestId("soc-03")).toBeVisible();
    await expectAccessible(page, "SOC-03");
    await page.getByTestId("soc-03-continue").click();
    await expect(page.getByTestId(`soc-01-friend-${FRIEND_1}`)).toBeVisible();
    await expectAccessible(page, "SOC-01");
    // Reactions show a count only above 0; no tab is marked on Friends while its tab is off.
    await expect(page.getByTestId("soc-01-react-00000000-0000-4000-8000-0000000003f1-star")).toHaveText(/^(Star|तारा)$/);
    await expect(page.getByTestId("soc-01-react-00000000-0000-4000-8000-0000000003f1-clap")).toContainText("2");
    await expect(page.getByTestId("sidebar").locator("[aria-current=page]")).toHaveCount(0);
    await fits360(page);
    await shoot(page, locale, "SOC-01");

    // My invite link, its code and QR.
    await page.goto("/friends/add");
    await expect(page.getByTestId("soc-04-qr").getByRole("img")).toBeVisible();
    await expectAccessible(page, "SOC-04");
    await fits360(page);

    // An invite link: confirm, add.
    await page.goto("/invite/fxinvite1");
    await expect(page.getByTestId("soc-04-confirm-add")).toBeVisible();
    await page.getByTestId("soc-04-confirm-add").click();
    await expect(page).toHaveURL(/\/friends$/);
    await expect(page.getByTestId("soc-01-friend-00000000-0000-4000-8000-000000000104")).toBeVisible();

    // The inbox: accept a request.
    await page.getByTestId("soc-01-inbox").click();
    await expect(page.getByTestId("soc-06")).toBeVisible();
    await expectAccessible(page, "SOC-06");
    await fits360(page);
    await page.getByTestId(`soc-06-yes-${REQUESTER}`).click();
    await expect(page.getByTestId(`soc-06-friend_request-${REQUESTER}`)).toHaveCount(0);
    await page.goto("/friends");
    await expect(page.getByTestId(`soc-01-friend-${REQUESTER}`)).toBeVisible();

    // A preset cheer from the person sheet.
    await page.getByTestId(`soc-01-friend-${FRIEND_1}`).click();
    await expect(page.getByTestId("soc-07")).toBeVisible();
    await expect(page.getByTestId("soc-07-report")).toBeVisible();
    await expectAccessible(page, "SOC-07");
    await page.getByTestId("soc-07-cheer").click();
    await expect(page.getByTestId("soc-22")).toBeVisible();
    await expectAccessible(page, "SOC-22");
    await page.getByTestId("soc-22-message_1").click();
    await expect(page.getByTestId("soc-22")).toHaveCount(0);
    await expect(page.getByTestId("soc-07")).toHaveCount(0);

    // Block a person from a row: they leave the list.
    await page.getByTestId(`soc-01-friend-${FRIEND_2}`).click();
    await page.getByTestId("soc-07-block").click();
    await expect(page.getByTestId("soc-23-block-confirm")).toBeVisible();
    await page.getByTestId("soc-23-block-confirm").getByRole("button").first().click();
    await expect(page.getByTestId(`soc-01-friend-${FRIEND_2}`)).toHaveCount(0);
    await page.goto("/friends/username");
    await expect(page.getByTestId(`soc-03-unblock-${FRIEND_2}`)).toBeVisible();
  });
}

test("league: the week result, standings, and a teen joins", async ({ page }) => {
  await seedStudent(page, "en");
  await signIn(page, "league");
  await page.goto("/friends/league");
  await expect(page.getByTestId("soc-09")).toBeVisible();
  await page.getByTestId("soc-09").getByRole("button").first().click();
  await expect(page.getByTestId("soc-08-rows")).toBeVisible();
  await expect(page.getByTestId("soc-08-me")).toBeVisible();
  await expect(page.getByTestId("soc-08-promote")).toBeVisible();
  await expectAccessible(page, "SOC-08");
  await fits360(page);
  await shoot(page, "en", "SOC-08");
  await page.getByTestId("soc-08-info").click();
  await expect(page.getByTestId("soc-24")).toBeVisible();
  await page.getByTestId("soc-24-ok").click();

  // A teen whose parent said yes joins this week's league.
  await page.evaluate(() => localStorage.clear());
  await seedStudent(page, "en", { birthYear: 2011 });
  await signIn(page, "teen-league", 2011);
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem("smriti.fake-api.v1") ?? "{}");
    for (const u of Object.values(db.users ?? {}) as { guardianConsent: boolean }[]) u.guardianConsent = true;
    localStorage.setItem("smriti.fake-api.v1", JSON.stringify(db));
  });
  await page.goto("/friends/league");
  await page.reload();
  await page.getByTestId("soc-09").getByRole("button").first().click();
  await page.getByTestId("soc-08-join").click();
  await expect(page.getByTestId("soc-08-me")).toBeVisible();
  // A minor joins squads by link or QR only.
  await page.goto("/friends/squads/new?tab=join");
  await expect(page.getByTestId("soc-13-minor")).toBeVisible();
});

test("squads: create with a crest, the squad home, join by code, the squad board", async ({ page }) => {
  await seedStudent(page, "hi");
  await signIn(page, "squads");
  await page.getByTestId("soc-03-continue").click();
  await expect(page.getByTestId("soc-01-friends")).toBeVisible();
  await page.goto("/friends/squads/new?tab=create");
  await expect(page.getByTestId("soc-13-create")).toBeVisible();
  await page.getByTestId("soc-13-crest-squad-crest-marigold").click();
  await expectAccessible(page, "SOC-13");
  await fits360(page);
  await page.getByTestId("soc-13-create-go").click();
  await expect(page.getByTestId("soc-13-created")).toBeVisible();
  await expect(page.getByTestId("invite-qr")).toBeVisible();
  await page.getByTestId("soc-13-open").click();
  await expect(page.getByTestId("soc-14-name")).toBeVisible();
  await expect(page.getByTestId("soc-14-quest")).toBeVisible();
  await expectAccessible(page, "SOC-14");
  await fits360(page);
  await page.getByTestId("soc-14-cheer").click();
  await expect(page.getByTestId("soc-14-cheer")).toBeDisabled();

  await page.goto("/friends/squads/new?tab=join");
  await page.getByTestId("soc-13-code-field-input").fill("fxsquad1");
  await page.getByTestId("soc-13-code-go").click();
  await expect(page.getByTestId("soc-13-preview")).toBeVisible();
  await page.getByTestId("soc-13-join-go").click();
  await expect(page.getByTestId("soc-14-board").locator("li")).toHaveCount(3);
  await page.getByTestId("soc-14-leave").click();
  await page.getByTestId("soc-14-confirm").getByRole("button").first().click();
  await expect(page).toHaveURL(/\/friends$/);
  await expect(page.locator("[data-testid^=soc-01-squad-]:not([data-testid=soc-01-squad-create]):not([data-testid=soc-01-squad-join])")).toHaveCount(1);

  await page.goto("/friends/leaderboards");
  await page.getByTestId("soc-10-scope").getByRole("radio").nth(1).click();
  await expect(page.getByTestId("soc-10-rows")).toBeVisible();
  await expectAccessible(page, "SOC-10 squad");
});

test("shared decks: find from Decks, preview, helpful, report, add a copy", async ({ page }) => {
  await seedStudent(page, "en");
  await signIn(page, "decks");
  await page.goto("/memory/decks");
  await page.getByTestId("decks-find-shared").click();
  await expect(page).toHaveURL(/\/friends\/decks$/);
  await expect(page.getByTestId("soc-21-list").locator("li")).toHaveCount(2);
  await expectAccessible(page, "SOC-21");
  await fits360(page);
  await page.getByTestId("soc-21-row-fxdeck01").click();
  await expect(page.getByTestId("soc-21-header")).toBeVisible();
  await page.getByTestId("soc-21-card-0").click();
  await expect(page.getByTestId("soc-21-card-0")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("soc-21-helpful").click();
  await expect(page.getByTestId("soc-21-helpful")).toHaveAttribute("aria-pressed", "true");
  await expectAccessible(page, "SOC-21 preview");
  await page.getByTestId("soc-21-report").click();
  await page.getByTestId("soc-23-reason-wrong_facts").click();
  await page.getByTestId("soc-23-send").click();
  await expect(page.getByTestId("soc-23")).toHaveCount(0);
  await page.getByTestId("soc-21-copy").click();
  await expect(page).toHaveURL(/\/memory\/decks$/);
  await expect(page.getByText("Fixture deck 1")).toBeVisible();
});

test("leaving random matching leaves the server's queue", async ({ page }) => {
  await seedStudent(page, "en");
  await signIn(page, "queue");
  await page.evaluate(() => localStorage.setItem("smriti.fake-api.social", "no_match"));
  await page.goto("/friends/duel");
  await page.getByTestId("soc-15-random").click();
  await page.getByTestId("soc-15-start").click();
  await expect(page.getByTestId("soc-16")).toBeVisible();
  const queued = () => page.evaluate(() => Object.values((JSON.parse(localStorage.getItem("smriti.fake-api.social.v1") ?? "{}").users ?? {}) as Record<string, { queue: unknown }>).some((u) => u.queue));
  await expect.poll(queued).toBe(true);
  await page.getByRole("button", { name: /back/i }).first().click();
  await expect(page.getByTestId("soc-16")).toHaveCount(0);
  await expect.poll(queued).toBe(false);
  await page.evaluate(() => localStorage.removeItem("smriti.fake-api.social"));
});

test("duos and a friend duel, setup to result", async ({ page }) => {
  await seedStudent(page, "en");
  await signIn(page, "duel");
  await page.goto("/friends/duos");
  await expect(page.getByTestId("soc-12")).toBeVisible();
  await page.getByTestId("soc-12-add").click();
  await page.getByTestId(`soc-11-friend-${FRIEND_1}`).locator("input").check();
  await expectAccessible(page, "SOC-11");
  await page.getByTestId("soc-11-send").click();
  await expect(page.getByTestId("soc-12-list").locator("li")).toHaveCount(3);

  await page.goto(`/friends/duel?friend=${FRIEND_1}`);
  await expect(page.getByTestId("soc-15")).toBeVisible();
  await expectAccessible(page, "SOC-15");
  await fits360(page);
  await page.getByTestId("soc-15-start").click();
  await expect(page).toHaveURL(/\/duel\//);
  await expect(page.getByTestId("soc-17")).toBeVisible({ timeout: 20_000 });
  for (let i = 0; i < 5; i++) {
    await expect(page.getByTestId("soc-18-count")).toContainText(String(i + 1), { timeout: 20_000 });
    await page.getByTestId("soc-18-question").locator("[data-testid^=option-]").first().click();
    if (i === 0) await expectAccessible(page, "SOC-18");
  }
  await expect(page.getByTestId("soc-19")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("soc-19-review").locator("li")).toHaveCount(5);
  await expect(page.getByTestId("soc-19-report")).toBeVisible();
  await expectAccessible(page, "SOC-19");
  await fits360(page);
});
