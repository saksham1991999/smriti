import { brand } from '@smriti/config';
import { youtubeEmbedUrl } from '@smriti/lesson-core';
import type { VideoCardData } from '@smriti/lesson-player-native';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

/**
 * The player's `renderVideo`: the card's YouTube clip in a WebView. YouTube refuses embeds with no
 * referrer (player error 153), so the iframe sits in a small page whose base URL is the brand site.
 */
export function renderLessonVideo(card: VideoCardData) {
  const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;height:100%;background:#000}iframe{border:0;width:100%;height:100%}</style><iframe src="${youtubeEmbedUrl(card)}" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  return (
    <View style={styles.frame} testID="lesson-video">
      <WebView source={{ html, baseUrl: `https://${brand().domain}` }} allowsInlineMediaPlayback allowsFullscreenVideo mediaPlaybackRequiresUserAction setSupportMultipleWindows={false} originWhitelist={['https://*']} />
    </View>
  );
}

const styles = StyleSheet.create({ frame: { aspectRatio: 16 / 9, borderRadius: 12, overflow: 'hidden', backgroundColor: '#000' } });
