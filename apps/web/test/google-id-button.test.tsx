import { createHash, webcrypto } from "node:crypto";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { GoogleIdButton } from "../src/components/GoogleIdButton";
import { googleCredential } from "../src/lib/googleIdentity";

const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
afterEach(() => {
  Reflect.deleteProperty(window, "google");
  if (originalCrypto) Object.defineProperty(globalThis, "crypto", originalCrypto);
});

it("passes a hashed nonce to Google and the raw nonce with its token to Supabase", async () => {
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: webcrypto });
  const initialize = vi.fn();
  const renderButton = vi.fn();
  Object.defineProperty(window, "google", { configurable: true, value: { accounts: { id: { initialize, renderButton } } } });
  const onCredential = vi.fn();
  const onError = vi.fn();
  render(<GoogleIdButton clientId="test-client" locale="hi" disabled={false} onCredential={onCredential} onError={onError} />);
  await waitFor(() => expect(initialize).toHaveBeenCalledOnce());
  const config = initialize.mock.calls[0]![0] as { nonce: string; callback: (result: { credential: string }) => void; use_fedcm_for_button: boolean };
  expect(config.use_fedcm_for_button).toBe(true);
  expect(renderButton.mock.calls[0]![1]).toMatchObject({ locale: "hi", type: "standard" });
  act(() => {
    config.callback({ credential: "google-token" });
    config.callback({ credential: "duplicate" });
  });
  expect(onCredential).toHaveBeenCalledOnce();
  const credential = onCredential.mock.calls[0]![0];
  expect(credential).toMatchObject({ provider: "google", idToken: "google-token" });
  expect(config.nonce).toBe(createHash("sha256").update(credential.nonce).digest("hex"));
  expect(googleCredential({ email: "", name: "", credential })).toBe(credential);
  expect(onError).not.toHaveBeenCalled();
});

it("does not deliver a credential after the screen closes", async () => {
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: webcrypto });
  const initialize = vi.fn();
  Object.defineProperty(window, "google", { configurable: true, value: { accounts: { id: { initialize, renderButton: vi.fn() } } } });
  const onCredential = vi.fn();
  const { unmount } = render(<GoogleIdButton clientId="test-client" locale="en" disabled={false} onCredential={onCredential} onError={vi.fn()} />);
  await waitFor(() => expect(initialize).toHaveBeenCalledOnce());
  const config = initialize.mock.calls[0]![0] as { callback: (result: { credential: string }) => void };
  unmount();
  config.callback({ credential: "late" });
  expect(onCredential).not.toHaveBeenCalled();
});
