import type { MessageKey } from '@smriti/i18n';
import { nativeThemes } from '@smriti/tokens/native';
import { Button, IconButton, Spinner, Text, useTheme, useUI } from '@smriti/ui-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useEffect, useRef, useState } from 'react';
import { Linking, Modal, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useT } from '../../../services/context';
import { useHaptics } from '../../../ui/hooks';
import { inviteCodeFromQr } from './parse';

const m3 = (k: string) => `tutor_social:${k}` as MessageKey;
/** The scan guide (SOC-05: a square, radius 16). */
const GUIDE = 240;
/** The light-mode ink and surface, the same in both modes: the guide sits on the camera image, not on the theme. */
const CAMERA_INK = nativeThemes.light.colors;

/**
 * SOC-05 Scan: the back camera reads QR codes (expo-camera). A friend's invite link hands its
 * code to `onCode` once, with a success haptic; any other QR says "This isn't a Smriti code" and
 * scanning goes on. Before the OS prompt the camera pre-prompt explains why (AI-12, social copy);
 * once refused, [Open settings], or [Show my QR] back on SOC-04. Nothing is recorded or kept.
 */
type Props = { linkPrefix: string; onCode: (code: string) => void; onClose: () => void };

export function ScanView({ open, ...props }: Props & { open: boolean }) {
  const { reducedMotion } = useUI();
  // The camera and its permission check run only while the scanner is open.
  return (
    <Modal visible={open} animationType={reducedMotion ? 'none' : 'fade'} presentationStyle="fullScreen" onRequestClose={props.onClose}>
      {open ? <Scanner {...props} /> : null}
    </Modal>
  );
}

function Scanner({ linkPrefix, onCode, onClose }: Props) {
  const t = useT();
  const theme = useTheme();
  const c = theme.colors;
  const insets = useSafeAreaInsets();
  const haptics = useHaptics();
  const [permission, requestPermission] = useCameraPermissions();
  const [wrong, setWrong] = useState(false);
  const done = useRef(false);
  const lastWrong = useRef<string | null>(null);

  useEffect(() => {
    if (!wrong) return;
    const h = setTimeout(() => {
      setWrong(false);
      lastWrong.current = null;
    }, 2500);
    return () => clearTimeout(h);
  }, [wrong]);

  const scanned = ({ data }: BarcodeScanningResult) => {
    if (done.current) return;
    const code = inviteCodeFromQr(data, linkPrefix);
    if (code) {
      done.current = true;
      haptics.success();
      onCode(code);
    } else if (lastWrong.current !== data) {
      lastWrong.current = data;
      haptics.warning();
      setWrong(true);
    }
  };

  const granted = permission?.granted === true;
  const denied = Boolean(permission) && !granted && permission?.canAskAgain === false;

  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]} testID="SOC-05">
      <View style={[styles.bar, { paddingTop: insets.top + 8, backgroundColor: c.surface }]}>
        <IconButton icon="X" label={t('ui:common.close')} onPress={onClose} testID="soc05-close" />
        <Text variant="title" heading style={styles.grow}>
          {t('tutor_social:SOC-04.scan')}
        </Text>
      </View>

      {granted ? (
        <View style={styles.fill}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={scanned}
            accessible
            accessibilityLabel={t(m3('SOC-05.camera_a11y'))}
            testID="soc05-camera"
          />
          {/* The camera image can be light or dark in either mode, so the guide is two rings with
              fixed colours: a light ring inside a dark one. One of them always stands out. */}
          <View style={styles.overlay} pointerEvents="none">
            <View style={[styles.guide, { borderColor: CAMERA_INK.ink, borderRadius: theme.radius.md }]}>
              <View style={[styles.guideInner, { borderColor: CAMERA_INK.surface, borderRadius: theme.radius.md - 2 }]} />
            </View>
          </View>
        </View>
      ) : (
        <View style={[styles.centred, styles.gutter]}>
          {!permission ? (
            <Spinner label={t('ui:common.loading')} />
          ) : (
            <View style={styles.ask}>
              <Text variant="title" heading align="center">
                {denied ? t('tutor_social:AI-12.camera_denied_title') : t('tutor_social:AI-12.camera_title')}
              </Text>
              <Text variant="body" tone="muted" align="center">
                {denied ? t('tutor_social:AI-12.denied_body') : t('tutor_social:SOC-05.camera_permission_body')}
              </Text>
              {denied ? (
                <>
                  <Button label={t('tutor_social:AI-12.open_settings')} onPress={() => void Linking.openSettings()} testID="soc05-settings" />
                  <Button variant="ghost" label={t('tutor_social:SOC-04.show_my_qr')} onPress={onClose} testID="soc05-my-qr" />
                </>
              ) : (
                <>
                  <Button icon="Camera" label={t('tutor_social:AI-12.allow_camera')} onPress={() => void requestPermission()} testID="soc05-allow" />
                  <Button variant="ghost" label={t('tutor_social:AI-12.not_now')} onPress={onClose} testID="soc05-not-now" />
                </>
              )}
            </View>
          )}
        </View>
      )}

      {granted ? (
        <View style={[styles.panel, styles.gutter, { paddingBottom: Math.max(insets.bottom, 16) + 8, backgroundColor: c.surface }]} accessibilityLiveRegion="polite">
          <Text variant="body" align="center" tone={wrong ? 'error' : 'ink'} testID="soc05-hint">
            {wrong ? t('tutor_social:SOC-05.wrong_code') : t('tutor_social:SOC-05.scan_hint')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingBottom: 8 },
  overlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  centred: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  guide: { width: GUIDE, height: GUIDE, borderWidth: 2 },
  guideInner: { flex: 1, borderWidth: 3 },
  gutter: { paddingHorizontal: 24 },
  ask: { width: '100%', maxWidth: 420, gap: 16 },
  panel: { paddingTop: 16 },
});
