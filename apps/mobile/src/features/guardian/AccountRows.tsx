import { useAppStore } from '@smriti/app-core/react';
import { Banner, SettingsGroup, SettingsRow } from '@smriti/ui-native';
import { useQuery } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';

import { useApp, useT } from '../../services/context';
import { dateText, loadAccountStatus, loadTeenLinkRequests, pk } from './services';
import { useMyConsent } from './ui';

/**
 * Settings rows for a signed-in account: the AUTH-27 entry for teens (a parent's link request or
 * code), the AUTH-17 "set to be deleted" banner, and [Delete account] (AUTH-13). Managed children
 * never see delete (their parent does it).
 */
export function AccountRows() {
  const app = useApp();
  const t = useT();
  const signedIn = useAppStore((s) => s.session.status === 'signed_in');
  const band = useAppStore((s) => s.profile?.age_band ?? null);
  const consent = useMyConsent();
  const me = useQuery({ queryKey: ['account', 'status'], enabled: signedIn, retry: false, queryFn: () => loadAccountStatus(app) });
  const asks = consent.data?.pending_link_requests ?? 0;
  const teen = band === '13_17';
  const links = useQuery({ queryKey: ['guardian', 'link-requests', 'teen'], enabled: teen && asks > 0, retry: false, queryFn: () => loadTeenLinkRequests(app) });
  if (!signedIn) return null;
  const parent = links.data?.[0]?.parent_first_name;
  const scheduled = me.data?.scheduledFor ?? null;
  // Delete shows only once the server has said this is not a managed child (not while loading,
  // offline or failed): a managed child's parent deletes it (auth flow §6.8).
  const canDelete = me.data?.accountKind != null && me.data.accountKind !== 'managed';
  return (
    <>
      {scheduled ? <Banner tone="warning" icon="Warning" text={t('auth:AUTH-17.title', { date: dateText(scheduled, app.ui.getState().locale) })} action={{ label: t('auth:AUTH-17.keep'), onPress: () => router.push('/keep-account' as Href) }} testID="set-deletion-scheduled" /> : null}
      {teen ? (
        <SettingsGroup>
          <SettingsRow title={parent ? t('auth:AUTH-27.settings_row', { parent_first_name: parent }) : t(pk('auth:AUTH-27.code_heading'))} icon="ShieldCheck" onPress={() => router.push('/consent/link-request' as Href)} testID="set-link-guardian" />
        </SettingsGroup>
      ) : null}
      {canDelete && !scheduled ? (
        <SettingsGroup>
          <SettingsRow title={t('me_money:SET-02.delete')} icon="Trash" trailing="caret" destructive onPress={() => router.push('/delete-account' as Href)} testID="set-delete-account" />
        </SettingsGroup>
      ) : null}
    </>
  );
}
