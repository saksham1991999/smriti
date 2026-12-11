import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  testMatch: "google-identity.spec.ts",
  timeout: 60_000,
  workers: 1,
  use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:4319", trace: "retain-on-failure" },
  webServer: { command: "pnpm exec vite preview --outDir dist-e2e-google --port 4319 --strictPort", url: "http://127.0.0.1:4319", reuseExistingServer: false, timeout: 60_000 },
});
