/**
 * Guards the CMS article table ordering and the refresh-replace safety.
 *
 * Usage:
 *   npm run test:cms-article-sort
 */

import type { Article } from '../src/types/index.js';
import {
  formatCmsArticleDate,
  mergeCmsRefreshArticles,
  sortCmsArticles,
} from '../src/utils/cmsArticleSort.js';

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail?: string): void {
  if (ok) {
    passed++;
    console.log(`✓ ${name}`);
  } else {
    failed++;
    console.error(`✗ ${name}${detail ? ` - ${detail}` : ''}`);
  }
}

const ids = (list: ReadonlyArray<{ id: string }>): string[] => list.map(item => item.id);

const article = (id: string, overrides: Partial<Article> = {}): Article =>
  ({
    id,
    title: id,
    slug: id,
    excerpt: '',
    content: '',
    coverImage: 'https://images.example.com/cover.jpg',
    category: 'movies',
    subCategory: 'news',
    tags: [],
    ...overrides,
  }) as Article;

/* -------------------------------------------------------------------------- */
/* Drafts sort first                                                          */
/* -------------------------------------------------------------------------- */
{
  const input = [
    article('pub-old', { status: 'published', publishedAtTimestamp: '2026-01-01T00:00:00.000Z' }),
    article('draft-1', { status: 'draft', updatedAt: '2026-03-01T00:00:00.000Z' }),
    article('pub-new', { status: 'published', publishedAtTimestamp: '2026-05-01T00:00:00.000Z' }),
  ];
  const sorted = sortCmsArticles(input);
  check(
    'drafts sort before published articles',
    ids(sorted).join(',') === 'draft-1,pub-new,pub-old',
    `got ${ids(sorted).join(',')}`
  );
  check(
    'sorting does not mutate the input array',
    ids(input).join(',') === 'pub-old,draft-1,pub-new',
    `got ${ids(input).join(',')}`
  );
}

/* -------------------------------------------------------------------------- */
/* Draft order: updatedAt, then createdAt, then id                            */
/* -------------------------------------------------------------------------- */
{
  const input = [
    article('draft-old', {
      status: 'draft',
      updatedAt: '2026-03-01T00:00:00.000Z',
      createdAt: '2026-03-01T00:00:00.000Z',
    }),
    article('draft-new', {
      status: 'draft',
      updatedAt: '2026-04-01T00:00:00.000Z',
      createdAt: '2026-01-01T00:00:00.000Z',
    }),
  ];
  check(
    'drafts order by updatedAt descending',
    ids(sortCmsArticles(input)).join(',') === 'draft-new,draft-old',
    `got ${ids(sortCmsArticles(input)).join(',')}`
  );
}

{
  const sharedUpdatedAt = '2026-04-01T00:00:00.000Z';
  const input = [
    article('draft-a', {
      status: 'draft',
      updatedAt: sharedUpdatedAt,
      createdAt: '2026-01-01T00:00:00.000Z',
    }),
    article('draft-b', {
      status: 'draft',
      updatedAt: sharedUpdatedAt,
      createdAt: '2026-02-01T00:00:00.000Z',
    }),
  ];
  check(
    'equal updatedAt falls back to createdAt descending',
    ids(sortCmsArticles(input)).join(',') === 'draft-b,draft-a',
    `got ${ids(sortCmsArticles(input)).join(',')}`
  );
}

{
  const shared = '2026-04-01T00:00:00.000Z';
  const input = [
    article('art-draft-uid-100', { status: 'draft', updatedAt: shared, createdAt: shared }),
    article('art-draft-uid-200', { status: 'draft', updatedAt: shared, createdAt: shared }),
  ];
  check(
    'equal edit times fall back to id descending',
    ids(sortCmsArticles(input)).join(',') === 'art-draft-uid-200,art-draft-uid-100',
    `got ${ids(sortCmsArticles(input)).join(',')}`
  );
}

{
  const input = [
    article('draft-no-date', { status: 'draft' }),
    article('draft-updated', { status: 'draft', updatedAt: '2026-01-01T00:00:00.000Z' }),
    article('draft-created', { status: 'draft', createdAt: '2026-02-01T00:00:00.000Z' }),
  ];
  check(
    'drafts missing updatedAt use createdAt',
    ids(sortCmsArticles(input)).join(',') === 'draft-created,draft-updated,draft-no-date',
    `got ${ids(sortCmsArticles(input)).join(',')}`
  );
}

/* -------------------------------------------------------------------------- */
/* Published order is unchanged                                               */
/* -------------------------------------------------------------------------- */
{
  const input = [
    article('pub-1', { status: 'published', publishedAtTimestamp: '2026-01-01T00:00:00.000Z' }),
    article('pub-3', { status: 'published', publishedAtTimestamp: '2026-06-01T00:00:00.000Z' }),
    article('pub-2', { status: 'published', publishedAtTimestamp: '2026-03-01T00:00:00.000Z' }),
  ];
  check(
    'published rows stay newest publishedAtTimestamp first',
    ids(sortCmsArticles(input)).join(',') === 'pub-3,pub-2,pub-1',
    `got ${ids(sortCmsArticles(input)).join(',')}`
  );
}

{
  const shared = '2026-02-01T00:00:00.000Z';
  const input = [
    article('pub-a', { status: 'published', publishedAtTimestamp: shared }),
    article('pub-b', { status: 'published', publishedAtTimestamp: shared }),
  ];
  check(
    'equal publishedAtTimestamp keeps the existing order',
    ids(sortCmsArticles(input)).join(',') === 'pub-a,pub-b',
    `got ${ids(sortCmsArticles(input)).join(',')}`
  );
}

{
  const input = [
    article('pub-legacy', { status: 'published', publishedAt: '2026-01-05T00:00:00.000Z' }),
    article('pub-new', { status: 'published', publishedAtTimestamp: '2026-02-01T00:00:00.000Z' }),
    article('scheduled-1', { status: 'scheduled', scheduledAt: '2026-03-01T00:00:00.000Z' }),
  ];
  check(
    'published rows keep the scheduledAt/publishedAt fallbacks',
    ids(sortCmsArticles(input)).join(',') === 'scheduled-1,pub-new,pub-legacy',
    `got ${ids(sortCmsArticles(input)).join(',')}`
  );
}

/* -------------------------------------------------------------------------- */
/* refreshArticles replace safety (no Firestore needed)                       */
/* -------------------------------------------------------------------------- */
{
  const fresh = [
    article('pub-new', { status: 'published', publishedAtTimestamp: '2026-06-01T00:00:00.000Z' }),
    article('pub-2', { status: 'published', publishedAtTimestamp: '2026-05-01T00:00:00.000Z' }),
  ];
  const previous = [
    article('draft-1', { status: 'draft', updatedAt: '2026-04-01T00:00:00.000Z' }),
    article('scheduled-1', { status: 'scheduled', scheduledAt: '2026-07-01T00:00:00.000Z' }),
    article('stale-published', { status: 'published', publishedAtTimestamp: '2025-01-01T00:00:00.000Z' }),
  ];
  const replaced = mergeCmsRefreshArticles(fresh, previous);
  const replacedIds = ids(replaced).sort().join(',');

  check(
    'replace keeps draft and scheduled rows from the previous list',
    replacedIds === 'draft-1,pub-2,pub-new,scheduled-1',
    `got ${replacedIds}`
  );
  check(
    'replace never re-introduces stale published rows',
    !replaced.some(row => row.id === 'stale-published'),
    `got ${replacedIds}`
  );
  check(
    'replace refreshes published rows from the fresh window',
    replaced.some(row => row.id === 'pub-new' && row.publishedAtTimestamp === '2026-06-01T00:00:00.000Z')
  );
}

/* -------------------------------------------------------------------------- */
/* Draft date label                                                           */
/* -------------------------------------------------------------------------- */
{
  check('CMS date label returns empty for missing dates', formatCmsArticleDate('') === '');
  check('CMS date label returns empty for invalid dates', formatCmsArticleDate('not-a-date') === '');
  const label = formatCmsArticleDate('2026-04-01T00:00:00.000Z');
  check('CMS date label formats an ISO edit date', label.length > 0 && label.includes('2026'), `got ${label}`);
}

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
