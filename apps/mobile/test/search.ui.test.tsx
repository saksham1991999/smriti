import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import path from 'node:path';

import { LABS } from '../src/content/labs';
import { provideAppForTests } from '../src/services/device';
import { createTestApp, type TestRig } from './harness';

const appDir = path.join(__dirname, '..', 'app');
let rig: TestRig;

beforeEach(() => {
  rig = createTestApp({ variant: 'jee' });
  provideAppForTests(rig.app);
});

afterEach(() => {
  rig.app.stop();
  provideAppForTests(null);
});

test('HOME-05 finds cached topics while offline', async () => {
  await rig.app.boot();
  await rig.app.ensureSession();
  await rig.app.chooseLocale('en');
  await rig.app.answerGoal(['jee-main-2027'], null);
  await rig.app.answerBirthYear(2008);
  await rig.app.answerLevel('starting');
  await rig.app.nameBuddy('cat', 'Miko');
  await rig.app.plantSeed();
  await rig.app.setDailyGoal(10, true);
  await rig.app.answerReminder(null);

  rig.network.set(false);
  const topic = rig.app.deps.content.subjects('en', rig.app.examProfileId())[0]!.chapters[0]!.topics[0]!;
  await renderRouter(appDir, { initialUrl: '/search' });
  await screen.findByTestId('HOME-05');
  fireEvent.changeText(screen.getByTestId('search-input-input'), topic.name.slice(0, 4));
  expect(await screen.findByTestId(`search-result-topic:${topic.id}`)).toBeTruthy();
  expect(screen.getByText('Showing results on this device')).toBeTruthy();
});
