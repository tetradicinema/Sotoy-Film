import { useEffect, useState } from 'react';
import type { Article } from '../types';
import { normalizeCategorySlug } from '../content/categoryPages';
import { fetchCategoryArticlesViaRest } from '../utils/firestoreRestClient';

export type CategoryArticlesStatus = 'loading' | 'ready' | 'error';

export interface CategoryArticlesResult {
  /** Every published article in the hub (all sub-categories), newest first. */
  articles: Article[];
  status: CategoryArticlesStatus;
}

/** A cached hub stays fresh for five minutes; the page revalidates after that. */
export const CATEGORY_ARTICLES_CACHE_TTL_MS = 5 * 60 * 1000;

interface CategoryArticlesCacheEntry {
  articles: Article[];
  fetchedAt: number;
}

const cache = new Map<string, CategoryArticlesCacheEntry>();
const inFlight = new Map<string, Promise<Article[] | null>>();

function getFreshCachedArticles(hub: string): Article[] | null {
  const cached = cache.get(hub);
  if (!cached) return null;
  if (Date.now() - cached.fetchedAt >= CATEGORY_ARTICLES_CACHE_TTL_MS) return null;
  return cached.articles;
}

/**
 * Loads one hub through the shared, uncapped REST read. Concurrent callers for
 * the same hub share a single request; a successful result is cached in memory
 * for `CATEGORY_ARTICLES_CACHE_TTL_MS`. Failures are not cached, so the next
 * mount retries instead of pinning the page to an empty list.
 */
function loadCategoryArticles(hub: string): Promise<Article[] | null> {
  const cached = getFreshCachedArticles(hub);
  if (cached) return Promise.resolve(cached);

  const pending = inFlight.get(hub);
  if (pending) return pending;

  const request = fetchCategoryArticlesViaRest(hub)
    .then(articles => {
      if (articles) cache.set(hub, { articles, fetchedAt: Date.now() });
      return articles;
    })
    .finally(() => {
      inFlight.delete(hub);
    });

  inFlight.set(hub, request);
  return request;
}

/**
 * Full published-article list for one category hub.
 *
 * `status` is the fail-open signal for the page:
 * - `ready`   full counts are available; the client may derive robots.
 * - `loading` no counts yet; render the skeleton or the truncated fallback.
 * - `error`   the read failed; render the fallback and emit no client robots.
 *
 * Pass `null` for an unknown hub so no request is made (the page can render its
 * taxonomy-only 404 without touching article data).
 */
export function useCategoryArticles(
  hub?: string | null
): CategoryArticlesResult {
  const normalizedHub = normalizeCategorySlug(hub);
  const key = normalizedHub || '';

  const [state, setState] = useState<CategoryArticlesResult>(() => {
    if (!key) return { articles: [], status: 'error' };
    const cached = getFreshCachedArticles(key);
    if (cached) return { articles: cached, status: 'ready' };
    return { articles: [], status: 'loading' };
  });

  useEffect(() => {
    if (!key) {
      setState({ articles: [], status: 'error' });
      return;
    }

    const cached = getFreshCachedArticles(key);
    if (cached) {
      setState({ articles: cached, status: 'ready' });
      return;
    }

    let active = true;
    setState({ articles: [], status: 'loading' });

    loadCategoryArticles(key)
      .then(articles => {
        if (!active) return;
        setState(
          articles
            ? { articles, status: 'ready' }
            : { articles: [], status: 'error' }
        );
      })
      .catch(() => {
        if (active) setState({ articles: [], status: 'error' });
      });

    return () => {
      active = false;
    };
  }, [key]);

  return state;
}
