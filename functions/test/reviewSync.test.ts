import test from 'node:test';
import assert from 'node:assert/strict';
import { syncArticleReview } from '../src/articleSync.js';
import { createFakeLogger, FakeSyncStore } from './fakeStore.js';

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
  authorId: 'critic-1',
  author: {
    id: 'critic-1',
    name: 'Embedded Name',
    avatar: '/embedded.png',
    // Deliberately wrong embedded role: live users/{uid}.role must win.
    role: 'warga_sotoy',
  },
  relatedFilmId: 'film-1',
  reviewRating: 8,
  ...overrides,
});

const seedCritic = (
  store: FakeSyncStore,
  userId = 'critic-1',
  role = 'penulis_sotoy',
  name = 'Kritikus Uji'
) => {
  store.users.set(userId, {
    id: userId,
    role,
    name,
    avatar: `/avatars/${userId}.png`,
  });
};

const makeManualRating = (overrides: Record<string, any> = {}): Record<string, any> => ({
  id: 'rate-manual-1',
  filmId: 'film-1',
  userId: 'critic-1',
  userName: 'Old Manual Name',
  userAvatar: '/old.png',
  userRole: 'penulis_sotoy',
  score: 6,
  scoreScale: 10,
  headline: 'Manual headline',
  reviewText: 'Manual review text',
  createdAt: '2026-01-01T00:00:00.000Z',
  likes: 5,
  views: 11,
  commentsCount: 2,
  featured: true,
  ...overrides,
});

test('publish: off and shadow write nothing, apply creates deterministic rating + link from live user role', async () => {
  const store = new FakeSyncStore();
  seedCritic(store);
  const article = makeArticle();

  const offLogger = createFakeLogger();
  const off = await syncArticleReview(store, {
    articleId: 'art-1',
    before: null,
    after: article,
    mode: 'off',
    logger: offLogger,
  });
  assert.equal(off.skipped, true);
  assert.equal(off.plan, null);
  assert.equal(store.readCount, 0);
  assert.equal(store.transactionCount, 0);
  assert.equal(store.writes.length, 0);
  assert.equal(offLogger.infos.length, 0);

  const shadowLogger = createFakeLogger();
  const shadow = await syncArticleReview(store, {
    articleId: 'art-1',
    before: null,
    after: article,
    mode: 'shadow',
    logger: shadowLogger,
  });
  assert.equal(shadow.shadowLogged, true);
  assert.equal(shadow.plan?.actions.length, 1);
  assert.equal(shadow.plan?.actions[0].type, 'upsert');
  assert.equal(store.transactionCount, 0);
  assert.equal(store.writes.length, 0);
  assert.equal(store.ratings.size, 0);
  assert.equal(store.links.size, 0);
  assert.ok(
    shadowLogger.infos.some(entry => entry.message.includes('shadow article plan'))
  );

  const now = new Date('2026-05-01T11:00:00.000Z');
  const applied = await syncArticleReview(store, {
    articleId: 'art-1',
    before: null,
    after: article,
    mode: 'apply',
    now,
    logger: createFakeLogger(),
  });
  assert.equal(applied.changed, 2); // rating + link
  assert.equal(store.transactionCount, 1);

  const ratingId = 'critic_film-1__critic-1';
  const rating = store.ratings.get(ratingId);
  assert.ok(rating, 'deterministic rating doc created');
  assert.equal(rating!.id, ratingId);
  assert.equal(rating!.filmId, 'film-1');
  assert.equal(rating!.userId, 'critic-1');
  assert.equal(rating!.userName, 'Kritikus Uji'); // from users doc, not embedded
  assert.equal(rating!.userAvatar, '/avatars/critic-1.png');
  assert.equal(rating!.userRole, 'penulis_sotoy'); // live role, not embedded role
  assert.equal(rating!.score, 8);
  assert.equal(rating!.scoreScale, 10);
  assert.equal(rating!.headline, 'Review Film Uji');
  assert.equal(rating!.reviewText, 'Ringkasan ulasan.');
  assert.equal(rating!.source, 'article');
  assert.equal(rating!.sourceArticleId, 'art-1');
  assert.equal(rating!.updatedAt, now.toISOString());
  assert.equal(rating!.createdAt, now.toISOString());
  assert.equal(rating!.likes, 0);

  const link = store.links.get('art-1');
  assert.ok(link, 'link doc written');
  assert.equal(link!.articleId, 'art-1');
  assert.equal(link!.authorId, 'critic-1');
  assert.equal(link!.filmId, 'film-1');
  assert.equal(link!.ratingId, ratingId);
  assert.equal(link!.active, true);
  assert.equal(link!.appliedScore, 8);
  assert.equal(link!.articleUpdatedAt, '2026-05-01T10:00:00.000Z');
  assert.equal(link!.previousManual, null);

  // Re-applying the same state is idempotent (no new writes).
  const writesBefore = store.writes.length;
  const appliedAgain = await syncArticleReview(store, {
    articleId: 'art-1',
    before: null,
    after: article,
    mode: 'apply',
    now: new Date('2026-05-01T12:00:00.000Z'),
    logger: createFakeLogger(),
  });
  assert.equal(appliedAgain.changed, 0);
  assert.equal(store.writes.length, writesBefore);
  assert.equal(store.ratings.get(ratingId)!.updatedAt, now.toISOString());
});

test('replace manual rating: reuses doc id, keeps likes/views, snapshots previousManual, restores on unpublish', async () => {
  const store = new FakeSyncStore();
  seedCritic(store);
  store.ratings.set('rate-manual-1', makeManualRating());
  const article = makeArticle();

  const applied = await syncArticleReview(store, {
    articleId: 'art-1',
    before: null,
    after: article,
    mode: 'apply',
    now: new Date('2026-05-01T11:00:00.000Z'),
    logger: createFakeLogger(),
  });
  assert.equal(applied.changed, 2);
  assert.equal(store.ratings.size, 1);
  const replaced = store.ratings.get('rate-manual-1');
  assert.ok(replaced);
  assert.equal(replaced!.score, 8);
  assert.equal(replaced!.headline, 'Review Film Uji');
  assert.equal(replaced!.reviewText, 'Ringkasan ulasan.');
  assert.equal(replaced!.source, 'article');
  assert.equal(replaced!.sourceArticleId, 'art-1');
  assert.equal(replaced!.likes, 5, 'likes preserved');
  assert.equal(replaced!.views, 11, 'views preserved');
  assert.equal(replaced!.createdAt, '2026-01-01T00:00:00.000Z');
  assert.equal(replaced!.updatedAt, '2026-05-01T11:00:00.000Z');
  assert.equal(replaced!.userName, 'Kritikus Uji');

  const link = store.links.get('art-1')!;
  assert.equal(link.ratingId, 'rate-manual-1');
  assert.deepEqual(link.previousManual, {
    score: 6,
    scoreScale: 10,
    headline: 'Manual headline',
    reviewText: 'Manual review text',
    userRole: 'penulis_sotoy',
  });

  // Unpublish -> restore manual snapshot, remove source fields, delete link.
  const unpublished = makeArticle({
    status: 'draft',
    updatedAt: '2026-05-02T09:00:00.000Z',
  });
  const restored = await syncArticleReview(store, {
    articleId: 'art-1',
    before: article,
    after: unpublished,
    mode: 'apply',
    now: new Date('2026-05-02T10:00:00.000Z'),
    logger: createFakeLogger(),
  });
  assert.equal(restored.changed, 2); // rating restored + link deleted
  assert.equal(store.ratings.size, 1);
  const manual = store.ratings.get('rate-manual-1')!;
  assert.equal(manual.score, 6);
  assert.equal(manual.headline, 'Manual headline');
  assert.equal(manual.reviewText, 'Manual review text');
  assert.equal(manual.userRole, 'penulis_sotoy');
  assert.equal(manual.scoreScale, 10);
  assert.equal('source' in manual, false);
  assert.equal('sourceArticleId' in manual, false);
  assert.equal(manual.likes, 5);
  assert.equal(manual.createdAt, '2026-01-01T00:00:00.000Z');
  assert.equal(manual.updatedAt, '2026-05-02T10:00:00.000Z');
  assert.equal(store.links.size, 0);
});

test('delete and trash remove article-created ratings and links', async () => {
  for (const mode of ['delete', 'trash'] as const) {
    const store = new FakeSyncStore();
    seedCritic(store);
    const article = makeArticle();
    await syncArticleReview(store, {
      articleId: 'art-1',
      before: null,
      after: article,
      mode: 'apply',
      now: new Date('2026-05-01T11:00:00.000Z'),
      logger: createFakeLogger(),
    });
    assert.equal(store.ratings.size, 1);
    assert.equal(store.links.size, 1);

    const after =
      mode === 'delete'
        ? null
        : makeArticle({ status: 'trash', updatedAt: '2026-05-03T09:00:00.000Z' });
    const result = await syncArticleReview(store, {
      articleId: 'art-1',
      before: article,
      after,
      mode: 'apply',
      now: new Date('2026-05-03T10:00:00.000Z'),
      logger: createFakeLogger(),
    });
    assert.equal(result.changed, 2, `${mode}: rating delete + link delete`);
    assert.equal(store.ratings.size, 0, `${mode}: rating removed`);
    assert.equal(store.links.size, 0, `${mode}: link removed`);
  }
});

test('film change restores old manual rating and creates the new film rating', async () => {
  const store = new FakeSyncStore();
  seedCritic(store);
  store.ratings.set('rate-manual-1', makeManualRating());
  const article = makeArticle();
  await syncArticleReview(store, {
    articleId: 'art-1',
    before: null,
    after: article,
    mode: 'apply',
    now: new Date('2026-05-01T11:00:00.000Z'),
    logger: createFakeLogger(),
  });

  const changedArticle = makeArticle({
    relatedFilmId: 'film-2',
    reviewRating: 9,
    updatedAt: '2026-05-04T09:00:00.000Z',
  });
  const result = await syncArticleReview(store, {
    articleId: 'art-1',
    before: article,
    after: changedArticle,
    mode: 'apply',
    now: new Date('2026-05-04T10:00:00.000Z'),
    logger: createFakeLogger(),
  });
  assert.equal(result.changed, 3); // old manual restored + new rating + link set

  const oldFilmRating = store.ratings.get('rate-manual-1')!;
  assert.equal(oldFilmRating.filmId, 'film-1');
  assert.equal(oldFilmRating.score, 6);
  assert.equal('source' in oldFilmRating, false);
  assert.equal(oldFilmRating.likes, 5);

  const newRatingId = 'critic_film-2__critic-1';
  const newRating = store.ratings.get(newRatingId);
  assert.ok(newRating, 'new film rating created');
  assert.equal(newRating!.filmId, 'film-2');
  assert.equal(newRating!.score, 9);
  assert.equal(newRating!.sourceArticleId, 'art-1');

  assert.equal(store.links.size, 1);
  const link = store.links.get('art-1')!;
  assert.equal(link.filmId, 'film-2');
  assert.equal(link.ratingId, newRatingId);
  assert.equal(link.appliedScore, 9);
  assert.equal(link.previousManual, null);
});

test('author change deletes old author rating and creates the new author rating with live role', async () => {
  const store = new FakeSyncStore();
  seedCritic(store, 'critic-1', 'penulis_sotoy', 'Kritikus Satu');
  seedCritic(store, 'critic-2', 'si_paling_sotoy', 'Kritikus Dua');
  const article = makeArticle();
  await syncArticleReview(store, {
    articleId: 'art-1',
    before: null,
    after: article,
    mode: 'apply',
    now: new Date('2026-05-01T11:00:00.000Z'),
    logger: createFakeLogger(),
  });

  const reassigned = makeArticle({
    authorId: 'critic-2',
    author: {
      id: 'critic-2',
      name: 'Embedded Two',
      avatar: '/embedded2.png',
      role: 'warga_sotoy',
    },
    reviewRating: 7,
    updatedAt: '2026-05-05T09:00:00.000Z',
  });
  const result = await syncArticleReview(store, {
    articleId: 'art-1',
    before: article,
    after: reassigned,
    mode: 'apply',
    now: new Date('2026-05-05T10:00:00.000Z'),
    logger: createFakeLogger(),
  });
  assert.equal(result.changed, 3); // delete old rating, create new rating, update link

  assert.equal(store.ratings.has('critic_film-1__critic-1'), false);
  const newRating = store.ratings.get('critic_film-1__critic-2');
  assert.ok(newRating);
  assert.equal(newRating!.userId, 'critic-2');
  assert.equal(newRating!.userName, 'Kritikus Dua');
  assert.equal(newRating!.userRole, 'si_paling_sotoy');
  assert.equal(newRating!.score, 7);
  assert.equal(newRating!.sourceArticleId, 'art-1');

  assert.equal(store.links.size, 1);
  const link = store.links.get('art-1')!;
  assert.equal(link.authorId, 'critic-2');
  assert.equal(link.ratingId, 'critic_film-1__critic-2');
  assert.equal(link.appliedScore, 7);
});

test('non-critic live role blocks sync even when embedded role is critic', async () => {
  const store = new FakeSyncStore();
  seedCritic(store, 'critic-1', 'warga_sotoy');
  const article = makeArticle({
    author: {
      id: 'critic-1',
      name: 'Embedded',
      avatar: '/a.png',
      role: 'penulis_sotoy',
    },
  });
  const result = await syncArticleReview(store, {
    articleId: 'art-1',
    before: null,
    after: article,
    mode: 'apply',
    logger: createFakeLogger(),
  });
  assert.equal(result.plan?.actions.length, 0);
  assert.equal(result.changed ?? 0, 0);
  assert.equal(store.ratings.size, 0);
  assert.equal(store.links.size, 0);
  assert.equal(store.transactionCount, 0);
});

test('gear reviews never write film ratings and clean up an old film link when converted', async () => {
  const store = new FakeSyncStore();
  seedCritic(store);
  const gear = makeArticle({
    subCategory: 'gear-reviews',
    category: 'cinema-gear',
    reviewedProduct: { name: 'Lensa Uji', brand: 'Sotoy' },
  });
  const gearResult = await syncArticleReview(store, {
    articleId: 'art-1',
    before: null,
    after: gear,
    mode: 'apply',
    logger: createFakeLogger(),
  });
  assert.equal(gearResult.plan?.actions.length, 0);
  assert.equal(store.ratings.size, 0);
  assert.equal(store.links.size, 0);

  // Start as film review, then convert to gear review.
  const filmReview = makeArticle();
  await syncArticleReview(store, {
    articleId: 'art-1',
    before: null,
    after: filmReview,
    mode: 'apply',
    now: new Date('2026-05-01T11:00:00.000Z'),
    logger: createFakeLogger(),
  });
  assert.equal(store.ratings.size, 1);
  const converted = makeArticle({
    subCategory: 'gear-reviews',
    category: 'cinema-gear',
    reviewedProduct: { name: 'Lensa Uji' },
    updatedAt: '2026-05-06T09:00:00.000Z',
  });
  const convertedResult = await syncArticleReview(store, {
    articleId: 'art-1',
    before: filmReview,
    after: converted,
    mode: 'apply',
    now: new Date('2026-05-06T10:00:00.000Z'),
    logger: createFakeLogger(),
  });
  assert.equal(convertedResult.changed! > 0, true);
  assert.equal(store.ratings.size, 0);
  assert.equal(store.links.size, 0);
});

test('latest published sibling wins; unpublishing promotes older sibling and removes its link on delete', async () => {
  const store = new FakeSyncStore();
  seedCritic(store);
  const older = makeArticle({
    id: 'art-old',
    title: 'Review Lama',
    publishedAtTimestamp: '2026-04-01T10:00:00.000Z',
    publishedAt: '1 Apr 2026',
    updatedAt: '2026-04-01T10:00:00.000Z',
    reviewRating: 6,
  });
  const newer = makeArticle({
    id: 'art-new',
    title: 'Review Baru',
    publishedAtTimestamp: '2026-05-01T10:00:00.000Z',
    publishedAt: '1 Mei 2026',
    updatedAt: '2026-05-01T10:00:00.000Z',
    reviewRating: 9,
  });
  store.articles.set('art-old', older);
  store.articles.set('art-new', newer);

  await syncArticleReview(store, {
    articleId: 'art-old',
    before: null,
    after: older,
    mode: 'apply',
    now: new Date('2026-04-01T11:00:00.000Z'),
    logger: createFakeLogger(),
  });
  await syncArticleReview(store, {
    articleId: 'art-new',
    before: null,
    after: newer,
    mode: 'apply',
    now: new Date('2026-05-01T11:00:00.000Z'),
    logger: createFakeLogger(),
  });

  const ratingId = 'critic_film-1__critic-1';
  assert.equal(store.ratings.size, 1);
  assert.equal(store.ratings.get(ratingId)!.score, 9);
  assert.equal(store.ratings.get(ratingId)!.sourceArticleId, 'art-new');
  assert.deepEqual([...store.links.keys()], ['art-new']);

  // Unpublish the newer article -> older sibling becomes the winner.
  const unpublished = { ...newer, status: 'draft', updatedAt: '2026-05-02T09:00:00.000Z' };
  store.articles.set('art-new', unpublished);
  await syncArticleReview(store, {
    articleId: 'art-new',
    before: newer,
    after: unpublished,
    mode: 'apply',
    now: new Date('2026-05-02T10:00:00.000Z'),
    logger: createFakeLogger(),
  });
  assert.equal(store.ratings.size, 1);
  assert.equal(store.ratings.get(ratingId)!.score, 6);
  assert.equal(store.ratings.get(ratingId)!.sourceArticleId, 'art-old');
  assert.deepEqual([...store.links.keys()], ['art-old']);

  // Delete the older article -> no live review remains -> rating + link gone.
  store.articles.delete('art-old');
  await syncArticleReview(store, {
    articleId: 'art-old',
    before: older,
    after: null,
    mode: 'apply',
    now: new Date('2026-05-03T10:00:00.000Z'),
    logger: createFakeLogger(),
  });
  assert.equal(store.ratings.size, 0);
  assert.equal(store.links.size, 0);
});

test('plain non-review article writes are ignored without reads or writes', async () => {
  const store = new FakeSyncStore();
  const result = await syncArticleReview(store, {
    articleId: 'news-1',
    before: null,
    after: {
      id: 'news-1',
      title: 'Berita',
      subCategory: 'news',
      category: 'movies',
      status: 'published',
    },
    mode: 'apply',
    logger: createFakeLogger(),
  });
  assert.equal(result.plan, null);
  assert.equal(store.transactionCount, 0);
  assert.equal(store.writes.length, 0);
});
