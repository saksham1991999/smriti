/** The privacy-enhanced YouTube embed for a video card, cut to the card's start and end. */
export function youtubeEmbedUrl(card: { youtube_id: string; start_s: number; end_s: number }): string {
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(card.youtube_id)}?start=${card.start_s}&end=${card.end_s}&rel=0&modestbranding=1&playsinline=1`;
}
