jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  getRandomValues: (array: Uint32Array) => require('node:crypto').webcrypto.getRandomValues(array),
  randomUUID: () => require('node:crypto').randomUUID(),
  digest: (_algorithm: string, data: BufferSource) => require('node:crypto').webcrypto.subtle.digest('SHA-256', data),
}));

import { ensureSecurePkceCrypto } from '../src/platform/crypto';

it('provides secure random values and SHA-256 when Hermes has no Web Crypto', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  try {
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined });
    ensureSecurePkceCrypto();
    const random = new Uint32Array(8);
    expect(globalThis.crypto.getRandomValues(random)).toBe(random);
    expect([...random].some((n) => n !== 0)).toBe(true);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode('abc'));
    expect(Buffer.from(digest).toString('hex')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  } finally {
    if (original) Object.defineProperty(globalThis, 'crypto', original);
    else Reflect.deleteProperty(globalThis, 'crypto');
  }
});
