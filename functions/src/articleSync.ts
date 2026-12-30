/**
 * Article write -> critic rating sync handler.
 *
 * Gathers the live author role (users/{uid}, never the embedded
 * article.author.role snapshot), the article's link document, affected rating
 * documents, competing sibling review articles and their links, then runs the
 * shared pure planner `planReviewSync` from src/utils/articleReview.ts.
 *
 * - `off`    : returns immediately, no reads/writes.
 * - `shadow` : logs the planned actions/links and writes nothing.
 * - `apply`  : applies rating and link writes in one Firestore transaction.
 *              No-op plans (identical rating/link data) skip writes so a
 *              repeated scheduled reconcile is idempotent.
 */

import {
  getArticleReviewKind,
  getReviewArticleAuthorId,
  getArticleReviewEligibility,
  planReviewSync,
  type ReviewArticleLinkRecord,
  type ReviewArticleSnapshot,
  type ReviewAuthorUser,
  type ReviewManualRatingSnapshot,
  type ReviewRatingSnapshot,
  type ReviewSyncPlan,
  type ReviewUpsertAction,
} from '../../src/utils/articleReview.js';
import { consoleLogger, type DocRecord, type Logger, type ReviewSyncMode, type SyncStore } from './store.js';

export type ArticleSyncTrigger = 'article-write' | 'scheduled-reconcile';

export interface ArticleSyncResult {
  mode: ReviewSyncMode;
  trigger: ArticleSyncTrigger;
  articleId: string;
  skipped?: boolean;
  plan: ReviewSyncPlan | null;
  shadowLogged?: boolean;
  changed?: number;
}

export interface ArticleSyncOptions {
  articleId: string;
  before: Record<string, any> | null;
  after: Record<string, any> | null;
  mode: ReviewSyncMode;
  now?: Date;
  trigger?: ArticleSyncTrigger;
  logger?: Logger;
}

const isRecord = (value: unknown): value is Record<string, any> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export const toArticleSnapshot = (
  id: string,
  data: Record<string, any> | null | undefined
): ReviewArticleSnapshot | null => {
  if (!isRecord(data)) return null;
  return { ...data, id } as ReviewArticleSnapshot;
};

export const normalizePreviousManual = (value: unknown): ReviewManualRatingSnapshot | null => {
  if (!isRecord(value)) return null;
  if (typeof value.score !== 'number' || !Number.isFinite(value.score)) return null;
  return {
    score: value.score,
    ...(typeof value.scoreScale === 'number' && Number.isFinite(value.scoreScale)
      ? { scoreScale: value.scoreScale }
      : {}),
    headline: typeof value.headline === 'string' ? value.headline : '',
    reviewText: typeof value.reviewText === 'string' ? value.reviewText : '',
    userRole: typeof value.userRole === 'string' ? value.userRole : '',
  };
};

export const toLinkRecord = (
  articleId: string,
  data: Record<string, any> | null | undefined
): ReviewArticleLinkRecord | null => {
  if (!isRecord(data)) return null;
  const linkArticleId =
    typeof data.articleId === 'string' && data.articleId.trim()
      ? data.articleId
      : articleId;
  const authorId = typeof data.authorId === 'string' ? data.authorId : '';
  const filmId = typeof data.filmId === 'string' ? data.filmId : '';
  const ratingId = typeof data.ratingId === 'string' ? data.ratingId : '';
  if (!authorId || !filmId || !ratingId) return null;
  const score =
    typeof data.appliedScore === 'number' && Number.isFinite(data.appliedScore)
      ? data.appliedScore
      : typeof data.score === 'number' && Number.isFinite(data.score)
        ? data.score
        : 0;
  return {
    articleId: linkArticleId,
    authorId,
    filmId,
    ratingId,
    score,
    previousManual: normalizePreviousManual(data.previousManual),
    ...(typeof data.updatedAt === 'string' ? { updatedAt: data.updatedAt } : {}),
  };
};

const toAuthorUser = (userId: string, data: Record<string, any> | null): ReviewAuthorUser | null => {
  if (!data) return null;
  return {
    ...data,
    id: typeof data.id === 'string' && data.id ? data.id : userId,
  } as ReviewAuthorUser;
};

const toRatingSnapshot = (doc: DocRecord): ReviewRatingSnapshot =>
  ({ ...doc.data, id: doc.id }) as ReviewRatingSnapshot;

const resolveArticleUpdatedAt = (
  snapshot: ReviewArticleSnapshot | null | undefined,
  fallback: string
): string => {
  if (snapshot) {
    for (const candidate of [snapshot.updatedAt, snapshot.publishedAtTimestamp, snapshot.publishedAt]) {
      if (typeof candidate === 'string' && candidate.trim()) return candidate;
    }
  }
  return fallback;
};

const UPSERT_FIELDS: Array<keyof ReviewUpsertAction['fields']> = [
  'filmId',
  'userId',
  'userName',
  'userAvatar',
  'userRole',
  'score',
  'scoreScale',
  'headline',
  'reviewText',
  'source',
  'sourceArticleId',
];

const ratingMatchesUpsert = (
  current: Record<string, any>,
  fields: ReviewUpsertAction['fields']
): boolean =>
  UPSERT_FIELDS.every(field => current[field] === fields[field]);

const ratingMatchesManual = (
  current: Record<string, any>,
  previous: ReviewManualRatingSnapshot
): boolean => {
  if ('source' in current || 'sourceArticleId' in current) return false;
  if (
    current.score !== previous.score ||
    current.headline !== previous.headline ||
    current.reviewText !== previous.reviewText ||
    current.userRole !== previous.userRole
  ) {
    return false;
  }
  const expectedScale =
    typeof previous.scoreScale === 'number' && Number.isFinite(previous.scoreScale)
      ? previous.scoreScale
      : undefined;
  return current.scoreScale === expectedScale;
};

const sameJson = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const linkMatchesStored = (
  existing: Record<string, any> | null,
  next: Record<string, any>
): boolean => {
  if (!existing) return false;
  return (
    existing.articleId === next.articleId &&
    existing.authorId === next.authorId &&
    existing.filmId === next.filmId &&
    existing.ratingId === next.ratingId &&
    existing.active === true &&
    existing.appliedScore === next.appliedScore &&
    existing.articleUpdatedAt === next.articleUpdatedAt &&
    sameJson(existing.previousManual, next.previousManual)
  );
};

export const syncArticleReview = async (
  store: SyncStore,
  options: ArticleSyncOptions
): Promise<ArticleSyncResult> => {
  const { articleId, before, after, mode } = options;
  const now = options.now ?? new Date();
  const trigger = options.trigger ?? 'article-write';
  const logger = options.logger ?? consoleLogger;
  const result: ArticleSyncResult = { mode, trigger, articleId, plan: null };

  if (mode === 'off') {
    result.skipped = true;
    return result;
  }

  const beforeSnap = toArticleSnapshot(articleId, before);
  const afterSnap = toArticleSnapshot(articleId, after);
  const existingLinkRaw = await store.getLink(articleId);
  const existingLink = toLinkRecord(articleId, existingLinkRaw);

  const beforeIsReview = beforeSnap
    ? getArticleReviewKind(beforeSnap.subCategory) !== null
    : false;
  const afterIsReview = afterSnap
    ? getArticleReviewKind(afterSnap.subCategory) !== null
    : false;
  if (!beforeIsReview && !afterIsReview && !existingLink) {
    // Ordinary editorial article with no prior review sync: nothing to do.
    return result;
  }

  const afterAuthorId = getReviewArticleAuthorId(afterSnap);
  const beforeAuthorId = getReviewArticleAuthorId(beforeSnap);

  const users = new Map<string, ReviewAuthorUser | null>();
  const loadUser = async (userId: string | null | undefined): Promise<void> => {
    if (!userId || users.has(userId)) return;
    const data = await store.getUser(userId);
    users.set(userId, toAuthorUser(userId, data));
  };

  const seedAuthorIds = new Set<string>();
  if (afterAuthorId) seedAuthorIds.add(afterAuthorId);
  if (beforeAuthorId) seedAuthorIds.add(beforeAuthorId);
  if (existingLink?.authorId) seedAuthorIds.add(existingLink.authorId);
  await Promise.all([...seedAuthorIds].map(id => loadUser(id)));

  const afterUser = afterAuthorId ? users.get(afterAuthorId) ?? null : null;
  const beforeUser = beforeAuthorId ? users.get(beforeAuthorId) ?? null : null;
  const afterEligibility = afterSnap
    ? getArticleReviewEligibility(afterSnap, afterUser, { now })
    : null;

  // Ratings previously managed by this article (helps clean up old film/author
  // pairs even if the link document is missing).
  const sourceRatings = await store.queryRatingsBySourceArticle(articleId);
  const ratingById = new Map<string, DocRecord>();
  for (const doc of sourceRatings) ratingById.set(doc.id, doc);

  const pairs = new Map<string, { filmId: string; authorId: string }>();
  const pairKey = (filmId: string, authorId: string) => `${filmId}\u0000${authorId}`;
  const addPair = (filmId: unknown, authorId: unknown): void => {
    if (typeof filmId !== 'string' || !filmId) return;
    if (typeof authorId !== 'string' || !authorId) return;
    pairs.set(pairKey(filmId, authorId), { filmId, authorId });
  };

  if (
    afterEligibility?.eligible &&
    afterEligibility.kind === 'film' &&
    afterEligibility.authorId &&
    afterEligibility.filmId
  ) {
    addPair(afterEligibility.filmId, afterEligibility.authorId);
  }
  if (existingLink) addPair(existingLink.filmId, existingLink.authorId);
  for (const doc of sourceRatings) {
    addPair(doc.data.filmId, doc.data.userId);
  }

  // Load author users for all pair authors (e.g. previous author after change).
  await Promise.all([...pairs.values()].map(pair => loadUser(pair.authorId)));

  // Existing ratings for every affected (film, author) pair.
  await Promise.all(
    [...pairs.values()].map(async pair => {
      const docs = await store.queryRatingsForPair(pair.filmId, pair.authorId);
      for (const doc of docs) {
        if (doc.data.filmId === pair.filmId && doc.data.userId === pair.authorId) {
          ratingById.set(doc.id, doc);
        }
      }
    })
  );

  // Competing live review articles for the affected pairs, and their links.
  const siblings: ReviewArticleSnapshot[] = [];
  const siblingById = new Map<string, ReviewArticleSnapshot>();
  const filmIds = new Set([...pairs.values()].map(pair => pair.filmId));
  for (const filmId of filmIds) {
    const docs = await store.queryArticlesByFilm(filmId);
    for (const doc of docs) {
      if (doc.id === articleId || siblingById.has(doc.id)) continue;
      const snap = toArticleSnapshot(doc.id, doc.data);
      if (!snap) continue;
      const siblingAuthorId = getReviewArticleAuthorId(snap);
      const siblingFilmId =
        typeof snap.relatedFilmId === 'string' ? snap.relatedFilmId.trim() : '';
      if (!siblingAuthorId || !siblingFilmId) continue;
      if (!pairs.has(pairKey(siblingFilmId, siblingAuthorId))) continue;
      siblingById.set(doc.id, snap);
      siblings.push(snap);
    }
  }

  const knownLinks = new Map<string, Record<string, any>>();
  if (existingLinkRaw) knownLinks.set(articleId, existingLinkRaw);
  const siblingLinks: ReviewArticleLinkRecord[] = [];
  await Promise.all(
    siblings.map(async sibling => {
      const raw = await store.getLink(sibling.id);
      if (!raw) return;
      knownLinks.set(sibling.id, raw);
      const link = toLinkRecord(sibling.id, raw);
      if (link) siblingLinks.push(link);
    })
  );

  const authorUsers: Record<string, ReviewAuthorUser | null> = {};
  for (const [userId, user] of users) authorUsers[userId] = user;

  const authorUser = afterSnap ? afterUser : beforeUser;
  const previousAuthorUser =
    beforeAuthorId && beforeAuthorId !== afterAuthorId ? beforeUser : undefined;

  const plan = planReviewSync({
    before: beforeSnap,
    after: afterSnap,
    authorUser,
    ...(previousAuthorUser !== undefined ? { previousAuthorUser } : {}),
    existingRatings: [...ratingById.values()].map(toRatingSnapshot),
    existingLink,
    siblingReviews: siblings,
    siblingLinks,
    authorUsers,
    now,
  });
  result.plan = plan;

  if (mode === 'shadow') {
    result.shadowLogged = true;
    logger.info('[review-sync] shadow article plan', {
      mode,
      trigger,
      articleId,
      actions: plan.actions,
      links: plan.links,
      removeLinkArticleIds: plan.removeLinkArticleIds,
      winners: plan.winners,
    });
    return result;
  }

  const hasLinkWrites = plan.links.length > 0 || plan.removeLinkArticleIds.length > 0;
  if (plan.actions.length === 0 && !hasLinkWrites) {
    result.changed = 0;
    return result;
  }

  const nowIso = now.toISOString();
  const articleSnapshots = new Map<string, ReviewArticleSnapshot>();
  if (beforeSnap) articleSnapshots.set(beforeSnap.id, beforeSnap);
  if (afterSnap) articleSnapshots.set(afterSnap.id, afterSnap);
  for (const sibling of siblings) articleSnapshots.set(sibling.id, sibling);

  const changed = await store.runTransaction(async tx => {
    // Firestore transactions require all reads before all writes.
    const actionRatingIds = [...new Set(plan.actions.map(action => action.ratingId))];
    const currentRatings = new Map<string, Record<string, any> | null>();
    for (const ratingId of actionRatingIds) {
      currentRatings.set(ratingId, await tx.getRating(ratingId));
    }

    let writes = 0;

    for (const action of plan.actions) {
      const current = currentRatings.get(action.ratingId) ?? null;

      if (action.type === 'upsert') {
        if (!current) {
          tx.setRating(action.ratingId, {
            id: action.ratingId,
            ...action.fields,
            createdAt: nowIso,
            updatedAt: nowIso,
            likes: 0,
            views: 0,
            commentsCount: 0,
            featured: false,
          });
          writes += 1;
        } else if (!ratingMatchesUpsert(current, action.fields)) {
          tx.setRating(action.ratingId, {
            // Reuse the existing doc: preserve likes/views/createdAt/attached
            // media and ownership metadata while replacing review content.
            ...current,
            ...action.fields,
            id: action.ratingId,
            updatedAt: nowIso,
          });
          writes += 1;
        }
        continue;
      }

      if (action.type === 'restore-manual') {
        const previous = action.previousManual;
        if (current) {
          if (!ratingMatchesManual(current, previous)) {
            const next: Record<string, any> = {
              ...current,
              id: action.ratingId,
              score: previous.score,
              headline: previous.headline,
              reviewText: previous.reviewText,
              userRole: previous.userRole,
              updatedAt: nowIso,
            };
            if (
              typeof previous.scoreScale === 'number' &&
              Number.isFinite(previous.scoreScale)
            ) {
              next.scoreScale = previous.scoreScale;
            } else {
              delete next.scoreScale;
            }
            delete next.source;
            delete next.sourceArticleId;
            tx.setRating(action.ratingId, next);
            writes += 1;
          }
        } else {
          tx.setRating(action.ratingId, {
            id: action.ratingId,
            filmId: action.filmId,
            userId: action.authorId,
            userName: '',
            userAvatar: '',
            userRole: previous.userRole,
            score: previous.score,
            ...(typeof previous.scoreScale === 'number' &&
            Number.isFinite(previous.scoreScale)
              ? { scoreScale: previous.scoreScale }
              : {}),
            headline: previous.headline,
            reviewText: previous.reviewText,
            createdAt: nowIso,
            updatedAt: nowIso,
            likes: 0,
            views: 0,
            commentsCount: 0,
            featured: false,
          });
          writes += 1;
        }
        continue;
      }

      if (action.type === 'delete') {
        if (current) {
          tx.deleteRating(action.ratingId);
          writes += 1;
        }
      }
    }

    for (const link of plan.links) {
      const articleSnap = articleSnapshots.get(link.articleId);
      const storedLink = {
        articleId: link.articleId,
        authorId: link.authorId,
        filmId: link.filmId,
        ratingId: link.ratingId,
        active: true,
        appliedScore: link.score,
        articleUpdatedAt: resolveArticleUpdatedAt(articleSnap, nowIso),
        previousManual: link.previousManual,
        updatedAt: nowIso,
      };
      const existingRaw = knownLinks.get(link.articleId) ?? null;
      if (!linkMatchesStored(existingRaw, storedLink)) {
        tx.setLink(link.articleId, storedLink);
        writes += 1;
      }
    }

    const newLinkIds = new Set(plan.links.map(link => link.articleId));
    for (const removeId of plan.removeLinkArticleIds) {
      if (newLinkIds.has(removeId)) continue;
      if (knownLinks.has(removeId)) {
        tx.deleteLink(removeId);
        writes += 1;
      }
    }

    return writes;
  });

  result.changed = changed;
  if (changed > 0) {
    logger.info('[review-sync] applied article plan', {
      mode,
      trigger,
      articleId,
      changed,
      actions: plan.actions.map(action => ({
        type: action.type,
        articleId: action.articleId,
        authorId: action.authorId,
        filmId: action.filmId,
        ratingId: action.ratingId,
      })),
      links: plan.links.map(link => link.articleId),
      removedLinks: plan.removeLinkArticleIds,
    });
  }
  return result;
};

