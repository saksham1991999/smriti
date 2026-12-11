import { ApiError, unwrap, type components } from '@smriti/api-client';
import { careActionToWire, NEW_PLANT, revivalDaysLeft, revivalQuest, rulesConfigFromFlags, type PetCareAction, type PlantHealth, type PlantSection, type PlantState } from '@smriti/app-core';
import type { Flags } from '@smriti/config';
import { useAppStore } from '@smriti/app-core/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import type { SmritiApp } from '../../services/app';
import { useApp, useQueryScope } from '../../services/context';

/**
 * The pet, gem shop and quests on the server (`/v1/pet`, `/v1/shop`, `/v1/quests`), as the web
 * app's `lib/game.ts` calls them. The server decides every cap and price. Each answer is kept in
 * the profile database (`session_state`, wiped on sign-out and on a profile switch), so the
 * screens show the last state offline. Every write carries an idempotency key.
 */

type S = components['schemas'];
export type PetResponse = S['PetResponse'];
export type ShopResponse = S['ShopResponse'];
export type ShopItem = S['ShopItemOut'];
export type Quest = S['QuestOut'];

export interface Cached<T> {
  data: T;
  /** When the server sent it (ms). */
  at: number;
  /** True when this is the saved copy (offline or the request failed). */
  cached: boolean;
}

const GAME = {
  pet: (app: SmritiApp) => unwrap(app.api.GET('/v1/pet')),
  shop: (app: SmritiApp) => unwrap(app.api.GET('/v1/shop')),
  quests: (app: SmritiApp) => unwrap(app.api.GET('/v1/quests')),
};
type GameName = keyof typeof GAME;
type GameData<N extends GameName> = Awaited<ReturnType<(typeof GAME)[N]>>;

const cacheKey = (name: GameName) => `game.${name}.v1`;

async function readCache<N extends GameName>(app: SmritiApp, name: N, requester: string | null): Promise<Cached<GameData<N>> | null> {
  const row = await app.deps.stores.storage.session_state.get(cacheKey(name)).catch(() => undefined);
  const saved = row?.data as { userId?: string; at?: number; data?: GameData<N> } | undefined;
  if (!saved?.data || saved.userId !== requester) return null;
  return { data: saved.data, at: saved.at ?? 0, cached: true };
}

export async function load<N extends GameName>(app: SmritiApp, name: N): Promise<Cached<GameData<N>>> {
  const requester = app.store.getState().session.userId;
  if (!app.deps.network.isOnline()) {
    const saved = await readCache(app, name, requester);
    if (saved) return saved;
  }
  try {
    const data = (await GAME[name](app)) as GameData<N>;
    const at = app.now();
    // A reply that lands after a sign-out or a switch is not saved for the next account.
    if (app.store.getState().session.userId === requester) {
      const row = { userId: requester, at, data };
      await app.deps.stores.storage.session_state.put({ key: cacheKey(name), data: row as never, updated_at: new Date(at).toISOString() }).catch(() => undefined);
    }
    return { data, at, cached: false };
  } catch (err) {
    // A refused request (4xx) is an answer; only a network failure falls back to the saved copy.
    if (err instanceof ApiError && err.status > 0 && err.status < 500) throw err;
    const saved = await readCache(app, name, requester);
    if (saved) return saved;
    throw err;
  }
}

/** One game route as a query, per account; the saved copy when offline. */
export function useGame<N extends GameName>(name: N) {
  const app = useApp();
  const scope = useQueryScope();
  const hasSession = useAppStore((s) => s.session.userId !== null);
  return useQuery({
    queryKey: ['game', name, scope],
    enabled: hasSession,
    retry: false,
    staleTime: 15_000,
    networkMode: 'always',
    queryFn: () => load(app, name),
  });
}

/** Refreshes the game queries and the synced state (streak freezes, wallet) after a write. */
export function useGameRefresh() {
  const app = useApp();
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['game'] });
    void app.syncNow().catch(() => undefined);
  };
}

const idem = (key: string) => ({ header: { 'Idempotency-Key': key } });

/** ME-04 care: pet, play or a treat (sent as `feed`; the server picks the oldest treat held). */
export async function careForPet(app: SmritiApp, action: PetCareAction): Promise<PetResponse> {
  const r = await app.idempotent(`pet-care:${action}`, (k) => unwrap(app.api.POST('/v1/pet/care', { params: idem(k), body: { action: careActionToWire(action) } })));
  if (r.pet) app.store.getState().patch('pet', r.pet);
  return r;
}

/** ME-18 buy: the server checks price, caps and Pro; the gem balance follows its answer. */
export async function buyItem(app: SmritiApp, itemId: string) {
  const r = await app.idempotent(`shop:${itemId}`, (k) => unwrap(app.api.POST('/v1/shop/purchase', { params: idem(k), body: { item_id: itemId } })));
  app.store.getState().patch('wallet', { gems: r.gems });
  return r;
}

/** ME-20 claim. `gems` in the answer is the reward paid, not the balance: the next state pull has that. */
export function claimQuest(app: SmritiApp, questId: string) {
  return app.idempotent(`quest:${questId}`, (k) =>
    unwrap(app.api.POST('/v1/quests/{quest_id}/claim', { params: { ...idem(k), path: { quest_id: questId } } })),
  );
}

/** What the ME-08 screen shows about the plant right now. */
export interface Revival {
  kind: Exclude<PlantHealth, 'thriving'>;
  /** Study days the plant still needs (the quest length for wilted and resting, R12). */
  days: number;
  /** Quest dots already filled. */
  done: number;
  /** Wilted and resting run the revival quest (droopy and dry only need days in a row). */
  quest: boolean;
}

/**
 * ME-08, as the web app's `revivalLevel` builds it: a revival applies to any but a thriving plant,
 * with the days from the synced plant section, or app-core's plant rules when it did not send them
 * (app-core `revivalQuest` / `revivalDaysLeft` decide — the screen never re-implements the rules).
 */
export function revivalFor(plant: PlantSection | null | undefined, flags: Flags): Revival | null {
  if (!plant || plant.health === 'thriving') return null;
  const rules = rulesConfigFromFlags(flags);
  const state: PlantState = { ...NEW_PLANT, health: plant.health, revivalProgress: plant.revival_progress ?? 0 };
  const quest = revivalQuest(state, rules);
  const days = quest?.days ?? revivalDaysLeft(state, rules);
  return { kind: plant.health, days, done: Math.min(plant.revival_progress ?? 0, days), quest: quest !== null };
}
