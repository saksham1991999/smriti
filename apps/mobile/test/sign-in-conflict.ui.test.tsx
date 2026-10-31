import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import path from 'node:path';
import { waitFor } from '@testing-library/react-native';

import { provideAppForTests } from '../src/services/device';
import { SmritiApp } from '../src/services/app';
import { createTestApp } from './harness';

test('asks before adding guest progress to an existing account', async () => {
  const { app } = createTestApp();
  provideAppForTests(app);
  try {
    await app.boot();
    expect((await app.continueWithGoogle({ email: 'learner@example.test', name: 'Learner' })).status).toBe('linked');
    const accountId = (await app.auth.getSession())?.user.id;
    await app.signOut();
    await app.ensureSession();
    const guestId = (await app.auth.getSession())?.user.id;
    await renderRouter(path.join(__dirname, '..', 'app'), { initialUrl: '/sign-in?mode=hard' });
    await fireEvent.press(await screen.findByTestId('google-button'));
    fireEvent.changeText(await screen.findByTestId('dev-email'), 'learner@example.test');
    await fireEvent.press(await screen.findByTestId('dev-submit'));
    await screen.findByTestId('AUTH-07');
    expect(screen.getByText('Is this progress yours?')).toBeTruthy();
    expect((await app.auth.getSession())?.user.id).toBe(guestId);
    await fireEvent.press(screen.getByTestId('auth-07-add'));
    await screen.findByTestId('AUTH-06');
    expect((await app.auth.getSession())?.user.id).toBe(accountId);
  } finally {
    app.stop();
    provideAppForTests(null);
  }
});

test('shows the restored account after recovery completes before the sign-in screen opens', async () => {
  const { app, fake } = createTestApp();
  const identity = { email: 'recovery@example.test', name: 'Learner' };
  fake.addLearner({ ...identity, birthYear: 2000 });
  let reopened: SmritiApp | undefined;
  try {
    await app.boot();
    await app.ensureSession();
    await app.continueWithGoogle(identity);
    fake.loseNextMergeResponse = true;
    expect(await app.mergeGuestProgress()).toEqual({ status: 'merge_pending' });
    app.stop();
    reopened = new SmritiApp(app.deps);
    await reopened.boot();
    await waitFor(() => expect(reopened!.ui.getState().lastAuth?.kind).toBe('restored'));
    provideAppForTests(reopened);
    await renderRouter(path.join(__dirname, '..', 'app'), { initialUrl: '/sign-in?mode=hard' });
    await screen.findByTestId('AUTH-06');
  } finally {
    app.stop();
    reopened?.stop();
    provideAppForTests(null);
  }
});
