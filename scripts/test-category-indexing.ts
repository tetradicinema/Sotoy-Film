import {
  countArticlesByCategory,
  getCategoryRobots,
  isArticleCounted,
  isHubIndexable,
  isSubCategoryIndexable,
  resolveCategoryIndexing,
  CATEGORY_INDEX_ROBOTS,
  CATEGORY_NOINDEX_ROBOTS,
} from '../src/utils/categoryIndexing';
import { normalizeCategorySlug } from '../src/content/categoryPages';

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

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
