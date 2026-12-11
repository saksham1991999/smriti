import { Redirect, type Href, useLocalSearchParams } from 'expo-router';

import { SocialGate } from '../../src/features/social/ui';

/**
 * A squad invite link, `/squad/{code}`, as the squad's share sheet sends it. It opens the join step
 * with the code filled in (SOC-13). Nothing joins until the learner taps Join.
 */
export default function SquadLink() {
  const { code = '' } = useLocalSearchParams<{ code: string }>();
  return (
    <SocialGate>
      <Redirect href={{ pathname: '/social/squads', params: { tab: 'join', code } } as unknown as Href} />
    </SocialGate>
  );
}
