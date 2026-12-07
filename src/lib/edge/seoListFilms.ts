/**
 * Film selection for the bot-only `#seo-lists` payload.
 *
 * Home and category pages only need enough films to hydrate their first-render
 * sections; the full scan (up to 900 docs) is still used for /film-database,
 * /rekomendasi-film, /komunitas and every other list route.
 *
 * Keep this module free of React/DOM imports: it runs in the edge middleware
 * graph and in node-based tests.
 */

/**
 * Cap applied only on "/" and "/kategori/*". The other list routes stay
 * untrimmed on purpose: /film-database needs the complete catalogue to hydrate
 * its client-side filters, and /rekomendasi-film, /komunitas, etc. keep their
 * current payloads.
 */
export const SEO_LIST_FILM_TRIM = 30;

type FilmInput = Record<string, any>;

/** Client ordering fallback: unranked films sort after ranked ones. */
const UNRANKED = 99;

function toFiniteNumber(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function rankOf(film: FilmInput): number {
  const rank = toFiniteNumber(film.trendingRank);
  // Mirrors the client's `(a.trendingRank || 99)`: 0/null/NaN are unranked.
  return rank === null || rank === 0 ? UNRANKED : rank;
}

function scoreOf(film: FilmInput): number {
  return toFiniteNumber(film.skorSotoy) ?? -Infinity;
}

function filmKey(film: FilmInput, index: number): string {
  if (typeof film.id === 'string' && film.id.trim()) return `id:${film.id.trim()}`;
  if (typeof film.slug === 'string' && film.slug.trim()) return `slug:${film.slug.trim()}`;
  // Missing ids are not expected, but never collapse distinct documents into
  // one key: fall back to their position in the input.
  return `index:${index}`;
}

/**
 * Returns at most `max` films, chosen as the union of:
 *   a) every film flagged `featuredRecommendation`,
 *   b) films by `trendingRank` ascending (ranked first),
 *   c) films by `skorSotoy` descending.
 *
 * The result is de-duplicated by id and ordered like the client list
 * (`trendingRank` ascending, unranked last, input order as the tie-break).
 * Featured picks are guaranteed a slot even when their rank is low; every
 * remaining slot is filled from the same input so a short list is returned
 * whole and a non-empty input never yields an empty result.
 */
export function selectSeoListFilms(
  films: readonly FilmInput[] | null | undefined,
  max: number = SEO_LIST_FILM_TRIM
): FilmInput[] {
  if (!Array.isArray(films) || films.length === 0) return [];

  const limit = Number.isFinite(max) ? Math.max(0, Math.floor(max)) : SEO_LIST_FILM_TRIM;
  if (limit === 0) return [];

  const entries = films
    .filter((film): film is FilmInput => !!film && typeof film === 'object' && !Array.isArray(film))
    .map((film, index) => ({ film, index, key: filmKey(film, index) }));

  const picked = new Map<string, { film: FilmInput; index: number }>();
  const add = (entry: { film: FilmInput; index: number; key: string }): void => {
    if (picked.size >= limit || picked.has(entry.key)) return;
    picked.set(entry.key, { film: entry.film, index: entry.index });
  };

  // (a) Featured picks first so a low trendingRank can never drop them.
  for (const entry of entries) {
    if (entry.film.featuredRecommendation === true) add(entry);
  }

  // (b) Ranked films, ascending, matching the client's own sort.
  const ranked = entries
    .filter(entry => rankOf(entry.film) !== UNRANKED)
    .sort(
      (a, b) =>
        rankOf(a.film) - rankOf(b.film) || a.index - b.index
    );
  for (const entry of ranked) add(entry);

  // (c) Top-scored films fill whatever is left.
  const byScore = entries
    .filter(entry => toFiniteNumber(entry.film.skorSotoy) !== null)
    .sort(
      (a, b) =>
        scoreOf(b.film) - scoreOf(a.film) || a.index - b.index
    );
  for (const entry of byScore) add(entry);

  // Fill any remaining slots from the input order (short lists are returned
  // whole; sparse/unranked lists still never come back empty).
  for (const entry of entries) add(entry);

  return Array.from(picked.values())
    .sort(
      (a, b) =>
        rankOf(a.film) - rankOf(b.film) || a.index - b.index
    )
    .map(entry => entry.film);
}
