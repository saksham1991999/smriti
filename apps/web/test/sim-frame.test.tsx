import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { UIProvider } from "@smriti/ui-web";
import { ServicesProvider } from "../src/boot/context";
import type { Services } from "../src/boot/services";
import { SimFrame } from "../src/components/SimFrame";
import { I18nProvider, preloadLocale } from "../src/lib/i18n";

beforeAll(() => preloadLocale("en"));

/** Sims live at /sims/{id}/{version}/ (the CDN layout); the version comes from /sims/index.json. */
function wrap(index: unknown) {
  const fetched: string[] = [];
  const services = {
    fetch: async (url: string) => {
      fetched.push(url);
      return new Response(JSON.stringify(index), { status: 200, headers: { "content-type": "application/json" } });
    },
  } as unknown as Services;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <ServicesProvider services={services}>
      <QueryClientProvider client={client}>
        <I18nProvider brand={{ en: "Smriti", hi: "स्मृति" }}>
          <UIProvider locale="en">
            <SimFrame simId="simple-pendulum" title="Pendulum" />
          </UIProvider>
        </I18nProvider>
      </QueryClientProvider>
    </ServicesProvider>,
  );
  return fetched;
}

describe("SimFrame", () => {
  it("loads the sim's current version folder from the index", async () => {
    const fetched = wrap({ sims: [{ id: "simple-pendulum", version: "1.0.0", entry: "index.html" }] });
    const frame = screen.getByTitle(/Pendulum/) as HTMLIFrameElement;
    await waitFor(() => expect(frame.getAttribute("src")).toBe("/sims/simple-pendulum/1.0.0/index.html"));
    expect(fetched).toEqual(["/sims/index.json"]);
  });

  it("shows the load error when the index does not list the sim", async () => {
    wrap({ sims: [] });
    await waitFor(() => expect(screen.getByTestId("sim-frame").getAttribute("data-status")).toBe("failed"));
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});
