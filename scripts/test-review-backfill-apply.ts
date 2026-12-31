/**
 * Tests for the guarded --apply path of scripts/backfill-review-articles.ts
 * using a mocked Firestore (Admin-style document references) and the shared
 * sync service with an in-memory SyncStore:
 * - mask-only writes (only reviewRating + lastUpdateTime precondition)
 * - precondition skip / non-live / already-equal skips
 * - idempotent re-run
 * - canary --only mode
 * - manifest contents (25 extracted articles, flagged articles excluded)
 *
 * Usage:
 *   node --import tsx --test scripts/test-review-backfill-apply.ts
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Firestore } from 'firebase-admin/firestore';
import {
  MANIFEST_PATH,
  createAdminReviewApplyStore,
  loadReviewBackfillManifest,
  parseReviewBackfillCliOptions,
  runReviewBackfillApply,
  type ReviewBackfillApplyStore,
  type ReviewBackfillSyncArticle,
} from './backfill-review-articles.js';
import { syncArticleReview } from '../functions/src/articleSync.js';
import { createFakeLogger, FakeSyncStore } from '../functions/test/fakeStore.js';

const clone = <T>(value: T): T =>
  value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);

interface MockDoc {
  data: Record<string, any>;
  updateTime: string;
}

interface MockUpdate {
  collection: string;
  id: string;
  data: Record<string, any>;
  precondition: any;
}

const createMockFirestore = (seed: Record<string, Record<string, any>>) => {
  const docs = new Map<string, MockDoc>();
  let tick = 0;
  for (const [id, data] of Object.entries(seed)) {
    docs.set(id, {
      data: clone(data),
      updateTime: `2026-05-01T00:00:${String(tick++).padStart(2, '0')}.000Z`,
    });
  }
  const updates: MockUpdate[] = [];

  const db = {
    collection(name: string) {
      if (name !== 'articles') {
        throw new Error(`Unexpected collection in article mock: ${name}`);
      }
      return {
        doc(id: string) {
          return {
            async get() {
              const state = docs.get(id);
              if (!state) {
                return { exists: false, data: () => undefined, updateTime: undefined };
              }
              return {
                exists: true,
                data: () => clone(state.data),
                updateTime: state.updateTime,
              };
            },
            async update(
              data: Record<string, any>,
              precondition?: { lastUpdateTime?: string }
            ) {
              const state = docs.get(id);
              if (!state) throw new Error(`No document to update: ${id}`);
              if (
                !precondition?.lastUpdateTime ||
                precondition.lastUpdateTime !== state.updateTime
              ) {
                const error = new Error(
                  '9 FAILED_PRECONDITION: the stored version does not match the required base version'
                ) as Error & { code?: string };
                error.code = 'failed-precondition';
                throw error;
              }
              // Like Firestore with updateMask = Object.keys(data): only the
              // provided fields change; updatedAt/dateModified etc. stay put.
              for (const [key, value] of Object.entries(data)) {
                state.data[key] = clone(value);
              }
              state.updateTime = `2026-05-02T00:00:${String(updates.length).padStart(2, '0')}.000Z`;
              updates.push({
                collection: name,
                id,
                data: clone(data),
                precondition: clone(precondition),
              });
            },
          };
        },
      };
    },
  };

  return { db: db as unknown as Firestore, docs, updates };
};

const makeArticle = (overrides: Record<string, any> = {}): Record<string, any> => ({
  id: 'art-1',
  title: 'Review Film Uji',
  slug: 'review-film-uji',
  excerpt: 'Ringkasan ulasan.',
  content: 'Isi ulasan.',
  category: 'movies',
  subCategory: 'reviews',
  status: 'published',
  publishedAt: '1 Mei 2026',
  publishedAtTimestamp: '2026-05-01T10:00:00.000Z',
  updatedAt: '2026-05-01T10:00:00.000Z',
  dateModified: '2026-05-01T10:00:00.000Z',
  authorId: 'user-1',
  author: { id: 'user-1', name: 'Kritikus Uji', avatar: '/a.png', role: 'admin' },
  relatedFilmId: 'film-1',
  reviewRating: 7,
  ...overrides,
});

const createSyncHarness = () => {
  const syncStore = new FakeSyncStore();
  syncStore.users.set('user-1', {
    id: 'user-1',
    role: 'penulis_sotoy',
    name: 'Kritikus Uji',
    avatar: '/avatars/user-1.png',
  });
  const syncCalls: Array<{
    articleId: string;
    mode: string;
    before: Record<string, any> | null;
    after: Record<string, any> | null;
  }> = [];
  const syncArticle: ReviewBackfillSyncArticle = async options => {
    syncCalls.push({
      articleId: options.articleId,
      mode: options.mode,
      before: options.before,
      after: options.after,
    });
    if (options.after) {
      syncStore.articles.set(options.articleId, clone(options.after));
    }
    return syncArticleReview(syncStore, {
      ...options,
      logger: createFakeLogger(),
    });
  };
  return { syncStore, syncCalls, syncArticle };
};

const makeTempBackupDir = async (t: { after: (fn: () => Promise<void>) => void }) => {
  const dir = await mkdtemp(join(tmpdir(), 'review-backfill-test-'));
  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
};

test('mask-only writes: only reviewRating is written with lastUpdateTime precondition; shadow sync writes nothing', async t => {
  const backupDir = await makeTempBackupDir(t);
  const article = makeArticle({
    id: 'art-mask',
    reviewRating: 7,
    dateModified: '2026-04-01T00:00:00.000Z',
    updatedAt: '2026-04-01T00:00:00.000Z',
    publishedAt: '1 Mei 2026',
    publishedAtTimestamp: '2026-05-01T10:00:00.000Z',
  });
  const mock = createMockFirestore({ 'art-mask': article });
  const originalUpdateTime = mock.docs.get('art-mask')!.updateTime;
  const store = createAdminReviewApplyStore(mock.db);
  const sync = createSyncHarness();

  const summary = await runReviewBackfillApply({
    manifest: [{ articleId: 'art-mask', rating: 8.5 }],
    store,
    syncArticle: sync.syncArticle,
    syncMode: 'shadow',
    now: new Date('2026-06-01T00:00:00.000Z'),
    backupDir,
    log: () => {},
  });

  assert.equal(summary.errors.length, 0);
  assert.equal(summary.updated, 1);
  assert.equal(mock.updates.length, 1);
  assert.deepEqual(Object.keys(mock.updates[0].data), ['reviewRating']);
  assert.equal(mock.updates[0].data.reviewRating, 8.5);
  assert.deepEqual(mock.updates[0].precondition, {
    lastUpdateTime: originalUpdateTime,
  });

  const stored = mock.docs.get('art-mask')!.data;
  assert.equal(stored.reviewRating, 8.5);
  assert.equal(stored.dateModified, article.dateModified);
  assert.equal(stored.updatedAt, article.updatedAt);
  assert.equal(stored.publishedAt, article.publishedAt);
  assert.equal(stored.publishedAtTimestamp, article.publishedAtTimestamp);
  assert.equal(stored.title, article.title);

  assert.ok(summary.backupPath, 'backup file written before update');
  const backup = JSON.parse(await readFile(summary.backupPath!, 'utf8'));
  assert.equal(backup.entries.length, 1);
  assert.equal(backup.entries[0].articleId, 'art-mask');
  assert.equal(backup.entries[0].before.reviewRating, 7);
  assert.equal(backup.entries[0].before.dateModified, article.dateModified);
  assert.equal(backup.entries[0].new.reviewRating, 8.5);

  assert.equal(sync.syncCalls.length, 1);
  assert.equal(sync.syncCalls[0].articleId, 'art-mask');
  assert.equal(sync.syncCalls[0].mode, 'shadow');
  assert.equal(summary.results[0].sync?.shadowLogged, true);
  assert.ok((summary.results[0].sync?.plan?.actions.length ?? 0) > 0);
  assert.equal(sync.syncStore.writes.length, 0, 'shadow sync must not write ratings/links');
});

test('precondition skip: stale lastUpdateTime skips the article without writing or syncing', async t => {
  const backupDir = await makeTempBackupDir(t);
  const article = makeArticle({ id: 'art-race', reviewRating: 6 });
  const mock = createMockFirestore({ 'art-race': article });
  const baseStore = createAdminReviewApplyStore(mock.db);
  const racingStore: ReviewBackfillApplyStore = {
    async getArticle(id) {
      const snapshot = await baseStore.getArticle(id);
      // Simulate another writer updating the article between read and write.
      const state = mock.docs.get(id);
      if (state) state.updateTime = '2026-05-03T00:00:00.000Z';
      return snapshot;
    },
    updateArticleReviewRating: (id, write) =>
      baseStore.updateArticleReviewRating(id, write),
  };
  const sync = createSyncHarness();

  const summary = await runReviewBackfillApply({
    manifest: [{ articleId: 'art-race', rating: 9 }],
    store: racingStore,
    syncArticle: sync.syncArticle,
    backupDir,
    now: new Date('2026-06-01T00:00:00.000Z'),
    log: () => {},
  });

  assert.equal(summary.updated, 0);
  assert.equal(summary.skipped, 1);
  assert.equal(summary.results[0].reason, 'failed-precondition');
  assert.equal(summary.errors.length, 0);
  assert.equal(mock.updates.length, 0);
  assert.equal(sync.syncCalls.length, 0);
  assert.equal(mock.docs.get('art-race')!.data.reviewRating, 6);
});

test('not-found/not-live do not sync; live already-equal syncs without article writes or backup', async t => {
  const backupDir = await makeTempBackupDir(t);
  const mock = createMockFirestore({
    'art-draft': makeArticle({ id: 'art-draft', status: 'draft', reviewRating: 5 }),
    'art-equal': makeArticle({ id: 'art-equal', reviewRating: 8 }),
  });
  const store = createAdminReviewApplyStore(mock.db);
  const sync = createSyncHarness();

  const summary = await runReviewBackfillApply({
    manifest: [
      { articleId: 'art-draft', rating: 7 },
      { articleId: 'art-equal', rating: 8 },
      { articleId: 'art-missing', rating: 9 },
    ],
    store,
    syncArticle: sync.syncArticle,
    backupDir,
    now: new Date('2026-06-01T00:00:00.000Z'),
    log: () => {},
  });

  assert.equal(summary.updated, 0);
  assert.equal(summary.skipped, 3);
  assert.equal(summary.results[0].reason, 'not-live');
  assert.equal(summary.results[0].sync, undefined);
  assert.equal(summary.results[1].reason, 'already-equal');
  assert.equal(summary.results[1].sync?.shadowLogged, true);
  assert.equal(summary.results[2].reason, 'not-found');
  assert.equal(summary.results[2].sync, undefined);
  assert.equal(mock.updates.length, 0);
  assert.equal(sync.syncCalls.length, 1, 'only the live already-equal article syncs');
  assert.equal(sync.syncCalls[0].articleId, 'art-equal');
  assert.equal(summary.backupPath, null);
});

test('idempotent re-run: second apply syncs already-equal article with zero new writes', async t => {
  const backupDir = await makeTempBackupDir(t);
  const article = makeArticle({ id: 'art-1', reviewRating: 6 });
  const mock = createMockFirestore({ 'art-1': article });
  const store = createAdminReviewApplyStore(mock.db);
  const sync = createSyncHarness();
  const manifest = [{ articleId: 'art-1', rating: 8 }];

  const first = await runReviewBackfillApply({
    manifest,
    store,
    syncArticle: sync.syncArticle,
    syncMode: 'apply',
    backupDir,
    now: new Date('2026-06-01T00:00:00.000Z'),
    log: () => {},
  });

  assert.equal(first.errors.length, 0);
  assert.equal(first.updated, 1);
  assert.equal(mock.updates.length, 1);
  assert.equal(sync.syncCalls.length, 1);
  const rating = sync.syncStore.ratings.get('critic_film-1__user-1');
  assert.ok(rating, 'film review critic rating created by shared sync');
  assert.equal(rating!.score, 8);
  assert.ok(sync.syncStore.links.get('art-1'), 'article review link created by shared sync');
  const writesAfterFirst = sync.syncStore.writes.length;
  assert.ok(writesAfterFirst > 0);

  const second = await runReviewBackfillApply({
    manifest,
    store,
    syncArticle: sync.syncArticle,
    syncMode: 'apply',
    backupDir,
    now: new Date('2026-06-01T01:00:00.000Z'),
    log: () => {},
  });

  assert.equal(second.errors.length, 0);
  assert.equal(second.updated, 0);
  assert.equal(second.skipped, 1);
  assert.equal(second.results[0].reason, 'already-equal');
  assert.equal(second.backupPath, null);
  assert.equal(mock.updates.length, 1, 'no second article write');
  assert.equal(sync.syncCalls.length, 2, 'already-equal article still runs idempotent sync');
  assert.equal(second.results[0].sync?.changed, 0, 'second sync applies zero writes');
  assert.equal(sync.syncStore.writes.length, writesAfterFirst, 'no extra rating/link writes');
});

test('shadow run then apply run on same article creates exactly one rating and link; next apply makes zero writes', async t => {
  const backupDir = await makeTempBackupDir(t);
  const article = makeArticle({ id: 'art-recover', reviewRating: 6 });
  const mock = createMockFirestore({ 'art-recover': article });
  const store = createAdminReviewApplyStore(mock.db);
  const sync = createSyncHarness();
  const manifest = [{ articleId: 'art-recover', rating: 8 }];

  // 1) Earlier shadow run: article rating written, no film review created.
  const shadow = await runReviewBackfillApply({
    manifest,
    store,
    syncArticle: sync.syncArticle,
    syncMode: 'shadow',
    backupDir,
    now: new Date('2026-06-01T00:00:00.000Z'),
    log: () => {},
  });
  assert.equal(shadow.errors.length, 0);
  assert.equal(shadow.updated, 1);
  assert.equal(mock.updates.length, 1);
  assert.equal(mock.docs.get('art-recover')!.data.reviewRating, 8);
  assert.equal(sync.syncCalls.length, 1);
  assert.equal(sync.syncCalls[0].mode, 'shadow');
  assert.equal(sync.syncStore.ratings.size, 0);
  assert.equal(sync.syncStore.links.size, 0);
  assert.equal(sync.syncStore.writes.length, 0);

  // 2) Apply run on the already-equal article: no article write, sync creates
  // exactly one rating and one link.
  const apply = await runReviewBackfillApply({
    manifest,
    store,
    syncArticle: sync.syncArticle,
    syncMode: 'apply',
    backupDir,
    now: new Date('2026-06-01T01:00:00.000Z'),
    log: () => {},
  });
  assert.equal(apply.errors.length, 0);
  assert.equal(apply.updated, 0);
  assert.equal(apply.skipped, 1);
  assert.equal(apply.results[0].reason, 'already-equal');
  assert.equal(apply.backupPath, null, 'already-equal article is not backed up');
  assert.equal(mock.updates.length, 1, 'no new article write');
  assert.equal(sync.syncCalls.length, 2);
  assert.equal(sync.syncCalls[1].mode, 'apply');
  assert.equal(sync.syncStore.ratings.size, 1);
  assert.equal(sync.syncStore.links.size, 1);
  const rating = sync.syncStore.ratings.get('critic_film-1__user-1');
  assert.ok(rating);
  assert.equal(rating!.score, 8);
  const link = sync.syncStore.links.get('art-recover');
  assert.ok(link);
  assert.equal(link!.ratingId, 'critic_film-1__user-1');
  const writesAfterApply = sync.syncStore.writes.length;
  assert.ok(writesAfterApply > 0);

  // 3) Second apply run: sync is idempotent, zero writes anywhere.
  const secondApply = await runReviewBackfillApply({
    manifest,
    store,
    syncArticle: sync.syncArticle,
    syncMode: 'apply',
    backupDir,
    now: new Date('2026-06-01T02:00:00.000Z'),
    log: () => {},
  });
  assert.equal(secondApply.errors.length, 0);
  assert.equal(secondApply.updated, 0);
  assert.equal(secondApply.skipped, 1);
  assert.equal(secondApply.results[0].reason, 'already-equal');
  assert.equal(secondApply.results[0].sync?.changed, 0);
  assert.equal(secondApply.backupPath, null);
  assert.equal(mock.updates.length, 1);
  assert.equal(sync.syncStore.writes.length, writesAfterApply);
  assert.equal(sync.syncStore.ratings.size, 1);
  assert.equal(sync.syncStore.links.size, 1);
});

test('already-equal sync errors are reported in the summary', async t => {
  const backupDir = await makeTempBackupDir(t);
  const mock = createMockFirestore({
    'art-equal': makeArticle({ id: 'art-equal', reviewRating: 8 }),
  });
  const store = createAdminReviewApplyStore(mock.db);
  const syncArticle: ReviewBackfillSyncArticle = async () => {
    throw new Error('sync boom');
  };

  const summary = await runReviewBackfillApply({
    manifest: [{ articleId: 'art-equal', rating: 8 }],
    store,
    syncArticle,
    syncMode: 'apply',
    backupDir,
    now: new Date('2026-06-01T00:00:00.000Z'),
    log: () => {},
  });

  assert.equal(summary.updated, 0);
  assert.equal(summary.skipped, 1);
  assert.equal(summary.results[0].reason, 'already-equal');
  assert.equal(summary.results[0].sync, null);
  assert.equal(summary.results[0].error, 'sync failed: sync boom');
  assert.deepEqual(summary.errors, ['art-equal sync: sync boom']);
  assert.equal(mock.updates.length, 0);
  assert.equal(summary.backupPath, null);
});

test('canary mode (--only): only the selected manifest article is read, updated, backed up and synced', async t => {
  const backupDir = await makeTempBackupDir(t);
  const mock = createMockFirestore({
    'art-a': makeArticle({ id: 'art-a', reviewRating: 6 }),
    'art-b': makeArticle({ id: 'art-b', reviewRating: 6 }),
  });
  const store = createAdminReviewApplyStore(mock.db);
  const sync = createSyncHarness();

  const summary = await runReviewBackfillApply({
    manifest: [
      { articleId: 'art-a', rating: 8 },
      { articleId: 'art-b', rating: 9 },
    ],
    store,
    syncArticle: sync.syncArticle,
    only: 'art-a',
    backupDir,
    now: new Date('2026-06-01T02:00:00.000Z'),
    log: () => {},
  });

  assert.equal(summary.selectedCount, 1);
  assert.equal(summary.updated, 1);
  assert.equal(mock.updates.length, 1);
  assert.equal(mock.updates[0].id, 'art-a');
  assert.equal(mock.updates[0].data.reviewRating, 8);
  assert.equal(mock.docs.get('art-a')!.data.reviewRating, 8);
  assert.equal(mock.docs.get('art-b')!.data.reviewRating, 6, 'unselected article untouched');
  assert.equal(sync.syncCalls.length, 1);
  assert.equal(sync.syncCalls[0].articleId, 'art-a');
  const backup = JSON.parse(await readFile(summary.backupPath!, 'utf8'));
  assert.deepEqual(
    backup.entries.map((entry: any) => entry.articleId),
    ['art-a']
  );

  await assert.rejects(
    () =>
      runReviewBackfillApply({
        manifest: [{ articleId: 'art-a', rating: 8 }],
        store,
        syncArticle: sync.syncArticle,
        only: 'art-missing',
        backupDir,
        log: () => {},
      }),
    /not in the manifest/
  );
});

test('CLI parser keeps dry-run default and validates apply flags', () => {
  assert.deepEqual(parseReviewBackfillCliOptions([]), {
    apply: false,
    syncMode: 'shadow',
  });
  assert.deepEqual(parseReviewBackfillCliOptions(['--apply']), {
    apply: true,
    syncMode: 'shadow',
  });
  assert.deepEqual(
    parseReviewBackfillCliOptions(['--apply', '--only', 'art-1', '--sync-mode', 'apply']),
    { apply: true, only: 'art-1', syncMode: 'apply' }
  );
  assert.throws(
    () => parseReviewBackfillCliOptions(['--only', 'art-1']),
    /require --apply/
  );
  assert.throws(
    () => parseReviewBackfillCliOptions(['--apply', '--sync-mode', 'off']),
    /shadow or apply/
  );
});

test('manifest lists the 25 extracted articles and excludes the 5 flagged articles', async () => {
  const entries = await loadReviewBackfillManifest();
  assert.equal(entries.length, 25);
  assert.ok(MANIFEST_PATH.endsWith(join('scripts', 'review-backfill-manifest.csv')));
  const ids = new Set(entries.map(entry => entry.articleId));
  for (const excluded of [
    'art-1793163167031',
    'art-1792896554406',
    'art-1792292531561',
    'art-1792655559890',
    'art-draft-CsG2CY2TaIZmG7yuPfzAxmRYrlY2-1796961259936',
  ]) {
    assert.equal(ids.has(excluded), false, `flagged article excluded: ${excluded}`);
  }
  for (const entry of entries) {
    assert.ok(entry.rating >= 1 && entry.rating <= 10);
  }
});
