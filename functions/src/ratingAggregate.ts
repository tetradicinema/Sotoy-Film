/**
 * Rating write -> film aggregate recompute handler.
 *
 * Mirrors the client `recomputeFilmAggregate` via the shared pure helper
 * `computeFilmAggregateUpdate` (src/utils/filmRatings.ts): bases/fallbacks are
 * preserved, legacy 5-scale values are doubled once, and the full aggregate is
 * rebuilt from the ratings collection. Writes happen inside a transaction and
 * only when at least one aggregate field actually changes, so retries and
 * repeated events are idempotent.
 *
 * Flow: article write -> rating write (article trigger) -> this trigger ->
 * film aggregate write. This handler never writes ratings/articles, so there
 * are no trigger loops.
 */

import { computeFilmAggregateUpdate } from '../../src/utils/filmRatings.js';
import {
  consoleLogger,
  type Logger,
  type ReviewSyncMode,
  type SyncStore,
} from './store.js';

const AGGREGATE_FIELDS = [
  'skorSotoy',
  'totalVotes',
  'criticsSkorSotoy',
  'criticVotes',
  'baseSkorSotoy',
  'baseCriticsSkorSotoy',
  'scoreScale',
] as const;

type AggregateField = (typeof AGGREGATE_FIELDS)[number];

export interface RatingSyncOptions {
  ratingId?: string;
  before: Record<string, any> | null;
  after: Record<string, any> | null;
  mode: ReviewSyncMode;
  now?: Date;
  logger?: Logger;
}

export interface RatingSyncFilmOutcome {
  filmId: string;
  changedFields: AggregateField[];
}

export interface RatingSyncResult {
  mode: ReviewSyncMode;
  ratingId?: string;
  skipped?: boolean;
  films: RatingSyncFilmOutcome[];
}

const getFilmId = (data: Record<string, any> | null): string => {
  if (!data) return '';
  return typeof data.filmId === 'string' ? data.filmId.trim() : '';
};

/**
 * The aggregate only depends on the rating's filmId, score, scoreScale and
 * userRole (plus whether the document exists). Likes/views/featured edits and
 * metadata-only changes cannot change the aggregate, so skip the read cost.
 */
export const ratingChangeAffectsAggregate = (
  before: Record<string, any> | null,
  after: Record<string, any> | null
): boolean => {
  if (!before || !after) return true;
  if (getFilmId(before) !== getFilmId(after)) return true;
  return (
    before.score !== after.score ||
    before.scoreScale !== after.scoreScale ||
    (before.userRole ?? null) !== (after.userRole ?? null)
  );
};

const diffAggregate = (
  film: Record<string, any>,
  update: Record<string, any>
): Record<string, any> => {
  const changes: Record<string, any> = {};
  for (const field of AGGREGATE_FIELDS) {
    if (film[field] !== update[field]) changes[field] = update[field];
  }
  return changes;
};

export const syncRatingAggregate = async (
  store: SyncStore,
  options: RatingSyncOptions
): Promise<RatingSyncResult> => {
  const { before, after, mode, ratingId } = options;
  const logger = options.logger ?? consoleLogger;
  const result: RatingSyncResult = {
    mode,
    ...(ratingId ? { ratingId } : {}),
    films: [],
  };

  if (mode === 'off') {
    result.skipped = true;
    return result;
  }
  if (!ratingChangeAffectsAggregate(before, after)) {
    result.skipped = true;
    return result;
  }

  const filmIds = new Set<string>();
  const beforeFilmId = getFilmId(before);
  const afterFilmId = getFilmId(after);
  if (beforeFilmId) filmIds.add(beforeFilmId);
  if (afterFilmId) filmIds.add(afterFilmId);
  if (filmIds.size === 0) {
    result.skipped = true;
    return result;
  }

  for (const filmId of filmIds) {
    if (mode === 'shadow') {
      const film = await store.getFilm(filmId);
      if (!film) {
        logger.warn('[review-sync] shadow aggregate skipped: film missing', {
          mode,
          filmId,
          ratingId,
        });
        continue;
      }
      const ratings = await store.queryRatingsByFilm(filmId);
      const update = computeFilmAggregateUpdate(
        film,
        ratings.map(doc => doc.data)
      );
      const changes = diffAggregate(film, update as unknown as Record<string, any>);
      const changedFields = Object.keys(changes) as AggregateField[];
      if (changedFields.length > 0) {
        logger.info('[review-sync] shadow aggregate plan', {
          mode,
          filmId,
          ratingId,
          changedFields,
          update,
        });
      }
      result.films.push({ filmId, changedFields });
      continue;
    }

    const outcome = await store.runTransaction(async tx => {
      // Reads first (Firestore transaction requirement).
      const film = await tx.getFilm(filmId);
      if (!film) return { missing: true as const, changedFields: [] as AggregateField[] };
      const ratings = await tx.queryRatingsByFilm(filmId);
      const update = computeFilmAggregateUpdate(
        film,
        ratings.map(doc => doc.data)
      );
      const changes = diffAggregate(film, update as unknown as Record<string, any>);
      const changedFields = Object.keys(changes) as AggregateField[];
      if (changedFields.length > 0) {
        tx.updateFilm(filmId, changes);
      }
      return { missing: false as const, changedFields };
    });

    if (outcome.missing) {
      logger.warn('[review-sync] aggregate skipped: film missing', {
        mode,
        filmId,
        ratingId,
      });
      continue;
    }
    if (outcome.changedFields.length > 0) {
      logger.info('[review-sync] aggregate updated', {
        mode,
        filmId,
        ratingId,
        changedFields: outcome.changedFields,
      });
    }
    result.films.push({ filmId, changedFields: outcome.changedFields });
  }

  return result;
};
