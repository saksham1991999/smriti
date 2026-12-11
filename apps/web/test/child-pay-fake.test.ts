import { describe, expect, it } from "vitest";
import { getResponse } from "msw";
import { createChildPayHandlers } from "../src/dev/fake-api/childPay";
import type { FakeDbData, FakeUser } from "../src/dev/fake-api/state";

describe("PAY-17 fake link page", () => {
  it("gives Pro only after the test approve step, not when checkout starts", async () => {
    const now = Date.parse("2026-10-30T04:30:00.000Z");
    const user = { id: "child", name: "Aarav Shah", version: 1, introClaimed: false, isAnonymous: false, events: [], entitlement: { plan: "free", pro_until: null, status: "active" } } as unknown as FakeUser;
    const data = { users: { [user.id]: user }, payLinks: { tok: { userId: user.id, expiresAt: now + 48 * 3_600_000, status: "open" } } } as unknown as FakeDbData;
    const handlers = createChildPayHandlers({
      url: (p) => `http://api.test${p}`,
      now: () => now,
      db: () => data,
      save: () => undefined,
      problem: (status, code) => new Response(JSON.stringify({ code }), { status, headers: { "Content-Type": "application/json" } }),
    });
    const call = (path: string, method = "GET", body?: unknown) =>
      getResponse(handlers, new Request(`http://api.test${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { "Content-Type": "application/json" } }));
    const view = async () => (await (await call("/v1/billing/child-payment-links/tok"))!.json()) as { status: string };

    const start = await call("/v1/billing/child-payment-links/tok/subscription", "POST");
    expect(start?.status).toBe(200);
    const { subscription_id } = (await start!.json()) as { subscription_id: string };
    expect(await view()).toMatchObject({ status: "open" });
    expect(user.entitlement.plan).toBe("free");

    expect((await call("/v1/dev/billing/approve", "POST", { subscription_id, link_token: "tok" }))?.status).toBe(200);
    expect(await view()).toMatchObject({ status: "already_pro" });
    expect(user.entitlement.plan).toBe("pro");
  });

  it("does not approve a subscription that is not bound to the link", async () => {
    const now = Date.parse("2026-10-30T04:30:00.000Z");
    const user = { id: "child", name: "Aarav Shah", version: 1, introClaimed: false, isAnonymous: false, events: [], entitlement: { plan: "free", pro_until: null, status: "active" } } as unknown as FakeUser;
    const data = { users: { [user.id]: user }, payLinks: { tok: { userId: user.id, expiresAt: now + 48 * 3_600_000, status: "open" } } } as unknown as FakeDbData;
    const handlers = createChildPayHandlers({
      url: (p) => `http://api.test${p}`,
      now: () => now,
      db: () => data,
      save: () => undefined,
      problem: (status, code) => new Response(JSON.stringify({ code }), { status, headers: { "Content-Type": "application/json" } }),
    });
    const call = (path: string, method = "GET", body?: unknown) =>
      getResponse(handlers, new Request(`http://api.test${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { "Content-Type": "application/json" } }));
    const view = async () => (await (await call("/v1/billing/child-payment-links/tok"))!.json()) as { status: string };

    expect((await call("/v1/billing/child-payment-links/tok/subscription", "POST"))?.status).toBe(200);
    expect((await call("/v1/dev/billing/approve", "POST", { link_token: "tok" }))?.status).toBe(422);
    expect((await call("/v1/dev/billing/approve", "POST", { subscription_id: "ab", link_token: "tok" }))?.status).toBe(422);
    const res = await call("/v1/dev/billing/approve", "POST", { subscription_id: "sub_other", link_token: "tok" });
    expect(res?.status).toBe(404);
    expect(await res!.json()).toEqual({ code: "subscription_not_found" });
    expect(await view()).toMatchObject({ status: "open" });
    expect(user.entitlement.plan).toBe("free");
  });
});
