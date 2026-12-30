/**
 * Pure helpers for the persisted film aggregate
 * (skorSotoy / totalVotes / criticsSkorSotoy / bases / scoreScale).
 *
 * The `ratings` collection is the source of truth: the aggregate on
 * `films/{filmId}` is always rebuilt from the rating documents for that film
 * (`computeFilmAggregate`), never adjusted incrementally, so an edit or delete
 * of a review self-heals the stored score on the next recompute.
 *
 * The score is split by role:
 * - `skorSotoy`   = mean of COMMUNITY ratings (everything that is not
 *   `si_paling_sotoy`); `totalVotes` = their count. With no community ratings
 *   it falls back to the stored base value `baseSkorSotoy` (default 0) and
 *   `totalVotes` 0.
 * - `criticsSkorSotoy` = mean of CRITIC ratings (`isCriticRole(userRole)`:
 *   the verified critic plus the editorial staff roles `penulis_sotoy` and
 *   `admin`). With no critic ratings it falls back to the stored base value
 *   `baseCriticsSkorSotoy` (default 0), so a curator/TMDB starting value is
 *   never replaced by a fabricated 0.
 *
 * This module intentionally has no imports so it can be unit tested in Node
 * (same pattern as src/utils/mediaRatings.ts).
 */

/** Minimal rating-document shape needed to compute the aggregate. */
export interface RatingScoreInput {
  /** Stored Sotoy score. Legacy 5-scale docs are detected via `scoreScale`. */
  score?: unknown;
  /** `undefined` marks a legacy document stored on the 1-5 scale. */
  scoreScale?: unknown;
  /** Author role snapshot; `isCriticRole(userRole)` decides the score side. */
  userRole?: unknown;
}

/**
 * Roles whose ratings feed `criticsSkorSotoy`: the verified critic plus the
 * editorial staff. Everyone else (including `warga_sotoy` and legacy docs
 * without a role) counts as community.
 */
export const CRITIC_ROLES = [
  'si_paling_sotoy',
  'penulis_sotoy',
  'admin',
] as const;

/** True when a rating author's role snapshot counts as a critic review. */
export const isCriticRole = (role: unknown): boolean =>
  typeof role === 'string' &&
  (CRITIC_ROLES as readonly string[]).includes(role);

export interface FilmAggregateBases {
  baseSkorSotoy?: number;
  baseCriticsSkorSotoy?: number;
}

export interface FilmRatingAggregate {
  /** Mean of valid community ratings (0..10, 1 decimal), or the base fallback. */
  skorSotoy: number;
  /** Number of valid community rating documents behind the score. */
  totalVotes: number;
  /** Mean of valid critic ratings, or the base fallback. */
  criticsSkorSotoy: number;
  /** Number of valid critic rating documents. */
  criticVotes: number;
  /** Always 10: the aggregate and every write are on the 1-10 scale. */
  scoreScale: 10;
}

/**
 * Normalizes one rating score to the 1-10 scale.
 *
 * Mirrors AppContext `normalizeRating`: a legacy document (scoreScale
 * undefined) with a stored value in (0, 5.0] is doubled.
 *
 * Returns `null` for non-numbers, non-finite values, or values outside
 * 1.0-10.0 after normalization (they must never influence the aggregate).
 */
export const normalizeRatingScore = (
  rating: RatingScoreInput | null | undefined
): number | null => {
  if (!rating || typeof rating !== 'object') return null;

  const raw = (rating as { score?: unknown }).score;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;

  const scale = (rating as { scoreScale?: unknown }).scoreScale;
  const isLegacy = scale === undefined;
  const normalized =
    isLegacy && raw > 0 && raw <= 5.0 ? Number((raw * 2).toFixed(1)) : raw;

  if (!Number.isFinite(normalized)) return null;
  if (normalized < 1 || normalized > 10) return null;

  return normalized;
};

/** Coerces a stored base value to a clean number in 0..10, else 0. */
export const normalizeBaseScore = (value: unknown): number => {
  const num = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return Math.min(10, Math.max(0, num));
};

/**
 * Splits rating documents into community and critic scores.
 *
 * - `isCriticRole(userRole)` counts as a critic review (`si_paling_sotoy`,
 *   `penulis_sotoy`, `admin`); everything else (including `warga_sotoy` and
 *   legacy docs with a missing role) counts as community.
 * - Every valid score counts; duplicate docs from the same user all count.
 * - Invalid scores are ignored and do not count as votes.
 */
export const computeFilmAggregate = (
  ratings: RatingScoreInput[] | null | undefined,
  bases?: FilmAggregateBases
): FilmRatingAggregate => {
  const baseSkor = normalizeBaseScore(bases?.baseSkorSotoy);
  const baseCritics = normalizeBaseScore(bases?.baseCriticsSkorSotoy);

  const empty: FilmRatingAggregate = {
    skorSotoy: baseSkor,
    totalVotes: 0,
    criticsSkorSotoy: baseCritics,
    criticVotes: 0,
    scoreScale: 10,
  };

  if (!Array.isArray(ratings)) return empty;

  let communitySum = 0;
  let communityCount = 0;
  let criticSum = 0;
  let criticCount = 0;

  for (const rating of ratings) {
    const score = normalizeRatingScore(rating);
    if (score === null) continue;
    if (
      rating &&
      typeof rating === 'object' &&
      isCriticRole((rating as { userRole?: unknown }).userRole)
    ) {
      criticSum += score;
      criticCount += 1;
    } else {
      communitySum += score;
      communityCount += 1;
    }
  }

  const round = (mean: number) =>
    Math.min(10, Math.max(0, Number(mean.toFixed(1))));

  return {
    // No community ratings -> the preserved starting value, 0 votes.
    skorSotoy: communityCount === 0 ? baseSkor : round(communitySum / communityCount),
    totalVotes: communityCount,
    // No critic ratings -> the preserved starting value, 0 votes.
    criticsSkorSotoy: criticCount === 0 ? baseCritics : round(criticSum / criticCount),
    criticVotes: criticCount,
    scoreScale: 10,
  };
};

/** Minimal film-document shape needed to recompute the persisted aggregate. */
export interface FilmAggregateSource {
  skorSotoy?: unknown;
  criticsSkorSotoy?: unknown;
  totalVotes?: unknown;
  baseSkorSotoy?: unknown;
  baseCriticsSkorSotoy?: unknown;
  scoreScale?: unknown;
}

/** Complete persisted aggregate patch written to `films/{filmId}`. */
export interface FilmAggregateUpdate {
  skorSotoy: number;
  totalVotes: number;
  criticsSkorSotoy: number;
  criticVotes: number;
  baseSkorSotoy: number;
  baseCriticsSkorSotoy: number;
  scoreScale: 10;
}

/**
 * Resolves the persisted starting bases and computes the full aggregate patch
 * for a film document. Used by both the client (AppContext
 * `recomputeFilmAggregate`) and the server rating trigger so the two converge:
 * legacy (scoreScale undefined) 5-scale values are doubled once here, and a
 * persisted base is never re-derived from an already computed average.
 */
export const computeFilmAggregateUpdate = (
  film: FilmAggregateSource | null | undefined,
  ratings: RatingScoreInput[] | null | undefined
): FilmAggregateUpdate => {
  const isLegacyFilm = Boolean(film) && film?.scoreScale === undefined;
  const toBase = (value: unknown): number => {
    const num = typeof value === 'number' && Number.isFinite(value) ? value : 0;
    const doubled = isLegacyFilm && num > 0 && num <= 5.0 ? Number((num * 2).toFixed(1)) : num;
    return Math.min(10, Math.max(0, doubled));
  };
  const storedSkor = toBase(film?.skorSotoy);
  const storedCritics = toBase(film?.criticsSkorSotoy || film?.skorSotoy);
  const storedVotes =
    typeof film?.totalVotes === 'number' && Number.isFinite(film.totalVotes)
      ? film.totalVotes
      : 0;
  const hasBaseSkor = typeof film?.baseSkorSotoy === 'number';
  const hasBaseCritics = typeof film?.baseCriticsSkorSotoy === 'number';
  const baseSkorSotoy = hasBaseSkor
    ? toBase(film?.baseSkorSotoy)
    : storedVotes > 0
      ? storedCritics
      : storedSkor;
  const baseCriticsSkorSotoy = hasBaseCritics ? toBase(film?.baseCriticsSkorSotoy) : storedCritics;

  const aggregate = computeFilmAggregate(ratings, { baseSkorSotoy, baseCriticsSkorSotoy });
  return {
    skorSotoy: aggregate.skorSotoy,
    totalVotes: aggregate.totalVotes,
    criticsSkorSotoy: aggregate.criticsSkorSotoy,
    criticVotes: aggregate.criticVotes,
    baseSkorSotoy,
    baseCriticsSkorSotoy,
    scoreScale: aggregate.scoreScale,
  };
};

/** Minimal film-document shape needed by the display resolver. */
export interface FilmDisplayScoreInput {
  skorSotoy?: unknown;
  criticsSkorSotoy?: unknown;
  totalVotes?: unknown;
  criticVotes?: unknown;
  scoreScale?: unknown;
}

export interface FilmDisplayScore {
  /** The score to display: side score, mean of both sides, or a legacy base. null = no score. */
  overall: number | null;
  /** Critic score in 0..10, or null when absent. */
  critic: number | null;
  /** Real community score in 0..10, or null when there are no community votes. */
  community: number | null;
  /** Persisted critic vote count, or 1 inferred from a positive score on legacy docs. */
  criticVotes: number;
  communityVotes: number;
  hasScore: boolean;
}

const positiveCount = (value: unknown): number => {
  const num = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return num > 0 ? Math.floor(num) : 0;
};

/**
 * Normalizes a stored FILM score to the 10-point display scale.
 *
 * Film documents have already had legacy (scoreScale undefined) 5-scale values
 * doubled by AppContext when loaded into the client, so this mirrors
 * `normalizeFilmScore`: an explicit non-10 scale is converted, an undefined
 * scale is treated as 10. It must not re-double the already-normalized value
 * the way `normalizeRatingScore` does for raw rating documents.
 */
const normalizeStoredFilmScore = (value: unknown, scaleValue: unknown): number | null => {
  const stored = typeof value === 'number' && Number.isFinite(value) ? value : Number.NaN;
  if (!Number.isFinite(stored)) return null;

  const scale =
    typeof scaleValue === 'number' && Number.isFinite(scaleValue) && scaleValue > 0
      ? scaleValue
      : 10;
  const normalized = scale === 10 ? stored : (stored / scale) * 10;
  if (!Number.isFinite(normalized) || normalized <= 0) return null;
  // Match getCardRating's old behavior: clamp on the way out, round to one
  // decimal, and keep tiny positive scores (they format as "0.0").
  return Number(Math.min(10, normalized).toFixed(1));
};

/**
 * Single read-side source of truth for film score visibility.
 *
 * `skorSotoy`/`totalVotes` are REAL community evidence only when there is at
 * least one community vote; otherwise `skorSotoy` may just be a stored TMDB or
 * curator base. A finite persisted `criticVotes` is authoritative: 0 means
 * `criticsSkorSotoy` is only the critic base, even when positive. Only legacy
 * documents without `criticVotes` infer a real critic side from a positive
 * `criticsSkorSotoy`. When both sides exist the displayed score is their
 * simple mean; one side displays alone; a base-only film keeps its stored
 * base score. No missing side is ever turned into a fabricated zero.
 */
export const resolveFilmDisplayScore = (film: FilmDisplayScoreInput): FilmDisplayScore => {
  const communityVotes = positiveCount(film.totalVotes);
  const storedCommunity = normalizeStoredFilmScore(film.skorSotoy, film.scoreScale);
  const storedCritic = normalizeStoredFilmScore(film.criticsSkorSotoy, film.scoreScale);

  const persistedCriticVotes =
    typeof film.criticVotes === 'number' && Number.isFinite(film.criticVotes)
      ? Math.max(0, Math.floor(film.criticVotes))
      : null;

  const community = communityVotes > 0 ? storedCommunity : null;
  const critic =
    persistedCriticVotes === null
      ? storedCritic
      : persistedCriticVotes > 0
        ? storedCritic
        : null;
  const criticVotes = persistedCriticVotes ?? (critic !== null ? 1 : 0);

  let overall: number | null = null;
  if (community !== null && critic !== null) {
    overall = Math.min(10, Math.max(0, Number(((community + critic) / 2).toFixed(1))));
  } else if (critic !== null) {
    overall = critic;
  } else if (community !== null) {
    overall = community;
  } else {
    // Legacy films with no real votes still show their stored base score.
    overall = storedCommunity;
  }

  return {
    overall,
    critic,
    community,
    criticVotes,
    communityVotes,
    hasScore: overall !== null,
  };
};
