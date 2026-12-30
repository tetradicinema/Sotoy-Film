/**
 * Scheduled reconciliation for review articles whose `scheduledAt` has passed.
 *
 * A scheduled review article cannot be synced at write time because it is not
 * live yet; when its scheduled time arrives no article write happens. This
 * entry point runs every 5 minutes (Cloud Scheduler) and processes every review
 * article still in status `scheduled` whose scheduledAt <= now. It reuses the
 * same article sync handler, so shadow/apply/off and idempotency behave the
 * same way as the write trigger.
 */

import { getArticleReviewKind } from '../../src/utils/articleReview.js';
import { isArticleLive } from '../../src/utils/articleDates.js';
import { syncArticleReview, toArticleSnapshot, type ArticleSyncResult } from './articleSync.js';
import {
  consoleLogger,
  type Logger,
  type ReviewSyncMode,
  type SyncStore,
} from './store.js';

export interface ReconcileOptions {
  mode: ReviewSyncMode;
  now?: Date;
  logger?: Logger;
}

export interface ReconcileResult {
  mode: ReviewSyncMode;
  skipped?: boolean;
  scanned: number;
  processed: number;
  failed: number;
  results: ArticleSyncResult[];
}

export const reconcileScheduledReviewArticles = async (
  store: SyncStore,
  options: ReconcileOptions
): Promise<ReconcileResult> => {
  const { mode } = options;
  const now = options.now ?? new Date();
  const logger = options.logger ?? consoleLogger;
  const result: ReconcileResult = {
    mode,
    scanned: 0,
    processed: 0,
    failed: 0,
    results: [],
  };

  if (mode === 'off') {
    result.skipped = true;
    return result;
  }

  const scheduled = await store.queryScheduledArticles();
  for (const doc of scheduled) {
    const snapshot = toArticleSnapshot(doc.id, doc.data);
    if (!snapshot) continue;
    if (getArticleReviewKind(snapshot.subCategory) === null) continue;
    // status must be scheduled and scheduledAt must be valid and <= now.
    if (snapshot.status !== 'scheduled') continue;
    if (!isArticleLive(snapshot, now)) continue;

    result.scanned += 1;
    try {
      const syncResult = await syncArticleReview(store, {
        articleId: doc.id,
        before: null,
        after: doc.data,
        mode,
        now,
        trigger: 'scheduled-reconcile',
        logger,
      });
      result.results.push(syncResult);
      result.processed += 1;
    } catch (error) {
      result.failed += 1;
      logger.error('[review-sync] scheduled reconcile failed for article', {
        mode,
        articleId: doc.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (result.processed > 0 || result.failed > 0) {
    logger.info('[review-sync] scheduled reconcile summary', {
      mode,
      scanned: result.scanned,
      processed: result.processed,
      failed: result.failed,
      changed: result.results.reduce((sum, item) => sum + (item.changed ?? 0), 0),
    });
  }

  return result;
};
