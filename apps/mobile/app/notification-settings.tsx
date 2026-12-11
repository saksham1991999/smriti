import { defaultQuietHours, effectiveQuietHours, inWindow, parseHhmm } from '@smriti/app-core';
import { useAppStore, useStoreSelector } from '@smriti/app-core/react';
import type { components } from '@smriti/api-client';
import { Banner, Button, Card, ChoiceChips, Picker, SettingsGroup, SettingsRow, Sheet, Text } from '@smriti/ui-native';
import { router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState, Linking, StyleSheet, View } from 'react-native';

import { ParentOnly } from '../src/features/parent/ui';
import { useApp, useT } from '../src/services/context';
import { notificationPreferences } from '../src/services/notificationPrefs';
import { BackHeader, Screen, Stack } from '../src/ui/Screen';

type Patch = components['schemas']['NotificationPrefsPatch'];
const TIMES = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`);
const TIME_OPTIONS = TIMES.map((value) => ({ value, label: value }));
const optionsFor = (value: string) => TIMES.includes(value) ? TIME_OPTIONS : [...TIME_OPTIONS, { value, label: value }].sort((a, b) => a.value.localeCompare(b.value));
const QUICK = ['07:00', '17:00', '19:00', '21:00'] as const;

export default function NotificationSettingsRoute() {
  const app = useApp();
  useAppStore((s) => s.profile?.age_band);
  const child = app.audience() === 'child';
  return child ? <ParentOnly><NotificationSettings /></ParentOnly> : <NotificationSettings />;
}

function NotificationSettings() {
  const app = useApp();
  const t = useT();
  const service = notificationPreferences(app);
  const { prefs, pending, error } = useStoreSelector(service.state, (s) => s);
  const pet = useAppStore((s) => s.pet);
  const [permission, setPermission] = useState<'granted' | 'denied' | 'undetermined'>('undetermined');
  const [online, setOnline] = useState(app.deps.network.isOnline());
  const [sheet, setSheet] = useState<'time' | 'quiet' | null>(null);
  const [time, setTime] = useState('19:00');
  const [start, setStart] = useState('22:00');
  const [end, setEnd] = useState('07:00');
  const adult = app.audience() === 'adult';
  const child = app.audience() === 'child';

  useEffect(() => {
    const refreshPermission = async () => {
      const next = await app.deps.notifier.permission();
      setPermission(next);
      if (next === 'granted') {
        await app.refreshReminders();
        void app.registerDevice();
      }
    };
    void refreshPermission();
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') void refreshPermission(); });
    void (async () => {
      if (!service.state.getState().prefs) await service.init();
      await service.sync();
    })();
    const unsubscribe = app.deps.network.subscribe(setOnline);
    return () => { sub.remove(); unsubscribe(); };
  }, [app, service]);

  const save = (patch: Patch, type: string, enabled: boolean) => {
    app.track('notification_pref_changed', { type, enabled: enabled ? 'on' : 'off' });
    void service.update(patch).catch(() => undefined);
  };
  const allow = async () => {
    const granted = await app.deps.notifier.requestPermission();
    setPermission(await app.deps.notifier.permission());
    if (granted) {
      await app.refreshReminders();
      void app.registerDevice();
    }
  };
  const back = () => (router.canGoBack() ? router.back() : router.replace('/settings' as Href));
  const hhmm = (value: string | null | undefined, fallback: string) => value?.slice(0, 5) ?? fallback;
  const minorQuiet = defaultQuietHours(app.audience(), app.flags);
  const quietHours = effectiveQuietHours(app.audience(), { start: hhmm(prefs?.quiet_start, minorQuiet.start), end: hhmm(prefs?.quiet_end, minorQuiet.end) }, app.flags);
  const quietStart = quietHours.start;
  const quietEnd = quietHours.end;
  const quietDraft = effectiveQuietHours(app.audience(), { start, end }, app.flags);
  const quietValid = start !== end && (adult || (quietDraft.start === start && quietDraft.end === end));
  const reminder = hhmm(prefs?.daily_reminder_at, '19:00');
  const row = (key: 'streak_saver' | 'pet_plant_nudges' | 'review_due' | 'weak_area_alerts' | 'daily_challenge' | 'focus_timer' | 'exam_alerts' | 'news' | 'school_hours', label: string) => (
    <SettingsRow title={label} trailing="switch" checked={Boolean(prefs?.[key])} onCheckedChange={(on) => save({ [key]: on }, key, on)} testID={`notify-${key}`} />
  );

  return (
    <Screen testID="SET-03">
      <BackHeader title={t('me_money:SET-03.title')} backLabel={t('ui:common.back')} onBack={back} />
      {!online && pending && !error ? <Banner tone="offline" icon="WifiSlash" text={t('me_money:NTF-05.saved_offline')} testID="notify-pending" /> : null}
      {error ? <Banner tone="warning" icon="Warning" text={t('me_money:SET-03.save_error')} action={{ label: t('practice:PRC-04.retry'), onPress: () => void service.retry() }} testID="notify-error" /> : null}
      {permission !== 'granted' ? (
        <Card tone="tint">
          <Stack gap={8}>
            <Text variant="heading">{t('me_money:SET-03.off_card', { brand: app.appName() })}</Text>
            <Text tone="muted">{t('me_money:SET-03.off_card_body', { pet: pet?.name ?? '' })}</Text>
            <Button label={permission === 'denied' ? t('me_money:NTF-03.open_settings') : t('me_money:SET-03.turn_on')} onPress={() => permission === 'denied' ? void Linking.openSettings().catch(() => undefined) : void allow()} testID="notify-permission" />
          </Stack>
        </Card>
      ) : null}
      {prefs ? (
        <>
          <SettingsGroup title={t('me_money:SET-03.daily_reminder')}>
            <SettingsRow title={t('me_money:SET-03.daily_reminder')} trailing="switch" checked={prefs.reminder_enabled} onCheckedChange={(on) => save(on ? { reminder_enabled: true, daily_reminder_at: reminder } : { reminder_enabled: false }, 'daily_reminder', on)} testID="notify-reminder" />
            <SettingsRow title={t('me_money:SET-03.reminder_time')} value={reminder} onPress={() => { setTime(reminder); setSheet('time'); }} testID="notify-time" />
          </SettingsGroup>
          {adult ? <SettingsGroup title={t('me_money:SET-03.group_streak')}>{row('streak_saver', t('me_money:SET-03.streak_saver'))}{row('pet_plant_nudges', t('me_money:SET-03.nudges'))}</SettingsGroup> : null}
          {!child ? <SettingsGroup title={t('me_money:SET-03.group_learning')}>{adult ? <>{row('review_due', t('me_money:SET-03.reviews_due'))}{row('weak_area_alerts', t('me_money:SET-03.weak_area'))}{row('daily_challenge', t('me_money:SET-03.challenge'))}</> : <Text variant="caption" tone="muted" style={styles.pad}>{t('me_money:SET-03.minor_learning_caption')}</Text>}</SettingsGroup> : null}
          <SettingsGroup title={t('me_money:SET-03.group_focus')}>{row('focus_timer', t('me_money:SET-03.focus_row'))}</SettingsGroup>
          {!child ? <SettingsGroup title={t('me_money:SET-03.group_exam')}>{row('exam_alerts', t('me_money:SET-03.exam_row_live'))}</SettingsGroup> : null}
          {adult ? <SettingsGroup title={t('me_money:SET-03.group_news')}>{row('news', t('me_money:SET-03.product_news'))}</SettingsGroup> : null}
          <SettingsGroup title={t('me_money:SET-03.quiet_hours')}>
            <SettingsRow title={t('me_money:SET-03.quiet_hours')} value={t('me_money:SET-03.quiet_value', { start: quietStart, end: quietEnd })} onPress={() => { setStart(quietStart); setEnd(quietEnd); setSheet('quiet'); }} testID="notify-quiet" />
            {adult ? row('school_hours', t('me_money:SET-03.school_hours')) : <Text variant="caption" tone="muted" style={styles.pad}>{t('me_money:SET-05.minor_note')}</Text>}
          </SettingsGroup>
          <Text variant="caption" tone="muted">{t('me_money:SET-03.footer')}</Text>
        </>
      ) : null}
      <Sheet open={sheet === 'time'} onOpenChange={(open) => !open && setSheet(null)} title={t('me_money:SET-04.pet_line')} height="60" footer={<Button label={t('me_money:SET-04.save')} onPress={() => { save({ reminder_enabled: true, daily_reminder_at: time }, 'daily_reminder', true); setSheet(null); }} fullWidth testID="notify-time-save" />} testID="SET-04">
        <Picker label={t('me_money:SET-03.daily_reminder')} options={optionsFor(time)} value={time} onChange={setTime} testID="notify-time-picker" />
        <ChoiceChips label={t('me_money:SET-03.daily_reminder')} hideLabel options={QUICK.map((value, i) => ({ value, label: t(`me_money:SET-04.chips.${(i + 1) as 1 | 2 | 3 | 4}`) }))} value={[time]} onChange={(v) => v[0] && setTime(v[0])} />
        {inWindow(parseHhmm(time), parseHhmm(quietStart), parseHhmm(quietEnd)) ? <Text variant="caption" tone="muted">{t('me_money:SET-04.quiet_warning', { quiet_end: quietEnd })}</Text> : null}
      </Sheet>
      <Sheet open={sheet === 'quiet'} onOpenChange={(open) => !open && setSheet(null)} title={t('me_money:SET-05.title')} height="60" footer={<Button label={t('me_money:SET-05.save')} disabled={!quietValid} onPress={() => { save({ quiet_start: start, quiet_end: end }, 'quiet_hours', true); setSheet(null); }} fullWidth testID="notify-quiet-save" />} testID="SET-05">
        <View style={styles.times}><Picker style={styles.grow} label={t('me_money:SET-05.start')} options={optionsFor(start)} value={start} onChange={setStart} testID="notify-quiet-start" /><Picker style={styles.grow} label={t('me_money:SET-05.end')} options={optionsFor(end)} value={end} onChange={setEnd} testID="notify-quiet-end" /></View>
        <Text variant="caption" tone="muted">{t('me_money:SET-05.summary', { start, end })}</Text>
        {start === end ? <Text variant="caption" tone="error">{t('me_money:SET-05.same_time')}</Text> : null}
        {!adult ? <Text variant="caption" tone="muted">{t('me_money:SET-05.minor_bounds', { start: minorQuiet.start, end: minorQuiet.end })}</Text> : null}
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({ pad: { padding: 16 }, times: { flexDirection: 'row', gap: 12 }, grow: { flex: 1 } });
