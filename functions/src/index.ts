/**
 * Cloud Functions entry point (Firebase Functions v2, Node 22).
 *
 * Region: asia-southeast1 — discovered from the live Firestore database
 * `ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3`
 * (project gen-lang-client-0523736875) via
 * `firebase firestore:databases:get`; triggers and schedulers must run in the
 * same region as the Firestore database.
 *
 * The named Firestore database id is read from firebase-applet-config.json so
 * Admin SDK reads/writes target the same database as the web app.
 */

import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { setGlobalOptions } from 'firebase-functions/v2';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineString } from 'firebase-functions/params';
import firebaseConfig from '../../firebase-applet-config.json';
import { createAdminSyncStore } from './adminStore.js';
import { syncArticleReview } from './articleSync.js';
import { syncRatingAggregate } from './ratingAggregate.js';
import { reconcileScheduledReviewArticles } from './reconcile.js';
import { parseReviewSyncMode } from './store.js';

export const REGION = 'asia-southeast1';
export const DATABASE_ID = firebaseConfig.firestoreDatabaseId || '(default)';

const reviewSyncModeParam = defineString('REVIEW_SYNC_MODE', {
  default: 'off',
  description: 'Review article <-> film rating sync mode: off | shadow | apply',
  input: {
    text: {
      example: 'shadow',
      validationRegex: '^(off|shadow|apply)$',
      validationErrorMessage: 'REVIEW_SYNC_MODE must be off, shadow, or apply',
    },
  },
});

const getReviewSyncMode = () => parseReviewSyncMode(reviewSyncModeParam.value());

const app = initializeApp();
setGlobalOptions({ region: REGION, maxInstances: 10 });
const db = getFirestore(app, DATABASE_ID);
const store = createAdminSyncStore(db);

const snapshotToRecord = (snapshot: any): Record<string, any> | null => {
  if (!snapshot) return null;
  if (typeof snapshot.exists === 'boolean' && !snapshot.exists) return null;
  if (typeof snapshot.data !== 'function') return null;
  const data = snapshot.data();
  return data && typeof data === 'object' ? { ...data } : null;
};

export const onArticleReviewWritten = onDocumentWritten(
  {
    document: 'articles/{articleId}',
    region: REGION,
    database: DATABASE_ID,
  },
  async event => {
    return syncArticleReview(store, {
      articleId: event.params.articleId,
      before: snapshotToRecord(event.data?.before),
      after: snapshotToRecord(event.data?.after),
      mode: getReviewSyncMode(),
      trigger: 'article-write',
    });
  }
);

export const onRatingAggregateWritten = onDocumentWritten(
  {
    document: 'ratings/{ratingId}',
    region: REGION,
    database: DATABASE_ID,
  },
  async event => {
    return syncRatingAggregate(store, {
      ratingId: event.params.ratingId,
      before: snapshotToRecord(event.data?.before),
      after: snapshotToRecord(event.data?.after),
      mode: getReviewSyncMode(),
    });
  }
);

export const reconcileScheduledArticleReviews = onSchedule(
  {
    schedule: 'every 5 minutes',
    region: REGION,
    timeZone: 'Asia/Jakarta',
  },
  async () => {
    await reconcileScheduledReviewArticles(store, {
      mode: getReviewSyncMode(),
    });
  }
);
