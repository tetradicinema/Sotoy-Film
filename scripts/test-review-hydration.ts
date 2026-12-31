/**
 * Regression test: hydrate a review article from the real middleware
 * `#seo-prefetch` payload while every Firestore request would hang forever.
 * The client-side Review JSON-LD, visible score badge, and film info box must
 * all survive without the global films list or any network response.
 *
 * Usage:
 *   npm run test:review-hydration
 */

import React from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import middleware from '../middleware.js';
import {
  mapArticleData,
  mapArticleRelatedFilm,
  mergeArticleWithPrefetch,
  readSeoPrefetch,
} from '../src/utils/seoPrefetch.js';
import { buildReviewJsonLd } from '../src/utils/reviewJsonLd.js';
import { buildReviewFilmInfoBox } from '../src/utils/filmInfoBox.js';
import { ScoreBadge } from '../src/components/Common/ScoreBadge.js';
import { ReviewFilmInfoBox } from '../src/components/Common/ReviewFilmInfoBox.js';

let passed = 0;
let failed = 0;

const check = (name: string, ok: boolean, detail?: string) => {
  if (ok) {
    passed++;
    console.log(`PASS ${name}`);
  } else {
    failed++;
    console.error(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
};

const originalFetch = globalThis.fetch;

const ARTICLE_SLUG = 'review-score-article';
const ARTICLE_DOC = {
  name: `projects/test/databases/(default)/documents/articles/${ARTICLE_SLUG}`,
  fields: {
    id: { stringValue: ARTICLE_SLUG },
    title: { stringValue: 'Review Score Article Title' },
    status: { stringValue: 'published' },
    slug: { stringValue: ARTICLE_SLUG },
    excerpt: { stringValue: 'Review score article excerpt.' },
    coverImage: { stringValue: '/review-score-cover.jpg' },
    category: { stringValue: 'movies' },
    subCategory: { stringValue: 'reviews' },
    relatedFilmId: { stringValue: 'film-review-1' },
    reviewRating: { doubleValue: 8.5 },
    reviewedProduct: {
      mapValue: {
        fields: {
          name: { stringValue: 'Kamera Review Fixture' },
          brand: { stringValue: 'Sony' },
          secret: { stringValue: 'hidden-product-secret' },
        },
      },
    },
    authorId: { stringValue: 'author-1' },
    publishedAt: { stringValue: '2026-10-22T09:30:00.000Z' },
    content: { stringValue: 'Review score article body.' },
    author: {
      mapValue: {
        fields: {
          name: { stringValue: 'Raka Pratama' },
          email: { stringValue: 'private-author@example.com' },
        },
      },
    },
  },
};

const RELATED_FILM_DOC = {
  name: 'projects/test/databases/(default)/documents/films/film-review-1',
  fields: {
    title: { stringValue: 'Film Review Fixture' },
    slug: { stringValue: 'film-review-fixture' },
    type: { stringValue: 'movie' },
    year: { integerValue: '2026' },
    poster: { stringValue: '/film-review-poster.jpg' },
    backdrop: { stringValue: '/film-review-backdrop.jpg' },
    synopsis: { stringValue: 'Film fixture synopsis.' },
    director: { stringValue: 'Sutradara Fixture' },
    writer: { stringValue: 'Penulis Fixture' },
    duration: { stringValue: '2j 12m' },
    releaseDate: { stringValue: '2026-07-12' },
    studio: { stringValue: 'Studio Fixture' },
    genres: {
      arrayValue: {
        values: [{ stringValue: 'Sci-Fi' }, { stringValue: 'Thriller' }],
      },
    },
    whereToWatch: {
      arrayValue: {
        values: [
          {
            mapValue: {
              fields: {
                platform: { stringValue: 'Netflix' },
                type: { stringValue: 'stream' },
                badgeColor: { stringValue: '#e50914' },
              },
            },
          },
        ],
      },
    },
    cast: {
      arrayValue: {
        values: [
          { stringValue: 'Pemeran 1' },
          { stringValue: 'Pemeran 2' },
          { stringValue: 'Pemeran 3' },
        ],
      },
    },
    trailerUrl: { stringValue: 'https://www.youtube.com/watch?v=fixture123' },
    trailerTitle: { stringValue: 'Trailer Fixture' },
  },
};

const AUTHOR_DOC = {
  name: 'projects/test/databases/(default)/documents/users/author-1',
  fields: {
    name: { stringValue: 'Raka Pratama' },
    avatar: { stringValue: '/raka.jpg' },
    email: { stringValue: 'private-author@example.com' },
  },
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const middlewareFetch = async (url: string | URL | Request): Promise<Response> => {
  const urlStr = String(url);

  if (urlStr.includes('/index.html')) {
    return new Response(
      '<!doctype html><html><head><title>Sotoy Film</title></head><body><div id="root"></div></body></html>',
      { status: 200, headers: { 'content-type': 'text/html' } }
    );
  }

  if (urlStr.includes(':runQuery')) {
    // Let entity lookup fall through to the direct document GET.
    return jsonResponse([]);
  }

  if (urlStr.includes(`/documents/articles/${ARTICLE_SLUG}`)) {
    return jsonResponse(ARTICLE_DOC);
  }
  if (urlStr.includes('/documents/films/film-review-1')) {
    return jsonResponse(RELATED_FILM_DOC);
  }
  if (urlStr.includes('/documents/users/author-1')) {
    return jsonResponse(AUTHOR_DOC);
  }

  return jsonResponse({ error: { code: 404, message: 'Not found' } }, 404);
};

function renderReviewUi(
  article: NonNullable<ReturnType<typeof mapArticleData>>,
  film: NonNullable<ReturnType<typeof mapArticleRelatedFilm>>,
  canonicalUrl: string
) {
  const reviewSchema = buildReviewJsonLd({
    article,
    film,
    canonicalUrl,
  });
  const filmInfoBox = buildReviewFilmInfoBox(article, film);
  const badgeHtml = reviewSchema
    ? renderToString(
        React.createElement(ScoreBadge, {
          id: 'article-review-score',
          score: reviewSchema.reviewRating.ratingValue,
          label: 'Skor Sotoy',
        })
      )
    : '';
  const infoBoxHtml = filmInfoBox
    ? renderToString(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(ReviewFilmInfoBox, { model: filmInfoBox })
        )
      )
    : '';
  return { reviewSchema, badgeHtml, infoBoxHtml };
}

const run = async () => {
  globalThis.fetch = middlewareFetch as typeof fetch;

  const response = await middleware(
    new Request(`https://www.sotoyfilm.my.id/artikel/${ARTICLE_SLUG}`, {
      method: 'GET',
      headers: {
        'user-agent':
          'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      },
    })
  );
  const html = await response.text();
  const scriptMatch = new RegExp(
    `<script id="seo-prefetch" type="application/json">([\\s\\S]*?)<\\/script>`
  ).exec(html);

  check(
    'real middleware response contains the seo-prefetch payload',
    response.status === 200 && Boolean(scriptMatch?.[1])
  );

  const serializedPayload = scriptMatch?.[1] || '';
  const fakeDocument = {
    querySelector: (selector: string) =>
      selector === '#seo-prefetch' ? { textContent: serializedPayload } : null,
  } as unknown as Document;

  // Firestore never responds from this point on: the page must hydrate purely
  // from the prefetched payload.
  let hangingNetworkCalls = 0;
  globalThis.fetch = ((() => {
    hangingNetworkCalls++;
    return new Promise<Response>(() => {});
  }) as unknown) as typeof fetch;

  const prefetchedRaw = readSeoPrefetch('article', ARTICLE_SLUG, fakeDocument);
  check(
    'prefetch payload carries reviewRating, reviewedProduct and relatedFilmId',
    prefetchedRaw?.reviewRating === 8.5 &&
      prefetchedRaw?.reviewedProduct?.name === 'Kamera Review Fixture' &&
      prefetchedRaw?.reviewedProduct?.brand === 'Sony' &&
      prefetchedRaw?.reviewedProduct?.secret === undefined &&
      prefetchedRaw?.relatedFilmId === 'film-review-1'
  );
  check(
    'prefetch payload embeds the resolved film without private fields',
    prefetchedRaw?.relatedFilm?.id === 'film-review-1' &&
      prefetchedRaw?.relatedFilm?.title === 'Film Review Fixture' &&
      !serializedPayload.includes('private-author@example.com') &&
      !serializedPayload.includes('hidden-product-secret')
  );

  const prefetchedArticle = prefetchedRaw
    ? mapArticleData(prefetchedRaw, ARTICLE_SLUG)
    : null;
  const prefetchedFilm = prefetchedRaw ? mapArticleRelatedFilm(prefetchedRaw) : null;
  check(
    'client maps the prefetched article and embedded film',
    prefetchedArticle?.reviewRating === 8.5 &&
      prefetchedArticle.relatedFilmId === 'film-review-1' &&
      prefetchedFilm?.id === 'film-review-1' &&
      prefetchedFilm.title === 'Film Review Fixture'
  );

  const canonicalUrl = `https://www.sotoyfilm.my.id/artikel/${ARTICLE_SLUG}`;

  // Case 1: Firestore never populated AppContext, so the page relies solely on
  // the prefetched article + embedded film.
  {
    const resolvedArticle = mergeArticleWithPrefetch(null, prefetchedArticle);
    const ui =
      resolvedArticle && prefetchedFilm
        ? renderReviewUi(resolvedArticle, prefetchedFilm, canonicalUrl)
        : { reviewSchema: null, badgeHtml: '', infoBoxHtml: '' };
    check(
      'Review JSON-LD remains after hydration from prefetch only',
      ui.reviewSchema?.['@type'] === 'Review' &&
        ui.reviewSchema?.reviewRating?.ratingValue === 8.5 &&
        ui.reviewSchema?.itemReviewed?.name === 'Film Review Fixture' &&
        ui.reviewSchema?.itemReviewed?.url ===
          'https://www.sotoyfilm.my.id/film/film-review-fixture'
    );
    check(
      'Review JSON-LD director matches film from hydration',
      ui.reviewSchema?.itemReviewed?.director?.name === 'Sutradara Fixture'
    );
    check(
      'Review JSON-LD dateCreated matches film release date from hydration',
      ui.reviewSchema?.itemReviewed?.dateCreated === '2026-07-12'
    );
    check(
      'Skor Sotoy badge remains after hydration from prefetch only',
      ui.badgeHtml.includes('id="article-review-score"') &&
        ui.badgeHtml.includes('Skor Sotoy') &&
        ui.badgeHtml.includes('8.5')
    );
    check(
      'film info box remains after hydration from prefetch only',
      ui.infoBoxHtml.includes('id="review-film-info-box"') &&
        ui.infoBoxHtml.includes('Film Review Fixture') &&
        ui.infoBoxHtml.includes('Sutradara Fixture') &&
        ui.infoBoxHtml.includes('Review Score Article Title') === false &&
        ui.infoBoxHtml.includes('8.5')
    );
  }

  // Case 2: a stale list projection exists in context without review fields or
  // body. Merging the prefetch must keep the Review UI intact.
  {
    const staleListArticle = mapArticleData(
      {
        id: ARTICLE_SLUG,
        slug: ARTICLE_SLUG,
        title: 'Review Score Article Title',
        excerpt: 'Review score article excerpt.',
        category: 'movies',
        subCategory: 'reviews',
        status: 'published',
        authorId: 'author-1',
        author: { name: 'Raka Pratama' },
        publishedAt: '2026-10-22T09:30:00.000Z',
      },
      ARTICLE_SLUG
    );
    const merged = mergeArticleWithPrefetch(staleListArticle, prefetchedArticle);
    const ui =
      merged && prefetchedFilm
        ? renderReviewUi(merged, prefetchedFilm, canonicalUrl)
        : { reviewSchema: null, badgeHtml: '', infoBoxHtml: '' };
    check(
      'merging prefetch into a stale list article keeps Review, badge and info box',
      merged?.content === 'Review score article body.' &&
        merged?.reviewRating === 8.5 &&
        merged?.relatedFilmId === 'film-review-1' &&
        ui.reviewSchema?.['@type'] === 'Review' &&
        ui.badgeHtml.includes('id="article-review-score"') &&
        ui.infoBoxHtml.includes('id="review-film-info-box"')
    );
    check(
      'merge does not mutate the stale context article',
      staleListArticle.reviewRating === undefined &&
        staleListArticle.relatedFilmId === undefined &&
        staleListArticle.content === ''
    );
  }

  // Case 3: navigating to a different slug must never reuse the old payload.
  check(
    'prefetch payload is not reused for another article slug',
    readSeoPrefetch('article', 'another-article', fakeDocument) === null
  );

  check(
    'hydration path made zero Firestore/network calls while fetch hangs',
    hangingNetworkCalls === 0
  );

  globalThis.fetch = originalFetch;

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
};

run().catch(error => {
  globalThis.fetch = originalFetch;
  console.error('Review hydration test suite failed unexpectedly:', error);
  process.exit(1);
});
