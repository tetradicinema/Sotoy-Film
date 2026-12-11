/**
 * Regression test for the shared category sitemap selection.
 *
 * Uses the exact published counts from the bug report:
 *   movies 42 (news 24, lists 5, reviews 13)
 *   series 3 (news 1, lists 2, reviews 0)
 *   animation 3 (news 3)
 *   cinema-gear 2
 *   film-studies 3 (directing 1, post-production 2)
 *
 * Expected: only the movies hub + its three subs, the series, animation and
 * film-studies hubs. Every series sub, animation/news and cinema-gear (hub and
 * subs) must be excluded.
 *
 * Usage:
 *   npx tsx scripts/test-sitemap-category-selection.ts
 */

import {
  countArticlesByCategory,
  resolveCategoryIndexing,
  selectIndexableCategories,
} from '../src/utils/categoryIndexing';
import { CATEGORY_SLUGS, normalizeCategorySlug } from '../src/content/categoryPages';
import { getStaticItems } from '../api/sitemap.js';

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

const EXPECTED_COUNTS = {
  hubs: {
    movies: 42,
    series: 3,
    animation: 3,
    'cinema-gear': 2,
    'film-studies': 3,
  },
  subs: {
    'movies/news': 24,
    'movies/lists': 5,
    'movies/reviews': 13,
    'series/news': 1,
    'series/lists': 2,
    'series/reviews': 0,
    'animation/news': 3,
    'film-studies/directing': 1,
    'film-studies/post-production': 2,
  },
};

const flatten = (selection: ReturnType<typeof selectIndexableCategories>): string[] => [
  ...selection.hubs,
  ...Object.entries(selection.subs).flatMap(([hub, subs]) =>
    subs.map(sub => `${hub}/${sub}`)
  ),
];

const EXPECTED_INCLUDED = [
  'movies',
  'movies/news',
  'movies/lists',
  'movies/reviews',
  'series',
  'animation',
  'film-studies',
];

const run = () => {
  console.log('Running Sitemap Category Selection Tests...\n');

  // -------------------------------------------------------------------------
  // Strict path: counts are known.
  // -------------------------------------------------------------------------
  const strict = selectIndexableCategories(EXPECTED_COUNTS, CATEGORY_SLUGS, true);
  const included = flatten(strict);

  assert(
    JSON.stringify([...included].sort()) ===
      JSON.stringify([...EXPECTED_INCLUDED].sort()),
    `strict counts select exactly the expected categories (${included.join(', ')})`
  );

  assert(
    !included.some(key => key.startsWith('series/')),
    'every series sub-category is excluded (1, 2 and 0 published)'
  );
  assert(
    !included.includes('animation/news'),
    'animation/news is excluded because its count equals the hub total (3 = 3)'
  );
  assert(
    !included.includes('cinema-gear'),
    'cinema-gear hub is excluded below the 3-article threshold (2)'
  );
  assert(
    !included.some(key => key.startsWith('cinema-gear/')),
    'every cinema-gear sub-category is excluded'
  );
  assert(
    !included.includes('film-studies/directing') &&
      !included.includes('film-studies/post-production'),
    'film-studies subs below 3 are excluded while the hub stays'
  );

  // -------------------------------------------------------------------------
  // Missing keys with a successful read mean zero, not fail-open.
  // -------------------------------------------------------------------------
  const missing = selectIndexableCategories(
    { hubs: { movies: 5 }, subs: {} },
    { movies: ['news', 'lists', 'reviews'] },
    true
  );
  assert(
    JSON.stringify(missing.hubs) === JSON.stringify(['movies']),
    'a known hub count still emits the hub'
  );
  assert(
    JSON.stringify(missing.subs.movies) === JSON.stringify([]),
    'missing/zero sub counts are excluded when the article read succeeded'
  );

  const missingHub = selectIndexableCategories(
    { hubs: {}, subs: { 'series/news': 5 } },
    { series: ['news'] },
    true
  );
  assert(
    missingHub.hubs.length === 0 && Object.keys(missingHub.subs).length === 0,
    'a missing hub count is treated as zero and its subs are excluded'
  );

  // -------------------------------------------------------------------------
  // Fail-open path: only when the article read itself failed.
  // -------------------------------------------------------------------------
  const failOpen = selectIndexableCategories(EXPECTED_COUNTS, CATEGORY_SLUGS, false);
  const allHubs = Object.keys(CATEGORY_SLUGS);
  const allSubs = Object.entries(CATEGORY_SLUGS).flatMap(([hub, subs]) =>
    subs.map(sub => `${hub}/${sub}`)
  );

  assert(
    JSON.stringify(failOpen.hubs) === JSON.stringify(allHubs),
    'fail-open keeps every hub'
  );
  assert(
    JSON.stringify(flatten(failOpen)) ===
      JSON.stringify([...allHubs, ...allSubs]),
    'fail-open keeps every hub and sub when counts are unavailable'
  );

  // -------------------------------------------------------------------------
  // Beyond the first 300 documents: a hub that only crosses the 3-article
  // threshold on page 2 must be selected by the sitemap and by the middleware
  // from the same complete counts.
  // -------------------------------------------------------------------------
  const firstPageArticles = Array.from({ length: 300 }, () => ({
    status: 'published',
    category: 'movies',
    subCategory: 'news',
  }));
  const secondPageArticles = [
    ...Array.from({ length: 3 }, () => ({
      status: 'published',
      category: 'cinema-gear',
      subCategory: 'gear-news',
    })),
    ...Array.from({ length: 147 }, () => ({
      status: 'published',
      category: 'movies',
      subCategory: 'news',
    })),
  ];

  const completeCounts = countArticlesByCategory(
    [...firstPageArticles, ...secondPageArticles],
    normalizeCategorySlug
  );
  const beyondFirstPage = selectIndexableCategories(
    completeCounts,
    CATEGORY_SLUGS,
    true
  );
  const middlewareDecision = resolveCategoryIndexing({
    isHub: true,
    hubCount: completeCounts.hubs['cinema-gear'],
  });

  assert(
    beyondFirstPage.hubs.includes('cinema-gear'),
    'sitemap selects a hub found only beyond the first 300 articles'
  );
  assert(
    beyondFirstPage.hubs.includes('cinema-gear') ===
      middlewareDecision.indexable,
    'sitemap and middleware agree on the beyond-300 hub decision'
  );

  const firstPageOnly = selectIndexableCategories(
    countArticlesByCategory(firstPageArticles, normalizeCategorySlug),
    CATEGORY_SLUGS,
    true
  );
  assert(
    !firstPageOnly.hubs.includes('cinema-gear'),
    'the same hub is absent when only the first 300 articles are counted'
  );

  // The live sitemap must never advertise the noindex utility pages.
  const staticLinks = getStaticItems().map(item => item.link);
  assert(
    !staticLinks.some(link => link.endsWith('/panduan')),
    'sitemap static routes exclude /panduan'
  );
  assert(
    !staticLinks.some(link => link.endsWith('/panduan-leaderboard')),
    'sitemap static routes exclude /panduan-leaderboard'
  );

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
};

run();
