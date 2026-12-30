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

import { buildReviewJsonLd, type ReviewJsonLdInput } from '../src/utils/reviewJsonLd.js';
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
          url: `${DEFAULT_BASE_URL}/film/film-uji`,
        },
        'movie: itemReviewed Movie with film URL'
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

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
};

runTests();
