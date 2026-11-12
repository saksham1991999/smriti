import { Banner, Spinner } from '@smriti/ui-native';
import { useQuery } from '@tanstack/react-query';
import { Redirect, router, useLocalSearchParams, type Href } from 'expo-router';

import { unwrap } from '../../src/services/api';
import { useApp, useT } from '../../src/services/context';
import { SocialGate } from '../../src/features/social/ui';
import { BackHeader, Screen } from '../../src/ui/Screen';

/**
 * A duel link: the `duel_challenge` and `duel_result` pushes and the brand-domain link carry
 * `/duel/{code}` (apps/api notify.py), the duel room takes the duel's id. The code is resolved
 * through `GET /v1/duels/code/{code}`, then the room replaces this screen.
 */
export default function DuelLink() {
  return (
    <SocialGate>
      <Resolve />
    </SocialGate>
  );
}

function Resolve() {
  const app = useApp();
  const t = useT();
  const { code = '' } = useLocalSearchParams<{ code: string }>();
  const duel = useQuery({ queryKey: ['social', 'duel-code', code], queryFn: () => unwrap(app.api.GET('/v1/duels/code/{code}', { params: { path: { code } } })), retry: false });
  if (duel.data) return <Redirect href={`/social/duel/${duel.data.id}` as Href} />;
  return (
    <Screen testID="duel-link">
      <BackHeader title={t('tutor_social:SOC-15.title')} backLabel={t('ui:common.back')} onBack={() => (router.canGoBack() ? router.back() : router.replace('/friends' as Href))} />
      {duel.isError ? (
        <Banner
          tone={app.deps.network.isOnline() ? 'warning' : 'offline'}
          icon={app.deps.network.isOnline() ? 'Warning' : 'WifiSlash'}
          text={app.deps.network.isOnline() ? t('learn:LES-11.error') : t('tutor_social:SOC-15.offline')}
          action={{ label: t('tutor_social:AI-02.try_again'), onPress: () => void duel.refetch() }}
          testID="duel-link-error"
        />
      ) : (
        <Spinner label={t('tutor_social:SOC-15.title')} />
      )}
    </Screen>
  );
}
