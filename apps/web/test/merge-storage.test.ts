import { expect, it, vi } from "vitest";

import { createServices } from "../src/boot/services";

it("keeps one device id across restarts when localStorage is blocked", async () => {
  const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
  const dbName = `merge-device-${crypto.randomUUID()}`;
  const opts = { dbName, rawEnv: { VITE_APP_ENV: "test", VITE_AUTH_MODE: "dev", VITE_API_BASE_URL: "http://localhost:8000" } };
  try {
    const [first, second] = await Promise.all([createServices(opts), createServices(opts)]);
    expect(second.deviceId).toBe(first.deviceId);
    expect(second.client.options.deviceId).toBe(first.deviceId);
    const reopened = await createServices(opts);
    expect(reopened.deviceId).toBe(first.deviceId);
    first.storage.db.close();
    second.storage.db.close();
    reopened.storage.db.close();
  } finally {
    read.mockRestore();
    write.mockRestore();
  }
});
