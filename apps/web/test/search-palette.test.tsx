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
const SERVER_ERROR = "Search isn't working right now. Showing results on this device.";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), useNavigate: () => navigate }));
vi.mock("../src/lib/content", async (orig) => ({ ...(await orig<object>()), useCatalog: () => catalog }));

interface Fixture {
  userId: string;
  decks?: unknown[];
  palaces?: unknown[];
  notes?: unknown[];
  cards?: unknown[];
  pyqHits?: unknown[];
  gated?: boolean;
  hold?: "sims" | "local";
  serverFails?: boolean;
}

function harness(f: Fixture) {
  const analytics = { track: vi.fn() };
  const searches: string[] = [];
  const reads: string[] = [];
  const gate: { release?: () => void } = {};
  const hold: { release?: () => void } = {};
  const holdUntilReleased = () => new Promise<void>((r) => (hold.release = r));
  const client = {
    GET: async (path: string) => {
      if (path === "/v1/search") {
        searches.push(path);
        if (f.serverFails) throw new Error("search failed");
        if (f.gated) await new Promise<void>((r) => (gate.release = r));
        return { data: { hits: f.pyqHits ?? [] }, response: new Response(null, { status: 200 }) };
      }
      return { data: {}, response: new Response(null, { status: 200 }) };
    },
  };
  const services = {
    client,
    analytics,
    fetch: async (url: string) => {
      if (f.hold === "sims" && url === "/sims/index.json") await holdUntilReleased();
      return new Response(JSON.stringify({ sims: [] }), { status: 200 });
    },
    flags: { get: () => 0 },
    storage: {
      decks: {
        all: async () => {
          reads.push("decks");
          if (f.hold === "local") await holdUntilReleased();
          return store.getState().session.userId === "u1" ? f.decks ?? [] : [];
        },
      },
      cards: {
        all: async () => {
          reads.push("cards");
          return f.cards ?? [];
        },
      },
      notes: {
        all: async () => {
          reads.push("notes");
          return f.notes ?? [];
        },
      },
      palaces: {
        all: async () => {
          reads.push("palaces");
          return store.getState().session.userId === "u1" ? f.palaces ?? [] : [];
        },
      },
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
  return { analytics, wrap, store, searches, reads, gate, hold };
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

  it("reads only the decks and palaces that it searches", async () => {
    const h = harness({ userId: "u1", decks: [{ id: "d1", title: "Osmosis deck", deleted_at: null }] });
    const view = render(<SearchPalette />, { wrapper: h.wrap });
    await userEvent.type(view.getByTestId("search-input"), "Osmosis");
    expect(await view.findByTestId("search-hit-deck:d1")).toBeTruthy();
    expect(h.reads).toEqual(expect.arrayContaining(["decks", "palaces"]));
    expect(h.reads).not.toContain("cards");
    expect(h.reads).not.toContain("notes");
  });

  it("sends no server search for a formula-only query", async () => {
    const h = harness({ userId: "u1" });
    const view = render(<SearchPalette />, { wrapper: h.wrap });
    await userEvent.click(view.getByRole("radio", { name: "Formulas" }));
    await userEvent.type(view.getByTestId("search-input"), "Osmosis");
    expect(await view.findByTestId("search-empty")).toBeTruthy();
    expect(h.searches).toEqual([]);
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
    const h = harness({ userId: "u1", gated: true, pyqHits: [{ ref_kind: "pyq", ref_id: "x1", title: "Newton law", session_label: "2024", body: "" }] });
    const view = render(<SearchPalette />, { wrapper: h.wrap });
    await userEvent.type(view.getByTestId("search-input"), "Newton");
    await waitFor(() => expect(h.gate.release).toBeDefined());
    const performed = () => h.analytics.track.mock.calls.filter(([name]) => name === "search_performed");
    expect(performed()).toEqual([]);
    await act(async () => h.gate.release?.());
    await view.findByTestId("search-hit-pyq:x1");
    await waitFor(() => expect(performed()).toHaveLength(1));
    expect(performed()[0]?.[1]).toMatchObject({ result_count: 1 });
  });

  it("keeps the keyboard selection on its row when a result arrives above it", async () => {
    const h = harness({
      userId: "u1",
      gated: true,
      decks: [
        { id: "d1", title: "Osmosis deck", deleted_at: null },
        { id: "d2", title: "Osmosis deck two", deleted_at: null },
      ],
      pyqHits: [{ ref_kind: "pyq", ref_id: "x1", title: "Osmosis law", session_label: "2024", body: "" }],
    });
    const view = render(<SearchPalette />, { wrapper: h.wrap });
    await userEvent.type(view.getByTestId("search-input"), "Osmosis");
    await view.findByTestId("search-hit-deck:d1");
    await view.findByTestId("search-hit-deck:d2");
    await userEvent.keyboard("{ArrowDown}");
    const selected = () =>
      view.container.querySelector('[aria-selected="true"] [data-testid^="search-hit-"]')?.getAttribute("data-testid");
    const before = selected();
    expect(before).toMatch(/^search-hit-deck:d[12]$/);
    await waitFor(() => expect(h.gate.release).toBeDefined());
    await act(async () => h.gate.release?.());
    await view.findByTestId("search-hit-pyq:x1");
    expect(selected()).toBe(before);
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
  it("shows the spinner, not the no-results state, while the labs index loads", async () => {
    const h = harness({ userId: "u1", hold: "sims" });
    const view = render(<SearchPalette />, { wrapper: h.wrap });
    await userEvent.click(view.getByRole("radio", { name: "Labs" }));
    await userEvent.type(view.getByTestId("search-input"), "Osmosis");
    expect(await view.findByRole("status")).toBeTruthy();
    expect(view.queryByTestId("search-empty")).toBeNull();
    await act(async () => h.hold.release?.());
    expect(await view.findByTestId("search-empty")).toBeTruthy();
  });

  it("shows the spinner, not the no-results state, while the device memory loads on Mine", async () => {
    const h = harness({ userId: "u1", hold: "local" });
    const view = render(<SearchPalette />, { wrapper: h.wrap });
    await userEvent.click(view.getByRole("radio", { name: "Mine" }));
    await userEvent.type(view.getByTestId("search-input"), "Osmosis");
    expect(await view.findByRole("status")).toBeTruthy();
    expect(view.queryByTestId("search-empty")).toBeNull();
    await act(async () => h.hold.release?.());
    expect(await view.findByTestId("search-empty")).toBeTruthy();
  });

  it("shows the server error only while a server scope is active", async () => {
    const h = harness({ userId: "u1", serverFails: true });
    const view = render(<SearchPalette />, { wrapper: h.wrap });
    await userEvent.type(view.getByTestId("search-input"), "Newton");
    expect(await view.findByText(SERVER_ERROR)).toBeTruthy();
    await userEvent.click(view.getByRole("radio", { name: "Labs" }));
    await waitFor(() => expect(view.queryByText(SERVER_ERROR)).toBeNull());
  });
});
