// Vite config for the web app (TRD §4.2). Modes:
//   production (default `vite build`) talks to the real API from VITE_API_BASE_URL and must never
//   contain the fake API: the `no-fake-api` plugin fails the build if anything under src/dev/ is pulled in.
//   fake (`pnpm dev`) and e2e (`pnpm build:e2e`) run against the in-process fake in src/dev/fake-api.
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { dirname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { VitePWA, type VitePWAOptions } from "vite-plugin-pwa";

const here = dirname(fileURLToPath(import.meta.url));
const devDir = join(here, "src", "dev");
const pkgVersion = (JSON.parse(readFileSync(join(here, "package.json"), "utf8")) as { version: string }).version;

/** Fails a production build that includes the fake API or any other dev-only module. */
function noFakeApi(mode: string): Plugin {
  return {
    name: "smriti-no-fake-api",
    enforce: "pre",
    load(id) {
      if (mode === "production" && id.startsWith(devDir)) {
        this.error(`Dev-only module in a production build: ${id.slice(here.length)}`);
      }
      return null;
    },
  };
}

/**
 * Phosphor ships every icon in six weights, and every icon in the set lands in the first route.
 * The icon contract (@smriti/tokens/ui, IconProps.weight) allows only bold, fill and regular, so
 * the other three (thin, light, duotone) are dropped from each icon's weight map at build time.
 * A weight that is missing renders nothing, so the contract and this list must change together.
 */
const ICON_WEIGHTS_DROPPED = ["thin", "light", "duotone"];
function phosphorWeights(): Plugin {
  const def = /[\\/]@phosphor-icons[\\/]react[\\/]dist[\\/]defs[\\/][^\\/]+\.es\.js$/;
  const entry = new RegExp(`\\n  \\[\\n    "(?:${ICON_WEIGHTS_DROPPED.join("|")})",[\\s\\S]*?\\n  \\],?`, "g");
  return {
    name: "smriti-phosphor-weights",
    enforce: "pre",
    transform(code, id) {
      if (!def.test(id)) return null;
      const out = code.replace(entry, "");
      if (!out.includes('"bold"') || !out.includes('"fill"') || !out.includes('"regular"')) {
        this.error(`Unexpected Phosphor icon module layout: ${id}`);
      }
      return { code: out, map: null };
    },
  };
}

const FIXTURE_CONTENT =join(here, "..", "..", "tools", "content-publish", "out");
const TYPES: Record<string, string> = { ".json": "application/json", ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml" };

/**
 * Dev and e2e only: serves the published fixture content (tools/content-publish/out, written by
 * `pnpm --filter @smriti/content-publish publish:fixtures`) at /c/, where the CDN serves real
 * bundles and manifests. Production builds never include it.
 */
function fixtureContent(mode: string): Plugin | null {
  if (mode !== "fake" && mode !== "e2e" && mode !== "e2e-real") return null;
  const serve = (req: { url?: string }, res: ServerResponse, next: () => void) => {
    const path = (req.url ?? "").split("?")[0] ?? "";
    if (!path.startsWith("/c/")) return next();
    const file = normalize(join(FIXTURE_CONTENT, decodeURIComponent(path.slice(3))));
    if (!file.startsWith(FIXTURE_CONTENT + sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.statusCode = 404;
      res.end();
      return;
    }
    const ext = file.slice(file.lastIndexOf("."));
    res.setHeader("Content-Type", TYPES[ext] ?? "application/octet-stream");
    res.setHeader("Cache-Control", /\.[0-9a-f]{64}\./.test(file) ? "public, max-age=31536000, immutable" : "no-cache");
    createReadStream(file).pipe(res);
  };
  return {
    name: "smriti-fixture-content",
    configureServer(server) {
      server.middlewares.use(serve);
    },
    configurePreviewServer(server) {
      server.middlewares.use(serve);
    },
  };
}

/**
 * Service worker runtime caching; the first matching rule wins. `/sims/index.json` names each
 * sim's current version folder and changes in place, so it is network-first: a stale copy would
 * point at a version folder a later deploy removed. The sim folders themselves are versioned.
 */
export const runtimeCaching: NonNullable<NonNullable<VitePWAOptions["workbox"]>["runtimeCaching"]> = [
  { urlPattern: ({ url }) => url.pathname === "/sims/index.json", handler: "NetworkFirst", options: { cacheName: "sims-index", networkTimeoutSeconds: 4 } },
  { urlPattern: ({ url }) => url.pathname.startsWith("/sims/"), handler: "StaleWhileRevalidate", options: { cacheName: "sims" } },
  // Bundles and media are content-addressed and immutable: cache first (TRD 7.2).
  {
    urlPattern: ({ url }) => /\/c\/(bundles|assets)\//.test(url.pathname),
    handler: "CacheFirst",
    options: { cacheName: "content", expiration: { maxEntries: 400, maxAgeSeconds: 60 * 60 * 24 * 90 } },
  },
];

/** Modes that may run the in-process fake API. Every other mode gets a stub that throws. */
const FAKE_MODES = new Set(["fake", "e2e", "test"]);

export default defineConfig(({ mode }) => ({
  define: { __APP_VERSION__: JSON.stringify(pkgVersion) },
  resolve: {
    // app-core pins its own React for its tests; the app must run on one copy (see the report).
    dedupe: ["react", "react-dom", "zustand", "@tanstack/react-query"],
    alias: {
      "@fake-api": FAKE_MODES.has(mode) ? join(here, "src", "dev", "fake-api", "index.ts") : join(here, "src", "boot", "noFakeApi.ts"),
    },
  },
  plugins: [
    noFakeApi(mode),
    phosphorWeights(),
    fixtureContent(mode),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: false,
      manifest: {
        name: "Smriti",
        short_name: "Smriti",
        start_url: "/",
        display: "standalone",
        icons: [{ src: "/assets/app-icon.webp", sizes: "768x768", type: "image/webp" }],
      },
      workbox: {
        // No public source maps for the service worker either (the app's maps go to Sentry).
        sourcemap: false,
        // Web Push handlers (NTF-01 on web) live in public/push-sw.js.
        importScripts: ["/push-sw.js"],
        // App shell plus the art; sims are cached when first opened.
        globPatterns: ["**/*.{js,css,html,webp,woff2,svg}"],
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/sims\//, /^\/v1\//, /^\/c\//],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        runtimeCaching,
      },
    }),
  ],
  server: { port: 5190, host: "127.0.0.1", fs: { allow: [join(here, "..", "..")] } },
  preview: { port: 4317, host: "127.0.0.1" },
  build: {
    target: "es2022",
    // Hidden: maps are built for the Sentry upload (deploy-web.yml), and never deployed.
    sourcemap: "hidden",
    // Never inline font subsets: an inlined subset downloads with the CSS even when its
    // unicode-range never matches, while a file is fetched only when a glyph needs it.
    assetsInlineLimit: (file: string) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined),
    rollupOptions: {
      // The shared packages' TypeScript sources have no import-time side effects but don't declare
      // `"sideEffects": false`, so unused barrel exports (content-schema's ajv validator, zod schemas)
      // would ship in the entry chunk. CSS and third-party modules keep their own declarations.
      treeshake: {
        moduleSideEffects: (id: string) => (/[\\/]packages[\\/][^\\/]+[\\/]src[\\/].+\.tsx?$/.test(id) ? false : undefined),
      },
      output: {
        manualChunks(id: string) {
          if (id.includes("node_modules/katex")) return "katex";
          if (id.includes("node_modules/react-dom") || id.includes("node_modules/react/") || id.includes("node_modules/scheduler")) return "react";
          if (id.includes("@tanstack")) return "tanstack";
          if (id.includes("node_modules/i18next") || id.includes("intl-messageformat") || id.includes("@formatjs")) return "i18n-runtime";
          return undefined;
        },
      },
    },
  },
}));
