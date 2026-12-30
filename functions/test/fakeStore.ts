/**
 * In-memory `SyncStore` used by the mocked-Firestore handler tests.
 * Supports the same reads/transactions as the Admin adapter and records every
 * write so tests can assert shadow/off modes write nothing.
 */

import type { DocRecord, Logger, SyncStore, SyncTransaction } from '../src/store.js';

const clone = <T>(value: T): T =>
  value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);

export interface RecordedWrite {
  type: 'set-rating' | 'delete-rating' | 'set-link' | 'delete-link' | 'update-film';
  id: string;
  data?: Record<string, any>;
}

export interface FakeLogger extends Logger {
  infos: Array<{ message: string; meta?: Record<string, unknown> }>;
  warns: Array<{ message: string; meta?: Record<string, unknown> }>;
  errors: Array<{ message: string; meta?: Record<string, unknown> }>;
}

export const createFakeLogger = (): FakeLogger => {
  const infos: FakeLogger['infos'] = [];
  const warns: FakeLogger['warns'] = [];
  const errors: FakeLogger['errors'] = [];
  return {
    infos,
    warns,
    errors,
    info(message, meta) {
      infos.push({ message, meta });
    },
    warn(message, meta) {
      warns.push({ message, meta });
    },
    error(message, meta) {
      errors.push({ message, meta });
    },
  };
};

export class FakeSyncStore implements SyncStore {
  articles = new Map<string, Record<string, any>>();
  users = new Map<string, Record<string, any>>();
  ratings = new Map<string, Record<string, any>>();
  films = new Map<string, Record<string, any>>();
  links = new Map<string, Record<string, any>>();

  transactionCount = 0;
  readCount = 0;
  writes: RecordedWrite[] = [];

  resetCounters(): void {
    this.transactionCount = 0;
    this.readCount = 0;
    this.writes = [];
  }

  async getLink(articleId: string): Promise<Record<string, any> | null> {
    this.readCount += 1;
    const data = this.links.get(articleId);
    return data ? clone(data) : null;
  }

  async getUser(userId: string): Promise<Record<string, any> | null> {
    this.readCount += 1;
    const data = this.users.get(userId);
    return data ? clone(data) : null;
  }

  async getFilm(filmId: string): Promise<Record<string, any> | null> {
    this.readCount += 1;
    const data = this.films.get(filmId);
    return data ? clone(data) : null;
  }

  async queryRatingsForPair(filmId: string, userId: string): Promise<DocRecord[]> {
    this.readCount += 1;
    return [...this.ratings.entries()]
      .filter(([, data]) => data.filmId === filmId && data.userId === userId)
      .map(([id, data]) => ({ id, data: clone(data) }));
  }

  async queryRatingsBySourceArticle(articleId: string): Promise<DocRecord[]> {
    this.readCount += 1;
    return [...this.ratings.entries()]
      .filter(([, data]) => data.sourceArticleId === articleId)
      .map(([id, data]) => ({ id, data: clone(data) }));
  }

  async queryArticlesByFilm(filmId: string): Promise<DocRecord[]> {
    this.readCount += 1;
    return [...this.articles.entries()]
      .filter(([, data]) => data.relatedFilmId === filmId)
      .map(([id, data]) => ({ id, data: clone(data) }));
  }

  async queryScheduledArticles(): Promise<DocRecord[]> {
    this.readCount += 1;
    return [...this.articles.entries()]
      .filter(([, data]) => data.status === 'scheduled')
      .map(([id, data]) => ({ id, data: clone(data) }));
  }

  async queryRatingsByFilm(filmId: string): Promise<DocRecord[]> {
    this.readCount += 1;
    return [...this.ratings.entries()]
      .filter(([, data]) => data.filmId === filmId)
      .map(([id, data]) => ({ id, data: clone(data) }));
  }

  async runTransaction<T>(fn: (tx: SyncTransaction) => Promise<T>): Promise<T> {
    this.transactionCount += 1;

    const stagedRatingSets = new Map<string, Record<string, any>>();
    const stagedRatingDeletes = new Set<string>();
    const stagedLinkSets = new Map<string, Record<string, any>>();
    const stagedLinkDeletes = new Set<string>();
    const stagedFilmUpdates = new Map<string, Record<string, any>>();

    const tx: SyncTransaction = {
      getRating: async ratingId => {
        this.readCount += 1;
        const data = this.ratings.get(ratingId);
        return data ? clone(data) : null;
      },
      setRating: (ratingId, data) => {
        stagedRatingDeletes.delete(ratingId);
        stagedRatingSets.set(ratingId, clone(data));
        this.writes.push({ type: 'set-rating', id: ratingId, data: clone(data) });
      },
      deleteRating: ratingId => {
        stagedRatingSets.delete(ratingId);
        stagedRatingDeletes.add(ratingId);
        this.writes.push({ type: 'delete-rating', id: ratingId });
      },
      setLink: (articleId, data) => {
        stagedLinkDeletes.delete(articleId);
        stagedLinkSets.set(articleId, clone(data));
        this.writes.push({ type: 'set-link', id: articleId, data: clone(data) });
      },
      deleteLink: articleId => {
        stagedLinkSets.delete(articleId);
        stagedLinkDeletes.add(articleId);
        this.writes.push({ type: 'delete-link', id: articleId });
      },
      getFilm: async filmId => {
        this.readCount += 1;
        const data = this.films.get(filmId);
        return data ? clone(data) : null;
      },
      queryRatingsByFilm: async filmId => {
        this.readCount += 1;
        return [...this.ratings.entries()]
          .filter(([, data]) => data.filmId === filmId)
          .map(([id, data]) => ({ id, data: clone(data) }));
      },
      updateFilm: (filmId, data) => {
        const base = stagedFilmUpdates.get(filmId) ?? this.films.get(filmId) ?? {};
        stagedFilmUpdates.set(filmId, { ...base, ...clone(data) });
        this.writes.push({ type: 'update-film', id: filmId, data: clone(data) });
      },
    };

    const result = await fn(tx);

    for (const [id, data] of stagedRatingSets) this.ratings.set(id, clone(data));
    for (const id of stagedRatingDeletes) this.ratings.delete(id);
    for (const [id, data] of stagedLinkSets) this.links.set(id, clone(data));
    for (const id of stagedLinkDeletes) this.links.delete(id);
    for (const [id, data] of stagedFilmUpdates) this.films.set(id, clone(data));

    return result;
  }
}
