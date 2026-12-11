import { createNonce, type IdTokenCredential } from "@smriti/app-core";
import { useEffect, useRef } from "react";

interface GoogleIdentityApi {
  initialize(config: {
    client_id: string;
    nonce: string;
    callback: (result: { credential?: string }) => void;
    use_fedcm_for_button: boolean;
  }): void;
  renderButton(element: HTMLElement, options: { type: "standard"; theme: "outline"; size: "large"; locale: string; click_listener: () => void }): void;
}

const googleApi = () => (window as Window & { google?: { accounts?: { id?: GoogleIdentityApi } } }).google?.accounts?.id;
let loading: Promise<GoogleIdentityApi> | null = null;

function loadGoogle(): Promise<GoogleIdentityApi> {
  const existing = googleApi();
  if (existing) return Promise.resolve(existing);
  if (loading) return loading;
  loading = new Promise<GoogleIdentityApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    const timeout = window.setTimeout(() => fail(), 15_000);
    const fail = () => {
      window.clearTimeout(timeout);
      script.remove();
      loading = null;
      reject(new Error("Google sign-in unavailable"));
    };
    script.onerror = fail;
    script.onload = () => {
      window.clearTimeout(timeout);
      const api = googleApi();
      if (api) resolve(api);
      else fail();
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** Google's own button returns a token whose nonce is checked by Supabase. */
export function GoogleIdButton({ clientId, locale, disabled, onCredential, onError, onClick }: {
  clientId: string;
  locale: string;
  disabled: boolean;
  onCredential: (credential: IdTokenCredential) => void;
  onError: () => void;
  onClick?: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onCredential, onError, onClick });
  callbacks.current = { onCredential, onError, onClick };
  useEffect(() => {
    let active = true;
    let used = false;
    const element = root.current;
    const crypto = {
      getRandomValues: <T extends Uint8Array,>(bytes: T): T => globalThis.crypto.getRandomValues(bytes),
      subtle: { digest: (_algorithm: "SHA-256", bytes: Uint8Array) => globalThis.crypto.subtle.digest("SHA-256", new Uint8Array(bytes)) },
    };
    void Promise.all([loadGoogle(), createNonce(crypto)]).then(([api, nonce]) => {
      if (!active || !element) return;
      api.initialize({
        client_id: clientId,
        nonce: nonce.hashed,
        use_fedcm_for_button: true,
        callback: ({ credential }) => {
          if (!active || used) return;
          used = true;
          if (!credential) { callbacks.current.onError(); return; }
          callbacks.current.onCredential({ provider: "google", idToken: credential, nonce: nonce.raw });
        },
      });
      api.renderButton(element, { type: "standard", theme: "outline", size: "large", locale, click_listener: () => callbacks.current.onClick?.() });
    }).catch(() => { if (active) callbacks.current.onError(); });
    return () => { active = false; element?.replaceChildren(); };
  }, [clientId, locale]);
  return <div ref={root} inert={disabled} aria-busy={disabled} data-testid="google-identity-button" />;
}
