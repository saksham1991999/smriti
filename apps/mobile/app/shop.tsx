import { rulesConfigFromFlags, shopBlock, shopHeld, shopShelf, type PurchaseBlockReason } from '@smriti/app-core';
import { useAppStore } from '@smriti/app-core/react';
import type { IconName } from '@smriti/tokens/ui';
import { Button, Card, Icon, Sheet, Text, Toast, TopBar, useTheme } from '@smriti/ui-native';
import { router, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useOnline } from '../src/features/guardian/ui';
import { useExperience } from '../src/features/little/experience';
import { buyItem, useGame, useGameRefresh, type ShopItem } from '../src/features/pet/game';
import { backToMe, GameLoading, SavedCopyBanner } from '../src/features/pet/ui';
import { useApp, useT } from '../src/services/context';
import { useHaptics } from '../src/ui/hooks';
import { Screen } from '../src/ui/Screen';

const ITEM_ICON: Record<string, IconName> = { freeze: 'Snowflake', treat: 'Gift' };

/**
 * ME-17 shop with the ME-18 buy sheet, on `GET /v1/shop`. Only the kinds that have names and art
 * in the app are listed (treats, freezes). Offline the saved list shows and buying is off
 * ("Connect to buy"). Gems are never sold for money (R36).
 */
export default function Shop() {
  const app = useApp();
  const t = useT();
  const theme = useTheme();
  const online = useOnline();
  const exp = useExperience();
  const haptics = useHaptics();
  const q = useGame('shop');
  const petQ = useGame('pet');
  const pet = useAppStore((s) => s.pet);
  const streak = useAppStore((s) => s.streak);
  const pro = useAppStore(() => app.isPro());
  const refresh = useGameRefresh();
  const [pick, setPick] = useState<ShopItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null);
  const viewed = useRef(false);

  useEffect(() => {
    if (viewed.current || !q.data) return;
    viewed.current = true;
    app.track('shop_viewed', { gems: q.data.data.gems });
  }, [app, q.data]);

  if (!q.data) return <GameLoading testID="ME-17" title={t('me_money:ME-17.title')} failed={q.isError} onRetry={() => void q.refetch()} />;
  const gems = q.data.data.gems;
  const cfg = rulesConfigFromFlags(app.flags);
  const facts = {
    gems,
    isPro: pro,
    online: online && !q.data.cached,
    freezesEquipped: streak?.freezes_equipped ?? 0,
    freezesAvailable: streak?.freezes_available ?? 0,
    treatsHeld: petQ.data?.data.treats_held ?? 0,
  };
  const items = shopShelf(q.data.data.items, { under10: exp.gentle });
  const name = (it: ShopItem) => (it.kind === 'freeze' ? t('me_money:ME-17.freeze') : t('me_money:ME-17.treats', { pet: pet?.name ?? '' }));
  const why = (it: ShopItem, r: PurchaseBlockReason | null): string | null => {
    switch (r) {
      case null:
        return null;
      case 'offline':
        return t('me_money:ME-17.offline');
      case 'pro_only':
        return t('me_money:ME-17.pro_only');
      case 'cap':
        return it.kind === 'freeze' ? t('me_money:ME-17.slots_full') : t('me_money:ME-18.cap_reached');
      case 'balance':
        return t('me_money:ME-18.not_enough', { n: it.price_gems - gems });
      default:
        return t('me_money:ME-17.owned');
    }
  };
  const blockOf = (it: ShopItem) => shopBlock(it, facts, cfg);

  const open = (it: ShopItem) => {
    const r = blockOf(it);
    if (r === 'balance' || r === 'cap' || r === 'pro_only' || r === 'offline') app.track('shop_purchase_blocked', { item_id: it.id, reason: r });
    setPick(it);
  };

  const buy = async (it: ShopItem) => {
    setBusy(true);
    try {
      await buyItem(app, it.id);
      haptics.success();
      app.track('shop_item_purchased', {
        item_id: it.id,
        kind: it.kind,
        price_gems: it.price_gems,
      });
      setPick(null);
      setToast({ text: t('me_money:ME-18.bought_toast'), error: false });
      refresh();
    } catch {
      setToast({ text: t('me_money:ME-18.error'), error: true });
    } finally {
      setBusy(false);
    }
  };

  const picked = pick ? { item: pick, block: blockOf(pick) } : null;

  return (
    <Screen
      testID="ME-17"
      overlay={
        <Toast
          open={toast !== null}
          message={toast?.text ?? ''}
          tone={toast?.error ? 'error' : 'default'}
          icon={toast?.error ? 'WarningCircle' : 'CheckCircle'}
          onDismiss={() => setToast(null)}
          testID="shop-toast"
        />
      }
    >
      <TopBar title={t('me_money:ME-17.title')} onBack={backToMe} />
      <SavedCopyBanner cached={q.data} />
      <View style={styles.balance} accessible accessibilityLabel={t('me_money:ME-17.balance', { n: gems })} testID="shop-balance">
        <Icon name="Diamond" size={24} weight="fill" tint={theme.colors.gem} />
        <Text variant="title" numeric>
          {t('me_money:ME-17.balance', { n: gems })}
        </Text>
      </View>
      <View style={styles.earn}>
        <Icon name="Info" size={20} color="inkMuted" />
        <Text variant="body" tone="muted" style={styles.grow}>
          {t('me_money:ME-17.how_to_earn')}
        </Text>
      </View>

      {items.length === 0 ? (
        <Text variant="body" tone="muted" align="center" testID="shop-empty">
          {t('me_money:WEB-09.shop_more_soon')}
        </Text>
      ) : (
        <View style={styles.list} accessibilityRole="list" testID="shop-items">
          {items.map((it) => {
            const line = why(it, blockOf(it));
            const held =
              it.kind === 'freeze'
                ? t('me_money:ME-17.freeze_have', {
                    n: facts.freezesEquipped,
                    slots: cfg.freezeSlotsMax,
                  })
                : null;
            return (
              <Card
                key={it.id}
                onPress={() => open(it)}
                accessibilityLabel={[name(it), t('me_money:ME-17.balance', { n: it.price_gems }), held, line].filter(Boolean).join(', ')}
                testID={`shop-item-${it.id}`}
              >
                <View style={styles.row}>
                  <Icon name={ITEM_ICON[it.kind] ?? 'Gift'} size={32} tint={it.kind === 'freeze' ? theme.colors.gem : theme.colors.primary} />
                  <View style={styles.grow}>
                    <Text variant="label">{name(it)}</Text>
                    {held ? (
                      <Text variant="caption" tone="muted">
                        {held}
                      </Text>
                    ) : null}
                    {line ? (
                      <Text variant="caption" tone="muted">
                        {line}
                      </Text>
                    ) : null}
                  </View>
                  <Text variant="label" numeric>
                    {t('me_money:ME-17.balance', { n: it.price_gems })}
                  </Text>
                </View>
              </Card>
            );
          })}
        </View>
      )}
      <Text variant="caption" tone="muted">
        {t('me_money:ME-17.no_money_line')}
      </Text>

      <Sheet open={picked !== null} onOpenChange={(o) => (o ? undefined : setPick(null))} title={picked ? name(picked.item) : ''} height="40" testID="ME-18">
        {picked ? (
          <View style={styles.sheet}>
            {picked.block !== 'balance' ? (
              <Text variant="body" numeric accessibilityLabel={`${t('me_money:ME-17.balance', { n: gems })}, ${t('me_money:ME-17.balance', { n: gems - picked.item.price_gems })}`}>
                {t('me_money:ME-18.balance', { balance: gems, after: gems - picked.item.price_gems })}
              </Text>
            ) : null}
            {picked.item.kind === 'freeze' && !picked.block ? (
              <Text variant="caption" tone="muted">
                {t('me_money:ME-18.freeze_hold', {
                  n: shopHeld(picked.item, facts) + 1,
                  cap: cfg.freezeSlotsMax,
                })}
              </Text>
            ) : null}
            {picked.block ? (
              <Text variant="body" tone="muted" testID="shop-blocked">
                {why(picked.item, picked.block)}
              </Text>
            ) : null}
            {picked.block === 'balance' ? (
              <Button variant="secondary" label={t('me_money:ME-20.title')} icon="Target" onPress={() => {
                  setPick(null);
                  router.push('/quests' as Href);
                }} fullWidth testID="shop-see-quests" />
            ) : (
              <Button
                label={t('me_money:ME-18.buy', { n: picked.item.price_gems })}
                disabled={picked.block !== null || busy}
                loading={busy}
                onPress={() => void buy(picked.item)}
                fullWidth
                testID="shop-buy"
              />
            )}
          </View>
        ) : null}
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  balance: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  earn: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  grow: { flex: 1, gap: 2 },
  list: { gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sheet: { gap: 12 },
});
