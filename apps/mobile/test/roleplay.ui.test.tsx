/**
 * AI-21 role play hosted in a lesson card (RolePlayView on lesson-core's RolePlaySession) against
 * the dev fake API: reply chips, typed replies, offline read-only, skip is not a miss and marks
 * the card "to revisit", wrap-up and summary, the daily cap, and [Try again].
 */
import { AppStoreProvider } from '@smriti/app-core/react';
import type { RolePlayCardData } from '@smriti/lesson-core';
import { PlayerProvider } from '@smriti/lesson-player-native';
import { UIProvider } from '@smriti/ui-native';
import { render } from '@testing-library/react-native';
import { act, fireEvent, screen, waitFor, within } from 'expo-router/testing-library';

import { revisitCards } from '../src/features/roleplay/port';
import { renderRolePlay, RolePlayView } from '../src/features/roleplay/RolePlayView';
import { AppProvider } from '../src/services/context';
import { createTestApp, type TestRig } from './harness';

jest.setTimeout(60_000);
const TOPIC = 'fx.chapter-a.topic-c';
let rig: TestRig;

beforeEach(() => {
  rig = createTestApp({ variant: 'jee' });
});
afterEach(() => rig.app.stop());

async function onboard(birthYear: number) {
  const { app } = rig;
  await app.boot();
  await app.ensureSession();
  await app.chooseLocale('en');
  await app.answerGoal(['jee-main-2027'], null);
  await app.answerBirthYear(birthYear);
  await app.answerLevel('starting');
  await app.nameBuddy('cat', 'Miko');
}

async function mount(online = true, locale: 'en' | 'hi' = 'en') {
  const loaded = rig.app.deps.content.load(locale, TOPIC, 'deep_dive', rig.app.examProfileId())!;
  const card = loaded.bundle.cards.find((c) => c.type === 'roleplay') as RolePlayCardData;
  const done = { complete: jest.fn(), skip: jest.fn() };
  const tracked = jest.spyOn(rig.app, 'track');
  await render(
    <AppProvider app={rig.app}>
      <AppStoreProvider store={rig.app.store}>
        <UIProvider mode="light">
          <PlayerProvider value={{ t: (k) => rig.app.t(k as never), bundle: loaded.bundle, resolveMedia: (u) => rig.app.deps.content.asset('en', u), online }}>
            <RolePlayView card={card} locale={locale} online={online} onComplete={done.complete} onSkip={done.skip} />
          </PlayerProvider>
        </UIProvider>
      </AppStoreProvider>
    </AppProvider>,
  );
  return { card, done, tracked };
}

test('a reply chip starts the chat; the character answers and Continue appears', async () => {
  await onboard(2008);
  const { tracked } = await mount();
  expect(screen.getByText('Fixture line C10')).toBeTruthy();
  expect(screen.getByText('0 of 2 goals')).toBeTruthy();
  expect(screen.queryByTestId('roleplay-continue')).toBeNull();
  await fireEvent.press(screen.getByTestId('roleplay-reply-0'));
  await screen.findByText('[fake] Fixture reply 1');
  expect(screen.queryByTestId('roleplay-reply-0')).toBeNull();
  expect(screen.getByTestId('roleplay-continue')).toBeTruthy();
  expect(tracked).toHaveBeenCalledWith('roleplay_started', expect.objectContaining({ input: 'chip' }));
  expect(tracked).toHaveBeenCalledWith('roleplay_turn', expect.objectContaining({ turns: '1' }));
});

test('13 and over can type a reply; under 13 gets chips only', async () => {
  await onboard(2008);
  await mount();
  await fireEvent.changeText(screen.getByTestId('roleplay-input-field'), 'Why did you do it?');
  await fireEvent.press(screen.getByTestId('roleplay-input-send'));
  await screen.findByText('[fake] Why did you do it?');
  screen.unmount();

  rig.app.stop();
  rig = createTestApp({ variant: 'jee' });
  await onboard(2015);
  await mount();
  expect(screen.queryByTestId('roleplay-input')).toBeNull();
  expect(screen.getByTestId('roleplay-reply-1')).toBeTruthy();
});

test('offline: the opening and replies show read-only; [Skip for now] is a skip, not a miss, and marks the card to revisit', async () => {
  await onboard(2008);
  const { card, done } = await mount(false);
  expect(screen.getByText('This chat needs internet.')).toBeTruthy();
  expect(screen.getByText('Fixture line C10')).toBeTruthy();
  // Read-only chips are not buttons.
  expect(screen.getByTestId('roleplay-reply-0').props.accessibilityRole).toBeUndefined();
  expect(screen.queryByTestId('roleplay-input')).toBeNull();
  await fireEvent.press(screen.getByText('Skip for now'));
  await waitFor(() => expect(done.skip).toHaveBeenCalled());
  expect(done.complete).not.toHaveBeenCalled();
  expect(await revisitCards(rig.app)).toEqual([card.id]);
});

test('[Wrap up] after two exchanges ends the chat with the summary; [Continue lesson] completes the card', async () => {
  await onboard(2008);
  const { done } = await mount();
  await fireEvent.press(screen.getByTestId('roleplay-reply-0'));
  await screen.findByText('[fake] Fixture reply 1');
  expect(screen.queryByTestId('roleplay-wrap-up')).toBeNull();
  await fireEvent.press(screen.getByTestId('roleplay-reply-1'));
  await screen.findByText('[fake] Fixture reply 2');
  expect(screen.getByText('1 of 2 goals')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('roleplay-wrap-up'));
  await screen.findByTestId('roleplay-summary');
  expect(screen.getByText('What you found out')).toBeTruthy();
  expect(within(screen.getByTestId('roleplay-summary')).getByText('Fixture goal 1')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('roleplay-continue'));
  await waitFor(() => expect(done.complete).toHaveBeenCalled());
  expect(await revisitCards(rig.app)).toEqual([]);
});

test('at the daily cap the card is read-only with [Continue lesson], and it is marked to revisit', async () => {
  await onboard(2008);
  rig.fake.features.roleplay.dailyCap = { limit: 2, under13: false };
  const { card, done } = await mount();
  await fireEvent.press(screen.getByTestId('roleplay-reply-0'));
  await screen.findByTestId('roleplay-blocked');
  expect(screen.getByText("That's today's free role plays. You can read the opening and carry on with the lesson.")).toBeTruthy();
  expect(screen.queryByTestId('roleplay-skip')).toBeNull();
  await fireEvent.press(screen.getByTestId('roleplay-continue'));
  await waitFor(() => expect(done.skip).toHaveBeenCalled());
  expect(await revisitCards(rig.app)).toEqual([card.id]);
});

test("a failed reply says Couldn't reply and [Try again] resends it", async () => {
  await onboard(2008);
  rig.fake.features.roleplay.failNextTurn = 503;
  await mount();
  await fireEvent.press(screen.getByTestId('roleplay-reply-0'));
  await screen.findByTestId('roleplay-error');
  expect(screen.getByText("Couldn't reply.")).toBeTruthy();
  await act(async () => fireEvent.press(screen.getByTestId('roleplay-retry')));
  await screen.findByText('[fake] Fixture reply 1');
  expect(screen.queryByTestId('roleplay-error')).toBeNull();
});

test('the chat is started in the lesson language and the fake keeps it for the whole chat', async () => {
  await onboard(2008);
  const { card } = await mount(true, 'hi');
  await fireEvent.press(screen.getByTestId('roleplay-reply-0'));
  await screen.findByText(`[fake] ${card.suggested_replies[0]}`);
  const chat = [...rig.fake.features.roleplay.chats.values()][0]!;
  expect(chat.locale).toBe('hi');
  expect(chat.messages[0]!.text).toBe(card.opening_line);
});

test('under 10 there is no role play: no hosted view, and the API refuses the chat', async () => {
  await onboard(2018);
  await rig.app.syncNow();
  const loaded = rig.app.deps.content.load('en', TOPIC, 'deep_dive', rig.app.examProfileId())!;
  const card = loaded.bundle.cards.find((c) => c.type === 'roleplay') as RolePlayCardData;
  expect(renderRolePlay(rig.app, { card, locale: 'en', online: true, onComplete: () => undefined, onSkip: () => undefined })).toBeNull();
  const token = await rig.app.auth.getAccessToken();
  const res = await rig.fake.handle('http://fake.local/v1/roleplay/chats', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ card_id: card.id, locale: 'en' }) });
  expect(res.status).toBe(403);
  expect(((await res.json()) as { code: string }).code).toBe('roleplay_not_for_age');
});

test('a refused typed reply shows an error and keeps the draft; the message list is a live region', async () => {
  await onboard(2008);
  await mount();
  expect(screen.getByTestId('roleplay-messages').props.accessibilityLiveRegion).toBe('polite');
  rig.fake.features.roleplay.refuseNextText = 'replies_only';
  await fireEvent.changeText(screen.getByTestId('roleplay-input-field'), 'Typed reply');
  await fireEvent.press(screen.getByTestId('roleplay-input-send'));
  await screen.findByTestId('roleplay-input-error');
  expect(screen.getByTestId('roleplay-input-field').props.value).toBe('Typed reply');
  await fireEvent.changeText(screen.getByTestId('roleplay-input-field'), 'Short one');
  await fireEvent.press(screen.getByTestId('roleplay-input-send'));
  await screen.findByText('[fake] Short one');
  expect(screen.getByTestId('roleplay-input-field').props.value).toBe('');
  expect(screen.queryByTestId('roleplay-input-error')).toBeNull();
});
