import { youtubeEmbedUrl } from '@smriti/lesson-core';
import type { VideoCardData } from '@smriti/lesson-player-native';

/** Web build of the app: a plain iframe (react-native-webview has no web implementation). */
export function renderLessonVideo(card: VideoCardData) {
  return (
    <iframe
      title={card.title ?? 'video'}
      src={youtubeEmbedUrl(card)}
      style={{ border: 0, width: '100%', aspectRatio: '16 / 9', borderRadius: 12 }}
      allow="encrypted-media; picture-in-picture; fullscreen"
      referrerPolicy="strict-origin-when-cross-origin"
      data-testid="lesson-video"
    />
  );
}
