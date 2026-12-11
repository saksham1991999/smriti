/**
 * SOC-01 names a guest's locked screen `signedOut` (sign in), not `minorGuardianGate` (guardian consent),
 * so UX QA selectors and state reports tell the two locks apart.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { createAppStore } from "@smriti/app-core";
import { AppStoreProvider } from "@smriti/app-core/react";
import { ServicesProvider } from "../src/boot/context";
import type { Services } from "../src/boot/services";
import { ensureNamespaces, I18nProvider, preloadLocale } from "../src/lib/i18n";
import { Friends } from "../src/screens/social/Friends";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), useNavigate: () => vi.fn() }));

function wrap(isGuest: boolean) {
  const client = { GET: vi.fn(() => Promise.reject(new Error("no social call expected"))) };
  const services = { client, analytics: { track: vi.fn() }, flags: { get: () => 0 } } as unknown as Services;
  const store = createAppStore();
  store.getState().setSession({ isGuest, userId: isGuest ? null : "u1" });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <AppStoreProvider store={store}>
        <ServicesProvider services={services}>
          <I18nProvider brand={{ en: "Smriti", hi: "स्मृति" }}>{children}</I18nProvider>
        </ServicesProvider>
      </AppStoreProvider>
    </QueryClientProvider>
  );
}

beforeEach(async () => {
  await preloadLocale("en");
  await ensureNamespaces(["tutor_social"], "en");
});

describe("the Friends tab state (SOC-01)", () => {
  it("names a guest's locked screen signedOut, not minorGuardianGate", async () => {
    const view = render(<Friends />, { wrapper: wrap(true) });
    await waitFor(() => expect(view.getByTestId("soc-02")).toBeTruthy());
    expect(view.getByTestId("soc-01").getAttribute("data-state")).toBe("signedOut");
  });
});
