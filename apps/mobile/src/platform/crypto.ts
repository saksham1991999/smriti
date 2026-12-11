import type { CryptoLike } from '@smriti/app-core';
import * as ExpoCrypto from 'expo-crypto';
import 'fast-text-encoding';

/** app-core's `CryptoLike` on expo-crypto (random bytes and SHA-256). */
export const expoCrypto: CryptoLike = {
  getRandomValues<T extends Uint8Array>(array: T): T {
    return ExpoCrypto.getRandomValues(array);
  },
  subtle: {
    async digest(_algorithm: 'SHA-256', data: Uint8Array): Promise<ArrayBuffer> {
      return ExpoCrypto.digest(ExpoCrypto.CryptoDigestAlgorithm.SHA256, new Uint8Array(data) as Uint8Array<ArrayBuffer>);
    },
  },
};

/** Supabase's PKCE implementation needs Web Crypto, which Hermes does not always provide. */
export function ensureSecurePkceCrypto(): void {
  const available = () => {
    const value = globalThis as unknown as { crypto?: { getRandomValues?: unknown; subtle?: { digest?: unknown } }; TextEncoder?: unknown };
    return typeof value.crypto?.getRandomValues === 'function' && typeof value.crypto?.subtle?.digest === 'function' && typeof value.TextEncoder === 'function';
  };
  if (available()) return;
  const nativeCrypto = {
    getRandomValues: ExpoCrypto.getRandomValues,
    randomUUID: ExpoCrypto.randomUUID,
    subtle: {
      async digest(algorithm: string | { name: string }, data: BufferSource): Promise<ArrayBuffer> {
        if ((typeof algorithm === 'string' ? algorithm : algorithm.name).toUpperCase() !== 'SHA-256') throw new Error('Unsupported digest');
        return ExpoCrypto.digest(ExpoCrypto.CryptoDigestAlgorithm.SHA256, data);
      },
    },
  };
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: nativeCrypto });
  if (!available()) throw new Error('Secure PKCE is unavailable');
}
