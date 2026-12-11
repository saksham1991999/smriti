import "@smriti/ui-web/fonts.css";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createServices } from "./boot/services";
import { App } from "./App";
import { initialLocale, preloadLocale } from "./lib/i18n";
import { startErrorReporting } from "./lib/sentry";
import type { RequestInterceptor } from "./platform/web";

async function boot() {
  let interceptor: RequestInterceptor | undefined;
  if (import.meta.env.VITE_FAKE_API === "1") {
    // Dev and e2e builds only: `@fake-api` is a throwing stub in every other mode (vite.config.ts).
    const { createBrowserFakeApi } = await import("@fake-api");
    const fake = createBrowserFakeApi(import.meta.env.VITE_API_BASE_URL as string, "/c/");
    interceptor = (req) => fake.intercept(req);
  }
  // The catalogues for one locale load alongside the local database, so the first frame has its words.
  const [services] = await Promise.all([
    createServices({ interceptor }),
    preloadLocale(initialLocale()),
  ]);
  // Sentry (when VITE_SENTRY_DSN is set) loads as its own chunk, alongside the first frame.
  void startErrorReporting(services.env, services.store).catch(() => false);
  // A guardian opening a consent link (AUTH-22) or a parent opening Parent mode on their own browser
  // isn't a student: no guest account is made for them (flow §6.10). Their own session is separate.
  // Nor for a parent paying from a PAY-17 link (`/pay/child/{token}`).
  const isAdultOnly = () => /^\/(guardian\/(?!ask$|handoff$|link$)[^/]+|parent(\/.*)?|pay\/child\/[^/]+)\/?$/.test(window.location.pathname);
  const adultOnly = isAdultOnly();
  window.addEventListener("online", () => {
    if (!isAdultOnly()) void services.ensureSession();
    else void services.auth.getSession().then((session) => session && services.ensureSession()).catch(() => undefined);
  });
  if (!adultOnly || (await services.auth.getSession().catch(() => null))) {
    void services.ensureSession().then(() => {
      services.sync.start();
      void services.refreshState();
    });
  }
  createRoot(document.getElementById("root") as HTMLElement).render(
    <StrictMode>
      <App services={services} />
    </StrictMode>,
  );
  if (
    "serviceWorker" in navigator &&
    import.meta.env.PROD &&
    import.meta.env.MODE === "production"
  ) {
    const { registerSW } = await import("virtual:pwa-register");
    registerSW({ immediate: true });
  }
}

void boot();
