/**
 * The HOME-05 search palette: a palace result opens that palace (SRCH-28), a retained query never shows the
 * previous account's private items (SRCH-45), and search_performed counts the results once they settle (SRCH-26).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { createAppStore } from "@smriti/app-core";
import { AppStoreProvider } from "@smriti/app-core/react";
import { ServicesProvider } from "../src/boot/context";
import type { Services } from "../src/boot/services";
import { ensureNamespaces, I18nProvider, preloadLocale } from "../src/lib/i18n";
import { jsonText, SearchPalette } from "../src/screens/home/Search";

const navigate = vi.hoisted(() => vi.fn());
const catalog = vi.hoisted(() => ({ data: { profile: "test", baseUrl: "http://fixture.test/" }, subjects: [] }));

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), useNavigate: () => navigate }));
vi.mock("../src/lib/content", async (orig) => ({ ...(await orig<object>()), useCatalog: () => catalog }));

interface Fixture {
  userId: string;
  decks?: unknown[];
  palaces?: unknown[];
  notes?: unknown[];
  cards?: unknown[];
  pyqHits?: unknown[];
  server?: Promise<void>;
}

function harness(f: Fixture) {
  const analytics = { track: vi.fn() };
  const client = {
    GET: async (path: string) => {
      if (path === "/v1/search") {
        await f.server;
        return { data: { hits: f.pyqHits ?? [] }, response: new Response(null, { status: 200 }) };
      }
      return { data: {}, response: new Response(null, { status: 200 }) };
    },
  };
  const services = {
    client,
    analytics,
    fetch: async () => new Response(JSON.stringify({ sims: [] }), { status: 200 }),
    flags: { get: () => 0 },
    storage: {
      decks: { all: async () => (store.getState().session.userId === "u1" ? f.decks ?? [] : []) },
      cards: { all: async () => f.cards ?? [] },
      notes: { all: async () => f.notes ?? [] },
      palaces: { all: async () => (store.getState().session.userId === "u1" ? f.palaces ?? [] : []) },
    },
  } as unknown as Services;
  const store = createAppStore();
  store.getState().setSession({ isGuest: false, userId: f.userId });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <AppStoreProvider store={store}>
        <ServicesProvider services={services}>
          <I18nProvider brand={{ en: "Smriti", hi: "स्मृति" }}>{children}</I18nProvider>
        </ServicesProvider>
      </AppStoreProvider>
    </QueryClientProvider>
  );
  return { analytics, wrap, store };
}

beforeEach(async () => {
  navigate.mockClear();
  await preloadLocale("en");
  await ensureNamespaces(["learn"], "en");
});

describe("the search palette (HOME-05)", () => {
  it("does not offer notes or cards, which have no web screen to open them on", async () => {
    const h = harness({
      userId: "u1",
      decks: [{ id: "d1", title: "Osmosis deck", deleted_at: null }],
      notes: [{ id: "n1", title: "Osmosis note", deleted_at: null }],
      cards: [{ id: "c1", front: { text: "Osmosis card" }, deleted_at: null }],
    });
    const view = render(<SearchPalette />, { wrapper: h.wrap });
    await userEvent.type(view.getByTestId("search-input"), "Osmosis");
    await view.findByTestId("search-hit-deck:d1");
    expect(view.queryByTestId("search-hit-note:n1")).toBeNull();
    expect(view.queryByTestId("search-hit-card:c1")).toBeNull();
  });

  it("reads the text of a copied shared card", () => {
    expect(jsonText({ text: "Mitochondria" }, "en")).toBe("Mitochondria");
  });

  it("opens a palace result on that palace", async () => {
    const h = harness({ userId: "u1", palaces: [{ id: "p1", name: "Ancient Rome", deleted_at: null }] });
    const view = render(<SearchPalette />, { wrapper: h.wrap });
    await userEvent.type(view.getByTestId("search-input"), "Rome");
    await userEvent.click(await view.findByTestId("search-hit-palace:p1"));
    expect(navigate).toHaveBeenCalledWith({ to: "/memory/palaces/$palaceId", params: { palaceId: "p1" } });
  });

  it("does not show the previous account's private items after an account switch", async () => {
    const h = harness({ userId: "u1", decks: [{ id: "d1", title: "Private deck", deleted_at: null }] });
    const view = render(<SearchPalette />, { wrapper: h.wrap });
    await userEvent.type(view.getByTestId("search-input"), "Private");
    await view.findByTestId("search-hit-deck:d1");
    act(() => h.store.getState().setSession({ isGuest: false, userId: "u2" }));
    await waitFor(() => expect(view.getByTestId("search-empty")).toBeTruthy());
    expect(view.queryByTestId("search-hit-deck:d1")).toBeNull();
  });

  it("records search_performed with the results that have settled", async () => {
    let release!: () => void;
    const server = new Promise<void>((r) => (release = r));
    const h = harness({ userId: "u1", server, pyqHits: [{ ref_kind: "pyq", ref_id: "x1", title: "Newton law", session_label: "2024", body: "" }] });
    const view = render(<SearchPalette />, { wrapper: h.wrap });
    await userEvent.type(view.getByTestId("search-input"), "Newton");
    await new Promise((r) => setTimeout(r, 400));
    const performed = () => h.analytics.track.mock.calls.filter(([name]) => name === "search_performed");
    expect(performed()).toEqual([]);
    await act(async () => release());
    await view.findByTestId("search-hit-pyq:x1");
    await waitFor(() => expect(performed()).toHaveLength(1));
    expect(performed()[0]?.[1]).toMatchObject({ result_count: 1 });
  });

  it("shows the no-results state when no manifest is published", async () => {
    const saved = catalog.data;
    catalog.data = null as never;
    try {
      const h = harness({ userId: "u1" });
      const view = render(<SearchPalette />, { wrapper: h.wrap });
      await userEvent.type(view.getByTestId("search-input"), "xyz");
      expect(await view.findByTestId("search-empty")).toBeTruthy();
    } finally {
      catalog.data = saved;
    }
  });
});
