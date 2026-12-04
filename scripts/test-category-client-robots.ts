import {
  countArticlesByCategory,
  resolveClientCategoryRobots,
  resolveCategoryIndexing,
  CATEGORY_NOINDEX_ROBOTS,
  type CategoryCountSummary,
} from '../src/utils/categoryIndexing';
import {
  CATEGORY_SLUGS,
  getCategoryContent,
  isKnownCategory,
  normalizeCategorySlug,
} from '../src/content/categoryPages';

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

const now = new Date('2026-12-04T00:00:00Z').getTime();

type Fixture = { category: string; subCategory: string; count: number };

/**
 * Live collection as of this investigation: 116 published articles.
 * movies 89 (news 59, lists 9, reviews 21), series 12 (news 6, lists 3,
 * reviews 3), animation 7 (news 6, lists 1), cinema-gear 4 (gear-news 4),
 * film-studies 4 (directing 2, post-production 2).
 */
const FIXTURE: Fixture[] = [
  { category: 'movies', subCategory: 'news', count: 59 },
  { category: 'movies', subCategory: 'lists', count: 9 },
  { category: 'movies', subCategory: 'reviews', count: 21 },
  { category: 'series', subCategory: 'news', count: 6 },
  { category: 'series', subCategory: 'lists', count: 3 },
  { category: 'series', subCategory: 'reviews', count: 3 },
  { category: 'animation', subCategory: 'news', count: 6 },
  { category: 'animation', subCategory: 'lists', count: 1 },
  { category: 'cinema-gear', subCategory: 'gear-news', count: 4 },
  { category: 'film-studies', subCategory: 'directing', count: 2 },
  { category: 'film-studies', subCategory: 'post-production', count: 2 },
];

const fixtureArticles = FIXTURE.flatMap(group =>
  Array.from({ length: group.count }, () => ({
    status: 'published',
    category: group.category,
    subCategory: group.subCategory,
  }))
);

const counts: CategoryCountSummary = countArticlesByCategory(
  fixtureArticles,
  normalizeCategorySlug,
  now
);

// --- Full-count derivation -------------------------------------------------
assert(counts.hubs.movies === 89, 'movies hub count is 89');
assert(counts.hubs.series === 12, 'series hub count is 12');
assert(counts.hubs.animation === 7, 'animation hub count is 7');
assert(counts.hubs['cinema-gear'] === 4, 'cinema-gear hub count is 4');
assert(counts.hubs['film-studies'] === 4, 'film-studies hub count is 4');
assert(counts.subs['movies/news'] === 59, 'movies/news is 59');
assert(counts.subs['movies/lists'] === 9, 'movies/lists is 9');
assert(counts.subs['movies/reviews'] === 21, 'movies/reviews is 21');
assert(counts.subs['series/news'] === 6, 'series/news is 6');
assert(counts.subs['series/lists'] === 3, 'series/lists is 3');
assert(counts.subs['series/reviews'] === 3, 'series/reviews is 3');
assert(counts.subs['animation/news'] === 6, 'animation/news is 6');
assert(counts.subs['animation/lists'] === 1, 'animation/lists is 1');
assert(counts.subs['cinema-gear/gear-news'] === 4, 'cinema-gear/gear-news is 4');
assert(counts.subs['film-studies/directing'] === 2, 'film-studies/directing is 2');
assert(
  counts.subs['film-studies/post-production'] === 2,
  'film-studies/post-production is 2'
);

const total = Object.values(counts.hubs).reduce((sum, n) => sum + n, 0);
assert(total === 116, 'fixture totals 116 published articles');

// --- Client robots decision with full counts ------------------------------
const hubRobots = (hub: string) =>
  resolveClientCategoryRobots({
    status: 'ready',
    isHub: true,
    hubCount: counts.hubs[hub],
  });

assert(hubRobots('movies') === undefined, 'ready movies hub emits no robots tag');
assert(hubRobots('series') === undefined, 'ready series hub emits no robots tag');
assert(
  hubRobots('animation') === undefined,
  'ready animation hub emits no robots tag'
);
assert(
  hubRobots('cinema-gear') === undefined,
  'ready cinema-gear hub emits no robots tag'
);
assert(
  hubRobots('film-studies') === undefined,
  'ready film-studies hub emits no robots tag'
);

const subRobots = (hub: string, sub: string) =>
  resolveClientCategoryRobots({
    status: 'ready',
    isHub: false,
    hubCount: counts.hubs[hub],
    subCount: counts.subs[`${hub}/${sub}`],
  });

assert(
  subRobots('series', 'news') === undefined,
  'series/news (6 of 12) is indexable, no client tag'
);
assert(
  subRobots('series', 'lists') === undefined,
  'series/lists (3 of 12) is indexable, no client tag'
);
assert(
  subRobots('series', 'reviews') === undefined,
  'series/reviews (3 of 12) is indexable, no client tag'
);
assert(
  subRobots('animation', 'news') === undefined,
  'animation/news (6 of 7) is indexable, no client tag'
);
assert(
  subRobots('animation', 'lists') === CATEGORY_NOINDEX_ROBOTS,
  'animation/lists (1 of 7) emits noindex'
);
assert(
  subRobots('film-studies', 'directing') === CATEGORY_NOINDEX_ROBOTS,
  'film-studies/directing (2 of 4) emits noindex'
);
assert(
  subRobots('film-studies', 'post-production') === CATEGORY_NOINDEX_ROBOTS,
  'film-studies/post-production (2 of 4) emits noindex'
);
assert(
  subRobots('cinema-gear', 'gear-reviews') === CATEGORY_NOINDEX_ROBOTS,
  'an empty sub-category emits noindex'
);

// A sub holding every article in its hub duplicates the hub and stays noindex.
assert(
  resolveCategoryIndexing({ isHub: false, subCount: 4, hubCount: 4 }).indexable ===
    false,
  'sub equal to its hub is noindex'
);
assert(
  resolveClientCategoryRobots({
    status: 'ready',
    isHub: false,
    hubCount: 4,
    subCount: 4,
  }) === CATEGORY_NOINDEX_ROBOTS,
  'sub equal to its hub emits noindex'
);

// The client never renders "index, follow"; indexable pages emit nothing.
for (const hub of Object.keys(CATEGORY_SLUGS)) {
  assert(
    resolveClientCategoryRobots({
      status: 'ready',
      isHub: true,
      hubCount: counts.hubs[hub],
    }) !== 'index, follow',
    `${hub} never emits index, follow client-side`
  );
}

// --- Loading / error fail open --------------------------------------------
const pendingScenarios = [
  { label: 'loading', status: 'loading' as const },
  { label: 'error', status: 'error' as const },
];

for (const scenario of pendingScenarios) {
  assert(
    resolveClientCategoryRobots({
      status: scenario.status,
      isHub: true,
      hubCount: 0,
    }) === undefined,
    `${scenario.label} hub emits no robots tag (fail open)`
  );
  assert(
    resolveClientCategoryRobots({
      status: scenario.status,
      isHub: false,
      hubCount: 12,
      subCount: 0,
    }) === undefined,
    `${scenario.label} sub emits no robots tag (fail open)`
  );
  assert(
    resolveClientCategoryRobots({
      status: scenario.status,
      isHub: true,
      hubCount: 89,
    }) === undefined,
    `${scenario.label} indexable hub still emits no robots tag`
  );
}

// --- Taxonomy-only 404 -----------------------------------------------------
assert(
  getCategoryContent('series', 'bogus-sub') === null,
  'unknown sub-category resolves to null from taxonomy alone'
);
assert(
  isKnownCategory('series', 'bogus-sub') === false,
  'unknown sub-category is not a known category without article data'
);
assert(
  getCategoryContent('series') !== null,
  'known hub resolves without reading any articles'
);
assert(
  normalizeCategorySlug('anime') === 'animation' &&
    normalizeCategorySlug('animasi') === 'animation',
  'legacy anime/animasi normalize to animation'
);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
