/**
 * Tests for the shared Review JSON-LD builder (bot + client):
 * - itemReviewed Movie / TVSeries / Product
 * - reviewRating 1-10 with bestRating 10 / worstRating 1
 * - author Person with /user/<id> URL, publisher Sotoy Film
 * - canonical article URL and stable datePublished (never new Date())
 *
 * Usage:
 *   npm run test:review-jsonld
 */

import {
  buildReviewJsonLd,
  formatReviewScoreLabel,
  normalizeReviewAuthorName,
  type ReviewJsonLdInput,
} from '../src/utils/reviewJsonLd.js';
import type { ReviewArticleSnapshot } from '../src/utils/articleReview.js';
import { DEFAULT_BASE_URL } from '../src/utils/seoMetadata.js';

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

const makeArticle = (
  overrides: Partial<ReviewArticleSnapshot> = {}
): ReviewArticleSnapshot => ({
  id: 'art-1',
  title: 'Review Film Uji',
  slug: 'review-film-uji',
  excerpt: '<p>Ringkasan ulasan.</p>',
  content: 'Isi ulasan panjang.',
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
    role: 'penulis_sotoy',
  },
  relatedFilmId: 'film-1',
  reviewRating: 8.5,
  ...overrides,
});

const movieFilm = {
  id: 'film-1',
  title: 'Film Uji',
  slug: 'film-uji',
  type: 'movie',
  poster: '/film-uji.jpg',
};

const runTests = () => {
  console.log('Running Review JSON-LD Tests...\n');

  // -------------------------------------------------------------------------
  // Movie review
  // -------------------------------------------------------------------------
  {
    const schema = buildReviewJsonLd({ article: makeArticle(), film: movieFilm });
    assert(Boolean(schema), 'movie: schema built');
    if (schema) {
      assertEquals(schema['@context'], 'https://schema.org', 'movie: @context');
      assertEquals(schema['@type'], 'Review', 'movie: @type Review');
      assertEquals(schema.name, 'Review Film Uji', 'movie: name from article title');
      assertEquals(schema.reviewBody, 'Ringkasan ulasan.', 'movie: reviewBody strips HTML');
      assertEquals(
        schema.itemReviewed,
        {
          '@type': 'Movie',
          name: 'Film Uji',
          image: `${DEFAULT_BASE_URL}/film-uji.jpg`,
          url: `${DEFAULT_BASE_URL}/film/film-uji`,
        },
        'movie: itemReviewed Movie with image and film URL'
      );
      assertEquals(
        schema.reviewRating,
        { '@type': 'Rating', ratingValue: 8.5, bestRating: 10, worstRating: 1 },
        'movie: reviewRating shape and 1-10 bounds'
      );
      assertEquals(
        schema.author,
        {
          '@type': 'Person',
          name: 'Kritikus Uji',
          url: `${DEFAULT_BASE_URL}/user/user-1`,
        },
        'movie: author Person with /user/<id> URL'
      );
      assertEquals(
        schema.publisher,
        {
          '@type': 'Organization',
          name: 'Sotoy Film',
          url: DEFAULT_BASE_URL,
        },
        'movie: publisher Sotoy Film'
      );
      assertEquals(
        schema.url,
        `${DEFAULT_BASE_URL}/artikel/review-film-uji`,
        'movie: canonical article URL'
      );
      assertEquals(
        schema.datePublished,
        '2026-05-01T10:00:00.000Z',
        'movie: datePublished uses stable article publish date'
      );

      // Deterministic output: no new Date() fallback.
      const again = buildReviewJsonLd({ article: makeArticle(), film: movieFilm });
      assertEquals(schema, again, 'movie: repeated calls produce identical schema');
      const oldArticle = makeArticle({
        publishedAtTimestamp: '2020-01-02T03:04:05.000Z',
      });
      const oldSchema = buildReviewJsonLd({ article: oldArticle, film: movieFilm });
      assertEquals(
        oldSchema?.datePublished,
        '2020-01-02T03:04:05.000Z',
        'movie: datePublished tracks the article date, never current time'
      );
    }
  }

  // -------------------------------------------------------------------------
  // TVSeries review
  // -------------------------------------------------------------------------
  {
    const schema = buildReviewJsonLd({
      article: makeArticle({
        subCategory: 'reviews',
        category: 'series',
        title: 'Review Serial Uji',
        slug: 'review-serial-uji',
        relatedFilmId: 'film-2',
      }),
      film: { id: 'film-2', title: 'Serial Uji', type: 'series' },
    });
    assert(Boolean(schema), 'series: schema built');
    if (schema) {
      assertEquals(
        (schema.itemReviewed as any)['@type'],
        'TVSeries',
        'series: itemReviewed TVSeries'
      );
      assertEquals((schema.itemReviewed as any).name, 'Serial Uji', 'series: item name');
      assertEquals(
        (schema.itemReviewed as any).url,
        `${DEFAULT_BASE_URL}/film/film-2`,
        'series: falls back to film id when slug missing'
      );
      assertEquals(schema.url, `${DEFAULT_BASE_URL}/artikel/review-serial-uji`, 'series: article url');
    }
  }

  // -------------------------------------------------------------------------
  // Product (gear) review
  // -------------------------------------------------------------------------
  {
    const schema = buildReviewJsonLd({
      article: makeArticle({
        subCategory: 'gear-reviews',
        category: 'cinema-gear',
        title: 'Review Kamera Uji',
        slug: 'review-kamera-uji',
        relatedFilmId: undefined,
        reviewedProduct: { name: 'Kamera Uji', brand: 'Sony' },
        reviewRating: 9,
      }),
    });
    assert(Boolean(schema), 'product: schema built without film');
    if (schema) {
      assertEquals(
        schema.itemReviewed,
        {
          '@type': 'Product',
          name: 'Kamera Uji',
          brand: { '@type': 'Brand', name: 'Sony' },
        },
        'product: itemReviewed Product with brand'
      );
      assertEquals(
        schema.reviewRating,
        { '@type': 'Rating', ratingValue: 9, bestRating: 10, worstRating: 1 },
        'product: reviewRating shape'
      );
      assertEquals(
        schema.url,
        `${DEFAULT_BASE_URL}/artikel/review-kamera-uji`,
        'product: canonical article URL'
      );
    }

    const withoutBrand = buildReviewJsonLd({
      article: makeArticle({
        subCategory: 'gear-reviews',
        category: 'cinema-gear',
        relatedFilmId: undefined,
        reviewedProduct: { name: 'Lensa Uji' },
      }),
    });
    assertEquals(
      withoutBrand?.itemReviewed,
      { '@type': 'Product', name: 'Lensa Uji' },
      'product: brand omitted when absent'
    );
  }

  // -------------------------------------------------------------------------
  // Optional overrides & fallbacks
  // -------------------------------------------------------------------------
  {
    const schema = buildReviewJsonLd({
      article: makeArticle({
        authorId: undefined,
        author: { id: 'author-embedded', name: 'Nama Artikel' },
      }),
      film: movieFilm,
      authorName: 'Nama Live User',
      canonicalUrl: 'https://www.sotoyfilm.my.id/artikel/custom-url',
    });
    assert(Boolean(schema), 'overrides: schema built');
    if (schema) {
      assertEquals(schema.author.name, 'Nama Live User', 'overrides: authorName wins');
      assertEquals(
        schema.author.url,
        `${DEFAULT_BASE_URL}/user/author-embedded`,
        'overrides: author id falls back to author.id'
      );
      assertEquals(
        schema.url,
        'https://www.sotoyfilm.my.id/artikel/custom-url',
        'overrides: canonical URL wins'
      );
    }

    const legacyDate = buildReviewJsonLd({
      article: makeArticle({
        publishedAtTimestamp: undefined,
        publishedAt: '2026-05-01',
      }),
      film: movieFilm,
    });
    assertEquals(
      legacyDate?.datePublished,
      '2026-05-01T00:00:00+07:00',
      'overrides: publishedAt fallback normalized with timezone'
    );
  }

  // -------------------------------------------------------------------------
  // Ineligible inputs return null
  // -------------------------------------------------------------------------
  {
    const inputs: Array<[string, ReviewJsonLdInput | null | undefined]> = [
      ['null input', null],
      ['non-review subcategory', { article: makeArticle({ subCategory: 'news' }), film: movieFilm }],
      ['missing rating', { article: makeArticle({ reviewRating: undefined }), film: movieFilm }],
      ['invalid rating', { article: makeArticle({ reviewRating: 11 }), film: movieFilm }],
      ['missing author', { article: makeArticle({ authorId: undefined, author: null }), film: movieFilm }],
      ['film review without film', { article: makeArticle() }],
      ['film without title', { article: makeArticle(), film: { id: 'film-1' } }],
      [
        'gear without product name',
        {
          article: makeArticle({
            subCategory: 'gear-reviews',
            relatedFilmId: undefined,
            reviewedProduct: { name: '   ' },
          }),
        },
      ],
      [
        'missing publish date',
        {
          article: makeArticle({ publishedAtTimestamp: undefined, publishedAt: undefined }),
          film: movieFilm,
        },
      ],
    ];
    for (const [label, input] of inputs) {
      assertEquals(buildReviewJsonLd(input), null, `ineligible: ${label} -> null`);
    }
  }

  // -------------------------------------------------------------------------
  // Live status gating (emit only live articles)
  // -------------------------------------------------------------------------
  {
    const fixedNow = new Date('2026-06-01T00:00:00.000Z');
    const futureScheduled = buildReviewJsonLd({
      article: makeArticle({
        status: 'scheduled',
        scheduledAt: '2026-06-02T00:00:00.000Z',
      }),
      film: movieFilm,
      now: fixedNow,
    });
    const pastScheduled = buildReviewJsonLd({
      article: makeArticle({
        status: 'scheduled',
        scheduledAt: '2026-05-31T00:00:00.000Z',
      }),
      film: movieFilm,
      now: fixedNow,
    });
    const draft = buildReviewJsonLd({
      article: makeArticle({ status: 'draft' }),
      film: movieFilm,
      now: fixedNow,
    });
    const trash = buildReviewJsonLd({
      article: makeArticle({ status: 'trash' }),
      film: movieFilm,
      now: fixedNow,
    });
    const legacyNoStatus = buildReviewJsonLd({
      article: makeArticle({ status: undefined }),
      film: movieFilm,
      now: fixedNow,
    });

    assertEquals(draft, null, 'live gating: draft review omits Review JSON-LD');
    assertEquals(trash, null, 'live gating: trashed review omits Review JSON-LD');
    assertEquals(
      futureScheduled,
      null,
      'live gating: future scheduled review omits Review JSON-LD'
    );
    assert(Boolean(pastScheduled), 'live gating: past scheduled review emits Review JSON-LD');
    assert(Boolean(legacyNoStatus), 'live gating: legacy article without status is live');
  }

  // -------------------------------------------------------------------------
  // Related film resolution & image
  // -------------------------------------------------------------------------
  {
    const missingRelatedFilmId = buildReviewJsonLd({
      article: makeArticle({ relatedFilmId: undefined }),
      film: movieFilm,
    });
    const blankRelatedFilmId = buildReviewJsonLd({
      article: makeArticle({ relatedFilmId: '   ' }),
      film: movieFilm,
    });
    const mismatchedFilm = buildReviewJsonLd({
      article: makeArticle({ relatedFilmId: 'film-1' }),
      film: { ...movieFilm, id: 'film-other' },
    });
    const missingFilmId = buildReviewJsonLd({
      article: makeArticle({ relatedFilmId: 'film-1' }),
      film: { title: 'Film Uji', slug: 'film-uji', type: 'movie' },
    });

    assertEquals(
      missingRelatedFilmId,
      null,
      'film resolution: missing relatedFilmId omits Review JSON-LD'
    );
    assertEquals(
      blankRelatedFilmId,
      null,
      'film resolution: blank relatedFilmId omits Review JSON-LD'
    );
    assertEquals(
      mismatchedFilm,
      null,
      'film resolution: film id mismatching relatedFilmId omits Review JSON-LD'
    );
    assertEquals(
      missingFilmId,
      null,
      'film resolution: film without id cannot be proven to match relatedFilmId'
    );

    const backdropFallback = buildReviewJsonLd({
      article: makeArticle(),
      film: {
        id: 'film-1',
        title: 'Film Uji',
        slug: 'film-uji',
        type: 'movie',
        poster: '   ',
        backdrop: '/film-uji-backdrop.jpg',
      },
    });
    assertEquals(
      (backdropFallback?.itemReviewed as any)?.image,
      `${DEFAULT_BASE_URL}/film-uji-backdrop.jpg`,
      'film image: backdrop is used when poster is blank'
    );

    const noImage = buildReviewJsonLd({
      article: makeArticle(),
      film: { id: 'film-1', title: 'Film Uji', slug: 'film-uji', type: 'movie' },
    });
    assert(Boolean(noImage), 'film image: missing poster/backdrop still emits Review');
    assert(
      Boolean(noImage) && !('image' in (noImage!.itemReviewed as any)),
      'film image: image is omitted when film has no poster/backdrop'
    );
  }

  // -------------------------------------------------------------------------
  // Real author gating
  // -------------------------------------------------------------------------
  {
    const placeholderAuthor = buildReviewJsonLd({
      article: makeArticle({
        author: { id: 'user-1', name: 'Tim Redaksi' },
      }),
      film: movieFilm,
    });
    const placeholderAuthorWithLiveOverride = buildReviewJsonLd({
      article: makeArticle({
        author: { id: 'user-1', name: 'Tim Redaksi' },
      }),
      film: movieFilm,
      authorName: 'Raka Pratama',
    });
    const missingEmbeddedAuthor = buildReviewJsonLd({
      article: makeArticle({ authorId: 'user-1', author: null }),
      film: movieFilm,
    });

    assertEquals(
      placeholderAuthor,
      null,
      'author: synthetic Tim Redaksi fallback omits Review JSON-LD'
    );
    assertEquals(
      placeholderAuthorWithLiveOverride?.author.name,
      'Raka Pratama',
      'author: real live author name overrides a placeholder snapshot'
    );
    assertEquals(
      missingEmbeddedAuthor,
      null,
      'author: missing embedded author name omits Review JSON-LD'
    );
    assertEquals(normalizeReviewAuthorName('  Redaksi Sotoy Film  '), '', 'author: placeholder normalized to empty');
    assertEquals(normalizeReviewAuthorName('  Kritikus Uji  '), 'Kritikus Uji', 'author: real name trimmed');
  }

  // -------------------------------------------------------------------------
  // Visible score label (must match page + bot body)
  // -------------------------------------------------------------------------
  {
    assertEquals(
      formatReviewScoreLabel(8.5),
      'Skor Sotoy 8.5/10',
      'visible score: decimal score label'
    );
    assertEquals(
      formatReviewScoreLabel(9),
      'Skor Sotoy 9.0/10',
      'visible score: whole score uses one decimal'
    );
    assertEquals(formatReviewScoreLabel(0), null, 'visible score: out-of-range score omitted');
    assertEquals(formatReviewScoreLabel('8.5'), null, 'visible score: string score omitted');
    assertEquals(formatReviewScoreLabel(undefined), null, 'visible score: missing score omitted');
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
};

runTests();
