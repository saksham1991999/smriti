/**
 * LRN-02 (long-press actions, LRN-06, reset), LES-12 and MEM-03 Undo through the real screens on
 * the dev fake API and in-memory storage.
 */
import { SrsScheduler } from '@smriti/app-core';
import { UIProvider } from '@smriti/ui-native';
import { render } from '@testing-library/react-native';
import { router, type Href } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import path from 'node:path';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AppProvider } from '../src/services/context';
import { provideAppForTests } from '../src/services/device';
import { DownloadSheet } from '../src/ui/ChapterSheets';
import { createTestApp, type TestRig } from './harness';

jest.setTimeout(60_000);

const appDir = path.join(__dirname, '..', 'app');
const CHAPTER = 'fx.chapter-a';
let rig: TestRig;

/** Polls a store read outside act(), so no async act overlaps the next screen's updates. */
async function until(check: () => Promise<boolean>, ms = 10_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('condition not met');
    await new Promise((r) => setTimeout(r, 25));
  }
}

async function onboard(r: TestRig) {
  const { app } = r;
  await app.boot();
  await app.ensureSession();
  await app.chooseLocale('en');
  await app.answerGoal(['jee-main-2027'], null);
  await app.answerBirthYear(2008);
  await app.answerLevel('starting');
  await app.nameBuddy('cat', 'Miko');
  await app.plantSeed();
  await app.setDailyGoal(10, true);
  await app.answerReminder(null);
}

beforeEach(() => {
  rig = createTestApp({ variant: 'jee' });
  provideAppForTests(rig.app);
});

afterEach(() => {
  rig.app.stop();
  provideAppForTests(null);
});

test('long-press a topic, then Mark as learned opens a one-topic test out', async () => {
  await onboard(rig);
  const topic = rig.app.deps.content.subjects('en', rig.app.examProfileId())[0]!.chapters[0]!.topics[0]!;
  await renderRouter(appDir, { initialUrl: `/chapter/${CHAPTER}` });
  await screen.findByTestId('LRN-02', {}, { timeout: 10_000 });
  await act(async () => fireEvent(screen.getByTestId(`topic-${topic.id}`), 'longPress'));
  await screen.findByTestId('topic-action-mark');
  await fireEvent.press(screen.getByTestId('topic-action-mark'));
  await screen.findByTestId('LES-12', {}, { timeout: 10_000 });
  expect(screen.getByTestId('check-chip')).toBeTruthy();
  expect(screen.getByTestId('check-confidence-note')).toBeTruthy();
});

test('LRN-06 offers test out from the device, and reset clears the chapter', async () => {
  await onboard(rig);
  const now = new Date(rig.app.now()).toISOString();
  const first = rig.app.deps.content.subjects('en', rig.app.examProfileId())[0]!.chapters[0]!.topics[0]!;
  await rig.app.deps.stores.storage.topic_status.put({ topic_id: first.id, status: 'learned', learned_via: 'test_out', percent: 100, updated_at: now });
  await renderRouter(appDir, { initialUrl: `/chapter/${CHAPTER}` });
  await screen.findByTestId('LRN-02', {}, { timeout: 10_000 });

  await fireEvent.press(screen.getByTestId('chapter-tool-test'));
  await screen.findByTestId('chapter-choice-test-out');
  expect(screen.getByTestId('chapter-choice-practise')).toBeTruthy();

  await fireEvent.press(screen.getByTestId('chapter-menu'));
  await fireEvent.press(await screen.findByTestId('chapter-reset'));
  await fireEvent.press(await screen.findByTestId('chapter-reset-confirm'));
  await until(async () => (await rig.app.deps.stores.storage.topic_status.all()).length === 0);
  await screen.findByTestId('chapter-toast');
});

test('Find my level opens from the subject and completes without marking a wrong answer', async () => {
  await onboard(rig);
  const subject = rig.app.deps.content.subjects('en', rig.app.examProfileId())[0]!;
  rig.network.set(false);
  await rig.app.deps.stores.storage.session_state.put({ key: 'placement.plan_chapter', data: 'old-plan', updated_at: new Date(rig.app.now()).toISOString() });
  await renderRouter(appDir, { initialUrl: `/subject/${subject.id}` });
  await fireEvent.press(await screen.findByTestId('subject-find-level'));
  await screen.findByTestId('HOME-08');
  await fireEvent.press(screen.getByTestId('placement-start'));
  await screen.findByTestId('LES-12-placement');
  await fireEvent.press(await screen.findByTestId('lesson-dont-know'));
  await fireEvent.press(await screen.findByTestId('lesson-got-it'));
  await screen.findByTestId('LES-13-placement');
  expect(screen.getByTestId(`placement-row-${CHAPTER}`)).toBeTruthy();
  expect(screen.queryByTestId('placement-use')).toBeNull();
  expect((await rig.app.deps.stores.storage.outbox.peek(1000)).some((e) => e.type === 'placement_checked')).toBe(true);
  await fireEvent.press(screen.getByTestId('placement-keep'));
  await screen.findByTestId('HOME-01');
  expect((await rig.app.deps.stores.storage.session_state.get('placement.plan_chapter'))?.data).toBe(CHAPTER);
});

test('a correct sure placement answer saves the mark and applies the recommended chapter', async () => {
  await onboard(rig);
  const subject = rig.app.deps.content.subjects('en', rig.app.examProfileId())[0]!;
  rig.network.set(false);
  await renderRouter(appDir, { initialUrl: `/placement/${subject.id}` });
  await fireEvent.press(await screen.findByTestId('placement-start'));
  await fireEvent.press(within(await screen.findByTestId('keypad')).getByLabelText('7'));
  await fireEvent.press(screen.getByRole('radio', { name: 'Sure' }));
  await fireEvent.press(screen.getByTestId('lesson-check'));
  await fireEvent.press(await screen.findByTestId('lesson-got-it'));
  await screen.findByTestId('LES-13-placement');
  expect((await rig.app.deps.stores.storage.topic_status.get(subject.chapters[0]!.topics[0]!.id))?.learned_via).toBe('placement');
  await fireEvent.press(screen.getByTestId('placement-use'));
  await screen.findByTestId('HOME-01');
  expect((await rig.app.deps.stores.storage.session_state.get('placement.plan_chapter'))?.data).toBe(CHAPTER);
});

test('the Home offer can be dismissed without removing the subject entry', async () => {
  await onboard(rig);
  await rig.app.answerLevel('basics');
  await renderRouter(appDir, { initialUrl: '/learn' });
  await screen.findByTestId('find-level-card');
  await fireEvent.press(screen.getByTestId('find-level-dismiss'));
  await until(async () => Boolean(await rig.app.deps.stores.storage.session_state.get('placement.dismissed:fx')));
  expect(screen.queryByTestId('find-level-card')).toBeNull();
  await fireEvent.press(screen.getByTestId('subject-fx'));
  expect(await screen.findByTestId('subject-find-level')).toBeTruthy();
});

test('MEM-03 Undo drops the last rating before it reaches the outbox', async () => {
  await onboard(rig);
  const s = new SrsScheduler({ enableFuzz: false });
  const now = rig.app.now();
  const card = (ref: string) => ({ ...s.newCard(ref, now - 86_400_000), state: 2 as const, stability: 3, difficulty: 5, reps: 3, due_at: new Date(now - 3_600_000).toISOString(), last_review_at: new Date(now - 4 * 86_400_000).toISOString() });
  await rig.app.deps.stores.storage.srs_cards.putMany([card('c:fx.chapter-a.topic-a:dd:01'), card('c:fx.chapter-a.topic-a:dd:02')]);
  const rated = async () => (await rig.app.deps.stores.storage.outbox.all()).filter((r) => r.type === 'review_rated');

  await renderRouter(appDir, { initialUrl: '/review' });
  await screen.findByTestId('MEM-03', {}, { timeout: 10_000 });
  await fireEvent.press(await screen.findByTestId('review-show', {}, { timeout: 10_000 }));
  await fireEvent.press(within(await screen.findByTestId('review-rate', {}, { timeout: 10_000 })).getAllByRole('button')[2]!);
  await screen.findByTestId('review-undo', {}, { timeout: 10_000 });
  expect(await rated()).toHaveLength(0);

  await fireEvent.press(screen.getByTestId('review-undo'));
  // Back on the first card with its answer showing; nothing was written.
  await screen.findByTestId('review-rate', {}, { timeout: 10_000 });
  expect(screen.queryByTestId('review-undo')).toBeNull();
  expect(await rated()).toHaveLength(0);

  // Rate it again, then the second: the first commits when the second is rated.
  await fireEvent.press(within(await screen.findByTestId('review-rate', {}, { timeout: 10_000 })).getAllByRole('button')[2]!);
  await fireEvent.press(await screen.findByTestId('review-show', {}, { timeout: 10_000 }));
  await fireEvent.press(within(await screen.findByTestId('review-rate', {}, { timeout: 10_000 })).getAllByRole('button')[2]!);
  await screen.findByTestId('MEM-04', {}, { timeout: 10_000 });
  await until(async () => (await rated()).length === 2);
});

test('LRN-15: [Manage downloads] is hidden while a chapter downloads', async () => {
  await rig.app.boot();
  rig.app.deps.downloads = {
    configured: () => true,
    plan: async () => ({ scope: 'chapter', state: 'not_downloaded', lessons: 2, totalBytes: 1000, missingBytes: 1000 }),
    usage: async () => ({ totalBytes: 0, limitBytes: 10_000_000, pinnedBytes: 0 }),
    download: () => new Promise(() => undefined),
  } as never;
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <AppProvider app={rig.app}>
        <UIProvider mode="light">
          <DownloadSheet open onOpenChange={() => undefined} chapter={{ id: CHAPTER } as never} subject={{ id: 'fx.subject', name: 'Fixture subject', chapters: [] } as never} onToast={() => undefined} />
        </UIProvider>
      </AppProvider>
    </SafeAreaProvider>,
  );
  expect(await screen.findByTestId('download-manage')).toBeTruthy();
  await waitFor(() => expect(screen.getByTestId('download-start')).not.toBeDisabled());
  await fireEvent.press(screen.getByTestId('download-start'));
  await waitFor(() => expect(screen.queryByTestId('download-manage')).toBeNull());
});

test.each([
  ['subject', 'subject-not-found', '/subject/not-a-subject'],
  ['chapter', 'chapter-not-found', '/chapter/not-a-chapter'],
])('LRN-01 and LRN-02: Go to Home on an unknown %s opens Learn, not the previous screen', async (_kind, notFound, href) => {
  await onboard(rig);
  // render is async in this Testing Library; the router helpers sit on the returned object.
  const r = renderRouter(appDir, { initialUrl: '/labs' });
  await r;
  await screen.findByTestId('LAB-01', {}, { timeout: 10_000 });
  await act(() => router.push(href as Href));
  await screen.findByTestId(notFound, {}, { timeout: 10_000 });
  await fireEvent.press(screen.getByText('Go to Home'));
  await waitFor(() => expect(r.getPathname()).toBe('/learn'), { timeout: 10_000 });
  await screen.findByTestId('HOME-01', {}, { timeout: 10_000 });
});

test('LRN-01 with no chapters says so, and a narrower filter keeps its own message', async () => {
  await onboard(rig);
  const subject = rig.app.deps.content.subjects('en', rig.app.examProfileId())[0]!;
  jest.spyOn(rig.app.deps.content, 'subjects').mockReturnValue([{ ...subject, chapters: [] }]);
  await renderRouter(appDir, { initialUrl: '/subject/' + subject.id });
  expect(await screen.findByText('No chapters here yet.', {}, { timeout: 10_000 })).toBeTruthy();
  await fireEvent.press(within(screen.getByTestId('subject-filters')).getByText('In progress'));
  expect(await screen.findByText('Nothing here yet. Try "All".')).toBeTruthy();
});

test('LRN-02: reporting a chapter sends it as a lesson card', async () => {
  await onboard(rig);
  const push = jest.spyOn(router, 'push');
  await renderRouter(appDir, { initialUrl: `/chapter/${CHAPTER}` });
  await screen.findByTestId('LRN-02', {}, { timeout: 10_000 });
  await fireEvent.press(screen.getByTestId('chapter-menu'));
  await fireEvent.press(await screen.findByTestId('chapter-report'));
  expect(push).toHaveBeenCalledWith({ pathname: '/report-content', params: { kind: 'lesson_card', ref: CHAPTER } });
  push.mockRestore();
});
