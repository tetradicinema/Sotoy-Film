/**
 * Tests for the pure "review article -> film review" helpers:
 * - deterministic critic rating id
 * - review rating validation
 * - article review eligibility (live, role from users doc, film/gear rules)
 * - sync planner (upsert/reuse/restore/delete, film change, author change,
 *   latest-published winner, promotion on unpublish, gear no-op)
 * - attachment validation (one slot, plain article id, review_media image)
 * - backfill rating extraction (explicit / title / excerpt / body / ambiguous)
 *
 * Usage:
 *   npm run test:article-review
 */

import {
  buildCriticRatingId,
  getArticleReviewEligibility,
  getArticleReviewKind,
  getReviewArticleAuthorId,
  isPlainArticleId,
  isValidReviewRating,
  planReviewSync,
  REVIEW_IMAGE_MAX_BYTES,
  validateReviewAttachment,
  type ReviewArticleLinkRecord,
  type ReviewArticleSnapshot,
  type ReviewAuthorUser,
  type ReviewRatingSnapshot,
} from '../src/utils/articleReview.js';
import { extractReviewRating } from './backfill-review-articles.js';

let passed = 0;
let failed = 0;

const assert = (condition: boolean, message: string) => {
  if (condition) {
    passed++;
    console.log(`PASS ${message}`);
  } else {
    failed++;
    console.error(`FAIL ${message}`);
  }
};

const assertEquals = (actual: any, expected: any, message: string) => {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  assert(
    same,
    `${message} (expected: ${JSON.stringify(expected)}, got: ${JSON.stringify(actual)})`
  );
};

const criticUser = (
  id = 'user-1',
  role = 'penulis_sotoy'
): ReviewAuthorUser => ({
  id,
  role,
  name: 'Kritikus Uji',
  avatar: '/avatar.png',
});

const makeArticle = (
  overrides: Partial<ReviewArticleSnapshot> = {}
): ReviewArticleSnapshot => ({
  id: 'art-1',
  title: 'Review Film Uji',
  slug: 'review-film-uji',
  excerpt: 'Ringkasan ulasan.',
  content: 'Isi ulasan.',
  category: 'movies',
  subCategory: 'reviews',
  status: 'published',
  publishedAtTimestamp: '2026-05-01T10:00:00.000Z',
  publishedAt: '1 Mei 2026',
  authorId: 'user-1',
  author: {
    id: 'user-1',
    name: 'Kritikus Uji',
    avatar: '/avatar.png',
    // Deliberately non-critic: role must come from the users doc.
    role: 'warga_sotoy',
  },
  relatedFilmId: 'film-1',
  reviewRating: 8,
  ...overrides,
});

const makeRating = (
  overrides: Partial<ReviewRatingSnapshot> = {}
): ReviewRatingSnapshot => ({
  id: 'rate-manual-1',
  filmId: 'film-1',
  userId: 'user-1',
  userRole: 'penulis_sotoy',
  userName: 'Kritikus Uji',
  userAvatar: '/avatar.png',
  score: 7,
  scoreScale: 10,
  headline: 'Manual headline',
  reviewText: 'Manual review text',
  createdAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const MANUAL_SNAPSHOT = {
  score: 7,
  scoreScale: 10,
  headline: 'Manual headline',
  reviewText: 'Manual review text',
  userRole: 'penulis_sotoy',
};

const makeLink = (
  overrides: Partial<ReviewArticleLinkRecord> = {}
): ReviewArticleLinkRecord => ({
  articleId: 'art-1',
  authorId: 'user-1',
  filmId: 'film-1',
  ratingId: 'rate-manual-1',
  score: 8,
  previousManual: { ...MANUAL_SNAPSHOT },
  ...overrides,
});

const runTests = () => {
  console.log('Running Article Review Helper Tests...\n');

  // -------------------------------------------------------------------------
  // Deterministic critic rating id
  // -------------------------------------------------------------------------
  assertEquals(
    buildCriticRatingId('film-1', 'user-1'),
    'critic_film-1__user-1',
    'critic id: deterministic format'
  );
  assertEquals(
    buildCriticRatingId('film-1', 'user-1'),
    buildCriticRatingId('film-1', 'user-1'),
    'critic id: same input yields same id'
  );
  assert(
    buildCriticRatingId('film-1', 'user-a') !==
      buildCriticRatingId('film-1', 'user-b'),
    'critic id: different authors yield different ids'
  );

  // -------------------------------------------------------------------------
  // Review rating validator
  // -------------------------------------------------------------------------
  assert(isValidReviewRating(1), 'rating: 1 accepted');
  assert(isValidReviewRating(10), 'rating: 10 accepted');
  assert(isValidReviewRating(7.5), 'rating: decimal accepted');
  assert(!isValidReviewRating(0), 'rating: 0 rejected');
  assert(!isValidReviewRating(10.01), 'rating: > 10 rejected');
  assert(!isValidReviewRating(Number.NaN), 'rating: NaN rejected');
  assert(!isValidReviewRating(Number.POSITIVE_INFINITY), 'rating: Infinity rejected');
  assert(!isValidReviewRating('8'), 'rating: string rejected');
  assert(!isValidReviewRating(null), 'rating: null rejected');
  assert(!isValidReviewRating(undefined), 'rating: undefined rejected');
  assert(!isValidReviewRating({}), 'rating: object rejected');

  // -------------------------------------------------------------------------
  // Sub-category classification
  // -------------------------------------------------------------------------
  assertEquals(getArticleReviewKind('reviews'), 'film', 'kind: reviews -> film');
  assertEquals(getArticleReviewKind('gear-reviews'), 'gear', 'kind: gear-reviews -> gear');
  assertEquals(getArticleReviewKind(' Reviews '), 'film', 'kind: trimmed/case-insensitive');
  assertEquals(getArticleReviewKind('news'), null, 'kind: news -> null');
  assertEquals(getArticleReviewKind('gear-news'), null, 'kind: gear-news -> null');
  assertEquals(getArticleReviewKind(undefined), null, 'kind: missing -> null');

  // -------------------------------------------------------------------------
  // Eligibility
  // -------------------------------------------------------------------------
  const baseEligible = getArticleReviewEligibility(makeArticle(), criticUser());
  assert(baseEligible.eligible, 'eligibility: live film review with critic user is eligible');
  assertEquals(baseEligible.kind, 'film', 'eligibility: kind film');
  assertEquals(baseEligible.filmId, 'film-1', 'eligibility: primary film from relatedFilmId');
  assertEquals(baseEligible.authorId, 'user-1', 'eligibility: authorId resolved');
  assertEquals(baseEligible.rating, 8, 'eligibility: review rating resolved');
  assertEquals(baseEligible.reasons, [], 'eligibility: no failure reasons');

  const embeddedOnlyCritic = getArticleReviewEligibility(
    makeArticle({
      authorId: undefined,
      author: {
        id: 'user-1',
        name: 'Kritikus Uji',
        avatar: '/avatar.png',
        role: 'admin',
      },
    }),
    criticUser('user-1', 'warga_sotoy')
  );
  assert(
    !embeddedOnlyCritic.eligible && embeddedOnlyCritic.reasons.includes('author-not-critic'),
    'eligibility: embedded author.role never grants critic eligibility'
  );
  assertEquals(
    embeddedOnlyCritic.authorId,
    'user-1',
    'eligibility: falls back to author.id when authorId missing'
  );

  const missingUser = getArticleReviewEligibility(makeArticle(), null);
  assert(
    !missingUser.eligible && missingUser.reasons.includes('author-user-missing'),
    'eligibility: missing users doc rejected'
  );

  const nonCriticUser = getArticleReviewEligibility(
    makeArticle(),
    criticUser('user-1', 'warga_sotoy')
  );
  assert(
    !nonCriticUser.eligible && nonCriticUser.reasons.includes('author-not-critic'),
    'eligibility: non-critic live role rejected'
  );

  for (const role of ['si_paling_sotoy', 'penulis_sotoy', 'admin']) {
    assert(
      getArticleReviewEligibility(makeArticle(), criticUser('user-1', role)).eligible,
      `eligibility: critic role ${role} accepted`
    );
  }

  const noFilm = getArticleReviewEligibility(
    makeArticle({ relatedFilmId: undefined }),
    criticUser()
  );
  assert(
    !noFilm.eligible && noFilm.reasons.includes('missing-related-film'),
    'eligibility: film review requires relatedFilmId'
  );

  const badRating = getArticleReviewEligibility(
    makeArticle({ reviewRating: 11 }),
    criticUser()
  );
  assert(
    !badRating.eligible && badRating.reasons.includes('invalid-review-rating'),
    'eligibility: invalid reviewRating rejected'
  );

  const missingRating = getArticleReviewEligibility(
    makeArticle({ reviewRating: undefined }),
    criticUser()
  );
  assert(
    !missingRating.eligible && missingRating.reasons.includes('invalid-review-rating'),
    'eligibility: missing reviewRating rejected'
  );

  const draftReview = getArticleReviewEligibility(
    makeArticle({ status: 'draft' }),
    criticUser()
  );
  assert(
    !draftReview.eligible && draftReview.reasons.includes('not-live'),
    'eligibility: draft not live'
  );

  const now = new Date('2026-06-01T00:00:00.000Z');
  const scheduledFuture = getArticleReviewEligibility(
    makeArticle({
      status: 'scheduled',
      scheduledAt: '2026-06-02T00:00:00.000Z',
    }),
    criticUser(),
    { now }
  );
  assert(
    !scheduledFuture.eligible && scheduledFuture.reasons.includes('not-live'),
    'eligibility: scheduled in the future not live'
  );

  const scheduledDue = getArticleReviewEligibility(
    makeArticle({
      status: 'scheduled',
      scheduledAt: '2026-05-31T23:59:00.000Z',
    }),
    criticUser(),
    { now }
  );
  assert(
    scheduledDue.eligible,
    'eligibility: scheduled due (past) article is live'
  );

  const gearEligible = getArticleReviewEligibility(
    makeArticle({
      subCategory: 'gear-reviews',
      relatedFilmId: undefined,
      reviewedProduct: { name: 'Kamera Uji', brand: 'Sony' },
      reviewRating: 9,
    }),
    criticUser()
  );
  assert(gearEligible.eligible, 'eligibility: gear review with product is eligible');
  assertEquals(gearEligible.kind, 'gear', 'eligibility: gear kind');
  assertEquals(gearEligible.filmId, null, 'eligibility: gear has no filmId');
  assertEquals(gearEligible.productName, 'Kamera Uji', 'eligibility: gear product name');

  const gearNoProduct = getArticleReviewEligibility(
    makeArticle({
      subCategory: 'gear-reviews',
      relatedFilmId: undefined,
      reviewedProduct: { name: '   ' },
    }),
    criticUser()
  );
  assert(
    !gearNoProduct.eligible &&
      gearNoProduct.reasons.includes('missing-reviewed-product'),
    'eligibility: gear review requires reviewedProduct.name'
  );

  const newsArticle = getArticleReviewEligibility(
    makeArticle({ subCategory: 'news' }),
    criticUser()
  );
  assert(
    !newsArticle.eligible && newsArticle.reasons.includes('not-review-article'),
    'eligibility: non-review subcategory rejected'
  );

  assertEquals(
    getReviewArticleAuthorId(makeArticle({ authorId: ' top-id ', author: { id: 'embedded' } })),
    'top-id',
    'author id: authorId prioritised over author.id'
  );
  assertEquals(
    getReviewArticleAuthorId(makeArticle({ authorId: '', author: { id: 'embedded' } })),
    'embedded',
    'author id: empty authorId falls back to author.id'
  );

  // -------------------------------------------------------------------------
  // Sync planner
  // -------------------------------------------------------------------------

  // First publish: create deterministic id.
  {
    const plan = planReviewSync({
      before: makeArticle({ status: 'draft' }),
      after: makeArticle({ status: 'published' }),
      authorUser: criticUser(),
      existingRatings: [],
      existingLink: null,
    });
    assertEquals(plan.actions.length, 1, 'planner publish: one action');
    const action = plan.actions[0];
    assert(action.type === 'upsert', 'planner publish: upsert action');
    if (action.type === 'upsert') {
      assert(action.create, 'planner publish: creates new document');
      assertEquals(
        action.ratingId,
        'critic_film-1__user-1',
        'planner publish: deterministic rating id'
      );
      assertEquals(action.fields.score, 8, 'planner publish: score from reviewRating');
      assertEquals(action.fields.source, 'article', 'planner publish: source article');
      assertEquals(action.fields.sourceArticleId, 'art-1', 'planner publish: sourceArticleId');
      assertEquals(action.fields.userRole, 'penulis_sotoy', 'planner publish: live role stored');
      assertEquals(action.link.previousManual, null, 'planner publish: no previous manual');
    }
    assert(Boolean(plan.nextLink), 'planner publish: nextLink present');
    assertEquals(plan.removeLinkArticleIds, [], 'planner publish: no link removal');
    assertEquals(plan.links.length, 1, 'planner publish: one link to persist');
  }

  // Replace an existing manual rating in place (reuse id + snapshot).
  {
    const manual = makeRating();
    const plan = planReviewSync({
      before: makeArticle({ status: 'draft' }),
      after: makeArticle(),
      authorUser: criticUser(),
      existingRatings: [manual],
      existingLink: null,
    });
    const action = plan.actions[0];
    assert(action?.type === 'upsert', 'planner manual replace: upsert');
    if (action.type === 'upsert') {
      assert(!action.create, 'planner manual replace: reuses existing manual doc');
      assertEquals(action.ratingId, 'rate-manual-1', 'planner manual replace: keeps manual doc id');
      assertEquals(action.fields.score, 8, 'planner manual replace: score updated');
      assertEquals(
        action.link.previousManual,
        MANUAL_SNAPSHOT,
        'planner manual replace: previous manual snapshot captured'
      );
    }
    assertEquals(
      plan.nextLink?.ratingId,
      'rate-manual-1',
      'planner manual replace: nextLink points at reused doc'
    );
  }

  // Edit again: previous manual snapshot survives repeated edits.
  {
    const managed = makeRating({
      source: 'article',
      sourceArticleId: 'art-1',
      score: 8,
      headline: 'Review Film Uji',
      reviewText: 'Ringkasan ulasan.',
    });
    const plan = planReviewSync({
      before: makeArticle({ reviewRating: 8 }),
      after: makeArticle({ reviewRating: 9 }),
      authorUser: criticUser(),
      existingRatings: [managed],
      existingLink: makeLink(),
    });
    const action = plan.actions[0];
    assert(action?.type === 'upsert', 'planner edit: upsert');
    if (action.type === 'upsert') {
      assert(!action.create, 'planner edit: updates in place');
      assertEquals(action.ratingId, 'rate-manual-1', 'planner edit: same rating id');
      assertEquals(action.fields.score, 9, 'planner edit: new score');
      assertEquals(
        action.link.previousManual,
        MANUAL_SNAPSHOT,
        'planner edit: previous manual snapshot preserved'
      );
    }
  }

  // Unpublish with previous manual -> restore manual.
  {
    const managed = makeRating({
      source: 'article',
      sourceArticleId: 'art-1',
      score: 8,
    });
    const plan = planReviewSync({
      before: makeArticle(),
      after: makeArticle({ status: 'draft' }),
      authorUser: criticUser(),
      existingRatings: [managed],
      existingLink: makeLink(),
    });
    assertEquals(plan.actions.length, 1, 'planner unpublish manual: one action');
    const action = plan.actions[0];
    assert(action.type === 'restore-manual', 'planner unpublish manual: restore action');
    if (action.type === 'restore-manual') {
      assertEquals(action.ratingId, 'rate-manual-1', 'planner unpublish manual: rating id');
      assertEquals(
        action.previousManual,
        MANUAL_SNAPSHOT,
        'planner unpublish manual: snapshot restored'
      );
    }
    assertEquals(plan.nextLink, null, 'planner unpublish manual: nextLink cleared');
    assertEquals(
      plan.removeLinkArticleIds,
      ['art-1'],
      'planner unpublish manual: link removed'
    );
  }

  // Unpublish article-created rating -> delete.
  {
    const created = makeRating({
      id: 'critic_film-1__user-1',
      source: 'article',
      sourceArticleId: 'art-1',
      score: 8,
    });
    const plan = planReviewSync({
      before: makeArticle(),
      after: makeArticle({ status: 'trash' }),
      authorUser: criticUser(),
      existingRatings: [created],
      existingLink: makeLink({
        ratingId: 'critic_film-1__user-1',
        previousManual: null,
      }),
    });
    assertEquals(plan.actions.length, 1, 'planner unpublish created: one action');
    const action = plan.actions[0];
    assert(action.type === 'delete', 'planner unpublish created: delete action');
    if (action.type === 'delete') {
      assertEquals(
        action.ratingId,
        'critic_film-1__user-1',
        'planner unpublish created: deterministic id deleted'
      );
    }
    assertEquals(plan.removeLinkArticleIds, ['art-1'], 'planner unpublish created: link removed');
  }

  // Delete article (after null) -> restore previous manual.
  {
    const managed = makeRating({
      source: 'article',
      sourceArticleId: 'art-1',
      score: 8,
    });
    const plan = planReviewSync({
      before: makeArticle(),
      after: null,
      authorUser: criticUser(),
      existingRatings: [managed],
      existingLink: makeLink(),
    });
    assertEquals(plan.actions.length, 1, 'planner delete article: one action');
    assertEquals(plan.actions[0].type, 'restore-manual', 'planner delete article: restore action');
    assertEquals(plan.nextLink, null, 'planner delete article: nextLink null');
    assertEquals(plan.removeLinkArticleIds, ['art-1'], 'planner delete article: link removed');
  }

  // Film change on edit: restore old film + upsert new film.
  {
    const oldManaged = makeRating({
      id: 'rate-manual-1',
      filmId: 'film-1',
      source: 'article',
      sourceArticleId: 'art-1',
      score: 8,
    });
    const newManual = makeRating({
      id: 'rate-film-2',
      filmId: 'film-2',
      headline: 'Film 2 manual',
      reviewText: 'Film 2 manual text',
      score: 6,
    });
    const plan = planReviewSync({
      before: makeArticle({ relatedFilmId: 'film-1' }),
      after: makeArticle({ relatedFilmId: 'film-2', reviewRating: 9 }),
      authorUser: criticUser(),
      existingRatings: [oldManaged, newManual],
      existingLink: makeLink(),
    });
    assertEquals(plan.actions.length, 2, 'planner film change: two actions');
    const [first, second] = plan.actions;
    assert(first.type === 'restore-manual', 'planner film change: old film restored first');
    if (first.type === 'restore-manual') {
      assertEquals(first.filmId, 'film-1', 'planner film change: old film id');
      assertEquals(first.previousManual.score, 7, 'planner film change: old manual restored');
    }
    assert(second.type === 'upsert', 'planner film change: new film upserted');
    if (second.type === 'upsert') {
      assertEquals(second.filmId, 'film-2', 'planner film change: new film id');
      assertEquals(second.ratingId, 'rate-film-2', 'planner film change: new manual doc reused');
      assertEquals(second.fields.score, 9, 'planner film change: new score');
      assertEquals(
        second.link.previousManual?.score,
        6,
        'planner film change: new film manual snapshot captured'
      );
    }
    assertEquals(
      plan.nextLink?.filmId,
      'film-2',
      'planner film change: nextLink points at new film'
    );
    assertEquals(plan.removeLinkArticleIds, [], 'planner film change: same article link kept');
  }

  // Author change on edit: clean old author's rating + upsert new author's rating.
  {
    const oldManaged = makeRating({
      id: 'rate-old-author',
      userId: 'user-old',
      source: 'article',
      sourceArticleId: 'art-1',
      score: 8,
    });
    const plan = planReviewSync({
      before: makeArticle({ authorId: 'user-old' }),
      after: makeArticle({ authorId: 'user-new', reviewRating: 8.5 }),
      authorUser: criticUser('user-new', 'admin'),
      previousAuthorUser: criticUser('user-old', 'penulis_sotoy'),
      authorUsers: {
        'user-new': criticUser('user-new', 'admin'),
        'user-old': criticUser('user-old', 'penulis_sotoy'),
      },
      existingRatings: [oldManaged],
      existingLink: makeLink({
        authorId: 'user-old',
        ratingId: 'rate-old-author',
        previousManual: null,
      }),
    });
    assertEquals(plan.actions.length, 2, 'planner author change: two actions');
    const [first, second] = plan.actions;
    assert(first.type === 'delete', 'planner author change: old author rating deleted');
    if (first.type === 'delete') {
      assertEquals(first.ratingId, 'rate-old-author', 'planner author change: old rating id');
    }
    assert(second.type === 'upsert', 'planner author change: new author upserted');
    if (second.type === 'upsert') {
      assertEquals(second.authorId, 'user-new', 'planner author change: new author id');
      assertEquals(
        second.ratingId,
        'critic_film-1__user-new',
        'planner author change: deterministic new id'
      );
      assertEquals(second.fields.userRole, 'admin', 'planner author change: live role stored');
    }
    assertEquals(
      plan.nextLink?.authorId,
      'user-new',
      'planner author change: nextLink new author'
    );
  }

  // Several live articles by same critic/film: latest published wins.
  {
    const articleA = makeArticle({
      id: 'art-a',
      publishedAtTimestamp: '2026-01-01T00:00:00.000Z',
      reviewRating: 8,
    });
    const articleB = makeArticle({
      id: 'art-b',
      title: 'Review Film Uji Terbaru',
      publishedAtTimestamp: '2026-06-01T00:00:00.000Z',
      reviewRating: 9,
    });
    const managed = makeRating({
      id: 'rate-manual-1',
      source: 'article',
      sourceArticleId: 'art-a',
      score: 8,
    });
    const plan = planReviewSync({
      before: articleA,
      after: articleA,
      authorUser: criticUser(),
      existingRatings: [managed],
      existingLink: makeLink({ articleId: 'art-a' }),
      siblingReviews: [articleB],
    });
    assertEquals(plan.actions.length, 1, 'planner latest wins: one action');
    const action = plan.actions[0];
    assert(action.type === 'upsert', 'planner latest wins: upsert');
    if (action.type === 'upsert') {
      assertEquals(action.articleId, 'art-b', 'planner latest wins: newer article wins');
      assertEquals(action.ratingId, 'rate-manual-1', 'planner latest wins: same rating doc');
      assertEquals(action.fields.score, 9, 'planner latest wins: newer score');
      assertEquals(
        action.link.previousManual,
        MANUAL_SNAPSHOT,
        'planner latest wins: manual baseline inherited'
      );
    }
    assertEquals(plan.nextLink, null, 'planner latest wins: old article loses link');
    assertEquals(
      plan.removeLinkArticleIds,
      ['art-a'],
      'planner latest wins: old article link removed'
    );
    assertEquals(plan.links[0].articleId, 'art-b', 'planner latest wins: link points to winner');
  }

  // Unpublish winner promotes the next newest live article.
  {
    const articleA = makeArticle({
      id: 'art-a',
      publishedAtTimestamp: '2026-01-01T00:00:00.000Z',
      reviewRating: 8,
    });
    const articleB = makeArticle({
      id: 'art-b',
      publishedAtTimestamp: '2026-06-01T00:00:00.000Z',
      reviewRating: 9,
    });
    const articleC = makeArticle({
      id: 'art-c',
      publishedAtTimestamp: '2026-03-01T00:00:00.000Z',
      reviewRating: 6,
    });
    const managed = makeRating({
      id: 'rate-manual-1',
      source: 'article',
      sourceArticleId: 'art-a',
      score: 8,
    });
    const plan = planReviewSync({
      before: articleA,
      after: { ...articleA, status: 'draft' },
      authorUser: criticUser(),
      existingRatings: [managed],
      existingLink: makeLink({ articleId: 'art-a' }),
      siblingReviews: [articleC, articleB],
    });
    assertEquals(plan.actions.length, 1, 'planner promote: one action');
    const action = plan.actions[0];
    assert(action.type === 'upsert', 'planner promote: upsert next article');
    if (action.type === 'upsert') {
      assertEquals(action.articleId, 'art-b', 'planner promote: next newest live wins');
      assertEquals(action.fields.score, 9, 'planner promote: promoted score');
      assertEquals(
        action.link.previousManual,
        MANUAL_SNAPSHOT,
        'planner promote: manual baseline carried over'
      );
    }
    assertEquals(plan.removeLinkArticleIds, ['art-a'], 'planner promote: old link removed');
    assertEquals(plan.nextLink, null, 'planner promote: unpublished article has no link');
  }

  // Gear review produces no film actions.
  {
    const plan = planReviewSync({
      before: makeArticle({ status: 'draft' }),
      after: makeArticle({
        subCategory: 'gear-reviews',
        relatedFilmId: undefined,
        reviewedProduct: { name: 'Kamera Uji', brand: 'Sony' },
        reviewRating: 9,
      }),
      authorUser: criticUser(),
      existingRatings: [],
      existingLink: null,
    });
    assertEquals(plan.actions, [], 'planner gear: no film actions');
    assertEquals(plan.links, [], 'planner gear: no links');
    assertEquals(plan.nextLink, null, 'planner gear: no next link');
  }

  // Changing a film review into a gear review still cleans up the old film rating.
  {
    const managed = makeRating({
      source: 'article',
      sourceArticleId: 'art-1',
      score: 8,
    });
    const plan = planReviewSync({
      before: makeArticle(),
      after: makeArticle({
        subCategory: 'gear-reviews',
        relatedFilmId: undefined,
        reviewedProduct: { name: 'Kamera Uji' },
      }),
      authorUser: criticUser(),
      existingRatings: [managed],
      existingLink: makeLink(),
    });
    assertEquals(plan.actions.length, 1, 'planner film->gear: cleanup action only');
    assertEquals(plan.actions[0].type, 'restore-manual', 'planner film->gear: restores manual');
    assert(
      plan.actions.every(action => action.type !== 'upsert'),
      'planner film->gear: no film upsert'
    );
  }

  // Live article whose author lost critic role cleans up the old rating.
  {
    const managed = makeRating({
      source: 'article',
      sourceArticleId: 'art-1',
      score: 8,
    });
    const plan = planReviewSync({
      before: makeArticle(),
      after: makeArticle(),
      authorUser: criticUser('user-1', 'warga_sotoy'),
      existingRatings: [managed],
      existingLink: makeLink(),
    });
    assertEquals(plan.actions.length, 1, 'planner demoted author: cleanup action');
    assertEquals(
      plan.actions[0].type,
      'restore-manual',
      'planner demoted author: manual restored'
    );
  }

  // Scheduled article that is due becomes eligible in the planner.
  {
    const plan = planReviewSync({
      before: makeArticle({
        status: 'scheduled',
        scheduledAt: '2026-05-31T23:00:00.000Z',
      }),
      after: makeArticle({
        status: 'scheduled',
        scheduledAt: '2026-05-31T23:00:00.000Z',
      }),
      authorUser: criticUser(),
      existingRatings: [],
      existingLink: null,
      now: new Date('2026-06-01T00:00:00.000Z'),
    });
    assertEquals(plan.actions.length, 1, 'planner scheduled due: upsert planned');
    assertEquals(plan.actions[0].type, 'upsert', 'planner scheduled due: upsert action');
  }

  // -------------------------------------------------------------------------
  // Attachment validation
  // -------------------------------------------------------------------------
  {
    const empty = validateReviewAttachment({});
    assert(empty.valid, 'attachment: empty is valid');

    const article = validateReviewAttachment({ attachedArticleId: 'art-123_abc' });
    assert(article.valid, 'attachment: plain article id valid');
    assertEquals(article.attachedArticleId, 'art-123_abc', 'attachment: article id returned');

    assert(isPlainArticleId('art-123_abc'), 'attachment: isPlainArticleId accepts plain id');
    assert(!isPlainArticleId('https://sotoyfilm.my.id/artikel/x'), 'attachment: URL is not plain id');
    assert(!isPlainArticleId('art/1'), 'attachment: slash rejected');
    assert(!isPlainArticleId('art id'), 'attachment: space rejected');
    assert(!isPlainArticleId('a'.repeat(129)), 'attachment: >128 chars rejected');
    assert(!isPlainArticleId(123), 'attachment: non-string rejected');

    const badArticle = validateReviewAttachment({ attachedArticleId: 'https://evil.test/x' });
    assert(
      !badArticle.valid && badArticle.errors.includes('invalid-attached-article-id'),
      'attachment: URL article id rejected'
    );

    const storagePath = 'review_media/user-1/rating-1/photo.webp';
    const validImage = {
      url: `https://firebasestorage.googleapis.com/v0/b/bucket/o/${encodeURIComponent(
        storagePath
      )}?alt=media&token=abc`,
      storagePath,
      width: 1200,
      height: 800,
      sizeBytes: 200_000,
      contentType: 'image/webp',
    };
    const imageResult = validateReviewAttachment({ image: validImage });
    assert(imageResult.valid, 'attachment: valid review_media image accepted');
    assertEquals(
      imageResult.image,
      { url: validImage.url, storagePath, width: 1200, height: 800 },
      'attachment: normalised image returned without upload metadata'
    );

    const both = validateReviewAttachment({
      attachedArticleId: 'art-1',
      image: validImage,
    });
    assert(
      !both.valid && both.errors.includes('only-one-attachment-slot-allowed'),
      'attachment: article + image rejected (one slot)'
    );

    const remoteUrl = validateReviewAttachment({
      image: { ...validImage, url: 'https://example.com/photo.webp' },
    });
    assert(
      !remoteUrl.valid && remoteUrl.errors.includes('remote-or-invalid-image-url'),
      'attachment: remote image URL rejected'
    );

    const remotePath = validateReviewAttachment({
      image: {
        ...validImage,
        storagePath: 'articles_media/user-1/photo.webp',
        url: `https://firebasestorage.googleapis.com/v0/b/bucket/o/${encodeURIComponent(
          'articles_media/user-1/photo.webp'
        )}?alt=media`,
      },
    });
    assert(
      !remotePath.valid && remotePath.errors.includes('invalid-storage-path'),
      'attachment: non review_media path rejected'
    );

    const svgPath = validateReviewAttachment({
      image: {
        ...validImage,
        storagePath: 'review_media/user-1/rating-1/photo.svg',
        url: `https://firebasestorage.googleapis.com/v0/b/bucket/o/${encodeURIComponent(
          'review_media/user-1/rating-1/photo.svg'
        )}?alt=media`,
        contentType: 'image/svg+xml',
      },
    });
    assert(
      !svgPath.valid &&
        svgPath.errors.includes('invalid-image-extension') &&
        svgPath.errors.includes('svg-not-allowed') &&
        svgPath.errors.includes('invalid-image-type'),
      'attachment: SVG rejected by extension, URL and content type'
    );

    const svgContentType = validateReviewAttachment({
      image: { ...validImage, contentType: 'image/svg+xml' },
    });
    assert(
      !svgContentType.valid && svgContentType.errors.includes('invalid-image-type'),
      'attachment: SVG content type rejected'
    );

    const oversized = validateReviewAttachment({
      image: { ...validImage, sizeBytes: REVIEW_IMAGE_MAX_BYTES + 1 },
    });
    assert(
      !oversized.valid && oversized.errors.includes('image-too-large'),
      'attachment: oversized image rejected'
    );

    const gif = validateReviewAttachment({
      image: { ...validImage, contentType: 'image/gif' },
    });
    assert(
      !gif.valid && gif.errors.includes('invalid-image-type'),
      'attachment: non-allowlisted content type rejected'
    );

    const badDims = validateReviewAttachment({
      image: { ...validImage, width: 0, height: -1 },
    });
    assert(
      !badDims.valid &&
        badDims.errors.includes('invalid-image-width') &&
        badDims.errors.includes('invalid-image-height'),
      'attachment: non-positive dimensions rejected'
    );

    const pathMismatch = validateReviewAttachment({
      image: {
        ...validImage,
        url: `https://firebasestorage.googleapis.com/v0/b/bucket/o/${encodeURIComponent(
          'review_media/other/photo.webp'
        )}?alt=media`,
      },
    });
    assert(
      !pathMismatch.valid &&
        pathMismatch.errors.includes('image-url-storage-path-mismatch'),
      'attachment: URL/storagePath mismatch rejected'
    );

    const nonObject = validateReviewAttachment({ image: 'https://example.com/a.jpg' });
    assert(
      !nonObject.valid && nonObject.errors.includes('invalid-image-object'),
      'attachment: non-object image rejected'
    );
  }

  // -------------------------------------------------------------------------
  // Backfill rating extraction
  // -------------------------------------------------------------------------
  {
    const explicit = extractReviewRating({
      reviewRating: 7.5,
      title: 'Review dengan Skor Sotoy 9/10',
      excerpt: '',
      content: '',
    });
    assertEquals(explicit.status, 'explicit', 'extract: explicit field wins');
    assertEquals(explicit.rating, 7.5, 'extract: explicit value');
    assertEquals(explicit.source, 'explicit', 'extract: explicit source');

    const invalidExplicit = extractReviewRating({
      reviewRating: 11,
      title: 'Skor Sotoy 8/10',
    });
    assertEquals(invalidExplicit.status, 'missing', 'extract: invalid explicit flagged missing');
    assertEquals(invalidExplicit.rating, null, 'extract: invalid explicit has no rating');
    assert(
      Boolean(invalidExplicit.note?.includes('invalid reviewRating')),
      'extract: invalid explicit note'
    );

    const fromTitle = extractReviewRating({
      title: 'Review VisionQuest, Skor Sotoy 9,3/10, Duet Seru',
      excerpt: 'Tanpa angka.',
      content: 'Isi.',
    });
    assertEquals(fromTitle.status, 'extracted', 'extract: title score status');
    assertEquals(fromTitle.rating, 9.3, 'extract: comma decimal parsed');
    assertEquals(fromTitle.source, 'title', 'extract: title source');
    assert(
      Boolean(fromTitle.snippet?.includes('9,3/10')),
      'extract: title snippet contains matched score'
    );

    const fromExcerpt = extractReviewRating({
      title: 'Review Biasa',
      excerpt: 'Ringkasan film. Skor Sotoy 8/10.',
      content: 'Isi tanpa angka.',
    });
    assertEquals(fromExcerpt.status, 'extracted', 'extract: excerpt status');
    assertEquals(fromExcerpt.rating, 8, 'extract: excerpt rating');
    assertEquals(fromExcerpt.source, 'excerpt', 'extract: excerpt source');

    const fromBodyMarkdown = extractReviewRating({
      title: 'Review Biasa',
      excerpt: 'Ringkasan tanpa angka.',
      content: '<p>Skor Sotoy: **7,5/10**</p><p>Penutup.</p>',
    });
    assertEquals(fromBodyMarkdown.status, 'extracted', 'extract: body markdown score');
    assertEquals(fromBodyMarkdown.rating, 7.5, 'extract: body rating');
    assertEquals(fromBodyMarkdown.source, 'body', 'extract: body source');
    assert(
      Boolean(fromBodyMarkdown.snippet?.includes('7,5/10')),
      'extract: body snippet contains matched score'
    );

    const bodyVariant = extractReviewRating({
      excerpt: 'Ringkasan.',
      content: 'Skor Sotoy untuk Bapak Paling Jujur: 6,8/10. Penutup.',
    });
    assertEquals(bodyVariant.rating, 6.8, 'extract: body variant with text between label and score');

    const tableVariant = extractReviewRating({
      excerpt: 'Ringkasan.',
      content: 'Skor Sotoy | 9/10 | Detail film',
    });
    assertEquals(tableVariant.rating, 9, 'extract: table style score');

    const shortLabel = extractReviewRating({
      excerpt: 'Review film Sara, kekurangan, skor 7/10.',
      content: '',
    });
    assertEquals(shortLabel.rating, 7, 'extract: short "skor 7/10" label');
    assertEquals(shortLabel.source, 'excerpt', 'extract: short label source');

    const repeatedSame = extractReviewRating({
      title: 'Review dengan Skor Sotoy 9/10',
      excerpt: 'Skor Sotoy 9/10 dalam ulasan.',
      content: 'Skor Sotoy **9/10**',
    });
    assertEquals(repeatedSame.status, 'extracted', 'extract: same repeated value not ambiguous');
    assertEquals(repeatedSame.rating, 9, 'extract: repeated value rating');
    assertEquals(repeatedSame.source, 'title', 'extract: source priority title > excerpt > body');

    const ambiguous = extractReviewRating({
      title: 'Review Tanpa Skor',
      excerpt: 'Skor Sotoy 8/10.',
      content: 'Skor Sotoy: 7/10.',
    });
    assertEquals(ambiguous.status, 'ambiguous', 'extract: differing values ambiguous');
    assertEquals(ambiguous.rating, null, 'extract: ambiguous has no proposed rating');
    assertEquals(ambiguous.source, null, 'extract: ambiguous has no source');
    assertEquals(ambiguous.candidates, [8, 7], 'extract: ambiguous candidates listed');

    const missing = extractReviewRating({
      title: 'Review Tulsa King Season 4',
      excerpt: 'Ringkasan tanpa angka.',
      content: 'Kami belum menonton musim ini, jadi belum ada Skor Sotoy.',
    });
    assertEquals(missing.status, 'missing', 'extract: no score is missing');
    assertEquals(missing.rating, null, 'extract: missing has no rating');
    assert(
      Boolean(missing.note?.includes('mentions Skor Sotoy')),
      'extract: missing note mentions Skor Sotoy without number'
    );

    const noFalsePositive = extractReviewRating({
      title: 'Review Avengers Doomsday',
      excerpt: 'Skor Rotten Tomatoes 40%, tapi sinematografi kuat.',
      content: 'Skor musiknya digarap komposer. Skor Sotoy **4/10**.',
    });
    assertEquals(noFalsePositive.status, 'extracted', 'extract: ignores non-Sotoy score');
    assertEquals(noFalsePositive.rating, 4, 'extract: picks Sotoy score not Rotten Tomatoes');
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
};

runTests();
