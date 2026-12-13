/**
 * Shared, edge-safe guard for schema.org `aggregateRating`.
 *
 * The rating value is the same combined score the UI displays
 * (`resolveFilmDisplayScore`): the mean of the critic and citizen group scores,
 * or the surviving side. `ratingCount` is the number of real votes only:
 * positive community `totalVotes` plus positive persisted `criticVotes`.
 *
 * A rating is only marked up when it has enough real vote evidence; no build
 * time, current date, TMDB vote_count, or base score is ever used as a fallback.
 * A finite persisted `criticVotes` of 0 means the critic score is only a base
 * and does not add a vote (the same rule as the display resolver).
 */

import {
  resolveFilmDisplayScore,
  type FilmDisplayScoreInput,
} from './filmRatings.js';

/** Minimum number of real votes before a score is an "aggregate" at all. */
export const MIN_AGGREGATE_VOTES = 3;

export interface AggregateRatingInput {
  skorSotoy: unknown;
  criticsSkorSotoy?: unknown;
  /** Persisted count of critic rating documents; undefined = legacy document. */
  criticVotes?: unknown;
  scoreScale?: unknown;
  totalVotes: unknown;
  /** Real count of visible review documents with text; omit when unknown. */
  reviewCount?: unknown;
}

export interface AggregateRatingValue {
  '@type': 'AggregateRating';
  ratingValue: number;
  bestRating: number;
  worstRating: number;
  ratingCount: number;
  reviewCount?: number;
}

/**
 * Doubles a legacy 5-scale film score the same way AppContext and the REST
 * mappers do, so raw bot documents and already-normalized client films resolve
 * to the same 10-point value.
 */
const normalizeLegacyFilmScore = (value: unknown, scale: unknown): number => {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return 0;
  const isLegacy = scale === undefined;
  return isLegacy && num > 0 && num <= 5
    ? Number((num * 2).toFixed(1))
    : num;
};

/** Parses a stored vote count; undefined is not a count. */
const parseVoteCount = (value: unknown): number | null => {
  const num = Number(value);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0) return null;
  return num;
};

/** Returns a valid AggregateRating object, or null when evidence is insufficient. */
export function resolveAggregateRating(
  input: AggregateRatingInput
): AggregateRatingValue | null {
  const scoreScale = input.scoreScale;
  const film: FilmDisplayScoreInput = {
    skorSotoy: normalizeLegacyFilmScore(input.skorSotoy, scoreScale),
    criticsSkorSotoy: normalizeLegacyFilmScore(input.criticsSkorSotoy, scoreScale),
    totalVotes: input.totalVotes,
    criticVotes: input.criticVotes,
    scoreScale,
  };

  const ratingValue = resolveFilmDisplayScore(film).overall;
  // `worstRating` is 1, so a sub-1 display score is not valid markup.
  if (ratingValue === null || ratingValue < 1) return null;

  const communityVotes = parseVoteCount(input.totalVotes);
  if (communityVotes === null) return null;
  // An absent legacy count is unknown, not a vote. Invalid counts contribute
  // no evidence rather than suppressing a valid community aggregate.
  const criticVotes =
    input.criticVotes === undefined
      ? 0
      : parseVoteCount(input.criticVotes) ?? 0;

  const ratingCount = communityVotes + criticVotes;
  if (ratingCount < MIN_AGGREGATE_VOTES) return null;

  const result: AggregateRatingValue = {
    '@type': 'AggregateRating',
    ratingValue: Number(ratingValue.toFixed(1)),
    bestRating: 10,
    worstRating: 1,
    ratingCount,
  };

  // Only add reviewCount for an actual count of visible review docs with text.
  if (input.reviewCount !== undefined) {
    const reviewCount = Number(input.reviewCount);
    if (
      Number.isFinite(reviewCount) &&
      Number.isInteger(reviewCount) &&
      reviewCount > 0
    ) {
      result.reviewCount = reviewCount;
    }
  }

  return result;
}
