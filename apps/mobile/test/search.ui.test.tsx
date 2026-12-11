import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import path from 'node:path';

import { LABS } from '../src/content/labs';
import { json } from '../src/dev/fake-api/http';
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
  await fireEvent.changeText(screen.getByTestId('search-input-input'), topic.name.slice(0, 4));
  expect(await screen.findByTestId(`search-result-topic:${topic.id}`)).toBeTruthy();
  expect(screen.getByText('Showing results on this device')).toBeTruthy();
});

test('HOME-05 shows no results, not a spinner, for a one-character online query', async () => {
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

  const track = jest.spyOn(rig.app, 'track');
  await renderRouter(appDir, { initialUrl: '/search' });
  await screen.findByTestId('HOME-05');
  await fireEvent.changeText(screen.getByTestId('search-input-input'), '#');
  await waitFor(() => expect(track).toHaveBeenCalledWith('search_performed', expect.anything()));
  expect(screen.getByTestId('search-no-results')).toBeTruthy();
});

test('HOME-05 counts PYQ hits in the search_performed event', async () => {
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

  const handle = rig.fake.handle.bind(rig.fake);
  let requested = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  jest.spyOn(rig.fake, 'handle').mockImplementation(async (url, init) => {
    if (new URL(url, 'http://fake.local').pathname !== '/v1/search') return handle(url, init);
    requested = true;
    await gate;
    return json(200, {
      query: 'Zyxq',
      hits: [{ ref_kind: 'pyq', ref_id: 'pyq-1', title: 'Zyxq paper', session_label: 'Session 1', body: 'Synthetic body', score: 1, year: null, number: null, paper_id: null }],
    });
  });
  const track = jest.spyOn(rig.app, 'track');
  await renderRouter(appDir, { initialUrl: '/search' });
  await screen.findByTestId('HOME-05');
  await fireEvent.changeText(screen.getByTestId('search-input-input'), 'Zyxq');
  await waitFor(() => expect(requested).toBe(true));
  release();
  expect(await screen.findByTestId('search-result-pyq:pyq-1')).toBeTruthy();
  await waitFor(() => expect(track.mock.calls.filter(([name]) => name === 'search_performed')).toEqual([['search_performed', expect.objectContaining({ result_count: 1 })]]));
});
