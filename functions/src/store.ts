/**
 * Shared types and small helpers for the review-sync Cloud Functions.
 *
 * Handlers talk to a minimal injectable `SyncStore` instead of Firebase Admin
 * directly. The production adapter lives in `adminStore.ts`; tests use an
 * in-memory fake that records writes and transactions.
 */

export type ReviewSyncMode = 'off' | 'shadow' | 'apply';

/** Parses REVIEW_SYNC_MODE. Anything unknown/empty falls back to `off`. */
export const parseReviewSyncMode = (value: unknown): ReviewSyncMode => {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (normalized === 'shadow' || normalized === 'apply' || normalized === 'off') {
    return normalized;
  }
  return 'off';
};

export interface Logger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export const consoleLogger: Logger = {
  info(message, meta) {
    if (meta === undefined) console.info(message);
    else console.info(message, meta);
  },
  warn(message, meta) {
    if (meta === undefined) console.warn(message);
    else console.warn(message, meta);
  },
  error(message, meta) {
    if (meta === undefined) console.error(message);
    else console.error(message, meta);
  },
};

/** A Firestore document read into plain data (`id` is the document id). */
export interface DocRecord {
  id: string;
  data: Record<string, any>;
}

export interface SyncReads {
  getLink(articleId: string): Promise<Record<string, any> | null>;
  getUser(userId: string): Promise<Record<string, any> | null>;
  /** Ratings for one (film, user) pair; single-field userId query + film filter. */
  queryRatingsForPair(filmId: string, userId: string): Promise<DocRecord[]>;
  queryRatingsBySourceArticle(articleId: string): Promise<DocRecord[]>;
  queryArticlesByFilm(filmId: string): Promise<DocRecord[]>;
  /** Articles with status == 'scheduled' (scheduledAt filtered in memory). */
  queryScheduledArticles(): Promise<DocRecord[]>;
  getFilm(filmId: string): Promise<Record<string, any> | null>;
  queryRatingsByFilm(filmId: string): Promise<DocRecord[]>;
}

export interface SyncTransaction {
  getRating(ratingId: string): Promise<Record<string, any> | null>;
  setRating(ratingId: string, data: Record<string, any>): void;
  deleteRating(ratingId: string): void;
  setLink(articleId: string, data: Record<string, any>): void;
  deleteLink(articleId: string): void;
  getFilm(filmId: string): Promise<Record<string, any> | null>;
  queryRatingsByFilm(filmId: string): Promise<DocRecord[]>;
  updateFilm(filmId: string, data: Record<string, any>): void;
}

export interface SyncStore extends SyncReads {
  runTransaction<T>(fn: (tx: SyncTransaction) => Promise<T>): Promise<T>;
}
