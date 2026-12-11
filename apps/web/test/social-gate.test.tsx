/**
 * The social gate as hooks: a guest makes no call at all; a minor without the guardian's `social`
 * scope gets only the gate, never the overview; once the gate passes, the overview loads.
 */
import { describe, expect, it } from "vitest";
import { act, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { createAppStore } from "@smriti/app-core";
import { AppStoreProvider } from "@smriti/app-core/react";
import { ServicesProvider } from "../src/boot/context";
import type { Services } from "../src/boot/services";
import { clearAccountQueries, qk } from "../src/lib/queries";
import { sk, useSocialGate, useSocialQuery } from "../src/lib/social";

function harness(gateState: string, isGuest: boolean) {
  const calls: string[] = [];
  const reply = (path: string) => {
    calls.push(path);
    const data = path === "/v1/social/gate" ? { state: gateState, features: ["friends"], first_visit: false } : { gate: { state: "ok" }, me: {}, inbox_unread: 2 };
    return Promise.resolve({ data, response: new Response(null, { status: 200 }) });
  };
  const services = { client: { GET: reply } } as unknown as Services;
  const store = createAppStore();
  store.getState().setSession({ isGuest, userId: "u1" });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <AppStoreProvider store={store}>
        <ServicesProvider services={services}>{children}</ServicesProvider>
      </AppStoreProvider>
    </QueryClientProvider>
  );
  return { calls, wrap, qc };
}

function Probe() {
  const g = useSocialGate();
  const o = useSocialQuery(sk.overview, (c) => c.GET("/v1/social/overview").then((r) => r.data));
  return <p data-testid="out">{`${g.gate?.state ?? "pending"}:${o.data ? "overview" : "none"}`}</p>;
}

describe("useSocialGate and useSocialQuery", () => {
  it("makes no call for a guest", async () => {
    const h = harness("ok", true);
    const view = render(<Probe />, { wrapper: h.wrap });
    await waitFor(() => expect(view.getByTestId("out").textContent).toBe("guest:none"));
    expect(h.calls).toEqual([]);
  });

  it("asks only the gate for a minor without consent, and keeps nothing social", async () => {
    const h = harness("minor_no_consent", false);
    h.qc.setQueryData(sk.feed, [{ id: "stale" }]);
    const view = render(<Probe />, { wrapper: h.wrap });
    await waitFor(() => expect(view.getByTestId("out").textContent).toBe("minor_no_consent:none"));
    await new Promise((r) => setTimeout(r, 50));
    expect(h.calls).toEqual(["/v1/social/gate"]);
    expect(h.qc.getQueryData(sk.feed)).toBeUndefined();
  });

  it("loads social data once the gate passes", async () => {
    const h = harness("ok", false);
    const view = render(<Probe />, { wrapper: h.wrap });
    await waitFor(() => expect(view.getByTestId("out").textContent).toBe("ok:overview"));
    expect(h.calls).toEqual(["/v1/social/gate", "/v1/social/overview"]);
  });
});

describe("a second account on the same tab (review V1b)", () => {
  it("never shows the first account's social data, even before its own arrives", async () => {
    let who = "u1";
    const GET = (path: string) => {
      if (path === "/v1/social/gate") return Promise.resolve({ data: { state: "ok", features: ["friends"], first_visit: false }, response: new Response(null, { status: 200 }) });
      if (who === "u2") return new Promise(() => undefined); // B's overview is slow
      return Promise.resolve({ data: { gate: { state: "ok" }, me: {}, inbox_unread: 7 }, response: new Response(null, { status: 200 }) });
    };
    const services = { client: { GET } } as unknown as Services;
    const store = createAppStore();
    store.getState().setSession({ isGuest: false, userId: "u1" });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>
        <AppStoreProvider store={store}>
          <ServicesProvider services={services}>{children}</ServicesProvider>
        </AppStoreProvider>
      </QueryClientProvider>
    );
    const a = render(<Probe />, { wrapper: wrap });
    await waitFor(() => expect(a.getByTestId("out").textContent).toBe("ok:overview"));
    a.unmount();
    act(() => store.getState().setSession({ isGuest: true, userId: "guest1" }));
    act(() => store.getState().setSession({ isGuest: false, userId: "u2" }));
    who = "u2";
    const b = render(<Probe />, { wrapper: wrap });
    await waitFor(() => expect(b.getByTestId("out").textContent).toBe("ok:none"));
    await new Promise((r) => setTimeout(r, 50));
    expect(b.getByTestId("out").textContent).toBe("ok:none");
  });

  it("drops every social and Parent mode query, and the link codes, at sign-in and sign-out", async () => {
    const h = harness("ok", false);
    const view = render(<Probe />, { wrapper: h.wrap });
    await waitFor(() => expect(view.getByTestId("out").textContent).toBe("ok:overview"));
    h.qc.setQueryData(["parent", "dashboard"], { learners: [] });
    h.qc.setQueryData(["exports", "list", "u1"], { exports: [{ id: "e1" }] });
    localStorage.setItem("smriti.parent.link-codes", JSON.stringify({ g1: { r1: { code: "ABCD1234", link: "x" } } }));
    clearAccountQueries();
    expect(h.qc.getQueryCache().findAll({ queryKey: qk.social })).toHaveLength(0);
    expect(h.qc.getQueryData(["parent", "dashboard"])).toBeUndefined();
    expect(h.qc.getQueryData(["exports", "list", "u1"])).toBeUndefined();
    expect(localStorage.getItem("smriti.parent.link-codes")).toBeNull();
  });
});
