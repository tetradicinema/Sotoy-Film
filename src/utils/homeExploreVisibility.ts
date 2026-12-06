/**
 * Pure visibility rules for the "Explore Categories & Archives" block.
 *
 * The block starts with a small preview and reveals more rows in fixed steps.
 * Switching tabs resets the preview so a short tab never inherits a large
 * visible count from a longer one.
 */

export const HOME_EXPLORE_INITIAL_VISIBLE = 7;
export const HOME_EXPLORE_LOAD_MORE_STEP = 7;

/** Keeps the count when the tab is unchanged, resets to the preview otherwise. */
export function visibleCountAfterTabChange<T>(
  currentTab: T,
  nextTab: T,
  currentVisible: number
): number {
  return currentTab === nextTab ? currentVisible : HOME_EXPLORE_INITIAL_VISIBLE;
}

/** Reveals one more preview step. */
export function nextVisibleCount(currentVisible: number): number {
  return currentVisible + HOME_EXPLORE_LOAD_MORE_STEP;
}

/** Number of articles to render, never more than the tab actually has. */
export function visibleArticleCount(total: number, visible: number): number {
  return Math.min(Math.max(total, 0), Math.max(visible, 0));
}

/** Articles still hidden behind the "load more" button. */
export function remainingArticleCount(total: number, visible: number): number {
  return Math.max(0, total - visible);
}

/** True only while the tab has articles beyond the current visible count. */
export function hasMoreArticles(total: number, visible: number): boolean {
  return total > visible;
}
