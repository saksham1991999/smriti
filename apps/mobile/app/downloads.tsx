import { Banner, Button, Card, Chip, Dialog, Spinner, Switch, Text } from '@smriti/ui-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { LABS } from '../src/content/labs';
import { useApp, useT, useUiState } from '../src/services/context';
import { downloadSummary, mb } from '../src/services/downloadSummary';
import { simCache } from '../src/services/labs';
import { BackHeader, Screen, Stack } from '../src/ui/Screen';

/**
 * ME-21, manage downloads: what the pinned LRN-15 downloads and the cached labs take, the
 * Wi-Fi-only and download-language preferences, and the clears. Everything comes from the
 * download manager and the sim cache; what a build has no data for (a storage-limit picker, mock
 * papers) is not shown.
 */
export default function Downloads() {
  const app = useApp();
  const t = useT();
  const qc = useQueryClient();
  const locale = useUiState((s) => s.locale);
  const wifi = useUiState((s) => s.downloadWifiOnly);
  const both = useUiState((s) => s.downloadBothLanguages);
  const q = useQuery({ queryKey: ['me', 'downloads', locale, both], queryFn: () => downloadSummary(app) });
  const summary = q.data ?? null;
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearError, setClearError] = useState(false);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/me' as Href));
  const refresh = () => void qc.invalidateQueries({ queryKey: ['me', 'downloads'] });

  const removeChapter = async (chapterId: string) => {
    const downloads = app.deps.downloads;
    if (!downloads) return;
    const locales: readonly ('en' | 'hi')[] = both ? ['en', 'hi'] : [locale];
    const chapters = app.deps.content.subjects(locale, app.examProfileId()).flatMap((s) => s.chapters).filter((c) => c.id === chapterId);
    await downloads.remove(await downloads.plan({ id: chapterId, kind: 'chapter', chapters }, locales, app.examProfileId()));
    refresh();
  };
  const removeLab = (labId: string) => {
    const lab = LABS.find((l) => l.id === labId);
    if (lab) simCache(app).remove(lab);
    refresh();
  };
  const clearCache = async () => {
    setConfirmClear(false);
    const downloads = app.deps.downloads;
    if (!downloads) return;
    try {
      await downloads.manager.clearCache();
      refresh();
    } catch {
      setClearError(true);
    }
  };

  return (
    <Screen testID="ME-21">
      <BackHeader title={t('me_money:ME-21.title')} backLabel={t('ui:common.back')} onBack={back} />
      {q.isPending ? <Spinner label={t('me_money:ME-21.title')} /> : null}
      {q.isError || clearError ? (
        <Banner tone="warning" icon="Warning" text={t('learn:LRN-15.failed')} action={{ label: t('tutor_social:AI-02.try_again'), onPress: () => void q.refetch() }} testID="downloads-error" />
      ) : null}
      {summary ? (
        <Stack gap={16}>
          <Text variant="caption" tone="muted" numeric testID="downloads-storage">
            {t('me_money:ME-21.storage', { used: mb(summary.used), limit: mb(summary.limit), brand: app.appName() })}
          </Text>
          <Stack gap={8}>
            <Switch label={t('me_money:ME-21.wi_fi_only')} checked={wifi} onCheckedChange={(v) => void app.savePrefs({ downloadWifiOnly: v })} testID="downloads-wifi-only" />
            <Switch label={t('me_money:ME-21.language')} checked={both} onCheckedChange={(v) => void app.savePrefs({ downloadBothLanguages: v })} testID="downloads-both-languages" />
            <Text variant="caption" tone="muted" testID="downloads-language-line">
              {both ? t('me_money:ME-21.both') : app.languageName(locale)}
            </Text>
          </Stack>
          {summary.chapters.length + summary.labs.length > 0 ? (
            <Stack gap={8}>
              <Text variant="heading" testID="downloads-list-title">
                {t('me_money:ME-21.downloaded')}
              </Text>
              {summary.chapters.map((c) => (
                <Card key={c.chapterId} testID={`downloads-chapter-${c.chapterId}`}>
                  <Stack row gap={12}>
                    <View style={styles.grow}>
                      <Text variant="label">{c.chapter}</Text>
                      <Text variant="caption" tone="muted" numeric>
                        {c.subject} · {mb(c.bytes)}
                      </Text>
                    </View>
                    {c.complete ? <Chip icon="CloudCheck" tone="success" label={t('learn:LRN-15.downloaded_chip')} testID={`downloads-chip-${c.chapterId}`} /> : null}
                    <Button variant="secondary" label={t('learn:LRN-15.remove')} onPress={() => void removeChapter(c.chapterId)} testID={`downloads-remove-${c.chapterId}`} />
                  </Stack>
                </Card>
              ))}
              {summary.labs.map(({ lab, bytes }) => (
                <Card key={lab.id} testID={`downloads-lab-${lab.id}`}>
                  <Stack row gap={12}>
                    <View style={styles.grow}>
                      <Text variant="label">{lab.title[locale]}</Text>
                      <Text variant="caption" tone="muted" numeric>
                        {t('memory_labs:LAB-01.title')} · {mb(bytes)}
                      </Text>
                    </View>
                    <Button variant="secondary" label={t('learn:LRN-15.remove')} onPress={() => removeLab(lab.id)} testID={`downloads-remove-${lab.id}`} />
                  </Stack>
                </Card>
              ))}
            </Stack>
          ) : (
            <Text variant="body" tone="muted" testID="downloads-empty">
              {t('me_money:ME-21.pet_line_empty_pro')}
            </Text>
          )}
          {summary.autoBytes > 0 ? (
            <Stack gap={8}>
              <Text variant="heading">{t('me_money:ME-21.auto')}</Text>
              <Text variant="caption" tone="muted">
                {t('me_money:ME-21.auto_body', { size: mb(summary.autoBytes) })}
              </Text>
              <Button variant="secondary" label={t('me_money:ME-21.clear')} onPress={() => setConfirmClear(true)} testID="downloads-clear" />
            </Stack>
          ) : null}
          {!app.isPro() ? (
            <Text variant="caption" tone="muted">
              {t('me_money:ME-21.upsell')}
            </Text>
          ) : null}
          <Dialog
            open={confirmClear}
            onOpenChange={setConfirmClear}
            title={t('me_money:ME-21.clear')}
            description={t('me_money:ME-21.clear_confirm', { size: mb(summary.autoBytes) })}
            confirm={{ label: t('me_money:ME-21.clear'), onPress: () => void clearCache(), destructive: true }}
            cancel={{ label: t('ui:common.back'), onPress: () => setConfirmClear(false) }}
            testID="downloads-clear-confirm"
          />
        </Stack>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
});
