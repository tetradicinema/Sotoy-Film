/**
 * Picks the "Baca juga" links for an article bot body from the shared
 * category scan (fetchCategoryArticleData). No dedicated Firestore query is
 * issued here: callers pass the cached scan result.
 *
 * Only published/countable previews are eligible, the current article is
 * always excluded, and a missing scan simply yields an empty list so the
 * middleware can omit the section without throwing.
 */

import { normalizeCategorySlug } from '../../content/categoryPages.js';
import { isArticleCounted } from '../../utils/categoryIndexing.js';
import type {
  CategoryArticleData,
  CategoryArticlePreview,
} from './firestoreRest.js';

export const RELATED_ARTICLE_LIMIT = 5;

export interface RelatedArticleSource {
  id?: string | null;
  slug?: string | null;
  category?: string | null;
  subCategory?: string | null;
}

function toText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Newest-first previews from the same sub-category when the article has one,
 * otherwise from the same hub. The scan is already sorted and filtered, but
 * isArticleCounted is applied again so a preview carrying draft/trash/future
 * status can never leak into the body.
 */
export function selectRelatedArticlePreviews(
  article: RelatedArticleSource | null | undefined,
  data: CategoryArticleData | null | undefined,
  limit: number = RELATED_ARTICLE_LIMIT
): CategoryArticlePreview[] {
  if (!article || typeof article !== 'object') return [];
  if (!data || !data.articles || typeof data.articles !== 'object') return [];
  if (!Number.isFinite(limit) || limit <= 0) return [];

  const hub = normalizeCategorySlug(article.category);
  if (!hub) return [];

  const sub = toText(article.subCategory).toLowerCase();
  const subKey = sub ? `${hub}/${sub}` : '';
  const candidates =
    (subKey ? data.articles.subs[subKey] : undefined) ||
    data.articles.hubs[hub] ||
    [];

  const current = new Set<string>();
  for (const value of [toText(article.id), toText(article.slug)]) {
    if (value) current.add(value);
  }

  const selected: CategoryArticlePreview[] = [];
  const seen = new Set<string>();

  for (const preview of candidates) {
    if (!preview || typeof preview !== 'object') continue;
    if (!isArticleCounted(preview as Record<string, any>)) continue;

    const id = toText(preview.id);
    const slug = toText(preview.slug);
    if (!id && !slug) continue;
    if (current.has(id) || current.has(slug)) continue;

    const dedupeKey = slug || id;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    selected.push(preview);
    if (selected.length >= limit) break;
  }

  return selected;
}
