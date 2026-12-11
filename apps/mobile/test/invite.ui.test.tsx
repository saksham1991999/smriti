import { renderRouter, screen } from 'expo-router/testing-library';
import path from 'node:path';

import { FakeApiServer } from '../src/dev/fake-api/server';
import { provideAppForTests } from '../src/services/device';
import { onboardAdult } from './features.helpers';
import { createTestApp, type TestRig } from './harness';

jest.setTimeout(90_000);

const appDir = path.join(__dirname, '..', 'app');
const FRIENDS = { 'feature.friends': true };
let rig: TestRig;

beforeEach(() => {
  rig = createTestApp({ variant: 'all' });
  provideAppForTests(rig.app);
});
afterEach(() => {
  rig.app.stop();
  provideAppForTests(null);
  jest.restoreAllMocks();
});

/** A signed-in adult, and the invite code of Ravi. */
async function setUp() {
  await onboardAdult(rig, FRIENDS);
  expect((await rig.app.continueWithGoogle({ email: 'invitee@example.com', name: 'Invitee' })).status).toBe('linked');
  const ravi = rig.fake.addLearner({ name: 'Ravi Kumar', email: 'ravi@example.com', birthYear: 2005, species: 'dog', petName: 'Sheru', lessonsXp: [30, 15] });
  return rig.fake.features.social.inviteCodeFor(ravi.id);
}

/** Answers the invite preview with `answer`; every other call reaches the fake. */
function previewAnswers(answer: { status: number; body: unknown }) {
  const handle = FakeApiServer.prototype.handle;
  jest.spyOn(rig.fake, 'handle').mockImplementation(async (url, init) => {
    if (!new URL(url).pathname.startsWith('/v1/friends/invite/')) return handle.call(rig.fake, url, init);
    const body = answer.body;
    return { status: answer.status, ok: answer.status < 400, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => 'application/json' } };
  });
}

test('a failed preview shows the offline banner with a retry, not an invalid link', async () => {
  const code = await setUp();
  previewAnswers({ status: 503, body: { type: 'about:blank', title: 'Unavailable', status: 503, code: 'unavailable' } });
  await renderRouter(appDir, { initialUrl: `/invite/${code}` });
  expect(await screen.findByTestId('invite-offline', {}, { timeout: 10_000 })).toBeTruthy();
  expect(screen.queryByTestId('invite-invalid')).toBeNull();
});

test('a preview the server calls invalid still says so', async () => {
  const code = await setUp();
  previewAnswers({ status: 200, body: { state: 'invalid', inviter: null } });
  await renderRouter(appDir, { initialUrl: `/invite/${code}` });
  expect(await screen.findByTestId('invite-invalid', {}, { timeout: 10_000 })).toBeTruthy();
  expect(screen.queryByTestId('invite-offline')).toBeNull();
});
