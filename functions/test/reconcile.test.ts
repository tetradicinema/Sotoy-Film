import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileScheduledReviewArticles } from '../src/reconcile.js';
import { createFakeLogger, FakeSyncStore } from './fakeStore.js';

const scheduledArticle = (overrides: Record<string, any> = {}): Record<string, any> => ({
  id: 'art-sched-1',
  title: 'Review Terjadwal',
  slug: 'review-terjadwal',
  excerpt: 'Ringkasan terjadwal.',
  content: 'Isi.',
  category: 'movies',
  subCategory: 'reviews',
  status: 'scheduled',
  scheduledAt: '2026-06-01T10:00:00.000Z',
  publishedAt: '1 Jun 2026',
  publishedAtTimestamp: '2026-06-01T10:00:00.000Z',
  updatedAt: '2026-05-30T10:00:00.000Z',
  authorId: 'critic-1',
  author: { id: 'critic-1', name: 'Embedded', avatar: '/a.png', role: 'warga_sotoy' },
  relatedFilmId: 'film-1',
  reviewRating: 7,
  ...overrides,
});

const seedStore = () => {
  const store = new FakeSyncStore();
  store.users.set('critic-1', {
    id: 'critic-1',
    role: 'penulis_sotoy',
    name: 'Kritikus Terjadwal',
    avatar: '/c.png',
  });
  return store;
};

test('reconcile waits for scheduledAt and syncs once due, then is idempotent', async () => {
  const store = seedStore();
  const article = scheduledArticle();
  store.articles.set('art-sched-1', article);

  const beforeDue = await reconcileScheduledReviewArticles(store, {
    mode: 'apply',
    now: new Date('2026-06-01T09:59:00.000Z'),
    logger: createFakeLogger(),
  });
  assert.equal(beforeDue.scanned, 0);
  assert.equal(beforeDue.processed, 0);
  assert.equal(store.ratings.size, 0);
  assert.equal(store.links.size, 0);

  const due = await reconcileScheduledReviewArticles(store, {
    mode: 'apply',
    now: new Date('2026-06-01T10:00:00.000Z'),
    logger: createFakeLogger(),
  });
  assert.equal(due.scanned, 1);
  assert.equal(due.processed, 1);
  assert.equal(due.failed, 0);
  assert.equal(due.results[0].trigger, 'scheduled-reconcile');
  assert.equal(store.ratings.size, 1);
  const rating = store.ratings.get('critic_film-1__critic-1')!;
  assert.equal(rating.score, 7);
  assert.equal(rating.source, 'article');
  assert.equal(rating.sourceArticleId, 'art-sched-1');
  assert.equal(store.links.size, 1);

  const writesAfterFirst = store.writes.length;
  const again = await reconcileScheduledReviewArticles(store, {
    mode: 'apply',
    now: new Date('2026-06-01T10:05:00.000Z'),
    logger: createFakeLogger(),
  });
  assert.equal(again.processed, 1);
  assert.equal(again.results[0].changed, 0);
  assert.equal(store.writes.length, writesAfterFirst, 'second reconcile writes nothing');
});

test('reconcile shadow logs plans without writing; off does nothing', async () => {
  const store = seedStore();
  store.articles.set('art-sched-1', scheduledArticle());

  const offLogger = createFakeLogger();
  const off = await reconcileScheduledReviewArticles(store, {
    mode: 'off',
    now: new Date('2026-06-01T10:01:00.000Z'),
    logger: offLogger,
  });
  assert.equal(off.skipped, true);
  assert.equal(store.readCount, 0);
  assert.equal(store.writes.length, 0);

  const shadowLogger = createFakeLogger();
  const shadow = await reconcileScheduledReviewArticles(store, {
    mode: 'shadow',
    now: new Date('2026-06-01T10:01:00.000Z'),
    logger: shadowLogger,
  });
  assert.equal(shadow.processed, 1);
  assert.equal(shadow.results[0].shadowLogged, true);
  assert.equal(store.ratings.size, 0);
  assert.equal(store.links.size, 0);
  assert.equal(store.transactionCount, 0);
  assert.ok(shadowLogger.infos.some(entry => entry.message.includes('shadow article plan')));
});

test('reconcile ignores non-review and non-scheduled articles', async () => {
  const store = seedStore();
  store.articles.set(
    'news-sched',
    scheduledArticle({
      id: 'news-sched',
      subCategory: 'news',
      title: 'Berita terjadwal',
    })
  );
  store.articles.set(
    'draft-review',
    scheduledArticle({ id: 'draft-review', status: 'draft', title: 'Draft' })
  );
  store.articles.set(
    'no-schedule-date',
    scheduledArticle({ id: 'no-schedule-date', scheduledAt: '' })
  );
  const result = await reconcileScheduledReviewArticles(store, {
    mode: 'apply',
    now: new Date('2026-06-01T10:01:00.000Z'),
    logger: createFakeLogger(),
  });
  assert.equal(result.scanned, 0);
  assert.equal(result.processed, 0);
  assert.equal(store.ratings.size, 0);
  assert.equal(store.transactionCount, 0);
});

test('reconcile processes each due scheduled review independently and reports failures', async () => {
  const store = seedStore();
  store.articles.set(
    'art-due-a',
    scheduledArticle({
      id: 'art-due-a',
      title: 'Due A',
      relatedFilmId: 'film-a',
      scheduledAt: '2026-06-01T09:58:00.000Z',
    })
  );
  store.articles.set(
    'art-due-b',
    scheduledArticle({
      id: 'art-due-b',
      title: 'Due B',
      relatedFilmId: 'film-b',
      scheduledAt: '2026-06-01T10:00:00.000Z',
      authorId: 'critic-missing',
      author: { id: 'critic-missing', name: 'Missing', avatar: '', role: 'penulis_sotoy' },
    })
  );
  const result = await reconcileScheduledReviewArticles(store, {
    mode: 'apply',
    now: new Date('2026-06-01T10:01:00.000Z'),
    logger: createFakeLogger(),
  });
  assert.equal(result.scanned, 2);
  assert.equal(result.processed, 2);
  assert.equal(result.failed, 0);
  // Due A author is critic-1; Due B author has no users doc -> no action.
  assert.equal(store.ratings.has('critic_film-a__critic-1'), true);
  assert.equal(store.ratings.size, 1);
});
