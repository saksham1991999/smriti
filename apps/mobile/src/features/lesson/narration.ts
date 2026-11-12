import type { AudioPort } from '@smriti/lesson-core';
import { Asset } from 'expo-asset';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Platform, type ImageSourcePropType } from 'react-native';

import { nativeAudioPort } from '../../platform/audio';
import { webAudioPort } from '../little/media';

/** The lesson's narration player: the browser's audio element on web, expo-audio on phones. */
export function lessonAudio(): AudioPort | undefined {
  return Platform.OS === 'web' ? webAudioPort() : nativeAudioPort();
}

/** A content asset (seed pack module, download or CDN) as a url the audio player can open. */
export function audioUrl(asset: ImageSourcePropType | undefined): string | undefined {
  if (typeof asset === 'number') return Asset.fromModule(asset).uri;
  if (asset && !Array.isArray(asset) && typeof asset === 'object' && typeof asset.uri === 'string') return asset.uri;
  return undefined;
}

/**
 * False while the screen is not focused (another screen is on top) or the app is in the
 * background. The lesson passes it into `muted`, so narration stops and never starts by itself.
 */
export function useAudible(): boolean {
  const [focused, setFocused] = useState(true);
  const [active, setActive] = useState(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'));
    return () => sub.remove();
  }, []);
  return focused && active;
}
