import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const userId = "00000000-0000-4000-8000-000000000001";
const parentId = "00000000-0000-4000-8000-000000000002";
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET, POST, OPTIONS" };

function session(anonymous: boolean, id = userId) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const access_token = `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: id, role: "authenticated", is_anonymous: anonymous, exp })}.test`;
  return {
    access_token, refresh_token: `test-refresh-${id}`, token_type: "bearer", expires_in: 3600, expires_at: exp,
    user: { id, aud: "authenticated", role: "authenticated", is_anonymous: anonymous, app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" },
  };
}

async function installAuthFakes(page: Page, conflict: boolean, guardianId = parentId, failFirstFinalisation = false, consentNeeded = false, noticeChanges = false, invalidNotice = false, loseFirstMergeResponse = false, beforeMergeStatus?: () => Promise<void>, guardianMerge = false) {
  const calls: { body?: { nonce?: string; id_token?: string; link_identity?: boolean }; finalisations: number; keys: string[]; merges: number; mergeKeys: string[]; mergeAuth: string[]; mergeConversions: boolean[]; guardianAuthorization?: string; notices: number; consents: { notice_version?: string }[] } = { finalisations: 0, keys: [], merges: 0, mergeKeys: [], mergeAuth: [], mergeConversions: [], notices: 0, consents: [] };
  await page.route("https://accounts.google.com/gsi/client", (route) => route.fulfill({
    contentType: "application/javascript",
    body: `window.google={accounts:{id:{initialize(config){window.__googleConfig=config},renderButton(element){const button=document.createElement('button');button.dataset.testid='mock-google-button';button.textContent='Continue with Google';button.onclick=()=>{window.__clickedNonce=window.__googleConfig.nonce;window.__googleConfig.callback({credential:'test-google-token'})};element.appendChild(button)}}}}`,
  }));
  await page.route("https://auth.smriti.test/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(request.url());
    if (url.pathname.endsWith("/signup")) return route.fulfill({ status: 200, headers: cors, json: session(true) });
    if (url.searchParams.get("grant_type") === "id_token") {
      calls.body = request.postDataJSON() as typeof calls.body;
      if (conflict && calls.body?.link_identity) return route.fulfill({ status: 422, headers: cors, json: { error_code: "identity_already_exists", msg: "Already linked" } });
      return route.fulfill({ status: 200, headers: cors, json: session(false, calls.body?.link_identity ? userId : guardianId) });
    }
    if (url.searchParams.get("grant_type") === "refresh_token") {
      const body = request.postDataJSON() as { refresh_token?: string };
      const id = body.refresh_token?.replace("test-refresh-", "") ?? userId;
      return route.fulfill({ status: 200, headers: cors, json: session(id === userId && conflict, id) });
    }
    if (url.pathname.endsWith("/user")) {
      const token = request.headers().authorization?.replace(/^Bearer /, "") ?? "";
      const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()) as { sub: string; is_anonymous: boolean };
      return route.fulfill({ status: 200, headers: cors, json: session(payload.is_anonymous, payload.sub).user });
    }
    return route.fulfill({ status: 404, headers: cors, json: { msg: "not found" } });
  });
  await page.route("http://api.smriti.test/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const path = new URL(request.url()).pathname;
    if (path === "/v1/auth/linked") {
      calls.finalisations++;
      calls.keys.push(request.headers()["idempotency-key"] ?? "");
      if (failFirstFinalisation && calls.finalisations === 1) return route.fulfill({ status: 503, headers: cors, json: { code: "unavailable" } });
      return route.fulfill({ status: 200, headers: cors, json: { profile: {}, consent_needed: consentNeeded, show_shared_phone_check: false } });
    }
    if (path === "/v1/guardian/dashboard") {
      calls.guardianAuthorization = request.headers().authorization;
      return route.fulfill({ status: 200, headers: cors, json: { learners: [] } });
    }
    if (path === "/v1/guardian/consent") return route.fulfill({ status: 200, headers: cors, json: { age_band: "13_17", state: "required", needs_consent: true, scopes: [], consent_id: null, consented_at: null, pending_request_id: null, pending_link_requests: 0, retry_at: null } });
    if (path === "/v1/guardian/consent-notice") {
      calls.notices++;
      const version = noticeChanges && calls.notices > 1 ? "legal-v3" : "legal-v2";
      return route.fulfill({ status: 200, headers: cors, json: { locale: "en", version, url: invalidNotice ? "javascript:alert(1)" : `https://notice.example.test/${version}`, published: true } });
    }
    if (path === "/v1/guardian/consent-requests" && request.method() === "POST") return route.fulfill({ status: 201, headers: cors, json: { id: "00000000-0000-4000-8000-000000000003", code: "ABC123", channel: "handoff", link: "https://example.test/guardian/ABC123", expires_at: "2099-01-01T00:00:00Z", scopes: ["account"], email_sent: false } });
    if (path === "/v1/guardian/consent-requests/ABC123" && request.method() === "GET") return route.fulfill({ status: 200, headers: cors, json: { request_id: "00000000-0000-4000-8000-000000000003", learner_first_name: "Learner", pet_name: null, pet_species: null, scopes: ["account"], app_variant: "all", expires_at: "2099-01-01T00:00:00Z" } });
    if (path === "/v1/guardian/consent-requests/ABC123/confirm" && request.method() === "POST") {
      calls.consents.push(request.postDataJSON() as { notice_version?: string });
      if (noticeChanges && calls.consents.length === 1) return route.fulfill({ status: 409, headers: cors, json: { status: 409, title: "Notice changed", code: "consent_notice_outdated", type: "about:blank" } });
      return route.fulfill({ status: 200, headers: cors, json: { request_id: "00000000-0000-4000-8000-000000000003", status: "granted", consent: { scopes: ["account"] } } });
    }
    if (path === "/v1/account/merge-intents") {
      calls.merges++;
      return route.fulfill({ status: 200, headers: cors, json: { merge_intent: "test-intent-01234567890123456789", expires_at: "2099-01-01T00:00:00Z" } });
    }
    if (path === "/v1/account/merges" && request.method() === "POST") {
      calls.merges++;
      calls.mergeKeys.push(request.headers()["idempotency-key"] ?? "");
      calls.mergeAuth.push(request.headers().authorization ?? "");
      const body = request.postDataJSON() as { convert_guardian?: boolean };
      calls.mergeConversions.push(body.convert_guardian === true);
      if (guardianMerge && !body.convert_guardian) return route.fulfill({ status: 409, headers: cors, json: { status: 409, type: "account_is_guardian", title: "Parent account", code: "account_is_guardian" } });
      if (loseFirstMergeResponse && calls.mergeKeys.length === 1) return route.fulfill({ status: 503, headers: cors, json: { code: "unavailable" } });
      return route.fulfill({ status: 202, headers: cors, json: { merge_id: "00000000-0000-4000-8000-000000000003", status: "queued" } });
    }
    if (path.startsWith("/v1/account/merges/")) {
      await beforeMergeStatus?.();
      return route.fulfill({ status: 200, headers: cors, json: { status: "done", stats: { lessons_added: 2 }, failure_code: null } });
    }
    return route.fulfill({ status: 404, headers: cors, json: { code: "not_found" } });
  });
  return calls;
}

test("requires the guardian to review an updated consent notice", async ({ page }) => {
  const calls = await installAuthFakes(page, false, parentId, false, true, true);
  await page.goto("/login");
  await page.waitForFunction(() => Boolean(localStorage.getItem("smriti.smriti-web-auth")));
  await page.getByTestId("mock-google-button").click();
  await expect(page.getByTestId("auth-18")).toBeVisible();
  await page.getByTestId("consent-handoff").click();
  await page.getByTestId("handoff-they-have-it").click();
  await page.getByTestId("mock-google-button").click();
  await expect(page.getByTestId("auth-20")).toBeVisible();
  await expect(page.getByTestId("consent-notice")).toHaveAttribute("href", "https://notice.example.test/legal-v2");
  await page.getByTestId("consent-declaration").click();
  await page.getByTestId("consent-agree").click();
  await expect(page.getByText("The notice changed. Read it and confirm again.")).toBeVisible();
  await expect(page.getByTestId("consent-notice")).toHaveAttribute("href", "https://notice.example.test/legal-v3");
  await expect(page.getByTestId("consent-agree")).toBeDisabled();
  await page.getByTestId("consent-declaration").click();
  await page.getByTestId("consent-agree").click();
  await expect(page.getByTestId("auth-20-done")).toBeVisible();
  expect(calls.consents.map((body) => body.notice_version)).toEqual(["legal-v2", "legal-v3"]);
});

test("asks before converting a parent account, including after reload", async ({ page }) => {
  const calls = await installAuthFakes(page, true, parentId, false, false, false, false, false, undefined, true);
  await page.goto("/login");
  await page.waitForFunction(() => Boolean(localStorage.getItem("smriti.smriti-web-auth")));
  await page.getByTestId("mock-google-button").click();
  await page.getByTestId("auth-07-add").click();
  await expect(page.getByTestId("auth-09-guardian")).toBeVisible();
  expect(calls.mergeConversions).toEqual([false]);
  await page.reload();
  await expect(page.getByTestId("auth-09-guardian")).toBeVisible();
  await page.getByTestId("auth-09-learn").click();
  await expect(page).not.toHaveURL(/\/login/);
  expect(calls.mergeConversions).toEqual([false, true]);
  expect(calls.mergeKeys[1]).not.toBe(calls.mergeKeys[0]);
});

test("can choose a different account without moving guest progress", async ({ page }) => {
  const calls = await installAuthFakes(page, true, parentId, false, false, false, false, false, undefined, true);
  await page.goto("/login");
  await page.waitForFunction(() => Boolean(localStorage.getItem("smriti.smriti-web-auth")));
  await page.getByTestId("mock-google-button").click();
  await page.getByTestId("auth-07-add").click();
  await page.getByTestId("auth-09-different").click();
  await expect(page.getByTestId("mock-google-button")).toBeVisible();
  const learner = await page.evaluate(() => JSON.parse(localStorage.getItem("smriti.smriti-web-auth") ?? "{}"));
  expect(learner.user).toMatchObject({ id: userId, is_anonymous: true });
  expect(calls.mergeConversions).toEqual([false]);
});

test("does not record consent when the notice link is unsafe", async ({ page }) => {
  const calls = await installAuthFakes(page, false, parentId, false, true, false, true);
  await page.goto("/login");
  await page.waitForFunction(() => Boolean(localStorage.getItem("smriti.smriti-web-auth")));
  await page.getByTestId("mock-google-button").click();
  await page.getByTestId("consent-handoff").click();
  await page.getByTestId("handoff-they-have-it").click();
  await page.getByTestId("mock-google-button").click();
  await expect(page.getByTestId("consent-notice-unavailable")).toBeVisible();
  await page.getByTestId("consent-declaration").click();
  await expect(page.getByTestId("consent-agree")).toBeDisabled();
  await expect(page.getByTestId("consent-notice")).toHaveCount(0);
  expect(calls.consents).toHaveLength(0);
});

test("opens the guardian consent flow when the server requires it", async ({ page }) => {
  await installAuthFakes(page, false, parentId, false, true);
  await page.goto("/login");
  await page.waitForFunction(() => Boolean(localStorage.getItem("smriti.smriti-web-auth")));
  await page.getByTestId("mock-google-button").click();
  await expect(page).toHaveURL(/\/guardian\/ask\?scope=account/);
  await expect(page.getByTestId("auth-18")).toBeVisible();
});

test("retries a failed guest-link finalisation after the page reloads", async ({ page }) => {
  const calls = await installAuthFakes(page, false, parentId, true);
  await page.goto("/login");
  await page.waitForFunction(() => Boolean(localStorage.getItem("smriti.smriti-web-auth")));
  await page.getByTestId("mock-google-button").click();
  await expect.poll(() => calls.finalisations).toBe(1);
  await expect(page).not.toHaveURL(/\/login/);
  await page.reload();
  await expect.poll(() => calls.finalisations).toBe(2);
  expect(calls.keys[0]).toBeTruthy();
  expect(calls.keys[1]).toBe(calls.keys[0]);
});

test("opens guardian consent when a retry discovers it is required", async ({ page }) => {
  const calls = await installAuthFakes(page, false, parentId, true, true);
  await page.goto("/login");
  await page.waitForFunction(() => Boolean(localStorage.getItem("smriti.smriti-web-auth")));
  await page.getByTestId("mock-google-button").click();
  await expect.poll(() => calls.finalisations).toBe(1);
  await expect(page).not.toHaveURL(/\/login/);
  await page.reload();
  await expect.poll(() => calls.finalisations).toBe(2);
  await expect(page).toHaveURL(/\/guardian\/ask\?scope=account/);
  await expect(page.getByTestId("auth-18")).toBeVisible();
});

test("the guardian signs in separately and the learner remains a guest", async ({ page }) => {
  const calls = await installAuthFakes(page, false);
  await page.goto("/login");
  await page.waitForFunction(() => Boolean(localStorage.getItem("smriti.smriti-web-auth")));
  await page.goto("/parent");
  await page.getByTestId("mock-google-button").click();
  await expect.poll(() => calls.guardianAuthorization).toBeDefined();
  const token = calls.guardianAuthorization!.replace(/^Bearer /, "");
  expect(JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString())).toMatchObject({ sub: parentId, is_anonymous: false });
  const learner = await page.evaluate(() => JSON.parse(localStorage.getItem("smriti.smriti-web-auth") ?? "{}"));
  expect(learner.user).toMatchObject({ id: userId, is_anonymous: true });
});

test("the learner's Google account cannot unlock the parent gate", async ({ page }) => {
  const calls = await installAuthFakes(page, false, userId);
  await page.goto("/login");
  await page.waitForFunction(() => Boolean(localStorage.getItem("smriti.smriti-web-auth")));
  const signedInLearner = session(false);
  await page.evaluate((value) => localStorage.setItem("smriti.smriti-web-auth", JSON.stringify(value)), signedInLearner);
  await page.goto("/parent");
  await page.getByTestId("mock-google-button").click();
  await expect(page.getByText("This is the student's account. Please use your own.")).toBeVisible();
  expect(calls.guardianAuthorization).toBeUndefined();
});

for (const conflict of [false, true]) {
  test(conflict ? "asks before adding guest progress to an existing account" : "links a guest with the Google button and a verified nonce", async ({ page }) => {
    const calls = await installAuthFakes(page, conflict);
    await page.goto("/login");
    await page.waitForFunction(() => Boolean(localStorage.getItem("smriti.smriti-web-auth")));
    await page.getByTestId("mock-google-button").click();
    await expect.poll(() => calls.body).toBeDefined();
    expect(calls.body).toMatchObject({ id_token: "test-google-token", link_identity: true });
    const hashed = await page.evaluate(() => (window as unknown as { __clickedNonce: string }).__clickedNonce);
    expect(createHash("sha256").update(calls.body!.nonce!).digest("hex")).toBe(hashed);
    if (conflict) {
      await expect(page.getByTestId("auth-07")).toBeVisible();
      expect(calls.merges).toBe(0);
      expect(calls.finalisations).toBe(0);
      await page.getByTestId("auth-07-add").click();
      await expect(page).not.toHaveURL(/\/login/);
      expect(calls.merges).toBe(2);
      const learner = await page.evaluate(() => JSON.parse(localStorage.getItem("smriti.smriti-web-auth") ?? "{}"));
      expect(learner.user).toMatchObject({ id: parentId, is_anonymous: false });
      const token = calls.mergeAuth[0]!.replace(/^Bearer /, "");
      expect(JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()).sub).toBe(parentId);
      await page.goto("/login");
      await expect(page.getByTestId("mock-google-button")).toBeVisible();
      await expect(page).toHaveURL(/\/login/);
    } else {
      await expect.poll(() => calls.finalisations).toBe(1);
      await expect(page).not.toHaveURL(/\/login/);
    }
  });
}

test("recovers a merge after the start response is lost and the page reloads", async ({ page }) => {
  const calls = await installAuthFakes(page, true, parentId, false, false, false, false, true);
  await page.goto("/login");
  await page.waitForFunction(() => Boolean(localStorage.getItem("smriti.smriti-web-auth")));
  await page.getByTestId("mock-google-button").click();
  await page.getByTestId("auth-07-add").click();
  await expect(page.getByTestId("auth-08-pending")).toBeVisible();
  expect(calls.mergeKeys).toHaveLength(1);
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem("smriti.smriti-web-auth") ?? "{}"));
  expect(before.user).toMatchObject({ id: userId, is_anonymous: true });
  await page.reload();
  await expect.poll(() => calls.mergeKeys.length).toBe(2);
  expect(calls.mergeKeys[1]).toBe(calls.mergeKeys[0]);
  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem("smriti.smriti-web-auth") ?? "{}").user?.id)).toBe(parentId);
  await expect(page).not.toHaveURL(/\/login/);
});

test("a second tab waits for the first tab's merge and reloads the account", async ({ page, context }) => {
  let release!: () => void;
  let entered!: () => void;
  const statusStarted = new Promise<void>((resolve) => { entered = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await installAuthFakes(page, true, parentId, false, false, false, false, false, async () => { entered(); await gate; });
  await page.goto("/login");
  await page.waitForFunction(() => Boolean(localStorage.getItem("smriti.smriti-web-auth")));
  const second = await context.newPage();
  const secondCalls = await installAuthFakes(second, true);
  await second.goto("/login");
  await page.getByTestId("mock-google-button").click();
  await page.getByTestId("auth-07-add").click();
  await statusStarted;
  try {
    await second.reload();
    await expect(second.getByTestId("mock-google-button")).toBeVisible();
    expect(secondCalls.mergeKeys).toHaveLength(0);
  } finally {
    release();
  }
  await expect.poll(async () => second.evaluate(() => JSON.parse(localStorage.getItem("smriti.smriti-web-auth") ?? "{}").user?.id)).toBe(parentId);
  await second.getByTestId("mock-google-button").click();
  await expect(second).not.toHaveURL(/\/login/);
  await expect(second.getByTestId("auth-07")).toHaveCount(0);
  await second.close();
});
