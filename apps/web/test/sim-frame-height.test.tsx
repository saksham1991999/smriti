/** The sim frame takes the sim's reported content height (sim-bridge `resize`), clamped. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { UIProvider } from "@smriti/ui-web";
import { ServicesProvider } from "../src/boot/context";
import type { Services } from "../src/boot/services";
import { SimFrame, simFrameHeight } from "../src/components/SimFrame";
import { I18nProvider, preloadLocale } from "../src/lib/i18n";

beforeAll(() => preloadLocale("en"));

describe("simFrameHeight", () => {
  it("keeps the aspect box until the sim reports, then clamps to the box and 2.5 viewports", () => {
    expect(simFrameHeight(null, 328, 3 / 4, 740)).toBeNull();
    expect(simFrameHeight(0, 328, 3 / 4, 740)).toBeNull();
    expect(simFrameHeight(Number.NaN, 328, 3 / 4, 740)).toBeNull();
    // A 360 px phone: the sim's 1166 px page fits the frame, no inner scroll.
    expect(simFrameHeight(1166, 328, 3 / 4, 740)).toBe(1166);
    // Never shorter than the aspect box (no shrink below the first size).
    expect(simFrameHeight(100, 328, 3 / 4, 740)).toBe(246);
    // A runaway value stops at 2.5 viewports.
    expect(simFrameHeight(50_000, 328, 3 / 4, 740)).toBe(1850);
  });
});

describe("SimFrame resize", () => {
  it("uses the aspect box with no message, and the reported height after the first one", async () => {
    const services = {
      fetch: async () => new Response(JSON.stringify({ sims: [{ id: "collision-track", version: "1.0.1", entry: "index.html" }] }), { status: 200, headers: { "content-type": "application/json" } }),
    } as unknown as Services;
    render(
      <ServicesProvider services={services}>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <I18nProvider brand={{ en: "Smriti", hi: "स्मृति" }}>
            <UIProvider locale="en">
              <SimFrame simId="collision-track" title="Collision" />
            </UIProvider>
          </I18nProvider>
        </QueryClientProvider>
      </ServicesProvider>,
    );
    const frame = screen.getByTestId("sim-frame");
    const iframe = screen.getByTitle(/Collision/) as HTMLIFrameElement;
    await waitFor(() => expect(iframe.getAttribute("src")).toBe("/sims/collision-track/1.0.1/index.html"));
    expect(frame.style.aspectRatio).toBe("4 / 3");
    expect(frame.dataset.height).toBeUndefined();
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data: { ns: "smriti.sim", v: 1, type: "resize", payload: { height: 900 } }, origin: "null", source: iframe.contentWindow }));
    });
    await waitFor(() => expect(frame.dataset.height).toBe("900"));
    expect(frame.style.height).toBe("900px");
    expect(frame.style.aspectRatio).toBe("");
  });
});
