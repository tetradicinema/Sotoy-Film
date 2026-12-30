/**
 * Pure helpers for "review article -> film review" synchronization.
 *
 * This module has no Firebase/React imports so the sync planner, eligibility
 * checks and attachment validation can be unit tested in Node and reused by
 * the future server-side trigger (Phase 2) and the backfill script.
 */

import { isArticleLive } from './articleDates.js';
import { isCriticRole } from './filmRatings.js';

// ---------------------------------------------------------------------------
// Rating value & article classification
// ---------------------------------------------------------------------------

export const REVIEW_RATING_MIN = 1;
export const REVIEW_RATING_MAX = 10;

/** Review rating must be a finite number on the 1-10 scale. */
export const isValidReviewRating = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= REVIEW_RATING_MIN &&
  value <= REVIEW_RATING_MAX;

export type ReviewArticleKind = 'film' | 'gear';

/**
 * Maps an article sub-category to its review kind.
 * - "reviews"      -> film/series review (syncs to relatedFilmId)
 * - "gear-reviews" -> gear review (never touches a film aggregate)
 */
export const getArticleReviewKind = (subCategory: unknown): ReviewArticleKind | null => {
  const normalized =
    typeof subCategory === 'string' ? subCategory.trim().toLowerCase() : '';
  if (normalized === 'reviews') return 'film';
  if (normalized === 'gear-reviews') return 'gear';
  return null;
};

export const isReviewArticle = (
  article: { subCategory?: unknown } | null | undefined
): boolean => getArticleReviewKind(article?.subCategory) !== null;

/** Deterministic rating document id for one critic's vote on one film. */
export const buildCriticRatingId = (filmId: string, authorId: string): string =>
  `critic_${filmId}__${authorId}`;

// ---------------------------------------------------------------------------
// Article / user snapshots
// ---------------------------------------------------------------------------

/** Minimal article shape shared by the pure helpers. */
export interface ReviewArticleSnapshot {
  id: string;
  title?: string | null;
  slug?: string | null;
  excerpt?: string | null;
  content?: string | null;
  category?: string | null;
  subCategory?: string | null;
  status?: string | null;
  scheduledAt?: string | null;
  publishedAt?: string | null;
  publishedAtTimestamp?: string | null;
  updatedAt?: string | null;
  authorId?: string | null;
  author?: {
    id?: string | null;
    name?: string | null;
    avatar?: string | null;
    role?: string | null;
  } | null;
  relatedFilmId?: string | null;
  relatedFilmIds?: string[];
  reviewRating?: unknown;
  reviewedProduct?: {
    name?: string | null;
    brand?: string | null;
  } | null;
}

/** Live users/{uid} snapshot. `role` here is the only authoritative role. */
export interface ReviewAuthorUser {
  id?: string | null;
  role?: string | null;
  name?: string | null;
  avatar?: string | null;
}

/** Author id resolution: `authorId` first, then embedded `author.id`. */
export const getReviewArticleAuthorId = (
  article: ReviewArticleSnapshot | null | undefined
): string | null => {
  if (!article) return null;
  const topLevel =
    typeof article.authorId === 'string' ? article.authorId.trim() : '';
  if (topLevel) return topLevel;
  const embedded =
    typeof article.author?.id === 'string' ? article.author.id.trim() : '';
  return embedded || null;
};

export interface ReviewArticleEligibility {
  eligible: boolean;
  kind: ReviewArticleKind | null;
  authorId: string | null;
  /** Primary film for film/series reviews; null for gear reviews. */
  filmId: string | null;
  rating: number | null;
  /** Product name for gear reviews. */
  productName: string | null;
  reasons: string[];
}

export interface ReviewEligibilityOptions {
  now?: Date;
}

/**
 * Checks whether an article is currently eligible to be synced as a critic
 * review. The author's role is read ONLY from the live users document, never
 * from the embedded `article.author.role` snapshot.
 */
export const getArticleReviewEligibility = (
  article: ReviewArticleSnapshot | null | undefined,
  authorUser: ReviewAuthorUser | null | undefined,
  options?: ReviewEligibilityOptions
): ReviewArticleEligibility => {
  const result: ReviewArticleEligibility = {
    eligible: false,
    kind: null,
    authorId: null,
    filmId: null,
    rating: null,
    productName: null,
    reasons: [],
  };

  if (!article) {
    result.reasons.push('missing-article');
    return result;
  }

  const kind = getArticleReviewKind(article.subCategory);
  if (!kind) {
    result.reasons.push('not-review-article');
    return result;
  }
  result.kind = kind;

  const now = options?.now ?? new Date();
  if (!isArticleLive(article, now)) result.reasons.push('not-live');

  if (isValidReviewRating(article.reviewRating)) {
    result.rating = article.reviewRating;
  } else {
    result.reasons.push('invalid-review-rating');
  }

  const authorId = getReviewArticleAuthorId(article);
  result.authorId = authorId;
  if (!authorId) {
    result.reasons.push('missing-author');
  }

  if (!authorUser) {
    result.reasons.push('author-user-missing');
  } else if (!isCriticRole(authorUser.role)) {
    result.reasons.push('author-not-critic');
  }

  if (kind === 'film') {
    const filmId =
      typeof article.relatedFilmId === 'string' ? article.relatedFilmId.trim() : '';
    result.filmId = filmId || null;
    if (!filmId) result.reasons.push('missing-related-film');
  } else {
    const productName =
      typeof article.reviewedProduct?.name === 'string'
        ? article.reviewedProduct.name.trim()
        : '';
    result.productName = productName || null;
    if (!productName) result.reasons.push('missing-reviewed-product');
  }

  result.eligible = result.reasons.length === 0;
  return result;
};

// ---------------------------------------------------------------------------
// Sync planner: article before/after -> rating document actions
// ---------------------------------------------------------------------------

export interface ReviewRatingSnapshot {
  id: string;
  filmId: string;
  userId: string;
  userRole?: string | null;
  userName?: string | null;
  userAvatar?: string | null;
  score?: number | null;
  scoreScale?: number | null;
  headline?: string | null;
  reviewText?: string | null;
  createdAt?: string | null;
  source?: string | null;
  sourceArticleId?: string | null;
}

/** Fields captured from a manual rating before an article replaces it. */
export interface ReviewManualRatingSnapshot {
  score: number;
  scoreScale?: number;
  headline: string;
  reviewText: string;
  userRole: string;
}

export interface ReviewArticleLinkRecord {
  articleId: string;
  authorId: string;
  filmId: string;
  ratingId: string;
  score: number;
  /** Manual rating overwritten by this article, restored on unpublish/delete. */
  previousManual: ReviewManualRatingSnapshot | null;
  updatedAt?: string;
}

export interface ReviewUpsertAction {
  type: 'upsert';
  articleId: string;
  authorId: string;
  filmId: string;
  ratingId: string;
  /** True when no existing rating document is reused and the deterministic id is created. */
  create: boolean;
  fields: {
    filmId: string;
    userId: string;
    userName: string;
    userAvatar: string;
    userRole: string;
    score: number;
    scoreScale: 10;
    headline: string;
    reviewText: string;
    source: 'article';
    sourceArticleId: string;
  };
  link: ReviewArticleLinkRecord;
}

export interface ReviewRestoreManualAction {
  type: 'restore-manual';
  articleId: string;
  authorId: string;
  filmId: string;
  ratingId: string;
  previousManual: ReviewManualRatingSnapshot;
}

export interface ReviewDeleteAction {
  type: 'delete';
  articleId: string;
  authorId: string;
  filmId: string;
  ratingId: string;
}

export type ReviewSyncAction =
  | ReviewUpsertAction
  | ReviewRestoreManualAction
  | ReviewDeleteAction;

export interface ReviewSyncPairOutcome {
  filmId: string;
  authorId: string;
  articleId: string | null;
  ratingId: string | null;
}

export interface ReviewSyncPlan {
  actions: ReviewSyncAction[];
  /** Link records to persist (the winning article for each affected pair). */
  links: ReviewArticleLinkRecord[];
  /** Article ids whose old link records must be removed. */
  removeLinkArticleIds: string[];
  /** Next link record for the processed article (`after.id ?? before.id`). */
  nextLink: ReviewArticleLinkRecord | null;
  winners: ReviewSyncPairOutcome[];
}

export interface ReviewSyncPlanInput {
  before: ReviewArticleSnapshot | null;
  after: ReviewArticleSnapshot | null;
  /** Live users document for the author of `after` (or `before` when after is null). */
  authorUser: ReviewAuthorUser | null;
  /** Live users document for the author of `before` when the author changed. */
  previousAuthorUser?: ReviewAuthorUser | null;
  /** Rating documents for the affected film/author pairs. */
  existingRatings: ReviewRatingSnapshot[];
  /** Existing link record for the article being processed, if any. */
  existingLink: ReviewArticleLinkRecord | null;
  /** Other live review articles that may compete for the same film/author. */
  siblingReviews?: ReviewArticleSnapshot[];
  /** Link records belonging to sibling articles, if any. */
  siblingLinks?: ReviewArticleLinkRecord[];
  /** Extra live user docs keyed by author id (useful for author changes/siblings). */
  authorUsers?: Record<string, ReviewAuthorUser | null | undefined>;
  now?: Date;
}

const pairKey = (filmId: string, authorId: string): string =>
  `${filmId}\u0000${authorId}`;

const compareNewestFirst = (
  a: ReviewArticleSnapshot,
  b: ReviewArticleSnapshot
): number => {
  const aTime = getArticlePublishTimeMs(a);
  const bTime = getArticlePublishTimeMs(b);
  if (aTime !== bTime) return bTime - aTime;
  // Deterministic tie-break so the winner never depends on input order.
  return b.id.localeCompare(a.id);
};

/** Publishes date used to decide the latest review for a critic/film pair. */
export const getArticlePublishTimeMs = (
  article: ReviewArticleSnapshot | null | undefined
): number => {
  if (!article) return 0;
  for (const candidate of [article.publishedAtTimestamp, article.publishedAt]) {
    if (typeof candidate !== 'string' || !candidate.trim()) continue;
    const parsed = new Date(candidate).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
};

const buildManualSnapshot = (
  rating: ReviewRatingSnapshot
): ReviewManualRatingSnapshot | null => {
  if (typeof rating.score !== 'number' || !Number.isFinite(rating.score)) {
    return null;
  }
  return {
    score: rating.score,
    ...(typeof rating.scoreScale === 'number' && Number.isFinite(rating.scoreScale)
      ? { scoreScale: rating.scoreScale }
      : {}),
    headline: typeof rating.headline === 'string' ? rating.headline : '',
    reviewText: typeof rating.reviewText === 'string' ? rating.reviewText : '',
    userRole: typeof rating.userRole === 'string' ? rating.userRole : '',
  };
};

const selectTargetRating = (
  docs: ReviewRatingSnapshot[],
  filmId: string,
  authorId: string,
  preferredRatingId: string | null,
  preferredArticleId: string | null
): ReviewRatingSnapshot | null => {
  if (docs.length === 0) return null;
  const byId = new Map(docs.map(doc => [doc.id, doc]));
  if (preferredRatingId && byId.has(preferredRatingId)) {
    return byId.get(preferredRatingId)!;
  }
  const deterministicId = buildCriticRatingId(filmId, authorId);
  if (byId.has(deterministicId)) return byId.get(deterministicId)!;
  if (preferredArticleId) {
    const bySource = docs.find(
      doc => doc.source === 'article' && doc.sourceArticleId === preferredArticleId
    );
    if (bySource) return bySource;
  }
  const articleDocs = docs
    .filter(doc => doc.source === 'article')
    .sort((a, b) => a.id.localeCompare(b.id));
  if (articleDocs.length > 0) return articleDocs[0];
  return [...docs].sort((a, b) => a.id.localeCompare(b.id))[0];
};

interface ResolvedUserMap {
  get(authorId: string | null): ReviewAuthorUser | null;
}

const buildUserMap = (input: ReviewSyncPlanInput): ResolvedUserMap => {
  const map = new Map<string, ReviewAuthorUser | null>();
  if (input.authorUsers) {
    for (const [id, user] of Object.entries(input.authorUsers)) {
      map.set(id, user ?? null);
    }
  }
  const afterAuthorId = getReviewArticleAuthorId(input.after);
  const beforeAuthorId = getReviewArticleAuthorId(input.before);
  if (beforeAuthorId && input.previousAuthorUser !== undefined) {
    map.set(beforeAuthorId, input.previousAuthorUser ?? null);
  }
  if (afterAuthorId) {
    map.set(afterAuthorId, input.authorUser ?? null);
  } else if (beforeAuthorId && input.authorUser !== undefined) {
    map.set(beforeAuthorId, input.authorUser ?? null);
  }
  return { get: authorId => (authorId ? map.get(authorId) ?? null : null) };
};

/**
 * Pure sync planner for one article write transition.
 *
 * For each affected (film, author) pair it decides the single winning live
 * review article (latest published wins, deterministic id tie-break) and emits
 * one of:
 * - `upsert`: reuse the author's existing rating doc in place, or create the
 *   deterministic `critic_${filmId}__${authorId}` document.
 * - `restore-manual`: the winning article is gone and the previous manual
 *   snapshot must be restored.
 * - `delete`: the winning article is gone and the article-created rating must
 *   be deleted.
 *
 * Gear reviews never produce film actions; they only clean up an old film link
 * when an article changes sub-category/film/author.
 */
export const planReviewSync = (input: ReviewSyncPlanInput): ReviewSyncPlan => {
  const now = input.now ?? new Date();
  const processedArticleId = input.after?.id ?? input.before?.id ?? null;
  const users = buildUserMap(input);
  const siblings = input.siblingReviews ?? [];
  const existingLinks = [input.existingLink, ...(input.siblingLinks ?? [])].filter(
    (link): link is ReviewArticleLinkRecord => Boolean(link)
  );

  const afterEligibility = input.after
    ? getArticleReviewEligibility(
        input.after,
        users.get(getReviewArticleAuthorId(input.after)),
        { now }
      )
    : null;
  const afterFilmEligible =
    Boolean(input.after) &&
    Boolean(afterEligibility?.eligible) &&
    afterEligibility?.kind === 'film' &&
    Boolean(afterEligibility.authorId) &&
    Boolean(afterEligibility.filmId);

  // Collect every pair whose rating could need to change.
  const affectedPairs = new Map<string, { filmId: string; authorId: string }>();
  const addPair = (filmId: string | null | undefined, authorId: string | null | undefined) => {
    if (!filmId || !authorId) return;
    affectedPairs.set(pairKey(filmId, authorId), { filmId, authorId });
  };

  if (afterFilmEligible && afterEligibility) {
    addPair(afterEligibility.filmId, afterEligibility.authorId);
  }
  if (input.existingLink) {
    addPair(input.existingLink.filmId, input.existingLink.authorId);
  }
  if (processedArticleId) {
    for (const rating of input.existingRatings) {
      if (rating.source === 'article' && rating.sourceArticleId === processedArticleId) {
        addPair(rating.filmId, rating.userId);
      }
    }
  }

  const pairEntries = [...affectedPairs.values()];
  // Clean up old pairs first (film/author changes), then apply the new pair.
  pairEntries.sort((a, b) => {
    const aIsAfter =
      afterFilmEligible &&
      a.filmId === afterEligibility?.filmId &&
      a.authorId === afterEligibility?.authorId;
    const bIsAfter =
      afterFilmEligible &&
      b.filmId === afterEligibility?.filmId &&
      b.authorId === afterEligibility?.authorId;
    if (aIsAfter === bIsAfter) return pairKey(a.filmId, a.authorId).localeCompare(pairKey(b.filmId, b.authorId));
    return aIsAfter ? 1 : -1;
  });

  const actions: ReviewSyncAction[] = [];
  const links: ReviewArticleLinkRecord[] = [];
  const winners: ReviewSyncPairOutcome[] = [];

  for (const pair of pairEntries) {
    const key = pairKey(pair.filmId, pair.authorId);
    const pairLinks = existingLinks.filter(
      link => pairKey(link.filmId, link.authorId) === key
    );
    const activeLink =
      input.existingLink &&
      pairKey(input.existingLink.filmId, input.existingLink.authorId) === key
        ? input.existingLink
        : pairLinks[0] ?? null;

    const pairDocs = input.existingRatings.filter(
      rating => rating.filmId === pair.filmId && rating.userId === pair.authorId
    );

    // Gather all live eligible film review articles for this pair:
    // the current article (if it targets the pair) plus sibling articles.
    const candidates: Array<{
      article: ReviewArticleSnapshot;
      rating: number;
      eligibility: ReviewArticleEligibility;
    }> = [];
    const seenArticleIds = new Set<string>();

    if (
      afterFilmEligible &&
      input.after &&
      afterEligibility &&
      afterEligibility.filmId === pair.filmId &&
      afterEligibility.authorId === pair.authorId
    ) {
      seenArticleIds.add(input.after.id);
      candidates.push({
        article: input.after,
        rating: afterEligibility.rating!,
        eligibility: afterEligibility,
      });
    }

    for (const sibling of siblings) {
      if (seenArticleIds.has(sibling.id)) continue;
      const siblingAuthorId = getReviewArticleAuthorId(sibling);
      if (siblingAuthorId !== pair.authorId) continue;
      const siblingEligibility = getArticleReviewEligibility(
        sibling,
        users.get(siblingAuthorId),
        { now }
      );
      if (
        !siblingEligibility.eligible ||
        siblingEligibility.kind !== 'film' ||
        siblingEligibility.filmId !== pair.filmId ||
        siblingEligibility.authorId !== pair.authorId ||
        siblingEligibility.rating === null
      ) {
        continue;
      }
      seenArticleIds.add(sibling.id);
      candidates.push({
        article: sibling,
        rating: siblingEligibility.rating,
        eligibility: siblingEligibility,
      });
    }

    candidates.sort((a, b) => compareNewestFirst(a.article, b.article));
    const winner = candidates[0] ?? null;

    const preferredRatingId = activeLink?.ratingId ?? null;
    const targetDoc = selectTargetRating(
      pairDocs,
      pair.filmId,
      pair.authorId,
      preferredRatingId,
      winner?.article.id ?? processedArticleId
    );

    if (winner) {
      const ratingId = targetDoc?.id ?? buildCriticRatingId(pair.filmId, pair.authorId);
      const create = !targetDoc;

      // Preserve the manual baseline: snapshot a manual doc being replaced,
      // otherwise inherit the existing link's snapshot.
      let previousManual: ReviewManualRatingSnapshot | null;
      if (targetDoc && targetDoc.source !== 'article') {
        previousManual = buildManualSnapshot(targetDoc);
      } else if (activeLink) {
        previousManual = activeLink.previousManual ?? null;
      } else {
        previousManual = null;
      }

      const authorId = pair.authorId;
      const user = users.get(authorId);
      const articleAuthor = winner.article.author;
      const userName =
        (typeof user?.name === 'string' && user.name) ||
        (typeof articleAuthor?.name === 'string' && articleAuthor.name) ||
        '';
      const userAvatar =
        (typeof user?.avatar === 'string' && user.avatar) ||
        (typeof articleAuthor?.avatar === 'string' && articleAuthor.avatar) ||
        '';
      const userRole =
        typeof user?.role === 'string' && user.role
          ? user.role
          : targetDoc?.userRole || '';

      const link: ReviewArticleLinkRecord = {
        articleId: winner.article.id,
        authorId,
        filmId: pair.filmId,
        ratingId,
        score: winner.rating,
        previousManual,
      };
      links.push(link);
      actions.push({
        type: 'upsert',
        articleId: winner.article.id,
        authorId,
        filmId: pair.filmId,
        ratingId,
        create,
        fields: {
          filmId: pair.filmId,
          userId: authorId,
          userName,
          userAvatar,
          userRole,
          score: winner.rating,
          scoreScale: 10,
          headline:
            typeof winner.article.title === 'string' ? winner.article.title : '',
          reviewText:
            typeof winner.article.excerpt === 'string' ? winner.article.excerpt : '',
          source: 'article',
          sourceArticleId: winner.article.id,
        },
        link,
      });
      winners.push({
        filmId: pair.filmId,
        authorId,
        articleId: winner.article.id,
        ratingId,
      });
      continue;
    }

    // No live eligible article remains for this pair.
    if (targetDoc && targetDoc.source === 'article') {
      const previousManual = activeLink?.previousManual ?? null;
      const removedArticleId =
        activeLink?.articleId ||
        targetDoc.sourceArticleId ||
        processedArticleId ||
        targetDoc.id;
      if (previousManual) {
        actions.push({
          type: 'restore-manual',
          articleId: removedArticleId,
          authorId: pair.authorId,
          filmId: pair.filmId,
          ratingId: targetDoc.id,
          previousManual,
        });
      } else {
        actions.push({
          type: 'delete',
          articleId: removedArticleId,
          authorId: pair.authorId,
          filmId: pair.filmId,
          ratingId: targetDoc.id,
        });
      }
    }
    winners.push({
      filmId: pair.filmId,
      authorId: pair.authorId,
      articleId: null,
      ratingId: targetDoc?.id ?? null,
    });
  }

  const newLinkArticleIds = new Set(links.map(link => link.articleId));
  const affectedPairKeys = new Set(
    pairEntries.map(pair => pairKey(pair.filmId, pair.authorId))
  );
  const removeLinkArticleIds = [
    ...new Set(
      existingLinks
        .filter(link => affectedPairKeys.has(pairKey(link.filmId, link.authorId)))
        .map(link => link.articleId)
        .filter(id => !newLinkArticleIds.has(id))
    ),
  ];

  const nextLink =
    processedArticleId
      ? links.find(link => link.articleId === processedArticleId) ?? null
      : null;

  return { actions, links, removeLinkArticleIds, nextLink, winners };
};

// ---------------------------------------------------------------------------
// Review attachment validation (one slot: Sotoy article OR uploaded image)
// ---------------------------------------------------------------------------

export const REVIEW_IMAGE_STORAGE_PREFIX = 'review_media/';
export const REVIEW_IMAGE_MAX_BYTES = 3 * 1024 * 1024;
export const REVIEW_IMAGE_ALLOWED_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;
export const REVIEW_IMAGE_ALLOWED_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'] as const;

const PLAIN_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const REVIEW_MEDIA_PATH_RE =
  /^review_media\/(?:[A-Za-z0-9_-]+\/)+[A-Za-z0-9._-]+$/;

/** Plain Sotoy article id (matches Firestore isValidId; never a URL/path). */
export const isPlainArticleId = (value: unknown): value is string =>
  typeof value === 'string' && PLAIN_ID_RE.test(value);

export interface ReviewImageInput {
  url?: unknown;
  storagePath?: unknown;
  width?: unknown;
  height?: unknown;
  /** Optional upload metadata enforced when provided. */
  sizeBytes?: unknown;
  contentType?: unknown;
}

export interface ReviewAttachmentValidation {
  valid: boolean;
  errors: string[];
  attachedArticleId: string | null;
  image: {
    url: string;
    storagePath: string;
    width: number;
    height: number;
  } | null;
}

const decodeStoragePathFromFirebaseUrl = (url: string): string | null => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.hostname !== 'firebasestorage.googleapis.com') return null;
  const marker = '/o/';
  const index = parsed.pathname.indexOf(marker);
  if (index < 0) return null;
  const encodedPath = parsed.pathname.slice(index + marker.length);
  if (!encodedPath) return null;
  try {
    return decodeURIComponent(encodedPath);
  } catch {
    return null;
  }
};

/**
 * Validates the single optional review attachment.
 *
 * Rules:
 * - At most one slot: `attachedArticleId` OR `image`, never both.
 * - `attachedArticleId` is a plain article id (`[A-Za-z0-9_-]{1,128}`).
 * - `image` must point at an uploaded `review_media/` object (no remote URLs),
 *   use a supported extension/MIME (no SVG), have positive dimensions, and
 *   respect the size limit when metadata is provided.
 */
export const validateReviewAttachment = (input: {
  attachedArticleId?: unknown;
  image?: unknown;
} | null | undefined): ReviewAttachmentValidation => {
  const errors: string[] = [];
  let attachedArticleId: string | null = null;
  let image: ReviewAttachmentValidation['image'] = null;

  if (!input || typeof input !== 'object') {
    return { valid: true, errors: [], attachedArticleId: null, image: null };
  }

  const hasArticle =
    input.attachedArticleId !== undefined &&
    input.attachedArticleId !== null &&
    input.attachedArticleId !== '';
  const hasImage = input.image !== undefined && input.image !== null;

  if (hasArticle && hasImage) {
    errors.push('only-one-attachment-slot-allowed');
  }

  if (hasArticle) {
    if (!isPlainArticleId(input.attachedArticleId)) {
      errors.push('invalid-attached-article-id');
    } else {
      attachedArticleId = input.attachedArticleId;
    }
  }

  if (hasImage) {
    if (typeof input.image !== 'object' || Array.isArray(input.image)) {
      errors.push('invalid-image-object');
    } else {
      const candidate = input.image as ReviewImageInput;
      const storagePath =
        typeof candidate.storagePath === 'string' ? candidate.storagePath.trim() : '';
      const url = typeof candidate.url === 'string' ? candidate.url.trim() : '';
      const width = candidate.width;
      const height = candidate.height;

      if (!storagePath) {
        errors.push('missing-storage-path');
      } else if (
        !storagePath.startsWith(REVIEW_IMAGE_STORAGE_PREFIX) ||
        !REVIEW_MEDIA_PATH_RE.test(storagePath) ||
        storagePath.includes('..')
      ) {
        errors.push('invalid-storage-path');
      }

      const extension = storagePath.includes('.')
        ? storagePath.slice(storagePath.lastIndexOf('.') + 1).toLowerCase()
        : '';
      if (
        storagePath &&
        !(REVIEW_IMAGE_ALLOWED_EXTENSIONS as readonly string[]).includes(extension)
      ) {
        errors.push('invalid-image-extension');
      }

      if (!url) {
        errors.push('missing-image-url');
      } else {
        const decodedPath = decodeStoragePathFromFirebaseUrl(url);
        if (!decodedPath) {
          errors.push('remote-or-invalid-image-url');
        } else if (storagePath && decodedPath !== storagePath) {
          errors.push('image-url-storage-path-mismatch');
        }
        if (/\.svg(?:[?#]|$)/i.test(url) || /image\/svg/i.test(url)) {
          errors.push('svg-not-allowed');
        }
      }

      if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) {
        errors.push('invalid-image-width');
      }
      if (typeof height !== 'number' || !Number.isFinite(height) || height <= 0) {
        errors.push('invalid-image-height');
      }

      if (candidate.sizeBytes !== undefined) {
        if (
          typeof candidate.sizeBytes !== 'number' ||
          !Number.isFinite(candidate.sizeBytes) ||
          candidate.sizeBytes <= 0
        ) {
          errors.push('invalid-image-size');
        } else if (candidate.sizeBytes > REVIEW_IMAGE_MAX_BYTES) {
          errors.push('image-too-large');
        }
      }

      if (candidate.contentType !== undefined) {
        const contentType =
          typeof candidate.contentType === 'string'
            ? candidate.contentType.trim().toLowerCase()
            : '';
        if (
          !(REVIEW_IMAGE_ALLOWED_TYPES as readonly string[]).includes(contentType)
        ) {
          errors.push('invalid-image-type');
        }
      }

      if (errors.length === 0) {
        image = {
          url,
          storagePath,
          width: width as number,
          height: height as number,
        };
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    attachedArticleId,
    image,
  };
};
