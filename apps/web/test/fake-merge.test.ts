import { expect, it } from "vitest";

import { createFakeApi } from "../src/dev/fake-api";

it("replays a merge request with the same key and device", async () => {
  const api = createFakeApi({ baseUrl: "http://fake.test", contentBaseUrl: "/c", loadContent: async () => null });
  const post = async (path: string, body: object, token?: string, headers: Record<string, string> = {}) => {
    const response = await api.intercept(new Request(`http://fake.test${path}`, {
      method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: JSON.stringify(body),
    }));
    if (!response) throw new Error("missing fake route");
    return response;
  };
  const account = await (await post("/v1/dev/auth/google", { email: "merge@example.test", name: "Learner" })).json() as { access_token: string };
  const guest = await (await post("/v1/dev/auth/anonymous", {})).json() as { access_token: string };
  const device = crypto.randomUUID();
  const intent = await (await post("/v1/account/merge-intents", { has_unsent_events: false }, guest.access_token, { "X-Device-Id": device })).json() as { merge_intent: string };
  const body = { merge_intent: intent.merge_intent, include_progress: true };
  const headers = { "X-Device-Id": device, "Idempotency-Key": "same-request" };
  const first = await post("/v1/account/merges", body, account.access_token, headers);
  const second = await post("/v1/account/merges", body, account.access_token, headers);
  expect(first.status).toBe(202);
  expect(second.status).toBe(202);
  expect(await second.json()).toEqual(await first.json());
  expect((await post("/v1/account/merges", body, account.access_token, { ...headers, "X-Device-Id": crypto.randomUUID() })).status).toBe(403);
});
