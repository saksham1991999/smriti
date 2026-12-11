import { readClientEnv } from '../src/env';

const KEYS = ['EXPO_PUBLIC_APP_ENV', 'EXPO_PUBLIC_API_BASE_URL'] as const;
const saved: Record<string, string | undefined> = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

test('the API base URL defaults to localhost only for unset, local and test builds', () => {
  delete process.env.EXPO_PUBLIC_API_BASE_URL;
  for (const appEnv of [undefined, 'local', 'test']) {
    if (appEnv === undefined) delete process.env.EXPO_PUBLIC_APP_ENV;
    else process.env.EXPO_PUBLIC_APP_ENV = appEnv;
    expect(readClientEnv().API_BASE_URL).toBe('http://localhost:8000');
  }
});

test('a release build without an API base URL fails validation instead of using localhost', () => {
  delete process.env.EXPO_PUBLIC_API_BASE_URL;
  process.env.EXPO_PUBLIC_APP_ENV = 'production';
  expect(() => readClientEnv()).toThrow(/API_BASE_URL/);
});
