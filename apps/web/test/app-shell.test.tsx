/**
 * The web shell's screen descriptor lists the routes the shell exits to. While the Friends tab is shown,
 * its route is one of them, in the same order as the tabs.
 */
import type { ReactNode } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { UIProvider } from "@smriti/ui-web";
import type { ScreenDescriptor } from "@smriti/tokens/ui";
import { ServicesProvider } from "../src/boot/context";
import type { Services } from "../src/boot/services";
import { ensureNamespaces, I18nProvider, preloadLocale } from "../src/lib/i18n";
import { AppShell } from "../src/shell/AppShell";

const hoisted = vi.hoisted(() => ({ friends: false, descriptors: [] as ScreenDescriptor[] }));

vi.mock("@tanstack/react-router", async (orig) => ({
  ...(await orig<object>()),
  Outlet: () => null,
  useNavigate: () => () => undefined,
  useRouterState: (opts: { select: (s: unknown) => unknown }) => opts.select({ location: { pathname: "/learn" } }),
}));
vi.mock("../src/lib/queries", async (orig) => ({
  ...(await orig<object>()),
  useConfig: () => ({ data: { flags: { "feature.friends": hoisted.friends } } }),
}));
vi.mock("@smriti/app-core/react", async (orig) => ({ ...(await orig<object>()), useStreak: () => null }));
vi.mock("@smriti/ui-web", async (orig) => ({
  ...(await orig<object>()),
  ScreenFrame: ({ descriptor, children }: { descriptor: ScreenDescriptor; children: ReactNode }) => {
    hoisted.descriptors.push(descriptor);
    return children;
  },
}));

const services = { variant: { appName: { en: "Smriti", hi: "स्मृति" } }, analytics: { track: () => undefined } } as unknown as Services;

beforeAll(async () => {
  await preloadLocale("en");
  await ensureNamespaces(["learn"], "en");
});

function renderShell(friends: boolean): ScreenDescriptor {
  hoisted.friends = friends;
  hoisted.descriptors.length = 0;
  render(
    <ServicesProvider services={services}>
      <I18nProvider brand={{ en: "Smriti", hi: "स्मृति" }}>
        <UIProvider locale="en">
          <AppShell />
        </UIProvider>
      </I18nProvider>
    </ServicesProvider>,
  );
  return hoisted.descriptors[hoisted.descriptors.length - 1] as ScreenDescriptor;
}

describe("web shell descriptor (WEB-SHELL)", () => {
  it("lists the Friends route among its exit routes while the Friends tab is shown", () => {
    expect(renderShell(true).exitRoutes).toEqual(["/learn", "/labs", "/practice", "/friends", "/me"]);
  });

  it("lists only the four tab routes while the Friends tab is off", () => {
    expect(renderShell(false).exitRoutes).toEqual(["/learn", "/labs", "/practice", "/me"]);
  });
});
