import { ApiError } from '@smriti/api-client';

import { createTestApp } from './harness';

describe('app.idempotent', () => {
  it('keeps the key after a lost response and drops it once the server answers', async () => {
    const { app } = createTestApp();
    const keys: string[] = [];
    const lost = (k: string) => { keys.push(k); return Promise.reject(new TypeError('Network request failed')); };
    await expect(app.idempotent('shop:hat', lost)).rejects.toThrow('Network request failed');
    await expect(app.idempotent('shop:hat', async (k) => { keys.push(k); return 'ok'; })).resolves.toBe('ok');
    await app.idempotent('shop:hat', async (k) => { keys.push(k); });
    await expect(app.idempotent('shop:hat', (k) => { keys.push(k); return Promise.reject(new ApiError({ type: 'about:blank', status: 409, code: 'x', title: 'x' })); })).rejects.toBeInstanceOf(ApiError);
    await app.idempotent('shop:hat', async (k) => { keys.push(k); });
    expect(keys[1]).toBe(keys[0]);
    expect(new Set(keys).size).toBe(4);
    app.stop();
  });
});
