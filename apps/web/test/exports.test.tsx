/**
 * The ME-23 exports panel: a ready book opens through its signed link, a data copy is requested
 * once and shows while it is made, and past the daily limit the notice says so.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ApiError } from "@smriti/api-client";
import { createAppStore } from "@smriti/app-core";
import { AppStoreProvider } from "@smriti/app-core/react";
import { ServicesProvider } from "../src/boot/context";
import type { Services } from "../src/boot/services";
import { ensureNamespaces, I18nProvider, preloadLocale } from "../src/lib/i18n";
import { ExportsPanel } from "../src/screens/me/Exports";

const BOOK = {
  id: "e1",
  kind: "pdf_book" as const,
  template: "formula_sheet",
  status: "ready" as const,
  pages: 4,
  bytes: 120_000,
  requested_at: "2026-11-04T10:00:00Z",
  completed_at: "2026-11-04T10:01:00Z",
  expires_at: "2026-12-04T10:01:00Z",
  url: null,
};

function harness(opts: {
  exports?: unknown[];
  detail?: unknown;
  postData?: () => Promise<unknown>;
}) {
  const calls: string[] = [];
  // The fake keeps state like the server: the data copy joins the list once requested.
  const rows: unknown[] = [...(opts.exports ?? [])];
  const queued = { ...BOOK, id: "e2", kind: "data_export", status: "queued", pages: null, bytes: null, completed_at: null, expires_at: null };
  const client = {
    GET: (path: string) => {
      calls.push(path);
      const data =
        path === "/v1/exports"
          ? { exports: rows }
          : path === "/v1/exports/{export_id}"
            ? opts.detail
            : {};
      return Promise.resolve({ data, response: new Response(null, { status: 200 }) });
    },
    POST: (path: string) => {
      calls.push(path);
      if (path !== "/v1/exports/data") return Promise.resolve({ data: {}, response: new Response(null, { status: 200 }) });
      if (opts.postData) return opts.postData();
      rows.push(queued);
      return Promise.resolve({ data: queued, response: new Response(null, { status: 202 }) });
    },
  };
  const services = { client } as unknown as Services;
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
  return { calls, wrap };
}

beforeEach(async () => {
  await preloadLocale("en");
  await ensureNamespaces(["me_money"], "en");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the exports panel (ME-23)", () => {
  it("lists a ready book and opens its signed link", async () => {
    const h = harness({ exports: [BOOK], detail: { ...BOOK, url: "https://files.example.test/book.pdf" } });
    const opened = vi.spyOn(window, "open").mockReturnValue(null);
    const view = render(<ExportsPanel />, { wrapper: h.wrap });
    await waitFor(() => expect(view.getByText("PDF book")).toBeTruthy());
    expect(view.getByText(/4 pages/)).toBeTruthy();
    await userEvent.click(view.getByRole("button", { name: "Open" }));
    await waitFor(() => expect(opened).toHaveBeenCalledWith("https://files.example.test/book.pdf", "_blank", "noopener"));
    expect(h.calls).toContain("/v1/exports/{export_id}");
  });

  it("asks for a copy of the data and shows it while it is made", async () => {
    const h = harness({});
    const view = render(<ExportsPanel />, { wrapper: h.wrap });
    await waitFor(() => expect(view.getByTestId("request-data-copy")).toBeTruthy());
    await waitFor(() => expect(view.getByText("No books yet.")).toBeTruthy());
    await userEvent.click(view.getByTestId("request-data-copy"));
    await waitFor(() => expect(view.getByText("Copy of my data")).toBeTruthy());
    expect(view.getByText("Making your book. We'll tell you when it's ready.")).toBeTruthy();
    expect(h.calls).toContain("/v1/exports/data");
  });

  it("says so when the daily copy limit is reached", async () => {
    const h = harness({
      postData: () =>
        Promise.reject(
          new ApiError({ type: "about:blank", status: 429, code: "export_limit", title: "Limit", detail: "One a day" }),
        ),
    });
    const view = render(<ExportsPanel />, { wrapper: h.wrap });
    await waitFor(() => expect(view.getByTestId("request-data-copy")).toBeTruthy());
    await userEvent.click(view.getByTestId("request-data-copy"));
    await waitFor(() => expect(view.getByText("You can ask for one copy a day. Try again tomorrow.")).toBeTruthy());
  });
});
