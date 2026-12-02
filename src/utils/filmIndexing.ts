/**
 * Editorial-evidence rule for TMDB-derived film pages.
 *
 * TMDB pages are noindex by default; a film becomes indexable only when the
 * catalog document carries real Sotoy evidence: at least one critic rating or
 * at least three community ratings.
 *
 * The score fields themselves are NOT evidence: `skorSotoy` and
 * `criticsSkorSotoy` hold the TMDB/curator base fallback whenever a film has no
 * ratings at all (`src/types/index.ts`), so they would match almost every
 * imported title. Only the vote counters are trustworthy.
 *
 * Intentionally import-free so it can be used from the edge middleware graph as
 * well as the React client. A null/undefined film (failed or missing document)
 * is treated as indexable by the callers' fail-open policy.
 */
export function hasFilmEditorialValue(film: unknown): boolean {
  if (!film || typeof film !== 'object') return true;

  const record = film as Record<string, unknown>;
  const criticVotes = Number(record.criticVotes);
  const totalVotes = Number(record.totalVotes);

  const hasCriticVotes = Number.isFinite(criticVotes) && criticVotes > 0;
  const hasCommunityVotes = Number.isFinite(totalVotes) && totalVotes >= 3;

  return hasCriticVotes || hasCommunityVotes;
}
