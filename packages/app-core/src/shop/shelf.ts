import type { RulesConfig } from '../rules/config';
import { checkPurchase, SHOP_ITEM_KINDS, type PurchaseBlockReason, type ShopItemKind } from '../rules/gems';

/**
 * ME-17 shop on `GET /v1/shop` (me-money §3.6). The server checks price, caps and Pro on
 * `POST /v1/shop/purchase`; `shopBlock` only predicts the answer for the buy sheet.
 */

/** A `GET /v1/shop` item (api-client `ShopItemOut`). */
export interface ShopItemWire {
  id: string;
  kind: string;
  price_gems: number;
  pro_only: boolean;
  owned: number;
}

/** Kinds the apps can name and show today. Outfits, pots and rooms wait for their art. */
const SHOWN_KINDS: readonly string[] = ['treat', 'freeze'];

/** The items ME-17 lists: named kinds only, and no freeze for under-10s (ME-17 states). */
export function shopShelf<T extends ShopItemWire>(items: readonly T[], opts: { under10: boolean }): T[] {
  return items.filter((it) => SHOWN_KINDS.includes(it.kind) && !(opts.under10 && it.kind === 'freeze'));
}

export interface ShopFacts {
  gems: number;
  isPro: boolean;
  online: boolean;
  freezesEquipped: number;
  freezesAvailable: number;
  /** `treats_held` from `GET /v1/pet`. */
  treatsHeld: number;
}

/** How many of an item the learner holds (freezes equipped and spare, treats in the basket). */
export function shopHeld(item: ShopItemWire, facts: ShopFacts): number {
  if (item.kind === 'freeze') return facts.freezesEquipped + facts.freezesAvailable;
  if (item.kind === 'treat') return facts.treatsHeld;
  return item.owned;
}

/** Why the item can't be bought now, or null. `checkPurchase` on the wire item. */
export function shopBlock(item: ShopItemWire, facts: ShopFacts, cfg: Pick<RulesConfig, 'freezeSlotsMax' | 'treatsMaxHeld'>): PurchaseBlockReason | null {
  if (!(SHOP_ITEM_KINDS as readonly string[]).includes(item.kind)) return 'inactive';
  const r = checkPurchase(
    {
      id: item.id,
      kind: item.kind as ShopItemKind,
      price_gems: item.price_gems,
      pro_only: item.pro_only,
      active: true,
    },
    {
      gems: facts.gems,
      isPro: facts.isPro,
      online: facts.online,
      freezesEquipped: facts.freezesEquipped,
      treatsHeld: facts.treatsHeld,
      owned: item.owned,
    },
    cfg,
  );
  return r.ok ? null : r.reason;
}
