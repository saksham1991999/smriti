// @vitest-environment node
import { describe, expect, it } from "vitest";
import { runtimeCaching } from "../vite.config";

/** The service worker rule that handles a same-origin path (the first match wins, as in Workbox). */
function handlerFor(path: string) {
  const url = new URL(path, "https://app.example.test");
  const rule = runtimeCaching.find((r) => typeof r.urlPattern === "function" && r.urlPattern({ url } as Parameters<typeof r.urlPattern>[0]));
  return rule?.handler;
}

describe("service worker caching", () => {
  it("fetches the sims index from the network first, so it never names a removed version folder", () => {
    expect(handlerFor("/sims/index.json")).toBe("NetworkFirst");
    expect(handlerFor("/sims/simple-pendulum/1.0.0/assets/sim.js")).toBe("StaleWhileRevalidate");
    expect(handlerFor(`/c/bundles/${"a".repeat(64)}.json`)).toBe("CacheFirst");
  });
});
