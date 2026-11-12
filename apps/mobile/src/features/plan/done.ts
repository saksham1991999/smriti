import type { SmritiApp } from '../../services/app';
import { Reviews } from '../../services/reviews';

/**
 * After a review session (MEM-04): the plan's review item is done when today's queue is empty or
 * today's ratings reach its card count (contract "Done tracking"; the server confirms after sync).
 */
export async function markReviewDone(app: SmritiApp): Promise<void> {
  const store = app.planStore.getState();
  const item = store.plan?.items.find((i) => i.kind === 'review');
  if (!item || store.doneIds.has(item.id)) return;
  const reviews = new Reviews(app);
  const [queue, stats] = await Promise.all([reviews.queue(), reviews.stats()]);
  if (queue.cards.length === 0 || stats.reviewed >= (item.ref.cards ?? 0)) await store.markDoneLocal(item.id);
}
