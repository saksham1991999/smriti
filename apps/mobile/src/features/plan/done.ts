import { markReviewDone } from '@smriti/app-core';

import type { SmritiApp } from '../../services/app';
import { Reviews } from '../../services/reviews';

/** After a review session (MEM-04): app-core `markReviewDone` with this device's queue and ratings. */
export async function markReviewDoneOnDevice(app: SmritiApp): Promise<void> {
  const reviews = new Reviews(app);
  const [queue, stats] = await Promise.all([reviews.queue(), reviews.stats()]);
  await markReviewDone(app.planStore, { queue: queue.cards.length, ratedToday: stats.reviewed });
}
