import { Button, Card, IconButton, PetAvatar, Text } from '@smriti/ui-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, usePathname, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { onForeground } from '../../platform/network';
import { useApp, useT, useUiState } from '../../services/context';
import { acceptDuel, declineDuel, loadDuels, personName, species, type DuelListItem } from './services';
import { useGate } from './ui';

/** Screens where a mock, a drill, a duel or a voice session is running (the web banner's list): it finishes first. */
const QUIET = ['/mock', '/drill', '/duel', '/voice', '/live'];
/** The web banner's cadence: no realtime channel reaches a background tab either. */
const POLL_MS = 10_000;

/** True while the app is foreground; the poll and the banner pause in the background. */
function useForeground(): boolean {
  const [active, setActive] = useState(() => AppState.currentState !== 'background');
  useEffect(() => {
    setActive(AppState.currentState !== 'background');
    return onForeground(() => setActive(true));
  }, []);
  return active;
}

/**
 * SOC-20 in-app banner: a friend's live duel invite while `feature.friends` is on, over any screen
 * but the quiet ones above (an invite that arrives there waits until the learner leaves). [Play
 * now] accepts and opens the room, [Not now] declines, the X hides it (the inbox still lists it).
 * Polls `GET /v1/duels` every 10 s while the app is foreground; the social gate runs first, so a
 * minor without the guardian's `social` consent makes no call. Rendered once in the root layout.
 */
export function DuelInviteHost() {
  const app = useApp();
  const path = usePathname();
  const foreground = useForeground();
  // `flags` is replaced when /v1/config lands; watching config re-renders this once it does.
  useUiState((s) => s.config);
  const friends = app.flags.get('feature.friends') === true;
  const gate = useGate();
  const ok = friends && foreground && !QUIET.some((q) => path.startsWith(q)) && gate.data?.state === 'ok' && (gate.data.features ?? []).includes('friend_duel');
  const duels = useQuery({ queryKey: ['social', 'duels', 'incoming'], queryFn: () => loadDuels(app), enabled: ok, refetchInterval: ok ? POLL_MS : false });
  if (!ok) return null;
  return <DuelInviteBanner invites={duels.data ?? []} />;
}

function DuelInviteBanner({ invites }: { invites: DuelListItem[] }) {
  const app = useApp();
  const t = useT();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  // [Later] and answered invites stay hidden for this session, as on the web.
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => app.now());
  useEffect(() => {
    const id = setInterval(() => setNow(app.now()), 5_000);
    return () => clearInterval(id);
  }, [app]);
  const liveMs = Number(app.flags.get('duel.invite_live_seconds') ?? 60) * 1000;
  const invite = invites.find((d) => d.status === 'pending' && d.mode === 'live' && d.my_turn && !hidden.has(d.id) && now - Date.parse(d.created_at) < liveMs);
  if (!invite) return null;
  const name = invite.opponent ? personName(invite.opponent, t) : '';
  const hide = (id: string) => setHidden((s) => new Set(s).add(id));
  const answer = async (play: boolean) => {
    setBusy(true);
    app.track('duel_invite_response', { response: play ? 'play' : 'decline', mode: 'live' });
    try {
      if (play) {
        await acceptDuel(app, invite.id);
        router.push(`/social/duel/${invite.id}` as Href);
      } else {
        await declineDuel(app, invite.id);
      }
    } catch {
      // Offline or gone: hide this one; the inbox still lists it.
    } finally {
      hide(invite.id);
      void qc.invalidateQueries({ queryKey: ['social'] });
      setBusy(false);
    }
  };
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + 8 }]}>
      <Card testID="SOC-20" style={styles.card}>
        <View style={styles.head}>
          {invite.opponent ? <PetAvatar species={species(invite.opponent)} size={40} /> : null}
          <Text variant="heading" style={styles.grow} testID="soc20-title">
            {t('tutor_social:SOC-20.title', { name })}
          </Text>
          <IconButton
            icon="X"
            label={t('tutor_social:SOC-20.later')}
            onPress={() => {
              app.track('duel_invite_response', { response: 'later', mode: 'live' });
              hide(invite.id);
            }}
            testID="soc20-later"
          />
        </View>
        <View style={styles.row}>
          <Button size="sm" icon="Lightning" label={t('tutor_social:SOC-20.play_now')} disabled={busy} onPress={() => void answer(true)} testID="soc20-play" />
          <Button size="sm" variant="ghost" label={t('tutor_social:SOC-20.not_now')} disabled={busy} onPress={() => void answer(false)} testID="soc20-decline" />
        </View>
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  card: { alignSelf: 'stretch', maxWidth: 420 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  row: { flexDirection: 'row', gap: 8 },
  grow: { flex: 1, minWidth: 0 },
});
