/**
 * ME-23 exports through the real screen and the dev fake API: the list of books and data copies,
 * a ready book opening through its signed link, and the DPDP data copy requested from the screen.
 */
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Linking } from 'react-native';
import path from 'node:path';

import { provideAppForTests } from '../src/services/device';
import { createTestApp, type TestRig } from './harness';
import { onboardAdult } from './features.helpers';

jest.setTimeout(60_000);

const appDir = path.join(__dirname, '..', 'app');
let rig: TestRig;

beforeEach(() => {
  rig = createTestApp({ variant: 'all' });
  provideAppForTests(rig.app);
});

afterEach(() => {
  rig.app.stop();
  provideAppForTests(null);
});

/** An adult learner, signed in (the guest is linked, so the exports screen is open to them). */
async function signedInUserId(): Promise<string> {
  await onboardAdult(rig);
  const linked = await rig.app.continueWithGoogle({ email: 'exports.learner@example.test', name: 'Exports' });
  expect(linked).toEqual({ status: 'linked' });
  return rig.app.store.getState().session.userId!;
}

test('ME-23 lists a ready book and opens its signed link', async () => {
  const userId = await signedInUserId();
  const book = rig.fake.features.exports.add(userId, {
    kind: 'pdf_book',
    status: 'ready',
    template: 'formula_sheet',
    pages: 4,
    bytes: 120_000,
    expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    url: 'https://files.example.test/book.pdf',
  });
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);

  await renderRouter(appDir, { initialUrl: '/exports' });
  await screen.findByTestId('ME-23');
  expect(await screen.findByTestId(`export-${book.id}`)).toBeTruthy();
  expect(screen.getByTestId(`export-chip-${book.id}`)).toBeTruthy();

  fireEvent.press(screen.getByTestId(`export-open-${book.id}`));
  await screen.findByTestId('ME-23');
  expect(open).toHaveBeenCalledWith('https://files.example.test/book.pdf');
  open.mockRestore();
});

test('ME-23 asks for a copy of the data and shows it while it is made', async () => {
  const userId = await signedInUserId();
  expect(rig.fake.features.exports.rows.get(userId) ?? []).toHaveLength(0);

  await renderRouter(appDir, { initialUrl: '/exports' });
  await screen.findByTestId('exports-request-data');
  fireEvent.press(screen.getByTestId('exports-request-data'));

  const rows = await screen.findByTestId('ME-23');
  expect(rows).toBeTruthy();
  await screen.findByText(/Making your book/);
  const made = rig.fake.features.exports.rows.get(userId) ?? [];
  expect(made).toHaveLength(1);
  expect(made[0]).toMatchObject({ kind: 'data_export', status: 'queued' });
});

test('ME-23 data copy needs an Idempotency-Key, and a key only replays for the same person', async () => {
  const sign = async () => ((await (await rig.fake.handle('http://fake.local/v1/dev/auth/anonymous', { method: 'POST', body: '{}' })).json()) as { access_token: string }).access_token;
  const ask = (token: string, key?: string) => rig.fake.handle('http://fake.local/v1/exports/data', { method: 'POST', headers: { Authorization: `Bearer ${token}`, ...(key !== undefined ? { 'Idempotency-Key': key } : {}) } });
  const a = await sign();
  const b = await sign();

  const missing = await ask(a);
  expect(missing.status).toBe(400);
  expect(await missing.json()).toEqual({ code: 'idempotency_key_required' });

  const short = await ask(a, 'abc');
  expect(short.status).toBe(400);
  expect(await short.json()).toEqual({ code: 'idempotency_key_invalid' });
  const empty = await ask(a, '');
  expect(await empty.json()).toEqual({ code: 'idempotency_key_invalid' });

  const mine = (await (await ask(a, 'export-key-0001')).json()) as { id: string };
  const theirs = (await (await ask(b, 'export-key-0001')).json()) as { id: string };
  const replay = (await (await ask(a, 'export-key-0001')).json()) as { id: string };
  expect(theirs.id).not.toBe(mine.id);
  expect(replay.id).toBe(mine.id);
});
