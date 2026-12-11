import { needsParentGate, petRoomState, PET_ROOM_MOOD } from '@smriti/app-core';
import { useAppStore, useStoreSelector } from '@smriti/app-core/react';
import type { MessageKey } from '@smriti/i18n';
import { Button, Card, Icon, IconButton, PetView, Sheet, Spinner, Text, useTheme } from '@smriti/ui-native';
import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { GuardianSignIn } from '../src/features/guardian/ui';
import { useExperience } from '../src/features/little/experience';
import { deviceLimits } from '../src/features/parent/limits';
import { loadDashboard } from '../src/features/parent/services';
import { parentSession } from '../src/features/parent/session';
import { switchProfile, type SwitchResult, type SwitchTarget } from '../src/features/profile/switch';
import { useApp, useQueryScope, useT } from '../src/services/context';
import { Screen } from '../src/ui/Screen';
import { useOnline } from '../src/ui/hooks';

interface Tile {
  key: string;
  firstName: string;
  pet: {
    species: 'cat' | 'dog';
    name: string;
    mood: (typeof PET_ROOM_MOOD)[keyof typeof PET_ROOM_MOOD];
    under10: boolean;
  } | null;
  adult: boolean;
  current: boolean;
  target: SwitchTarget | null;
}

const first = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0] ?? '';
const species = (s: string | null | undefined): 'cat' | 'dog' => (s === 'dog' ? 'dog' : 'cat');

/**
 * AUTH-25, who's learning: the profiles on this phone (this one, the parent who signed in here
 * and the parent's managed children). A child tile switches at once unless a grown-up must check
 * first; an adult tile always asks for the grown-up's own sign-in. Switching needs the internet.
 */
export default function ProfilePicker() {
  const app = useApp();
  const t = useT();
  const theme = useTheme();
  const online = useOnline();
  const scope = useQueryScope();
  const exp = useExperience();
  const { width } = useWindowDimensions();
  const ps = parentSession(app);
  const linked = useStoreSelector(ps.store, (s) => s.linked);
  const parentName = useStoreSelector(ps.store, (s) => s.name);
  const askBefore = useStoreSelector(deviceLimits(app).store, (s) => s.limits?.ask_before_switching === true);
  const me = useAppStore((s) => s.session.userId);
  const myName = first(useAppStore((s) => s.profile?.display_name));
  const myPet = useAppStore((s) => s.pet);
  const signedIn = useAppStore((s) => s.session.status === 'signed_in');
  const myAdult = useAppStore((s) => s.profile?.age_band === '18p');
  const own = ps.mode() === 'own';
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<string | null>(null);
  // The tile waiting for the grown-up's sign-in, and whether they signed in on this screen.
  const [pending, setPending] = useState<SwitchTarget | null>(null);
  const [checked, setChecked] = useState(false);
  // AUTH-26 [Switch to {child}] opens this screen with that child's tile already chosen.
  const params = useLocalSearchParams<{ to?: string }>();
  const autoOpened = useRef(false);

  useEffect(() => {
    void ps.reload();
  }, [ps]);

  // The parent's managed children, through the parent's own session (their account on their phone).
  const kids = useQuery({
    queryKey: ['profiles', 'children', scope, linked],
    enabled: online && (own ? signedIn : linked),
    retry: false,
    queryFn: () => loadDashboard(app),
  });

  const tiles: Tile[] = [
    {
      key: me ?? 'me',
      firstName: myName || (signedIn ? t('me_money:ME-01.title') : t('me_money:ME-01.guest_name')),
      pet: myPet
        ? {
            species: myPet.species,
            name: myPet.name,
            mood: PET_ROOM_MOOD[petRoomState(myPet.state)],
            under10: exp.gentle,
          }
        : null,
      adult: myAdult,
      current: true,
      target: null,
    },
    ...(!own && linked
      ? [
          {
            key: 'parent',
            firstName: parentName ?? t('auth:AUTH-25.grown_up_chip'),
            pet: null,
            adult: true,
            current: false,
            target: { kind: 'parent' } as const,
          },
        ]
      : []),
    ...(kids.data?.learners ?? [])
      .filter((c) => c.kind === 'managed' && c.user_id !== me)
      .map((c) => ({
        key: c.user_id,
        firstName: first(c.first_name),
        pet: c.pet
          ? {
              species: species(c.pet.species),
              name: c.pet.name,
              mood: PET_ROOM_MOOD[petRoomState(c.pet.state)],
              under10: c.age_band === 'u10',
            }
          : null,
        adult: false,
        current: false,
        target: { kind: 'child', id: c.user_id } as const,
      })),
  ];

  const say = (r: SwitchResult) => {
    if (r === 'offline') setLine(t('learn:LES-04.language_offline'));
    else if (r === 'unsynced') setLine(t('auth:AUTH-25.unsynced' as MessageKey));
    else if (r === 'error') setLine(t('auth:AUTH-27.failed'));
  };

  const run = async (target: SwitchTarget): Promise<SwitchResult> => {
    setBusy(true);
    setLine(null);
    const r = await switchProfile(app, target, tiles.length);
    setBusy(false);
    if (r === 'ok') {
      if (router.canDismiss()) router.dismissAll();
      router.replace('/' as Href);
    } else if (r === 'reauth') {
      setChecked(false);
      setPending(target);
    } else say(r);
    return r;
  };

  const open = (tile: Tile) => {
    if (busy) return;
    if (tile.current || !tile.target) return router.replace('/' as Href);
    if (!online) return say('offline');
    const gated = tile.target.kind === 'parent' || (!checked && needsParentGate('switch_profile', exp, { askBeforeSwitching: askBefore }));
    if (gated) return setPending(tile.target);
    void run(tile.target);
  };

  // The grown-up's sign-in: their own profile, or a fresh sign-in before a child's session is made.
  const signIn = async (dev?: { email: string; name: string }) => {
    const target = pending;
    if (!target) return 'cancelled' as const;
    if (target.kind === 'parent') {
      const r = await run({ kind: 'parent', ...(dev ? { dev } : {}) });
      if (r === 'ok' || r === 'cancelled') setPending(null);
      return r === 'ok' ? ('ok' as const) : r === 'offline' ? ('offline' as const) : ('cancelled' as const);
    }
    const r = await ps.signIn(dev);
    if (r !== 'ok') return r;
    setChecked(true);
    setPending(null);
    void run(target);
    return 'ok' as const;
  };

  useEffect(() => {
    const tile = tiles.find((x) => x.key === params.to && x.target);
    if (autoOpened.current || !tile) return;
    autoOpened.current = true;
    open(tile);
  });

  const cols = width >= 600 ? 3 : 2;
  const tileWidth = Math.floor((Math.min(width, 720) - 32 - 12 * (cols - 1)) / cols);
  const ask = askBefore || exp.littleLearner;
  // Every name gets the same two-line block (sized for Hindi), and tiles in a row share a height
  // with their content at the bottom, so the names sit on one line across the row with or without art.
  const nameBlock = { minHeight: theme.type.devanagari.heading.lineHeight * 2 };

  return (
    <Screen testID="AUTH-25" contentStyle={styles.content}>
      <View style={styles.top}>
        <IconButton icon="X" label={t('ui:common.close')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/' as Href))} testID="auth25-close" />
      </View>
      <Text variant="display" heading align="center">
        {t('auth:AUTH-25.title')}
      </Text>
      <Text variant="body" tone="muted" align="center">
        {ask ? t('auth:AUTH-25.pet_line_ask_before_switching') : t('auth:AUTH-25.pet_line_under_the_title')}
      </Text>

      <View style={styles.grid} accessibilityRole="list">
        {tiles.map((tile) => {
          const label = tile.pet
            ? t('auth:AUTH-25.profile_a11y', {
                first_name: tile.firstName,
                pet_name: tile.pet.name,
              })
            : tile.firstName;
          const meta = tile.current ? t('auth:AUTH-25.current' as MessageKey) : tile.adult ? t('auth:AUTH-25.grown_up_chip') : null;
          return (
            <Card
              key={tile.key}
              onPress={() => open(tile)}
              accessibilityLabel={[label, meta].filter(Boolean).join('. ')}
              testID={`auth25-tile-${tile.current ? 'current' : tile.key}`}
              // Every tile has the 2 px border (clear unless current), so the ring never shifts a name.
              style={[styles.tile, { width: tileWidth, borderRadius: theme.radius.cardLarge, borderColor: tile.current ? theme.colors.primary : 'transparent' }]}
            >
              <View style={styles.tileBody}>
                {tile.pet ? <PetView species={tile.pet.species} mood={tile.pet.mood} under10={tile.pet.under10} size={96} decorative /> : null}
                <View style={nameBlock}>
                  <Text variant="heading" align="center" numberOfLines={2}>
                    {tile.firstName}
                  </Text>
                </View>
                <View style={styles.meta}>
                  {meta ? (
                    <>
                      <Icon name={tile.current ? 'CheckCircle' : 'LockSimple'} size={16} color={tile.current ? 'primary' : 'inkMuted'} />
                      <Text variant="caption" tone="muted">
                        {meta}
                      </Text>
                    </>
                  ) : null}
                </View>
              </View>
            </Card>
          );
        })}
      </View>
      <Button variant="ghost" icon="ShieldCheck" label={t('auth:AUTH-25.grown_ups_card')} onPress={() => router.push('/grown-ups' as Href)} fullWidth testID="auth25-grown-ups" />

      <View accessibilityLiveRegion="polite" style={styles.status}>
        {busy ? (
          <>
            <Spinner />
            <Text variant="caption" tone="muted" align="center">
              {t('auth:AUTH-04.signing_in')}
            </Text>
          </>
        ) : null}
        {line && !busy ? (
          <Text variant="body" tone="error" align="center" testID="auth25-line">
            {line}
          </Text>
        ) : null}
      </View>

      <Sheet open={pending !== null} onOpenChange={(o) => (o ? undefined : setPending(null))} title={t('me_money:SET-13.title')} height="60" testID="auth25-gate">
        <View style={styles.sheet}>
          <Text variant="body" tone="muted">
            {t('auth:AUTH-25.sign_in_line' as MessageKey)}
          </Text>
          <GuardianSignIn signIn={signIn} disabled={busy} error={line} />
        </View>
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: 16, maxWidth: 720, width: '100%', alignSelf: 'center' },
  top: { flexDirection: 'row', justifyContent: 'flex-end' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12 },
  tile: { minHeight: 176, justifyContent: 'flex-end', borderWidth: 2 },
  tileBody: { alignItems: 'center', gap: 8 },
  meta: {
    minHeight: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  status: { alignItems: 'center', gap: 8, minHeight: 24 },
  sheet: { gap: 16 },
});
