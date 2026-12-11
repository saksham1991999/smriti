import { useEffect, useMemo } from "react";
import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { createFlags } from "@smriti/config";
import type { ScreenDescriptor } from "@smriti/tokens/ui";
import {
  IconButton,
  SidebarNav,
  ScreenFrame,
  StreakPill,
  TabBar,
  Text,
  type NavItem,
} from "@smriti/ui-web";
import { useStreak } from "@smriti/app-core/react";
// Below 48 px the mark drops its rays: the favicon version (DESIGN.md §12, brand/logo/README.md).
import faviconMark from "../../../../brand/logo/svg/smriti-favicon.svg?url";
import { useServices } from "../boot/context";
import { ensureNamespaces, useI18n } from "../lib/i18n";
import { useConfig } from "../lib/queries";
import { resolvedDark, useTheme } from "../lib/theme";

const TABS = [
  { key: "learn", to: "/learn", icon: "House", label: "learn:WEB-01.tab_learn" },
  { key: "labs", to: "/labs", icon: "Flask", label: "learn:WEB-01.tab_labs" },
  { key: "practice", to: "/practice", icon: "Exam", label: "learn:WEB-01.tab_practice" },
  { key: "me", to: "/me", icon: "UserCircle", label: "learn:WEB-01.tab_me" },
] as const;
/** The Friends tab (SOC-01), between Practice and Me, while `feature.friends` is on (R46, as mobile). */
const FRIENDS_TAB = { key: "friends", to: "/friends", icon: "UsersThree", label: "tutor_social:SOC-01.title" } as const;
const SHELL_DESCRIPTOR: ScreenDescriptor = {
  id: "WEB-SHELL",
  area: "Shared chrome",
  phase: "1",
  route: "/",
  primaryAction: "Navigate to a learning area",
  entryRoutes: ["/"],
  exitRoutes: TABS.map((x) => x.to),
  platforms: ["web"],
  locales: ["en", "hi"],
  localeKeys: [],
  states: { ready: "required", loading: "optional", empty: "optional", error: "optional", offline: "optional", proLocked: "optional", minorGuardianGate: "optional", permissionDenied: "optional", signedOut: "optional", notFound: "optional" },
  deepLinks: [],
  analyticsEvents: [],
  assetSlots: ["neutral", "pet"],
};

/** EN/HI and light/Night Colour switches (WEB-01), on every shell screen. */
export function LocaleThemeToggles({ className }: { className?: string }) {
  const { t, locale, setLocale } = useI18n();
  const mode = useTheme((s) => s.mode);
  const setMode = useTheme((s) => s.setMode);
  const s = useServices();
  const dark = resolvedDark(mode);
  return (
    <div className={`flex items-center gap-1 ${className ?? ""}`}>
      <button
        type="button"
        onClick={() => setLocale(locale === "en" ? "hi" : "en")}
        aria-label={locale === "en" ? t("learn:WEB-01.language_button_a11y") : undefined}
        lang={locale === "en" ? "hi" : "en"}
        data-testid="locale-toggle"
        className="h-10 rounded-full px-3 text-label font-bold text-primary-text outline-none hover:bg-surface-sunken focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        {locale === "en" ? t("learn:WEB-01.language_button") : "English"}
      </button>
      <IconButton
        icon={dark ? "Sun" : "Moon"}
        label={dark ? t("learn:WEB-01.theme_light_a11y") : t("learn:WEB-01.theme_dark_a11y")}
        testID="theme-toggle"
        onPress={() => {
          const next = dark ? "light" : "dark";
          setMode(next);
          s.analytics.track("theme_changed", { mode: next });
        }}
      />
    </div>
  );
}

/** The four-tab shell (R46): bottom tabs under 600 px, a sidebar from 600 px. */
export function AppShell() {
  const { t, locale, translator } = useI18n();
  const navigate = useNavigate();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const streak = useStreak();
  const s = useServices();
  const config = useConfig().data;
  const friends = useMemo(() => createFlags(config?.flags ?? {}).get("feature.friends"), [config]);
  const tabs = friends ? [...TABS.slice(0, 3), FRIENDS_TAB, ...TABS.slice(3)] : TABS;
  // The Friends label lives in the social catalogue, which the shell doesn't load at boot.
  useEffect(() => {
    if (friends) void ensureNamespaces(["tutor_social"]).catch(() => undefined);
  }, [friends]);
  // Social pages without the Friends tab (flag off) mark no tab rather than Learn.
  const active = tabs.find((x) => path.startsWith(x.to))?.key ?? (path.startsWith("/friends") ? "" : "learn");
  // The exit routes follow the tabs, so the Friends route is listed while its tab is shown.
  const descriptor: ScreenDescriptor = { ...SHELL_DESCRIPTOR, exitRoutes: tabs.map((x) => x.to) };
  const items: NavItem[] = tabs.map((x) => ({ key: x.key, label: x.key === "friends" && !translator.exists(x.label) ? "" : t(x.label), icon: x.icon }));
  const go = (key: string) => {
    const tab = tabs.find((x) => x.key === key);
    if (tab) void navigate({ to: tab.to });
  };
  return (
    <div className="flex min-h-dvh bg-bg">
      <SidebarNav
        className="sticky top-0 hidden h-dvh min-[600px]:flex"
        items={items}
        activeKey={active}
        onSelect={go}
        testID="sidebar"
        header={
          <div className="mb-3 flex items-center gap-2 px-2">
            <img src={faviconMark} width={36} height={36} alt="" aria-hidden className="shrink-0" />
            <Text variant="heading" className="flex-1">
              {s.variant.appName[locale]}
            </Text>
            {streak && streak.current > 0 && <StreakPill days={streak.current} />}
          </div>
        }
        footer={<LocaleThemeToggles />}
      />
      <div className="min-w-0 flex-1 pb-[104px] min-[600px]:pb-0">
        <ScreenFrame descriptor={descriptor} locale={locale} testID="web-shell" id="main" tabIndex={-1} className="mx-auto w-full max-w-[960px] outline-none">
          <Outlet />
        </ScreenFrame>
      </div>
      <TabBar
        className="fixed inset-x-0 bottom-0 z-30 min-[600px]:hidden"
        items={items}
        activeKey={active}
        onSelect={go}
        testID="tabbar"
      />
    </div>
  );
}
