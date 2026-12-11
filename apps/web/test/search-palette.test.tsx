/**
 * The HOME-05 search palette: the PYQ group's "See all" opens the PYQ scope with every matching
 * question, not the personal decks.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { createAppStore } from "@smriti/app-core";
import { AppStoreProvider } from "@smriti/app-core/react";
import { ServicesProvider } from "../src/boot/context";
import type { Services } from "../src/boot/services";
import { ensureNamespaces, I18nProvider, preloadLocale } from "../src/lib/i18n";
import { SearchPalette } from "../src/screens/home/Search";

const navigate = vi.hoisted(() => vi.fn());
const catalog = vi.hoisted(() => ({ data: { profile: "test", baseUrl: "http://fixture.test/" }, subjects: [] }));

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), useNavigate: () => navigate }));
vi.mock("../src/lib/content", async (orig) => ({ ...(await orig<object>()), useCatalog: () => catalog }));

const pyqHits = [1, 2, 3, 4].map((n) => ({ ref_kind: "pyq", ref_id: `q${n}`, title: `Newton question ${n}`, session_label: "2024", body: "" }));

function harness() {
  const services = {
    client: {
      GET: async (path: string) => ({
        data: path === "/v1/search" ? { hits: pyqHits } : {},
        response: new Response(null, { status: 200 }),
      }),
    },
    analytics: { track: vi.fn() },
    fetch: async () => new Response(JSON.stringify({ sims: [] }), { status: 200 }),
    flags: { get: () => 0 },
    storage: { decks: { all: async () => [] } },
  } as unknown as Services;
  const store = createAppStore();
  store.getState().setSession({ isGuest: false, userId: "u1" });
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
  return { wrap };
}

beforeEach(async () => {
  navigate.mockClear();
  await preloadLocale("en");
  await ensureNamespaces(["learn"], "en");
});

describe("the search palette (HOME-05)", () => {
  it("opens the PYQ scope from the PYQ group's See all", async () => {
    const view = render(<SearchPalette />, { wrapper: harness().wrap });
    await userEvent.type(view.getByTestId("search-input"), "Newton");
    expect(await view.findByTestId("search-hit-pyq:q3")).toBeTruthy();
    expect(view.queryByTestId("search-hit-pyq:q4")).toBeNull();
    await userEvent.click(view.getByRole("button", { name: "See all 4" }));
    expect(view.getByRole("radio", { name: "PYQs" }).getAttribute("aria-checked")).toBe("true");
    expect(await view.findByTestId("search-hit-pyq:q4")).toBeTruthy();
  });
});
