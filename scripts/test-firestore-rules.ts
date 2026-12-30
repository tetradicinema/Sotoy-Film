/**
 * Firestore Security Rules tests for Phase 2 review sync.
 *
 * Requires the Firestore emulator (Java). Run through:
 *   npm run test:rules
 * which starts a demo project emulator with `firebase.rules-test.json`
 * (default database) and then executes this file. `firebase.json` itself
 * points at the production named database, which
 * `@firebase/rules-unit-testing` cannot target, so the test config keeps the
 * same `firestore.rules` file on the emulator's default database.
 */

import { readFileSync } from 'node:fs';
import test, { after, before, beforeEach } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
  type TokenOptions,
} from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  doc,
  getDoc,
  setDoc,
  updateDoc,
} from 'firebase/firestore';

const PROJECT_ID = process.env.GCLOUD_PROJECT || 'demo-sotoy-review-rules';
const EMULATOR_ADDRESS = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const [emulatorHost, emulatorPortRaw] = EMULATOR_ADDRESS.split(':');
const emulatorPort = Number(emulatorPortRaw || '8080');

const VALID_TOKEN: TokenOptions = { email_verified: true };

let testEnv: RulesTestEnvironment | null = null;

const env = (): RulesTestEnvironment => {
  if (!testEnv) throw new Error('Rules test environment is not initialized');
  return testEnv;
};

const dbFor = (uid: string, tokenOptions: TokenOptions = VALID_TOKEN) =>
  env().authenticatedContext(uid, tokenOptions).firestore();

const makeArticle = (
  id: string,
  extra: Record<string, unknown> = {}
): Record<string, unknown> => ({
  id,
  title: 'Review Film Uji',
  content: 'Isi artikel ulasan.',
  category: 'movies',
  subCategory: 'reviews',
  status: 'published',
  author: { id: 'writer-1', name: 'Writer One', avatar: '' },
  views: 100,
  likes: 2,
  commentsCount: 1,
  ...extra,
});

const makeReviewArticle = (
  id: string,
  extra: Record<string, unknown> = {}
): Record<string, unknown> =>
  makeArticle(id, {
    reviewRating: 8,
    reviewedProduct: { name: 'Produk Uji', brand: 'Sotoy' },
    ...extra,
  });

const makeManualRating = (
  id: string,
  userId = 'warga-1',
  extra: Record<string, unknown> = {}
): Record<string, unknown> => ({
  id,
  filmId: 'film-1',
  userId,
  score: 8,
  scoreScale: 10,
  userRole: 'warga_sotoy',
  headline: 'Judul',
  reviewText: 'Isi ulasan',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  likes: 0,
  views: 0,
  commentsCount: 0,
  ...extra,
});

const makeArticleRating = (
  extra: Record<string, unknown> = {}
): Record<string, unknown> => ({
  id: 'article-1',
  filmId: 'film-1',
  userId: 'critic-1',
  userName: 'Critic One',
  userAvatar: '',
  userRole: 'si_paling_sotoy',
  score: 7,
  scoreScale: 10,
  headline: 'Review dari Artikel',
  reviewText: 'Isi review artikel',
  createdAt: '2026-05-01T10:00:00.000Z',
  updatedAt: '2026-05-01T10:00:00.000Z',
  likes: 0,
  views: 0,
  commentsCount: 0,
  source: 'article',
  sourceArticleId: 'art-1',
  ...extra,
});

before(async () => {
  try {
    const response = await fetch(`http://${emulatorHost}:${emulatorPort}/`);
    if (!response.ok && response.status >= 500) {
      throw new Error(`emulator responded ${response.status}`);
    }
  } catch (error) {
    console.error(
      [
        '',
        'Firestore emulator is not reachable at',
        `http://${emulatorHost}:${emulatorPort}.`,
        'Start it via `npm run test:rules` (requires Java/JRE), or run',
        '`npx --yes firebase-tools@16.0.1 emulators:start --only firestore --project demo-sotoy-review-rules --config firebase.rules-test.json`',
        'in another terminal and then `npm run test:rules:run`.',
        `Cause: ${error instanceof Error ? error.message : String(error)}`,
        '',
      ].join('\n')
    );
    throw error;
  }

  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: emulatorHost,
      port: emulatorPort,
      rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'),
    },
  });
});

beforeEach(async () => {
  await env().clearFirestore();
  await env().withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, 'users', 'writer-1'), {
      id: 'writer-1',
      name: 'Writer One',
      handle: '@writer1',
      role: 'penulis_sotoy',
    });
    await setDoc(doc(db, 'users', 'writer-2'), {
      id: 'writer-2',
      name: 'Writer Two',
      handle: '@writer2',
      role: 'penulis_sotoy',
    });
    await setDoc(doc(db, 'users', 'admin-1'), {
      id: 'admin-1',
      name: 'Admin One',
      handle: '@admin1',
      role: 'admin',
    });
    await setDoc(doc(db, 'users', 'critic-1'), {
      id: 'critic-1',
      name: 'Critic One',
      handle: '@critic1',
      role: 'si_paling_sotoy',
    });
    await setDoc(doc(db, 'users', 'warga-1'), {
      id: 'warga-1',
      name: 'Warga One',
      handle: '@warga1',
      role: 'warga_sotoy',
    });
    await setDoc(doc(db, 'articles', 'art-1'), makeReviewArticle('art-1'));
    await setDoc(
      doc(db, 'ratings', 'manual-1'),
      makeManualRating('manual-1', 'warga-1')
    );
    await setDoc(doc(db, 'ratings', 'article-1'), makeArticleRating());
    await setDoc(doc(db, 'articleReviewLinks', 'art-1'), {
      articleId: 'art-1',
      authorId: 'critic-1',
      filmId: 'film-1',
      ratingId: 'article-1',
      active: true,
      appliedScore: 8,
    });
  });
});

after(async () => {
  if (testEnv) await testEnv.cleanup();
});

// ---------------------------------------------------------------------------
// Articles: editor role gate
// ---------------------------------------------------------------------------

test('articles: only editor roles (penulis_sotoy/admin) can create; warga and critic are denied', async () => {
  const writerDb = dbFor('writer-1');
  await assertSucceeds(
    setDoc(doc(writerDb, 'articles', 'art-writer'), makeReviewArticle('art-writer'))
  );

  const adminDb = dbFor('admin-1');
  await assertSucceeds(
    setDoc(doc(adminDb, 'articles', 'art-admin'), makeReviewArticle('art-admin'))
  );

  const wargaDb = dbFor('warga-1');
  await assertFails(
    setDoc(doc(wargaDb, 'articles', 'art-warga'), makeArticle('art-warga', { author: { id: 'warga-1', name: 'Warga One' } }))
  );

  const criticDb = dbFor('critic-1');
  await assertFails(
    setDoc(doc(criticDb, 'articles', 'art-critic'), makeArticle('art-critic', { author: { id: 'critic-1', name: 'Critic One' } }))
  );

  const unauthenticatedDb = env().unauthenticatedContext().firestore();
  await assertFails(
    setDoc(doc(unauthenticatedDb, 'articles', 'art-anon'), makeArticle('art-anon'))
  );
});

test('articles: hardcoded writer UID and verified admin email still have editor access', async () => {
  const legacyWriterDb = dbFor('0PCmaBvJrzeaQgpf3sSTC4mnsh02', {});
  await assertSucceeds(
    setDoc(
      doc(legacyWriterDb, 'articles', 'art-legacy'),
      makeArticle('art-legacy', {
        author: { id: '0PCmaBvJrzeaQgpf3sSTC4mnsh02', name: 'Legacy Writer' },
      })
    )
  );

  const emailAdminDb = dbFor('email-admin-uid', {
    email: 'eksposurmedia@gmail.com',
    email_verified: true,
  });
  await assertSucceeds(
    setDoc(
      doc(emailAdminDb, 'articles', 'art-email-admin'),
      makeArticle('art-email-admin', {
        author: { id: 'email-admin-uid', name: 'Email Admin' },
      })
    )
  );
});

test('articles: update keeps owner check, allows admin cross-author, prevents non-writer content edits, keeps stats-only updates', async () => {
  const writerDb = dbFor('writer-1');
  await assertSucceeds(
    updateDoc(doc(writerDb, 'articles', 'art-1'), { reviewRating: 9 })
  );
  await assertFails(
    updateDoc(doc(writerDb, 'articles', 'art-1'), { reviewRating: 11 })
  );

  // Another penulis_sotoy cannot edit someone else's article content.
  const otherWriterDb = dbFor('writer-2');
  await assertFails(
    updateDoc(doc(otherWriterDb, 'articles', 'art-1'), { title: 'Diambil alih' })
  );

  // Admin can edit any article.
  const adminDb = dbFor('admin-1');
  await assertSucceeds(
    updateDoc(doc(adminDb, 'articles', 'art-1'), { title: 'Diedit Admin' })
  );

  // Non-writer cannot change content...
  const wargaDb = dbFor('warga-1');
  await assertFails(
    updateDoc(doc(wargaDb, 'articles', 'art-1'), { title: 'Dibajak Warga' })
  );
  // ...but stats-only deltas (views/likes/commentsCount) still work.
  await assertSucceeds(
    updateDoc(doc(wargaDb, 'articles', 'art-1'), { views: 101 })
  );
  await assertFails(
    updateDoc(doc(wargaDb, 'articles', 'art-1'), { views: 110 })
  );
});

// ---------------------------------------------------------------------------
// Articles: reviewRating / reviewedProduct validation
// ---------------------------------------------------------------------------

test('articles: reviewRating must be a number in 1..10 when present', async () => {
  const writerDb = dbFor('writer-1');

  await assertSucceeds(
    setDoc(doc(writerDb, 'articles', 'art-min'), makeReviewArticle('art-min', { reviewRating: 1 }))
  );
  await assertSucceeds(
    setDoc(doc(writerDb, 'articles', 'art-max'), makeReviewArticle('art-max', { reviewRating: 10 }))
  );

  const invalidRatings: unknown[] = [0, 0.5, 10.5, 11, -1, '8', null, true];
  for (let index = 0; index < invalidRatings.length; index += 1) {
    const id = `art-bad-rating-${index}`;
    await assertFails(
      setDoc(
        doc(writerDb, 'articles', id),
        makeReviewArticle(id, { reviewRating: invalidRatings[index] })
      )
    );
  }

  // Updating a valid article to an invalid rating is also rejected.
  await assertFails(
    updateDoc(doc(writerDb, 'articles', 'art-1'), { reviewRating: 12 })
  );
});

test('articles: reviewedProduct shape is { name, brand? } only when present', async () => {
  const writerDb = dbFor('writer-1');

  await assertSucceeds(
    setDoc(
      doc(writerDb, 'articles', 'art-product-name-only'),
      makeReviewArticle('art-product-name-only', {
        reviewedProduct: { name: 'Produk Saja' },
      })
    )
  );
  await assertSucceeds(
    setDoc(
      doc(writerDb, 'articles', 'art-product-brand'),
      makeReviewArticle('art-product-brand', {
        reviewedProduct: { name: 'Produk', brand: 'Merek' },
      })
    )
  );

  const invalidProducts: Array<[string, unknown]> = [
    ['missing-name', { brand: 'Merek' }],
    ['empty-name', { name: '' }],
    ['non-string-name', { name: 123 }],
    ['name-too-long', { name: 'x'.repeat(201) }],
    ['extra-key', { name: 'Produk', price: 1000 }],
    ['brand-not-string', { name: 'Produk', brand: 5 }],
    ['brand-too-long', { name: 'Produk', brand: 'x'.repeat(121) }],
    ['not-a-map', 'Produk'],
    ['null-product', null],
  ];

  for (const [suffix, reviewedProduct] of invalidProducts) {
    const id = `art-bad-product-${suffix}`;
    await assertFails(
      setDoc(
        doc(writerDb, 'articles', id),
        makeReviewArticle(id, { reviewedProduct })
      )
    );
  }

  // Both fields remain optional for non-review/legacy articles.
  await assertSucceeds(
    setDoc(doc(writerDb, 'articles', 'art-plain'), makeArticle('art-plain'))
  );
});

// ---------------------------------------------------------------------------
// Ratings: source / sourceArticleId are server-owned
// ---------------------------------------------------------------------------

test('ratings: clients cannot create ratings carrying source/sourceArticleId', async () => {
  const wargaDb = dbFor('warga-1');
  const baseCreate = {
    id: 'rating-new',
    filmId: 'film-1',
    userId: 'warga-1',
    score: 8,
    createdAt: '2026-06-01T00:00:00.000Z',
  };

  await assertSucceeds(
    setDoc(doc(wargaDb, 'ratings', 'rating-new'), baseCreate)
  );

  await assertFails(
    setDoc(doc(wargaDb, 'ratings', 'rating-source'), {
      ...baseCreate,
      id: 'rating-source',
      source: 'article',
    })
  );
  await assertFails(
    setDoc(doc(wargaDb, 'ratings', 'rating-source-article'), {
      ...baseCreate,
      id: 'rating-source-article',
      sourceArticleId: 'art-1',
    })
  );
  await assertFails(
    setDoc(doc(wargaDb, 'ratings', 'rating-both'), {
      ...baseCreate,
      id: 'rating-both',
      source: 'article',
      sourceArticleId: 'art-1',
    })
  );
});

test('ratings: owners cannot add, change, or strip source fields on manual ratings', async () => {
  const wargaDb = dbFor('warga-1');

  // Normal manual edits still work.
  await assertSucceeds(
    updateDoc(doc(wargaDb, 'ratings', 'manual-1'), { score: 9 })
  );

  await assertFails(
    updateDoc(doc(wargaDb, 'ratings', 'manual-1'), { source: 'article' })
  );
  await assertFails(
    updateDoc(doc(wargaDb, 'ratings', 'manual-1'), { sourceArticleId: 'art-1' })
  );
  await assertFails(
    setDoc(
      doc(wargaDb, 'ratings', 'manual-1'),
      makeManualRating('manual-1', 'warga-1', {
        source: 'article',
        sourceArticleId: 'art-1',
      })
    )
  );
});

test('ratings: article-sourced ratings cannot be edited or stripped by their owner, even critic', async () => {
  const criticDb = dbFor('critic-1');

  // Score-only edit: incoming still has source fields, so isValidUserRating fails.
  await assertFails(
    updateDoc(doc(criticDb, 'ratings', 'article-1'), { score: 9 })
  );
  // Full overwrite with source fields present: still rejected.
  await assertFails(
    setDoc(
      doc(criticDb, 'ratings', 'article-1'),
      makeArticleRating({ score: 9 })
    )
  );
  // Full overwrite dropping source fields: diff touches server-owned keys.
  const stripped = makeArticleRating({ score: 9 });
  delete stripped.source;
  delete stripped.sourceArticleId;
  await assertFails(
    setDoc(doc(criticDb, 'ratings', 'article-1'), stripped)
  );
  // Removing only one of the keys is also rejected.
  const strippedOne = makeArticleRating({ score: 9 });
  delete strippedOne.source;
  await assertFails(
    setDoc(doc(criticDb, 'ratings', 'article-1'), strippedOne)
  );
});

test('ratings: likes-only updates still work on article-sourced ratings', async () => {
  const wargaDb = dbFor('warga-1');
  await assertSucceeds(
    updateDoc(doc(wargaDb, 'ratings', 'article-1'), { likes: 1 })
  );
  await assertFails(
    updateDoc(doc(wargaDb, 'ratings', 'article-1'), { likes: 5 })
  );

  const criticDb = dbFor('critic-1');
  await assertSucceeds(
    updateDoc(doc(criticDb, 'ratings', 'article-1'), { likes: 0 })
  );
});

test('ratings: delete is allowed for owner manual ratings/admin, blocked for owner on article-sourced ratings', async () => {
  const criticDb = dbFor('critic-1');
  await assertFails(deleteDoc(doc(criticDb, 'ratings', 'article-1')));

  const adminDb = dbFor('admin-1');
  await assertSucceeds(deleteDoc(doc(adminDb, 'ratings', 'article-1')));

  const wargaDb = dbFor('warga-1');
  await assertSucceeds(deleteDoc(doc(wargaDb, 'ratings', 'manual-1')));
});

// ---------------------------------------------------------------------------
// articleReviewLinks: server-only
// ---------------------------------------------------------------------------

test('articleReviewLinks: no client read or write, including admin', async () => {
  const writerDb = dbFor('writer-1');
  await assertFails(getDoc(doc(writerDb, 'articleReviewLinks', 'art-1')));
  await assertFails(
    setDoc(doc(writerDb, 'articleReviewLinks', 'art-1'), { active: false })
  );
  await assertFails(deleteDoc(doc(writerDb, 'articleReviewLinks', 'art-1')));

  const adminDb = dbFor('admin-1');
  await assertFails(getDoc(doc(adminDb, 'articleReviewLinks', 'art-1')));
  await assertFails(
    setDoc(doc(adminDb, 'articleReviewLinks', 'art-1'), {
      articleId: 'art-1',
      active: true,
    })
  );
  await assertFails(deleteDoc(doc(adminDb, 'articleReviewLinks', 'art-1')));

  const unauthenticatedDb = env().unauthenticatedContext().firestore();
  await assertFails(
    getDoc(doc(unauthenticatedDb, 'articleReviewLinks', 'art-1'))
  );
});
