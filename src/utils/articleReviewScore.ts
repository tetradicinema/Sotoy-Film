/**
 * Pure helpers for the article editor "Skor Sotoy" reviewRating field.
 *
 * No React/Firebase imports so validation, payload building and write
 * sanitisation can be unit tested in Node and reused by AppContext.
 */

import {
  getArticleReviewEligibility,
  getArticleReviewKind,
  isValidReviewRating,
  REVIEW_RATING_MAX,
  REVIEW_RATING_MIN,
  type ReviewAuthorUser,
} from './articleReview.js';

export const REVIEW_SCORE_INVALID_MESSAGE =
  'Skor Sotoy harus berupa angka 1-10 dengan maksimal satu angka desimal (gunakan titik atau koma).';

export const REVIEW_SCORE_CLEAR_WARNING =
  'Skor Sotoy dikosongkan: rating film dari artikel ini akan dicabut saat artikel disimpan.';

/** Same classification used by the review -> film sync planner. */
export const isFilmSeriesReviewArticle = (
  article: { subCategory?: unknown } | null | undefined
): boolean => getArticleReviewKind(article?.subCategory) === 'film';

export type ReviewRatingParseResult =
  | { kind: 'empty'; value: null }
  | { kind: 'valid'; value: number }
  | { kind: 'invalid'; value: null; reason: 'format' | 'range' };

/**
 * Parses the editor input. Accepts comma or dot decimals, requires at most one
 * decimal digit and enforces the 1-10 range.
 */
export const parseReviewRatingInput = (raw: unknown): ReviewRatingParseResult => {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return { kind: 'empty', value: null };

  const normalized = text.replace(',', '.');
  if (!/^\d+(?:\.\d)?$/.test(normalized)) {
    return { kind: 'invalid', value: null, reason: 'format' };
  }

  const value = Number(normalized);
  if (!Number.isFinite(value) || value < REVIEW_RATING_MIN || value > REVIEW_RATING_MAX) {
    return { kind: 'invalid', value: null, reason: 'range' };
  }

  return { kind: 'valid', value };
};

/** Formats a stored numeric score for the editor input (one decimal max). */
export const formatReviewRatingInput = (value: unknown): string => {
  if (!isValidReviewRating(value)) return '';
  const rounded = Math.round(value * 10) / 10;
  return String(rounded);
};

export interface ReviewRatingWriteResult {
  status: 'not-applicable' | 'empty' | 'valid' | 'invalid';
  /** Present only for status === 'valid' and always a finite number. */
  reviewRating?: number;
  /** True only when an existing valid score was cleared by the editor. */
  deleteReviewRating: boolean;
  error?: string;
  warning?: string;
}

export interface ReviewRatingWriteInput {
  subCategory?: unknown;
  input: unknown;
  /** Current stored reviewRating when editing an existing article. */
  existingReviewRating?: unknown;
}

/**
 * Decides exactly what the editor should send for reviewRating:
 * - non film/series review: omit (never touch an existing field);
 * - valid input: send a finite number;
 * - empty input with an existing valid score: explicitly delete the field;
 * - invalid input: error and omit (save must be blocked by the caller).
 */
export const buildReviewRatingWrite = (
  params: ReviewRatingWriteInput
): ReviewRatingWriteResult => {
  if (!isFilmSeriesReviewArticle({ subCategory: params.subCategory })) {
    return { status: 'not-applicable', deleteReviewRating: false };
  }

  const parsed = parseReviewRatingInput(params.input);
  if (parsed.kind === 'invalid') {
    return {
      status: 'invalid',
      deleteReviewRating: false,
      error: REVIEW_SCORE_INVALID_MESSAGE,
    };
  }

  if (parsed.kind === 'valid') {
    return {
      status: 'valid',
      reviewRating: parsed.value,
      deleteReviewRating: false,
    };
  }

  const hasExistingScore = isValidReviewRating(params.existingReviewRating);
  if (hasExistingScore) {
    return {
      status: 'empty',
      deleteReviewRating: true,
      warning: REVIEW_SCORE_CLEAR_WARNING,
    };
  }

  return { status: 'empty', deleteReviewRating: false };
};

/**
 * AppContext write guard: keeps a valid numeric reviewRating, drops anything
 * else (undefined, null, strings, NaN/Infinity, out-of-range values) so
 * Firestore never receives an invalid field value. All other fields, including
 * reviewedProduct, are preserved.
 */
export const sanitizeArticleWriteFields = <T extends Record<string, any>>(fields: T): T => {
  const next: Record<string, any> = { ...fields };
  if ('reviewRating' in next) {
    if (isValidReviewRating(next.reviewRating)) {
      next.reviewRating = next.reviewRating;
    } else {
      delete next.reviewRating;
    }
  }
  return next as T;
};

export interface ReviewSyncHints {
  missingFilm: boolean;
  ineligibleRole: boolean;
}

/**
 * Uses the shared eligibility checker (with a live article snapshot) to show
 * only the two editor hints requested: missing related film, or the author's
 * live role cannot sync.
 */
export const getReviewSyncHints = (params: {
  subCategory?: unknown;
  score?: number | null;
  relatedFilmId?: string | null;
  authorId?: string | null;
  authorUser?: ReviewAuthorUser | null;
}): ReviewSyncHints => {
  if (
    !isFilmSeriesReviewArticle({ subCategory: params.subCategory }) ||
    !isValidReviewRating(params.score)
  ) {
    return { missingFilm: false, ineligibleRole: false };
  }

  const eligibility = getArticleReviewEligibility(
    {
      id: 'editor-preview',
      subCategory:
        typeof params.subCategory === 'string' ? params.subCategory : null,
      status: 'published',
      reviewRating: params.score,
      relatedFilmId: params.relatedFilmId ?? null,
      authorId: params.authorId ?? null,
    },
    params.authorUser ?? null
  );

  return {
    missingFilm: eligibility.reasons.includes('missing-related-film'),
    ineligibleRole:
      eligibility.reasons.includes('author-not-critic') ||
      eligibility.reasons.includes('author-user-missing'),
  };
};
