/**
 * Pure category indexability and counting rules.
 *
 * This module is intentionally import-free: the React category page, the edge
 * middleware, the sitemap builders, and the unit tests all share the exact same
 * threshold logic. It has no DOM, React, or Firestore dependency.
 *
 * Rules:
 * - A hub is indexable when it has at least 3 published articles.
 * - A sub-category is indexable when it has at least 3 published articles AND
 *   fewer articles than its parent hub (so a sub-page never duplicates the
 *   whole hub).
 * - When a count is unavailable, the rule fails open (indexable) so a transient
 *   data outage never deindexes a real page.
 */

export const CATEGORY_MIN_INDEXABLE_ARTICLES = 3;

export const CATEGORY_INDEX_ROBOTS = 'index, follow';
export const CATEGORY_NOINDEX_ROBOTS = 'noindex, follow';

export type CategoryArticleCount = number | null | undefined;

export interface CategoryCountableArticle {
  category?: string | null;
  subCategory?: string | null;
  status?: string | null;
  scheduledAt?: unknown;
}

export interface CategoryCountSummary {
  /** Keyed by canonical hub slug (`movies`). */
  hubs: Record<string, number>;
  /** Keyed by `${hub}/${sub}` (`movies/reviews`). */
  subs: Record<string, number>;
}

export interface CategoryIndexingDecision {
  indexable: boolean;
  robots: string;
}

function normalizeCount(count: CategoryArticleCount): number | null {
  if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) {
    return null;
  }
  return Math.floor(count);
}

/** Converts a stored scheduledAt value to epoch milliseconds, or NaN. */
function toTimestamp(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return new Date(value).getTime();
  if (value && typeof value === 'object') {
    const candidate = value as {
      toDate?: () => Date;
      seconds?: number;
    };
    if (typeof candidate.toDate === 'function') {
      try {
        const parsed = candidate.toDate();
        if (parsed instanceof Date) return parsed.getTime();
      } catch {
        return NaN;
      }
    }
    if (typeof candidate.seconds === 'number') return candidate.seconds * 1000;
  }
  return NaN;
}

/**
 * Mirrors the public article filter used by the app and the edge:
 * drafts/trash are excluded, and a scheduled article only counts once its
 * scheduledAt has passed.
 */
export function isArticleCounted(
  article: CategoryCountableArticle | null | undefined,
  now: number = Date.now()
): boolean {
  if (!article || typeof article !== 'object') return false;

  const status = typeof article.status === 'string' ? article.status : '';
  if (status === 'draft' || status === 'trash') return false;

  if (status === 'scheduled') {
    if (!article.scheduledAt) return false;
    const scheduledTime = toTimestamp(article.scheduledAt);
    if (!Number.isFinite(scheduledTime) || scheduledTime > now) return false;
  }

  return true;
}

/**
 * Counts published articles per hub and per `hub/sub`. The caller supplies the
 * hub normalizer so legacy `anime`/`animasi` values collapse into `animation`
 * without duplicating taxonomy rules here.
 */
export function countArticlesByCategory(
  articles: readonly CategoryCountableArticle[] | null | undefined,
  normalizeHub: (raw?: string | null) => string | null,
  now: number = Date.now()
): CategoryCountSummary {
  const hubs: Record<string, number> = {};
  const subs: Record<string, number> = {};

  if (!Array.isArray(articles)) return { hubs, subs };

  for (const article of articles) {
    if (!isArticleCounted(article, now)) continue;

    const hub = normalizeHub(article.category);
    if (!hub) continue;

    hubs[hub] = (hubs[hub] || 0) + 1;

    const sub =
      typeof article.subCategory === 'string'
        ? article.subCategory.trim().toLowerCase()
        : '';
    if (sub) {
      const key = `${hub}/${sub}`;
      subs[key] = (subs[key] || 0) + 1;
    }
  }

  return { hubs, subs };
}

/** Hub indexability: count >= 3, fail open when the count is unavailable. */
export function isHubIndexable(hubCount: CategoryArticleCount): boolean {
  const count = normalizeCount(hubCount);
  if (count === null) return true;
  return count >= CATEGORY_MIN_INDEXABLE_ARTICLES;
}

/**
 * Sub-category indexability: count >= 3 AND count < parent hub total.
 * A missing sub count fails open. A known sub count below the threshold stays
 * noindex even when the hub total is unavailable, because the first condition
 * already failed. A missing hub total fails open when the sub count qualifies.
 */
export function isSubCategoryIndexable(
  subCount: CategoryArticleCount,
  hubCount: CategoryArticleCount
): boolean {
  const sub = normalizeCount(subCount);
  if (sub === null) return true;
  if (sub < CATEGORY_MIN_INDEXABLE_ARTICLES) return false;

  const hub = normalizeCount(hubCount);
  if (hub === null) return true;

  return sub < hub;
}

/** Robots directive that must agree between the meta tag and X-Robots-Tag. */
export function getCategoryRobots(indexable: boolean): string {
  return indexable ? CATEGORY_INDEX_ROBOTS : CATEGORY_NOINDEX_ROBOTS;
}

export interface CategorySelection {
  /** Canonical hub slugs that may enter the sitemap, taxonomy order. */
  hubs: string[];
  /** Canonical sub-category slugs per included hub, taxonomy order. */
  subs: Record<string, string[]>;
}

/**
 * Single shared category selection for every sitemap builder (build script,
 * client/build generator, and the live API). Keeping the decision here means
 * no builder can drift into its own fail-open rule.
 *
 * `countsAvailable` must be false only when the article read itself failed.
 * In that case every known category is kept (fail open). When counts are
 * available, a missing key means zero: that hub/sub is excluded like any other
 * count below the threshold. A sub with count 0 is therefore never emitted.
 */
export function selectIndexableCategories(
  counts: CategoryCountSummary,
  taxonomy: Record<string, readonly string[]>,
  countsAvailable: boolean
): CategorySelection {
  const hubs: string[] = [];
  const subs: Record<string, string[]> = {};

  for (const hub of Object.keys(taxonomy)) {
    const hubCount = countsAvailable ? counts.hubs[hub] ?? 0 : null;
    if (countsAvailable && !isHubIndexable(hubCount)) continue;

    hubs.push(hub);
    const selectedSubs: string[] = [];

    for (const sub of taxonomy[hub]) {
      const key = `${hub}/${sub}`;
      const subCount = countsAvailable ? counts.subs[key] ?? 0 : null;
      if (countsAvailable && !isSubCategoryIndexable(subCount, hubCount)) continue;
      selectedSubs.push(sub);
    }

    subs[hub] = selectedSubs;
  }

  return { hubs, subs };
}

/**
 * Convenience wrapper used by the client page and the edge middleware so both
 * layers make the same decision from the same counts.
 */
export function resolveCategoryIndexing(input: {
  isHub: boolean;
  hubCount?: CategoryArticleCount;
  subCount?: CategoryArticleCount;
}): CategoryIndexingDecision {
  const indexable = input.isHub
    ? isHubIndexable(input.hubCount)
    : isSubCategoryIndexable(input.subCount, input.hubCount);

  return { indexable, robots: getCategoryRobots(indexable) };
}

export type CategoryDataStatus = 'loading' | 'ready' | 'error';

/**
 * Fills zero for every known hub and `hub/sub` in `taxonomy`.
 *
 * Use this only when the article read succeeded. A missing key then means the
 * category has no published articles, not that the count is unavailable. When
 * the read itself failed, callers must keep the raw (possibly empty) counts and
 * fail open instead of calling this normalizer.
 */
export function normalizeCategoryCounts(
  counts: CategoryCountSummary,
  taxonomy: Record<string, readonly string[]>
): CategoryCountSummary {
  const hubs: Record<string, number> = {};
  const subs: Record<string, number> = {};

  for (const hub of Object.keys(taxonomy)) {
    hubs[hub] = normalizeCount(counts.hubs[hub]) ?? 0;

    for (const sub of taxonomy[hub]) {
      const key = `${hub}/${sub}`;
      subs[key] = normalizeCount(counts.subs[key]) ?? 0;
    }
  }

  return { hubs, subs };
}

/**
 * Robots directive the React category page is allowed to emit.
 *
 * The edge always decides from the full collection. The client only has full
 * counts once its hub fetch has completed, so:
 * - `loading` / `error` => `undefined`: emit no client tag at all. The edge
 *   decision (and any non-Helmet tag it injected) stands untouched, so the
 *   client can never contradict an edge-indexable page.
 * - `ready` => the same rule as the edge. A missing count means zero (the read
 *   succeeded and the category simply has no articles). An indexable page emits
 *   no tag (`index, follow` is never rendered); a non-indexable page emits
 *   `noindex, follow`.
 */
export function resolveClientCategoryRobots(input: {
  status: CategoryDataStatus;
  isHub: boolean;
  hubCount?: CategoryArticleCount;
  subCount?: CategoryArticleCount;
}): string | undefined {
  if (input.status !== 'ready') return undefined;

  // Full counts are available in the `ready` state, so an absent key is a real
  // zero. Only loading/error (handled above) may fail open.
  const decision = resolveCategoryIndexing({
    isHub: input.isHub,
    hubCount: input.hubCount ?? 0,
    subCount: input.subCount ?? 0,
  });
  return decision.indexable ? undefined : decision.robots;
}
