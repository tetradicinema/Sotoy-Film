/**
 * View-level ordering for the CMS article table only.
 *
 * The shared article state and every public surface keep the existing
 * newest-published-first ordering (`getArticleTimestamp` /
 * `mergeArticleCollections`). The CMS needs a different rule: drafts first,
 * newest edit first, so writers and admins can pick up work in progress
 * without scrolling past the whole published catalogue.
 *
 * These helpers are pure, never mutate their input, and are unit tested in
 * scripts/test-cms-article-sort.ts.
 */
import type { Article } from '../types';
import { mergeArticleCollections } from '../hooks/useRestDataFallback';

export type CmsSortableArticle = Pick<
  Article,
  | 'id'
  | 'status'
  | 'updatedAt'
  | 'createdAt'
  | 'publishedAtTimestamp'
  | 'scheduledAt'
  | 'publishedAt'
>;

const toTime = (value?: string | null): number => {
  if (!value) return 0;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
};

/** Last edit time for a draft: updatedAt wins, createdAt is the fallback. */
const draftEditTime = (article: CmsSortableArticle): number =>
  toTime(article.updatedAt) || toTime(article.createdAt);

/**
 * Mirrors `getArticleTimestamp` in AppContext for non-draft rows so the
 * published/scheduled part of the table keeps today's ordering unchanged.
 */
const publishedTime = (article: CmsSortableArticle): number =>
  toTime(article.publishedAtTimestamp) ||
  toTime(article.scheduledAt) ||
  toTime(article.publishedAt);

export function compareCmsArticles(a: CmsSortableArticle, b: CmsSortableArticle): number {
  const aIsDraft = a.status === 'draft';
  const bIsDraft = b.status === 'draft';
  if (aIsDraft !== bIsDraft) return aIsDraft ? -1 : 1;

  if (aIsDraft) {
    const byLastEdit = draftEditTime(b) - draftEditTime(a);
    if (byLastEdit !== 0) return byLastEdit;
    if (a.id === b.id) return 0;
    // Newest draft id first: ids end in `Date.now()`.
    return a.id < b.id ? 1 : -1;
  }

  // Equal publish times keep their incoming order (stable sort).
  return publishedTime(b) - publishedTime(a);
}

export function sortCmsArticles<T extends CmsSortableArticle>(articles: readonly T[]): T[] {
  return [...articles].sort(compareCmsArticles);
}

/** Display date for the CMS "Tanggal" column. */
export function formatCmsArticleDate(value?: string | null): string {
  if (!value) return '';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * `refreshArticles()` normally replaces the shared list with the published
 * window. Once the CMS has loaded drafts, that replacement must not drop
 * them: keep previous draft/scheduled rows and never re-introduce stale
 * published ones.
 */
export function mergeCmsRefreshArticles(
  fresh: readonly Article[],
  previous: readonly Article[]
): Article[] {
  return mergeArticleCollections(
    fresh,
    previous.filter(article => article.status === 'draft' || article.status === 'scheduled')
  );
}
