/**
 * Guardian consent (AUTH-18 to AUTH-23), "Link your teen" (SET-17, SET-18, AUTH-27) and account
 * deletion (AUTH-13 to AUTH-17) through the real screens on the dev fake API. A second person (the
 * guardian on their own phone) acts over the same fake HTTP API with their own token.
 */
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { router } from 'expo-router';
import { devIdToken } from '@smriti/app-core';
import path from 'node:path';

import type { FakeApiServer } from '../src/dev/fake-api/server';
import { answerLinkRequest, claimLinkRequest, createConsentRequest, loadMyConsent } from '../src/features/guardian/services';
import { parentSession } from '../src/features/parent/session';
import { provideAppForTests } from '../src/services/device';
import { createTestApp, type TestRig } from './harness';
import { json } from '../src/dev/fake-api/http';

jest.setTimeout(90_000);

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

/** A class 9 student (13 to 17) signed in with Google, or an adult when `birthYear` says so. */
async function onboard(r: TestRig, who: { email: string; name: string; schoolClass?: number; birthYear?: number }) {
  const { app } = r;
  await app.boot();
  await app.ensureSession();
  await app.loadConfig();
  await app.chooseLocale('en');
  if (who.schoolClass) await app.answerGoal(['school'], who.schoolClass);
  else await app.answerGoal(['jee-main-2027'], null);
  if (who.birthYear) await app.answerBirthYear(who.birthYear);
  await app.answerLevel('starting');
  await app.nameBuddy('cat', 'Miko');
  await app.plantSeed();
  await app.setDailyGoal(10, true);
  await app.answerReminder(null);
  expect((await app.continueWithGoogle({ email: who.email, name: who.name })).status).toBe('linked');
  await app.syncNow();
}

const teen = (r: TestRig) => onboard(r, { email: 'aarav@example.com', name: 'Aarav Shah', schoolClass: 9 });

/** Another person's own phone: a token for them on the same fake API. */
async function asUser(fake: FakeApiServer, email: string) {
  const res = await fake.handle('http://fake.local/v1/dev/auth/google', { method: 'POST', body: JSON.stringify({ email, name: email.split('@')[0] }) });
  const { access_token } = (await res.json()) as { access_token: string };
  return async (method: 'GET' | 'POST' | 'DELETE', p: string, body?: unknown) => {
    const r = await fake.handle(`http://fake.local${p}`, { method, headers: { Authorization: `Bearer ${access_token}`, 'Idempotency-Key': `k-${Math.random()}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: r.status === 204 ? null : ((await r.json()) as Record<string, unknown>) };
  };
}

const socialCalls = (fake: FakeApiServer) => fake.log.filter((l) => /^\/v1\/(friends|duos|squads|duels|leagues|shared-decks|social\/(?!gate))/.test(l.path));

describe('AUTH-18 to AUTH-23, guardian consent', () => {
  test('AUTH-18 renders, is offline-aware, and an adult never needs it', async () => {
    await teen(rig);
    await renderRouter(appDir, { initialUrl: '/consent/ask?scope=social&from=/me' });
    await screen.findByTestId('AUTH-18', {}, { timeout: 10_000 });
    expect(screen.getByText('Ask a parent or guardian')).toBeTruthy();
    expect(screen.getByText(/needs to say yes to friends and leagues/)).toBeTruthy();
    rig.network.set(false);
    expect(await screen.findByTestId('auth18-offline')).toHaveTextContent('Connect to the internet to ask.');
    rig.network.set(true);
    await waitFor(() => expect(screen.queryByTestId('auth18-offline')).toBeNull());
    // The server answers who needs consent: an adult gets `consent_not_needed`.
    const adult = createTestApp({ variant: 'all', fake: rig.fake });
    await onboard(adult, { email: 'neha@example.com', name: 'Neha', birthYear: 1990 });
    await expect(createConsentRequest(adult.app, 'link', 'social', '/me')).rejects.toMatchObject({ code: 'consent_not_needed' });
    adult.app.stop();
  });

  test('link: AUTH-21 shows the QR, the guardian agrees on their phone, AUTH-23 says yes, and social opens only then', async () => {
    await teen(rig);
    // Before consent the app asks only the gate; no social data call goes out (AGENTS rule 8).
    const gate = await rig.app.api.GET('/v1/social/gate');
    expect(gate.data?.state).toBe('minor_no_consent');
    expect(socialCalls(rig.fake)).toEqual([]);

    await renderRouter(appDir, { initialUrl: '/consent/ask?scope=social&from=/me' });
    await screen.findByTestId('AUTH-18', {}, { timeout: 10_000 });
    await fireEvent.press(screen.getByTestId('auth18-link'));
    await screen.findByTestId('AUTH-21');
    expect(screen.getByTestId('auth21-qr')).toBeTruthy();
    expect(screen.getByText(/Expires in 3 days/)).toBeTruthy();
    const link = screen.getByTestId('auth21-link').props.children as string;
    const code = link.split('/').pop()!;

    rig.fake.addLearner({ name: 'Sunita Shah', email: 'sunita@example.com', birthYear: 1984 });
    const guardian = await asUser(rig.fake, 'sunita@example.com');
    const read = await guardian('GET', `/v1/guardian/consent-requests/${code}`);
    expect(read.body).toMatchObject({ learner_first_name: 'Aarav', scopes: ['account', 'social'] });
    expect((await guardian('POST', `/v1/guardian/consent-requests/${code}/confirm`, { scopes: ['account', 'social'], declaration: true, notice_version: 'auth-20.copy-1', method: 'google_own_device' })).status).toBe(200);

    await screen.findByTestId('AUTH-23', {}, { timeout: 12_000 });
    expect(screen.getByTestId('auth23-title')).toHaveTextContent('Your guardian said yes!');
    expect(screen.getByTestId('auth23-scopes')).toHaveTextContent(/Friends and leagues/);
    expect((await rig.app.api.GET('/v1/social/gate')).data?.state).toBe('ok');
  });

  test('handoff: the guardian signs in on this phone (not the teen), agrees on AUTH-20, then AUTH-23', async () => {
    await teen(rig);
    const teenId = rig.app.store.getState().session.userId;
    await renderRouter(appDir, { initialUrl: '/consent/ask?scope=voice&from=/me' });
    await screen.findByTestId('AUTH-18', {}, { timeout: 10_000 });
    await fireEvent.press(screen.getByTestId('auth18-handoff'));
    await screen.findByTestId('AUTH-19');
    await fireEvent.press(screen.getByTestId('auth19-they-have-it'));
    expect(await screen.findByTestId('auth19-guardian-title')).toHaveTextContent(/Hello! Aarav wants to use the voice tutor/);

    // The teen's own Google account is refused.
    await fireEvent.press(screen.getByTestId('guardian-google'));
    await fireEvent.changeText(screen.getByTestId('guardian-dev-email'), 'aarav@example.com');
    await fireEvent.press(screen.getByTestId('guardian-dev-submit'));
    expect(await screen.findByTestId('guardian-signin-error')).toHaveTextContent("This is Aarav's account. Please use your own.");

    await fireEvent.changeText(screen.getByTestId('guardian-dev-email'), 'sunita@example.com');
    await fireEvent.changeText(screen.getByTestId('guardian-dev-name'), 'Sunita Shah');
    await fireEvent.press(screen.getByTestId('guardian-dev-submit'));
    await screen.findByTestId('AUTH-20');
    expect(screen.getByTestId('auth20-title')).toHaveTextContent('What Aarav will be able to do');
    expect(screen.getByTestId('auth20-agree')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('auth20-declaration'));
    await waitFor(() => expect(screen.getByTestId('auth20-agree')).not.toBeDisabled());
    await fireEvent.press(screen.getByTestId('auth20-agree'));
    expect(await screen.findByTestId('auth20-done')).toHaveTextContent(/Please hand the phone back to Aarav/);
    // The teen's session was never touched.
    expect(rig.app.store.getState().session.userId).toBe(teenId);
    await fireEvent.press(screen.getByTestId('auth20-given-back'));
    expect(await screen.findByTestId('auth23-title')).toHaveTextContent('Your guardian said yes!');
    const mine = await loadMyConsent(rig.app);
    expect(mine).toMatchObject({ state: 'granted', scopes: ['account', 'voice'] });
  });

  test('declined: AUTH-23 gives the date to ask again, and AUTH-18 rests until then', async () => {
    await teen(rig);
    const held = await createConsentRequest(rig.app, 'link', 'social', '/me');
    rig.fake.addLearner({ name: 'Sunita Shah', email: 'sunita@example.com', birthYear: 1984 });
    const guardian = await asUser(rig.fake, 'sunita@example.com');
    expect((await guardian('POST', `/v1/guardian/consent-requests/${held.code}/decline`)).body).toMatchObject({ status: 'declined' });

    await renderRouter(appDir, { initialUrl: '/consent/wait' });
    expect(await screen.findByTestId('auth23-title', {}, { timeout: 10_000 })).toHaveTextContent('Your guardian said no for now');
    expect(screen.getByTestId('auth23-body')).toHaveTextContent(/You can ask again on 31 October/);
    await fireEvent.press(screen.getByTestId('auth23-continue'));
    await renderRouter(appDir, { initialUrl: '/consent/ask?scope=social&from=/me' });
    expect(await screen.findByTestId('auth18-blocked', {}, { timeout: 10_000 })).toHaveTextContent(/You can ask again on 31 October/);
  });

  test('AUTH-21 [Cancel request] withdraws it on the server', async () => {
    await teen(rig);
    await createConsentRequest(rig.app, 'link', 'social', '/me');
    await renderRouter(appDir, { initialUrl: '/consent/wait' });
    await screen.findByTestId('AUTH-21', {}, { timeout: 10_000 });
    await fireEvent.press(await screen.findByTestId('auth21-cancel'));
    await waitFor(() => expect(rig.fake.features.guardian.requests[0]?.status).toBe('cancelled'));
  });

  test('the guardian landing (AUTH-22) on the parent\'s own phone shows AUTH-20 and records consent', async () => {
    rig.fake.addLearner({ name: 'Aarav Shah', email: 'aarav@example.com', birthYear: 2011 });
    const teenPhone = await asUser(rig.fake, 'aarav@example.com');
    const made = await teenPhone('POST', '/v1/guardian/consent-requests', { channel: 'link', scopes: ['account', 'uploads'], locale: 'en' });
    await onboard(rig, { email: 'sunita@example.com', name: 'Sunita Shah', birthYear: 1984 });
    await renderRouter(appDir, { initialUrl: `/guardian/${String(made.body!.code)}` });
    await screen.findByTestId('AUTH-20', {}, { timeout: 10_000 });
    await fireEvent.press(screen.getByTestId('auth20-declaration'));
    await fireEvent.press(screen.getByTestId('auth20-agree'));
    expect(await screen.findByTestId('auth20-done')).toHaveTextContent('Thank you. Aarav can use what you allowed.');
    expect((await teenPhone('GET', '/v1/guardian/consent')).body).toMatchObject({ state: 'granted', scopes: ['account', 'uploads'] });
  });

  test('an expired or answered link shows the closed state', async () => {
    await onboard(rig, { email: 'sunita@example.com', name: 'Sunita Shah', birthYear: 1984 });
    await renderRouter(appDir, { initialUrl: '/guardian/NOPE1234' });
    expect(await screen.findByTestId('auth22-closed', {}, { timeout: 10_000 })).toHaveTextContent('This link has expired');
  });
});

describe('SET-17, SET-18 and AUTH-27, link your teen', () => {
  test('the parent makes a code (QR), the teen accepts on their phone, the parent agrees on AUTH-20, then SET-17 turns a scope off', async () => {
    await onboard(rig, { email: 'sunita@example.com', name: 'Sunita Shah', birthYear: 1984 });
    expect(await parentSession(rig.app).signIn({ email: 'sunita@example.com', name: 'Sunita Shah' })).toBe('ok');
    await renderRouter(appDir, { initialUrl: '/parent' });
    await screen.findByTestId('SET-14', {}, { timeout: 10_000 });
    await fireEvent.press(screen.getByTestId('set14-add-child'));
    await fireEvent.press(await screen.findByTestId('set18-older'));
    await screen.findByTestId('SET-18-link');
    await waitFor(() => expect(screen.getByTestId('set18-make')).not.toBeDisabled());
    await fireEvent.press(screen.getByTestId('set18-make'));
    expect(await screen.findByTestId('set18-qr')).toBeTruthy();
    const code = screen.getByTestId('set18-code').props.children as string;
    expect(screen.getByText('Waiting for your teen')).toBeTruthy();

    // The teen, on their own phone.
    const teenRig = createTestApp({ variant: 'all', fake: rig.fake });
    await teen(teenRig);
    const claimed = await claimLinkRequest(teenRig.app, code.toLowerCase());
    expect(claimed.parent_first_name).toBe('Sunita');
    await answerLinkRequest(teenRig.app, claimed.id, true, null);

    await fireEvent.press(screen.getByLabelText('Back'));
    await fireEvent.press(await screen.findByTestId('set14-add-child'));
    await fireEvent.press(await screen.findByTestId('set18-older'));
    const review = await screen.findByTestId(`set18-review-${claimed.id}`, {}, { timeout: 10_000 });
    expect(screen.getByText('Aarav said yes')).toBeTruthy();
    await fireEvent.press(review);
    await screen.findByTestId('AUTH-20');
    // Guardian-initiated: only the account starts on; the parent chooses the rest.
    expect(screen.getByTestId('auth20-switch-social')).not.toBeChecked();
    await fireEvent.press(screen.getByTestId('auth20-switch-social'));
    await fireEvent.press(screen.getByTestId('auth20-declaration'));
    await fireEvent.press(screen.getByTestId('auth20-agree'));
    expect(await screen.findByTestId('auth20-done')).toHaveTextContent(/Aarav can use what you allowed/);
    expect(await loadMyConsent(teenRig.app)).toMatchObject({ state: 'granted', scopes: ['account', 'social'] });

    // SET-14 now lists Aarav; SET-17 turns friends off again.
    await fireEvent.press(screen.getByTestId('set18-back-parent'));
    await fireEvent.press(await screen.findByTestId('set14-consents', {}, { timeout: 10_000 }));
    await screen.findByTestId('SET-17');
    expect(await screen.findByTestId('set17-row-social')).toHaveTextContent(/Allowed on/);
    await fireEvent.press(screen.getByTestId('set17-off-social'));
    await fireEvent.press(within(await screen.findByTestId('set17-confirm')).getByText('Turn off'));
    await waitFor(async () => expect((await loadMyConsent(teenRig.app)).scopes).toEqual(['account']));
    teenRig.app.stop();
  });

  test('a code can be cancelled, and AUTH-27 handles a typed code, a wrong code and "This isn\'t my parent"', async () => {
    rig.fake.addLearner({ name: 'Sunita Shah', email: 'sunita@example.com', birthYear: 1984 });
    const parent = await asUser(rig.fake, 'sunita@example.com');
    const first = await parent('POST', '/v1/guardian/link-requests', { scopes: ['account'] });
    expect((await parent('DELETE', `/v1/guardian/link-requests/${String(first.body!.id)}`)).status).toBe(204);
    const second = await parent('POST', '/v1/guardian/link-requests', { scopes: ['account'] });

    await teen(rig);
    await renderRouter(appDir, { initialUrl: '/consent/link-request' });
    expect(await screen.findByTestId('auth27-empty', {}, { timeout: 10_000 })).toHaveTextContent(/No one has asked/);
    await fireEvent.changeText(screen.getByTestId('auth27-code'), 'WRONG123');
    await fireEvent.press(screen.getByTestId('auth27-claim'));
    expect(await screen.findByTestId('auth27-problem')).toHaveTextContent(/That code didn't work/);
    await fireEvent.changeText(screen.getByTestId('auth27-code'), String(first.body!.code));
    await fireEvent.press(screen.getByTestId('auth27-claim'));
    expect(await screen.findByTestId('auth27-problem')).toHaveTextContent('This link has expired');
    await fireEvent.changeText(screen.getByTestId('auth27-code'), String(second.body!.code));
    await fireEvent.press(screen.getByTestId('auth27-claim'));
    expect(await screen.findByTestId('auth27-title')).toHaveTextContent('Link Sunita as your guardian?');
    await fireEvent.press(screen.getByTestId('auth27-no'));
    expect(await screen.findByTestId('auth27-answered')).toHaveTextContent('OK, nothing was linked.');
    expect(rig.fake.features.guardian.links.find((l) => l.id === second.body!.id)?.status).toBe('declined');
  });

  test('an adult who opens AUTH-27 is told they need no guardian', async () => {
    await onboard(rig, { email: 'neha@example.com', name: 'Neha', birthYear: 1990 });
    await renderRouter(appDir, { initialUrl: '/consent/link-request' });
    expect(await screen.findByTestId('auth27-problem', {}, { timeout: 10_000 })).toHaveTextContent("You're 18 or older, so you don't need a guardian.");
  });
});

describe('AUTH-13 to AUTH-17, delete account', () => {
  test('what goes, confirm it is you (a different account is refused), scheduled, then keep it', async () => {
    await onboard(rig, { email: 'neha@example.com', name: 'Neha', birthYear: 1990 });
    const id = rig.app.store.getState().session.userId!;
    await renderRouter(appDir, { initialUrl: '/settings' });
    await fireEvent.press(await screen.findByTestId('set-delete-account', {}, { timeout: 10_000 }));
    await screen.findByTestId('AUTH-13');
    expect(screen.getByText('What will be deleted')).toBeTruthy();
    expect(screen.getByText("You'll have 7 days to change your mind.")).toBeTruthy();
    rig.network.set(false);
    expect(await screen.findByTestId('auth13-offline')).toHaveTextContent('Connect to the internet to delete your account.');
    expect(screen.getByTestId('auth13-continue')).toBeDisabled();
    rig.network.set(true);
    await waitFor(() => expect(screen.getByTestId('auth13-continue')).not.toBeDisabled());
    await fireEvent.press(screen.getByTestId('auth13-continue'));

    await screen.findByTestId('AUTH-15');
    await fireEvent.press(screen.getByTestId('guardian-google'));
    await fireEvent.changeText(screen.getByTestId('guardian-dev-email'), 'someone.else@example.com');
    await fireEvent.press(screen.getByTestId('guardian-dev-submit'));
    expect(await screen.findByTestId('guardian-signin-error')).toHaveTextContent(/That's a different Google account/);
    await fireEvent.changeText(screen.getByTestId('guardian-dev-email'), 'neha@example.com');
    await fireEvent.press(screen.getByTestId('guardian-dev-submit'));
    await screen.findByTestId('auth15-confirmed');
    // The main session was never replaced by the other account.
    expect(rig.app.store.getState().session.userId).toBe(id);
    await fireEvent.press(screen.getByTestId('auth15-delete'));
    expect(await screen.findByTestId('auth16-title', {}, { timeout: 10_000 })).toHaveTextContent(/Your account will be deleted on 6 November 2026/);
    expect(rig.fake.features.account.scheduled.has(id)).toBe(true);
    // This phone is a fresh guest now.
    expect(rig.app.store.getState().session.status).not.toBe('signed_in');

  });

  test('AUTH-17: no title when the account status cannot load', async () => {
    await onboard(rig, { email: 'neha@example.com', name: 'Neha', birthYear: 1990 });
    const handle = rig.fake.handle.bind(rig.fake);
    jest.spyOn(rig.fake, 'handle').mockImplementation((url, init) => (new URL(url, 'http://fake.local').pathname === '/v1/me' ? Promise.resolve(json(500, { code: 'unavailable' })) : handle(url, init)));
    await renderRouter(appDir, { initialUrl: '/keep-account' });
    expect(await screen.findByTestId('auth17-error', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getByTestId('auth17-title')).toHaveTextContent('');
    expect(screen.queryByText('Welcome back! Your account is safe.')).toBeNull();
  });

  test('AUTH-17: a scheduled account (409 from /v1/me) opens Keep your account, Settings shows the date, and Keep cancels it', async () => {
    await onboard(rig, { email: 'neha@example.com', name: 'Neha', birthYear: 1990 });
    const id = rig.app.store.getState().session.userId!;
    rig.fake.features.account.scheduled.set(id, Date.parse('2026-11-06T04:30:00Z'));
    await renderRouter(appDir, { initialUrl: '/settings' });
    // The guard opens AUTH-17 by itself, with the date from the 409 body.
    expect(await screen.findByTestId('auth17-title', {}, { timeout: 10_000 })).toHaveTextContent('Your account is set to be deleted on 6 November');
    expect(rig.fake.log.some((l) => l.path === '/v1/me' && l.status === 409)).toBe(true);
    await act(() => router.back());
    expect(await screen.findByTestId('set-deletion-scheduled')).toHaveTextContent(/set to be deleted on 6 November/);
    expect(screen.queryByTestId('set-delete-account')).toBeNull();
    await fireEvent.press(screen.getByText('Keep my account'));
    await fireEvent.press(await screen.findByTestId('auth17-keep'));
    expect(await screen.findByTestId('auth17-title')).toHaveTextContent('Welcome back! Your account is safe.');
    expect(rig.fake.features.account.scheduled.has(id)).toBe(false);
  });

  test('AUTH-15 on iOS: an Apple account confirms with Apple, and the authorization code goes to the server', async () => {
    await onboard(rig, { email: 'neha@example.com', name: 'Neha', birthYear: 1990 });
    (rig.app.deps as { apple: unknown }).apple = {
      isAvailable: async () => true,
      signIn: async (nonce: { raw: string }) => ({ provider: 'apple', idToken: devIdToken({ email: 'neha@example.com', name: 'Neha' }), nonce: nonce.raw, fullName: null, authorizationCode: 'apple-code-1' }),
    };
    await renderRouter(appDir, { initialUrl: '/delete-account' });
    await fireEvent.press(await screen.findByTestId('auth13-continue', {}, { timeout: 10_000 }));
    await fireEvent.press(await screen.findByTestId('auth15-apple'));
    await screen.findByTestId('auth15-confirmed');
    await fireEvent.press(screen.getByTestId('auth15-delete'));
    await screen.findByTestId('auth16-title', {}, { timeout: 10_000 });
    expect(rig.fake.features.account.appleCodes).toEqual(['apple-code-1']);
  });

  test('Delete account is hidden until the server says the account kind', async () => {
    await onboard(rig, { email: 'neha@example.com', name: 'Neha', birthYear: 1990 });
    rig.fake.features.account.meDown = true;
    await renderRouter(appDir, { initialUrl: '/settings' });
    await screen.findByTestId('SET-01', {}, { timeout: 10_000 });
    await waitFor(() => expect(rig.fake.log.some((l) => l.path === '/v1/me')).toBe(true));
    expect(screen.queryByTestId('set-delete-account')).toBeNull();
  });

  test('a stale sign-in asks again before deleting', async () => {
    await onboard(rig, { email: 'neha@example.com', name: 'Neha', birthYear: 1990 });
    rig.fake.features.account.staleSignIn = true;
    await renderRouter(appDir, { initialUrl: '/delete-account' });
    await fireEvent.press(await screen.findByTestId('auth13-continue', {}, { timeout: 10_000 }));
    await fireEvent.press(await screen.findByTestId('guardian-google'));
    await fireEvent.changeText(screen.getByTestId('guardian-dev-email'), 'neha@example.com');
    await fireEvent.press(screen.getByTestId('guardian-dev-submit'));
    await fireEvent.press(await screen.findByTestId('auth15-delete'));
    expect(await screen.findByTestId('guardian-signin-error')).toHaveTextContent('Please sign in again to confirm.');
  });

  test('the fake answers deletion as the API does: a guest cannot schedule, cancelling with nothing scheduled is 409, and a repeat keeps the first date', async () => {
    const guest = (await (await rig.fake.handle('http://fake.local/v1/dev/auth/anonymous', { method: 'POST', body: '{}' })).json()) as { access_token: string };
    const guestCall = (method: 'POST' | 'DELETE') => rig.fake.handle('http://fake.local/v1/account/deletion', { method, headers: { Authorization: `Bearer ${guest.access_token}`, 'Idempotency-Key': 'guest-delete-1' }, body: '{}' });
    expect((await guestCall('POST')).status).toBe(401);
    const cancel = await guestCall('DELETE');
    expect(cancel.status).toBe(409);
    expect(await cancel.json()).toMatchObject({ code: 'not_scheduled' });

    const me = await asUser(rig.fake, 'repeat.delete@example.test');
    const first = await me('POST', '/v1/account/deletion', {});
    const again = await me('POST', '/v1/account/deletion', {});
    expect(again).toMatchObject({ status: 409, body: { code: 'account_deletion_scheduled', scheduled_for: first.body?.scheduled_for } });
  });
});

describe('fix round: consent edges', () => {
  test('SOC-02 "Show the QR again" opens the pending request by id and never makes a new one', async () => {
    await teen(rig);
    rig.fake.flags = { 'feature.friends': true };
    await rig.app.loadConfig();
    const teenPhoneElsewhere = await asUser(rig.fake, 'aarav@example.com');
    const made = await teenPhoneElsewhere('POST', '/v1/guardian/consent-requests', { channel: 'link', scopes: ['account', 'social'], locale: 'en' });
    await renderRouter(appDir, { initialUrl: '/friends' });
    await fireEvent.press(await screen.findByTestId('soc02-cta', {}, { timeout: 10_000 }));
    await screen.findByTestId('AUTH-21');
    expect(await screen.findByText('Waiting for your guardian…')).toBeTruthy();
    expect(rig.fake.features.guardian.requests).toHaveLength(1);
    expect(rig.fake.features.guardian.requests[0]).toMatchObject({ id: made.body!.id, status: 'pending' });
  });

  test('AUTH-27 with a code asks a guest to sign in first and claims nothing', async () => {
    const { app } = rig;
    await app.boot();
    await app.ensureSession();
    await renderRouter(appDir, { initialUrl: '/consent/link-request?code=GC000001' });
    expect(await screen.findByTestId('auth27-sign-in-needed', {}, { timeout: 10_000 })).toBeTruthy();
    expect(rig.fake.log.some((l) => l.path.startsWith('/v1/me/link-requests'))).toBe(false);
  });

  test('AUTH-27 [Yes, link] waits for the consent notice', async () => {
    rig.fake.addLearner({ name: 'Sunita Shah', email: 'sunita@example.com', birthYear: 1984 });
    const parent = await asUser(rig.fake, 'sunita@example.com');
    const made = await parent('POST', '/v1/guardian/link-requests', { scopes: ['account'] });
    await teen(rig);
    rig.fake.features.guardian.noticeDown = true;
    await renderRouter(appDir, { initialUrl: `/consent/link-request?code=${String(made.body!.code)}` });
    expect(await screen.findByTestId('auth27-notice-unavailable', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getByTestId('auth27-yes')).toBeDisabled();
  });

  test('the held request is in secure storage and sign-out removes it', async () => {
    await teen(rig);
    await createConsentRequest(rig.app, 'link', 'social', '/me');
    const { kv, secure } = rig.app.deps.stores;
    expect(await kv.get('guardian.request.v1')).toBeNull();
    expect(await secure.get('guardian.request.v1')).not.toBeNull();
    await rig.app.signOut();
    expect(await secure.get('guardian.request.v1')).toBeNull();
  });

  test('a social deep link for a teen without consent shows SOC-02 and calls nothing social', async () => {
    await teen(rig);
    for (const url of ['/social/leaderboards', '/social/league-result', '/social/username', '/social/duo/x']) {
      await renderRouter(appDir, { initialUrl: url });
      await screen.findByTestId('SOC-02', {}, { timeout: 10_000 });
    }
    expect(socialCalls(rig.fake)).toEqual([]);
    expect(rig.fake.log.some((l) => l.path === '/v1/leaderboards')).toBe(false);
  });

  test('analytics props match the catalogue (consent decided sends scopes as a token)', async () => {
    await teen(rig);
    const track = jest.spyOn(rig.app, 'track');
    await renderRouter(appDir, { initialUrl: '/consent/ask?scope=social&from=/me' });
    await fireEvent.press(await screen.findByTestId('auth18-handoff', {}, { timeout: 10_000 }));
    await fireEvent.press(await screen.findByTestId('auth19-they-have-it'));
    await fireEvent.press(screen.getByTestId('guardian-google'));
    await fireEvent.changeText(screen.getByTestId('guardian-dev-email'), 'sunita@example.com');
    await fireEvent.press(screen.getByTestId('guardian-dev-submit'));
    await fireEvent.press(await screen.findByTestId('auth20-declaration'));
    await fireEvent.press(screen.getByTestId('auth20-agree'));
    await screen.findByTestId('auth20-done');
    expect(track).toHaveBeenCalledWith('guardian_consent_decided', expect.objectContaining({ decision: 'agreed', scopes_granted: 'account.social' }));
  });
});

test('every pending string has English and Hindi', () => {
  for (const file of ['pending-m2', 'pending-m3', 'pending-m5']) {
    const pending = require(`../src/i18n/${file}.json`) as { en: Record<string, Record<string, string>>; hi: Record<string, Record<string, string>> };
    for (const ns of Object.keys(pending.en)) {
      expect(Object.keys(pending.hi[ns] ?? {}).sort()).toEqual(Object.keys(pending.en[ns]!).sort());
      for (const v of Object.values(pending.hi[ns]!)) expect(v).toMatch(/[ऀ-ॿ]/);
    }
  }
});

test('Hindi screens use the Hindi catalogue', async () => {
  await teen(rig);
  await rig.app.setLocale('hi');
  await renderRouter(appDir, { initialUrl: '/consent/ask?scope=social&from=/me' });
  await screen.findByTestId('AUTH-18', {}, { timeout: 10_000 });
  expect(screen.getByText('माता-पिता या अभिभावक से पूछें')).toBeTruthy();
  expect(rig.app.t('auth:AUTH-27.code_invalid' as never)).toMatch(/कोड/);
});
