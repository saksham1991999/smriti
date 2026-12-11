import { useAppStore } from '@smriti/app-core/react';
import { Banner, Button, Card, Chip, Spinner, Text } from '@smriti/ui-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { megabytesLabel } from '../src/content/downloads';
import { useApp, useT, useUiState } from '../src/services/context';
import { loadExports, requestDataExport, type ExportRow } from '../src/services/exports';
import { BackHeader, Screen, Stack } from '../src/ui/Screen';

/**
 * ME-23, the exports list: PDF books and DPDP data copies with their status. [Open] follows the
 * server's signed link; "a copy of my data" is requested here (SET-11.export) and appears in the
 * list once the server has queued it. A finished book has no re-create endpoint, so rows carry no
 * Make-again button, and there is no book composer on mobile, so no [New book] either.
 */
export default function Exports() {
  const app = useApp();
  const t = useT();
  const locale = useUiState((s) => s.locale);
  const signedIn = useAppStore((s) => s.session.status === 'signed_in');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['me', 'exports'], queryFn: () => loadExports(app), enabled: signedIn });
  const [failed, setFailed] = useState(false);
  const request = useMutation({
    mutationFn: () => requestDataExport(app),
    onSuccess: () => {
      app.track('data_export_requested');
      void qc.invalidateQueries({ queryKey: ['me', 'exports'] });
    },
    onError: () => setFailed(true),
  });
  const open = (row: ExportRow) => {
    if (!row.url) return;
    if (row.kind === 'data_export') app.track('data_export_downloaded');
    void Linking.openURL(row.url).catch(() => setFailed(true));
  };
  const back = () => (router.canGoBack() ? router.back() : router.replace('/me' as Href));
  const rows = q.data ?? [];

  return (
    <Screen testID="ME-23">
      <BackHeader title={t('me_money:ME-23.title')} backLabel={t('ui:common.back')} onBack={back} />
      {q.isPending ? <Spinner label={t('me_money:ME-23.title')} /> : null}
      {q.isError || failed ? (
        <Banner tone="warning" icon="Warning" text={t('me_money:ME-23.failed')} action={{ label: t('tutor_social:AI-02.try_again'), onPress: () => void q.refetch() }} testID="exports-error" />
      ) : null}
      {signedIn && !q.isPending ? (
        <Stack gap={12}>
          {rows.length === 0 ? (
            <Text variant="body" tone="muted" testID="exports-empty">
              {t('me_money:ME-23.empty')}
            </Text>
          ) : (
            rows.map((row) => <ExportCard key={row.id} row={row} locale={locale} onOpen={() => open(row)} />)
          )}
          <Button
            variant="secondary"
            icon="DownloadSimple"
            label={t('me_money:SET-11.export')}
            disabled={request.isPending}
            onPress={() => request.mutate()}
            testID="exports-request-data"
          />
        </Stack>
      ) : null}
    </Screen>
  );
}

/** One export row: kind label, status line, and [Open] on a ready row's signed link. */
function ExportCard({ row, locale, onOpen }: { row: ExportRow; locale: 'en' | 'hi'; onOpen: () => void }) {
  const t = useT();
  const ready = row.status === 'ready';
  return (
    <Card testID={`export-${row.id}`}>
      <Stack gap={8}>
        <Text variant="label" testID={`export-kind-${row.id}`}>
          {row.kind === 'data_export' ? t('me_money:SET-11.export') : t('me_money:ME-23.title')}
        </Text>
        {row.status === 'queued' || row.status === 'rendering' ? (
          <Text variant="caption" tone="muted" testID={`export-status-${row.id}`}>
            {t('me_money:ME-23.making')}
          </Text>
        ) : null}
        {ready ? (
          <>
            <View style={styles.row}>
              {row.pages !== null && row.bytes !== null ? (
                <Chip icon="CheckCircle" tone="success" label={t('me_money:ME-23.ready.1')} testID={`export-chip-${row.id}`} />
              ) : null}
              {row.pages !== null && row.bytes !== null ? (
                <Text variant="caption" tone="muted" numeric>
                  {t('me_money:ME-23.ready', { pages: row.pages, size: `${megabytesLabel(row.bytes)} MB` })}
                </Text>
              ) : null}
            </View>
            {row.expires_at ? (
              <Text variant="caption" tone="muted" numeric>
                {t('me_money:ME-23.expires', { date: day(row.expires_at, locale) })}
              </Text>
            ) : null}
            {row.url ? <Button size="sm" label={t('me_money:ME-23.open')} onPress={onOpen} testID={`export-open-${row.id}`} /> : null}
          </>
        ) : null}
        {row.status === 'expired' ? (
          <Text variant="caption" tone="muted" testID={`export-status-${row.id}`}>
            {t('me_money:ME-23.expired')}
          </Text>
        ) : null}
        {row.status === 'failed' ? (
          <Text variant="caption" tone="error" testID={`export-status-${row.id}`}>
            {t('me_money:ME-23.failed')}
          </Text>
        ) : null}
      </Stack>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
});

/** A local date for the "link works until" line, in the app's language. */
function day(iso: string, locale: 'en' | 'hi'): string {
  try {
    return new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}
