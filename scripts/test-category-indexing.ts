import {
  countArticlesByCategory,
  getCategoryRobots,
  isArticleCounted,
  isHubIndexable,
  isSubCategoryIndexable,
  normalizeCategoryCounts,
  resolveCategoryIndexing,
  resolveClientCategoryRobots,
  selectIndexableCategories,
  CATEGORY_INDEX_ROBOTS,
  CATEGORY_NOINDEX_ROBOTS,
} from '../src/utils/categoryIndexing';
import { CATEGORY_SLUGS, normalizeCategorySlug } from '../src/content/categoryPages';
import {
  clearSeoListsCache,
  fetchCategoryArticleData,
} from '../src/lib/edge/firestoreRest';

let passed = 0;
let failed = 0;

const assert = (condition: boolean, message: string) => {
  if (condition) {
    passed++;
    console.log(`✓ ${message}`);
  } else {
    failed++;
    console.error(`✗ ${message}`);
  }
};

// Hub threshold is exactly 3.
assert(!isHubIndexable(0), 'hub with 0 articles is noindex');
assert(!isHubIndexable(2), 'hub with 2 articles is noindex');
assert(isHubIndexable(3), 'hub with 3 articles is indexable');
assert(isHubIndexable(24), 'hub with 24 articles is indexable');

// Sub-category needs 3+ AND fewer than the parent hub total.
assert(!isSubCategoryIndexable(0, 10), 'sub with 0 articles is noindex');
assert(!isSubCategoryIndexable(2, 10), 'sub with 2 articles is noindex');
assert(isSubCategoryIndexable(3, 10), 'sub with 3 of 10 hub articles is indexable');
assert(
  isSubCategoryIndexable(24, 30),
  'sub with 24 of 30 hub articles is indexable'
);
assert(
  !isSubCategoryIndexable(3, 3),
  'sub whose count equals the hub total is noindex (duplicate hub)'
);
assert(
  !isSubCategoryIndexable(10, 10),
  'sub with the whole hub is noindex regardless of size'
);

// Fail-open: an unavailable count must not deindex a page.
assert(isHubIndexable(null), 'missing hub count fails open');
assert(isHubIndexable(undefined), 'undefined hub count fails open');
assert(isHubIndexable(NaN), 'NaN hub count fails open');
assert(isSubCategoryIndexable(null, null), 'missing sub count fails open');
assert(
  isSubCategoryIndexable(5, null),
  'missing hub total fails open when the sub count qualifies'
);
assert(
  !isSubCategoryIndexable(2, null),
  'a known sub count below the threshold stays noindex even without a hub total'
);

// Successful reads normalize missing keys to zero: a known sub with no
// articles is noindex. This is the client `ready` state, not fail-open.
const normalizedReady = normalizeCategoryCounts(
  {
    hubs: { 'cinema-gear': 4 },
    subs: { 'cinema-gear/gear-news': 4 },
  },
  CATEGORY_SLUGS
);
assert(
  normalizedReady.hubs['cinema-gear'] === 4,
  'normalized ready counts keep the fetched hub total'
);
assert(
  normalizedReady.subs['cinema-gear/gear-reviews'] === 0,
  'normalized ready counts default a missing sub key to zero'
);
assert(
  normalizeCategoryCounts({ hubs: {}, subs: {} }, CATEGORY_SLUGS).hubs.movies === 0,
  'normalized ready counts default a missing hub total to zero'
);
assert(
  resolveClientCategoryRobots({
    status: 'ready',
    isHub: false,
    hubCount: normalizedReady.hubs['cinema-gear'],
    subCount: normalizedReady.subs['cinema-gear/gear-reviews'],
  }) === CATEGORY_NOINDEX_ROBOTS,
  'ready client robots mark an empty normalized sub noindex'
);
assert(
  resolveClientCategoryRobots({
    status: 'loading',
    isHub: false,
    hubCount: normalizedReady.hubs['cinema-gear'],
    subCount: normalizedReady.subs['cinema-gear/gear-reviews'],
  }) === undefined,
  'loading client robots still fail open for the same empty sub'
);

// Robots directives must agree between meta and X-Robots-Tag.
assert(
  getCategoryRobots(true) === CATEGORY_INDEX_ROBOTS &&
    CATEGORY_INDEX_ROBOTS === 'index, follow',
  'indexable robots is "index, follow"'
);
assert(
  getCategoryRobots(false) === CATEGORY_NOINDEX_ROBOTS &&
    CATEGORY_NOINDEX_ROBOTS === 'noindex, follow',
  'non-indexable robots is "noindex, follow"'
);

// Convenience wrapper mirrors the hub/sub rules.
assert(
  resolveCategoryIndexing({ isHub: true, hubCount: 3 }).indexable,
  'resolveCategoryIndexing marks a 3-article hub indexable'
);
assert(
  !resolveCategoryIndexing({ isHub: false, subCount: 3, hubCount: 3 }).indexable,
  'resolveCategoryIndexing marks a sub equal to its hub noindex'
);

// Published-article filter: drafts, trash, and future scheduled are excluded.
const now = new Date('2026-12-03T00:00:00Z').getTime();
assert(isArticleCounted({ status: 'published' }, now), 'published counts');
assert(!isArticleCounted({ status: 'draft' }, now), 'draft is excluded');
assert(!isArticleCounted({ status: 'trash' }, now), 'trash is excluded');
assert(
  !isArticleCounted(
    { status: 'scheduled', scheduledAt: '2026-12-04T00:00:00Z' },
    now
  ),
  'future scheduled is excluded'
);
assert(
  isArticleCounted(
    { status: 'scheduled', scheduledAt: '2026-12-02T00:00:00Z' },
    now
  ),
  'past scheduled counts'
);
assert(
  !isArticleCounted({ status: 'scheduled' }, now),
  'scheduled without a date is excluded'
);

// Counting normalizes legacy anime/animasi and keys subs as hub/sub.
const counts = countArticlesByCategory(
  [
    { status: 'published', category: 'anime', subCategory: 'news' },
    { status: 'published', category: 'animasi', subCategory: 'lists' },
    { status: 'draft', category: 'movies', subCategory: 'reviews' },
    { status: 'published', category: 'movies', subCategory: 'reviews' },
    { status: 'published', category: 'movies', subCategory: 'reviews' },
  ],
  normalizeCategorySlug,
  now
);
assert(counts.hubs.animation === 2, 'legacy anime/animasi collapse into animation');
assert(counts.subs['animation/news'] === 1, 'animation/news sub count is correct');
assert(counts.subs['animation/lists'] === 1, 'animation/lists sub count is correct');
assert(counts.hubs.movies === 2, 'draft articles are not counted');
assert(counts.subs['movies/reviews'] === 2, 'movies/reviews sub count is correct');

/**
 * Regression: a category that crosses the 3-article threshold only after the
 * first 300 documents must be counted by the middleware exactly as the sitemap
 * counts it. An incomplete scan must keep the legacy first-page decision.
 */
async function runBeyondFirstPageParityTest(): Promise<void> {
  const realFetch = globalThis.fetch;

  const article = (id: string, category: string, subCategory: string) => ({
    id,
    slug: id,
    title: `Article ${id}`,
    status: 'published',
    category,
    subCategory,
    publishedAtTimestamp: '2026-11-01T00:00:00.000Z',
  });

  const encode = (item: ReturnType<typeof article>) => ({
    name: `projects/test/databases/(default)/documents/articles/${item.id}`,
    fields: {
      id: { stringValue: item.id },
      slug: { stringValue: item.slug },
      title: { stringValue: item.title },
      status: { stringValue: item.status },
      category: { stringValue: item.category },
      subCategory: { stringValue: item.subCategory },
      publishedAtTimestamp: { stringValue: item.publishedAtTimestamp },
    },
  });

  const firstPageArticles = Array.from({ length: 300 }, (_, index) =>
    article(`movie-${index + 1}`, 'movies', 'news')
  );
  const secondPageArticles = [
    ...Array.from({ length: 3 }, (_, index) =>
      article(`gear-${index + 1}`, 'cinema-gear', 'gear-news')
    ),
    ...Array.from({ length: 147 }, (_, index) =>
      article(`movie-${301 + index}`, 'movies', 'news')
    ),
  ];

  const pageFor = (offset: number) =>
    (offset === 0
      ? firstPageArticles
      : offset === 300
        ? secondPageArticles
        : []
    ).map(item => ({ document: encode(item) }));

  let failAfterFirstPage = false;
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = String(input);
    if (url.includes(':runQuery')) {
      let structuredQuery: any = null;
      try {
        structuredQuery = JSON.parse(String(init?.body || '{}')).structuredQuery;
      } catch {
        structuredQuery = null;
      }
      const offset = Number(structuredQuery?.offset) || 0;
      if (failAfterFirstPage && offset >= 300) {
        return new Response(JSON.stringify({ error: { code: 503 } }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(pageFor(offset)), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({}), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  // Middleware path: counts come from the complete article scan.
  clearSeoListsCache();
  const middlewareData = await fetchCategoryArticleData();
  assert(middlewareData !== null, 'complete category scan returns data');
  assert(
    middlewareData?.counts.hubs['cinema-gear'] === 3,
    'middleware counts the hub article beyond the first 300'
  );
  const middlewareDecision = resolveCategoryIndexing({
    isHub: true,
    hubCount: middlewareData?.counts.hubs['cinema-gear'],
  });
  assert(
    middlewareDecision.indexable,
    'middleware marks the beyond-300 hub indexable'
  );

  // A first-page-only count would still see zero and exclude the hub: this is
  // the disagreement the complete scan fixes.
  const firstPageCounts = countArticlesByCategory(
    firstPageArticles,
    normalizeCategorySlug
  );
  const firstPageSelection = selectIndexableCategories(
    firstPageCounts,
    CATEGORY_SLUGS,
    true
  );
  assert(
    !firstPageSelection.hubs.includes('cinema-gear'),
    'first page alone would exclude the beyond-300 hub'
  );

  // Sitemap path: the same complete article set, same shared helper.
  const completeCounts = countArticlesByCategory(
    [...firstPageArticles, ...secondPageArticles],
    normalizeCategorySlug
  );
  const sitemapSelection = selectIndexableCategories(
    completeCounts,
    CATEGORY_SLUGS,
    true
  );
  assert(
    sitemapSelection.hubs.includes('cinema-gear'),
    'sitemap selects the beyond-300 hub from complete counts'
  );
  assert(
    sitemapSelection.hubs.includes('cinema-gear') ===
      middlewareDecision.indexable,
    'sitemap and middleware agree on the beyond-300 hub decision'
  );

  // Incomplete scan (later page fails): keep today's first-page behaviour; the
  // partial read must not introduce a new failure mode or a new downgrade.
  clearSeoListsCache();
  failAfterFirstPage = true;
  const realWarn = console.warn;
  console.warn = () => {};
  const fallbackData = await fetchCategoryArticleData();
  console.warn = realWarn;
  const normalizedFallback = normalizeCategoryCounts(
    fallbackData?.counts || { hubs: {}, subs: {} },
    CATEGORY_SLUGS
  );
  assert(
    normalizedFallback.hubs['cinema-gear'] === 0,
    'incomplete scan falls back to the legacy first-page counts'
  );
  assert(
    !resolveCategoryIndexing({
      isHub: true,
      hubCount: normalizedFallback.hubs['cinema-gear'],
    }).indexable,
    'incomplete scan keeps the legacy noindex decision'
  );

  globalThis.fetch = realFetch;
  clearSeoListsCache();
}

runBeyondFirstPageParityTest().then(() => {
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
});
