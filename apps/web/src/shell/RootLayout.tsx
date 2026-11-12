import { Suspense, lazy, useEffect, useRef } from "react";
import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { Banner, Toast } from "@smriti/ui-web";
import { useServices } from "../boot/context";
import { useT } from "../lib/i18n";
import { useOnline } from "../lib/network";
import { toast, useToast } from "../lib/toast";
import { useConfig } from "../lib/queries";
import { ErrorBoundary } from "./States";
import { DeviceRegistration } from "./DeviceRegistration";
import { MergeHost } from "./MergeHost";
import { TutorHost } from "./TutorHost";
import { SearchHost } from "./SearchHost";
import { useAppStore } from "@smriti/app-core/react";

/** SOC-20 duel invite banner: its own chunk, loaded after sign-in; it checks the flag and the screen itself. */
const DuelInvite = lazy(() => import("../screens/social/DuelInvite"));
/** SET-19: opens "Time's up" when a parent's limit ends study time. Its own chunk, loaded only for a child. */
const TimeLimitGuard = lazy(() => import("../screens/phase2/parent/TimesUp").then((m) => ({ default: m.TimeLimitGuard })));

/** Skip link, offline banner, the one toast, and an error boundary around every screen. */
export function RootLayout() {
  const t = useT();
  const s = useServices();
  const online = useOnline();
  const current = useToast((x) => x.current);
  const dismiss = useToast((x) => x.dismiss);
  const wasOffline = useRef(false);
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const signedIn = useAppStore((x) => !x.session.isGuest && !!x.session.userId);
  // A managed child (AUTH-26 makes them for under-13s only): a signed-in account the server places under 13.
  const child = useAppStore((x) => !x.session.isGuest && x.profile?.id === x.session.userId && (x.profile.age_band === "u10" || x.profile.age_band === "10_12"));
  useConfig();

  useEffect(() => {
    if (!online) wasOffline.current = true;
    else if (wasOffline.current) {
      wasOffline.current = false;
      toast.show(t("learn:WEB-01.back_online"), { icon: "CloudCheck" });
    }
  }, [online, t]);

  useEffect(() => {
    let active = true;
    const showConsent = async () => {
      if (pathname.startsWith("/parent") || (pathname.startsWith("/guardian/") && pathname !== "/guardian/ask")) return;
      const userId = await s.pendingConsentUser();
      if (!active || !userId) return;
      if (pathname !== "/guardian/ask") {
        await navigate({ to: "/guardian/ask", search: { scope: "account", from: pathname === "/login" ? "/learn" : pathname } });
      }
      if (active) await s.acknowledgeConsentPrompt(userId);
    };
    const onNeeded = () => void showConsent().catch(() => undefined);
    window.addEventListener("smriti:guardian-consent-needed", onNeeded);
    void showConsent().catch(() => undefined);
    return () => { active = false; window.removeEventListener("smriti:guardian-consent-needed", onNeeded); };
  }, [s, navigate, pathname, online]);

  useEffect(() => {
    let active = true;
    const showGuardian = () => {
      if (active && pathname !== "/login") void navigate({ to: "/login", search: { reason: "restore", next: pathname } });
    };
    window.addEventListener("smriti:merge-guardian", showGuardian);
    void s.merge.hasPending().then(async (pending) => pending ? s.merge.recover() : null).then((result) => {
      if (result && result.status === "guardian") showGuardian();
    }).catch(() => undefined);
    return () => { active = false; window.removeEventListener("smriti:merge-guardian", showGuardian); };
  }, [s, navigate, pathname]);

  return (
    <>
      <a
        href="#main"
        className="skip-link rounded-md bg-primary px-4 py-3 text-label font-bold text-on-primary"
      >
        {t("learn:WEB-01.skip_link")}
      </a>
      {!online && (
        <div className="sticky top-0 z-40 px-3 pt-2" data-testid="offline-banner">
          <Banner tone="offline" text={t("learn:WEB-01.offline_banner")} />
        </div>
      )}
      <ErrorBoundary onError={(code) => s.logger.error("ui.render_error", { code })}>
        <Outlet />
      </ErrorBoundary>
      <TutorHost />
      <SearchHost />
      {signedIn && (
        <Suspense fallback={null}>
          <DuelInvite />
        </Suspense>
      )}
      {child && (
        <Suspense fallback={null}>
          <TimeLimitGuard />
        </Suspense>
      )}
      <MergeHost />
      <DeviceRegistration />
      <div className="pointer-events-none fixed inset-x-0 bottom-[96px] z-50 flex justify-center px-4 md:bottom-6">
        <div className="pointer-events-auto w-full max-w-[420px]">
          <Toast
            key={current?.id}
            open={!!current}
            message={current?.message ?? ""}
            tone={current?.tone}
            icon={current?.icon}
            onDismiss={dismiss}
            testID="toast"
          />
        </div>
      </div>
    </>
  );
}
