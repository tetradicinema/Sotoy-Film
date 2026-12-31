/**
 * Backfill Review Articles (read-only report by default, guarded --apply path)
 *
 * Default (no flags): DRY-RUN report only. Scans published review articles
 * (`reviews` and `gear-reviews`) and reports what Phase 2+ would sync into the
 * film review pipeline:
 * - author id + live role from the users collection (never the embedded role)
 * - primary film (relatedFilmId) and whether the film document exists
 * - proposed rating: explicit `reviewRating`, or extracted from
 *   title/excerpt/body with the matched snippet; ambiguous or missing values
 *   are flagged for manual entry and never inferred silently.
 * - the existing rating by the same author for the same film (the manual
 *   score that a sync would replace)
 * - projected film critic aggregate before/after (using the shared
 *   `computeFilmAggregate` via `buildAggregateUpdate`)
 * - gear review articles in a separate section (no film aggregate changes)
 *
 * Guarded apply path (`--apply`):
 * - Reads ONLY scripts/review-backfill-manifest.csv (articleId,rating). It
 *   never re-extracts ratings from article text.
 * - Skips missing/non-live articles and articles whose `reviewRating` already
 *   equals the manifest value.
 * - Writes ONLY the `reviewRating` field using a single-field update mask
 *   (updateMask = reviewRating) with a lastUpdateTime precondition, so
 *   dateModified, updatedAt, publish dates and every other field stay
 *   untouched. Articles changed meanwhile fail the precondition and are
 *   skipped.
 * - Before any write, saves a JSON backup of affected articles to
 *   data/backups/ (git-ignored).
 * - After each article write, calls the shared `syncArticleReview` service
 *   from functions/src for that article (idempotent). `--sync-mode shadow`
 *   (default) only prints planned sync actions; `--sync-mode apply` writes
 *   ratings/links through the shared service.
 * - `--only <articleId>` limits the run to one manifest article (canary).
 * - Credentials are Application Default Credentials only
 *   (`gcloud auth application-default login`). GOOGLE_APPLICATION_CREDENTIALS
 *   and key files are refused on the apply path.
 *
 * Safety rules (default report):
 * - No Firestore writes.
 * - Writes data/review-articles-backfill.csv and
 *   data/review-articles-report.json for inspection.
 * - Uses Firebase Admin when GOOGLE_APPLICATION_CREDENTIALS is set; otherwise
 *   falls back to the public read-only Firestore REST API configured in
 *   firebase-applet-config.json (GET requests only).
 *
 * Usage:
 *   npx tsx scripts/backfill-review-articles.ts
 *   npx tsx scripts/backfill-review-articles.ts --apply [--only <articleId>]
 *       [--sync-mode shadow|apply]
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applicationDefault, initializeApp, getApps, getApp } from 'firebase-admin/app';
import {
  getFirestore,
  type Firestore,
  type QuerySnapshot,
  type Timestamp,
} from 'firebase-admin/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type { Article, FilmItem } from '../src/types';
import { isArticleLive } from '../src/utils/articleDates.js';
import { isCriticRole } from '../src/utils/filmRatings.js';
import {
  buildCriticRatingId,
  getArticleReviewKind,
  getReviewArticleAuthorId,
  isPlainArticleId,
  isValidReviewRating,
  REVIEW_RATING_MAX,
  REVIEW_RATING_MIN,
  type ReviewArticleSnapshot,
} from '../src/utils/articleReview.js';
import { syncArticleReview, type ArticleSyncResult } from '../functions/src/articleSync.js';
import { createAdminSyncStore } from '../functions/src/adminStore.js';
import { buildAggregateUpdate } from './backfill-film-aggregates.js';

export const CSV_PATH = resolve(process.cwd(), 'data', 'review-articles-backfill.csv');
export const REPORT_PATH = resolve(process.cwd(), 'data', 'review-articles-report.json');
export const MANIFEST_PATH = resolve(process.cwd(), 'scripts', 'review-backfill-manifest.csv');
export const BACKUP_DIR = resolve(process.cwd(), 'data', 'backups');
const SAMPLE_LIMIT = 20;

// ---------------------------------------------------------------------------
// Pure rating extraction (exported for scripts/test-article-review.ts)
// ---------------------------------------------------------------------------

export type ReviewRatingExtractionStatus =
  | 'explicit'
  | 'extracted'
  | 'ambiguous'
  | 'missing';

export type ReviewRatingTextSource = 'title' | 'excerpt' | 'body';

export interface ReviewRatingMatch {
  value: number;
  source: ReviewRatingTextSource;
  snippet: string;
}

export interface ReviewRatingExtraction {
  status: ReviewRatingExtractionStatus;
  rating: number | null;
  source: 'explicit' | ReviewRatingTextSource | null;
  snippet: string | null;
  matches: ReviewRatingMatch[];
  candidates: number[];
  note: string | null;
}

const decodeEntities = (value: string): string =>
  value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_match, code) => String.fromCharCode(Number(code)));

/** Strip HTML/markdown formatting and normalize whitespace for scoring regex. */
export const normalizeReviewText = (input: unknown): string => {
  if (typeof input !== 'string') return '';
  return decodeEntities(input)
    .replace(/<[^>]*>/g, ' ')
    .replace(/[*`~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

// "Skor Sotoy 8/10", "Skor Sotoy: **7,5/10**", "Skor 7/10", "Skor Sotoy untuk X: 6,8/10".
// A number without the "/10" suffix (e.g. "Skor Rotten Tomatoes 40%") is ignored.
const SKOR_PATTERN = /\bskor(?:\s+sotoy)?\b[^.!?\n]{0,80}?(\d{1,2}(?:[.,]\d{1,2})?)\s*\/\s*10\b/gi;

const parseRatingNumber = (raw: string): number | null => {
  const value = Number(raw.replace(',', '.'));
  return isValidReviewRating(value) ? Math.round(value * 100) / 100 : null;
};

const extractMatchesFromText = (
  text: string,
  source: ReviewRatingTextSource
): ReviewRatingMatch[] => {
  if (!text) return [];
  const matches: ReviewRatingMatch[] = [];
  const regex = new RegExp(SKOR_PATTERN.source, 'gi');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const value = parseRatingNumber(match[1]);
    if (value !== null) {
      const start = Math.max(0, match.index - 40);
      const end = Math.min(text.length, match.index + match[0].length + 40);
      const snippet = `${start > 0 ? '...' : ''}${text.slice(start, end).trim()}${
        end < text.length ? '...' : ''
      }`;
      const duplicate = matches.some(
        existing =>
          existing.value === value &&
          existing.source === source &&
          existing.snippet === snippet
      );
      if (!duplicate) matches.push({ value, source, snippet });
    }
    if (regex.lastIndex === match.index) regex.lastIndex += 1;
  }
  return matches;
};

/**
 * Proposes a review rating for one article:
 * 1. valid explicit `reviewRating` -> explicit
 * 2. unique "Skor ... N/10" value in title/excerpt/body -> extracted
 * 3. multiple distinct values -> ambiguous (manual entry required)
 * 4. no value -> missing (manual entry required)
 */
export const extractReviewRating = (
  article: {
    reviewRating?: unknown;
    title?: unknown;
    excerpt?: unknown;
    content?: unknown;
  }
): ReviewRatingExtraction => {
  const rawExplicit = article.reviewRating;
  const hasExplicitField =
    rawExplicit !== undefined &&
    rawExplicit !== null &&
    !(typeof rawExplicit === 'string' && rawExplicit.trim() === '');

  if (hasExplicitField) {
    if (isValidReviewRating(rawExplicit)) {
      return {
        status: 'explicit',
        rating: rawExplicit,
        source: 'explicit',
        snippet: null,
        matches: [],
        candidates: [rawExplicit],
        note: null,
      };
    }
    return {
      status: 'missing',
      rating: null,
      source: null,
      snippet: null,
      matches: [],
      candidates: [],
      note: `invalid reviewRating field: ${String(rawExplicit)} (must be a number ${REVIEW_RATING_MIN}-${REVIEW_RATING_MAX})`,
    };
  }

  const titleText = normalizeReviewText(article.title);
  const excerptText = normalizeReviewText(article.excerpt);
  const bodyText = normalizeReviewText(article.content);

  const matches: ReviewRatingMatch[] = [
    ...extractMatchesFromText(titleText, 'title'),
    ...extractMatchesFromText(excerptText, 'excerpt'),
    ...extractMatchesFromText(bodyText, 'body'),
  ];
  const candidates = [...new Set(matches.map(match => match.value))];

  if (candidates.length === 0) {
    const mentionsScoreText = /skor\s+sotoy/i.test(
      `${titleText} ${excerptText} ${bodyText}`
    );
    return {
      status: 'missing',
      rating: null,
      source: null,
      snippet: null,
      matches: [],
      candidates: [],
      note: mentionsScoreText
        ? 'mentions Skor Sotoy without a numeric N/10 value'
        : 'no numeric score found in title, excerpt or body',
    };
  }

  if (candidates.length > 1) {
    return {
      status: 'ambiguous',
      rating: null,
      source: null,
      snippet: null,
      matches,
      candidates,
      note: `multiple distinct scores found: ${candidates.join(', ')}`,
    };
  }

  const first = matches[0];
  return {
    status: 'extracted',
    rating: first.value,
    source: first.source,
    snippet: first.snippet,
    matches,
    candidates,
    note: null,
  };
};

// ---------------------------------------------------------------------------
// Data loading (Admin SDK or read-only REST fallback)
// ---------------------------------------------------------------------------

interface RawDoc {
  id: string;
  [key: string]: any;
}

interface RawCollections {
  articles: RawDoc[];
  users: RawDoc[];
  films: RawDoc[];
  ratings: RawDoc[];
}

const decodeRestValue = (value: any): any => {
  if (!value || typeof value !== 'object') return undefined;
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('booleanValue' in value) return Boolean(value.booleanValue);
  if ('timestampValue' in value) return value.timestampValue;
  if ('nullValue' in value) return null;
  if ('arrayValue' in value) {
    return (value.arrayValue?.values || []).map(decodeRestValue);
  }
  if ('mapValue' in value) {
    return decodeRestFields(value.mapValue?.fields);
  }
  return undefined;
};

const decodeRestFields = (fields: Record<string, any> | undefined): Record<string, any> => {
  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(fields || {})) {
    result[key] = decodeRestValue(value);
  }
  return result;
};

const loadViaRest = async (): Promise<RawCollections> => {
  const apiKey = firebaseConfig.apiKey;
  const projectId = firebaseConfig.projectId;
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  if (!apiKey || !projectId) {
    throw new Error('firebase-applet-config.json is missing apiKey/projectId');
  }
  const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${encodeURIComponent(
    databaseId
  )}/documents`;

  const PAGE_SIZE = 300;
  const listCollection = async (collection: string): Promise<RawDoc[]> => {
    const docs: RawDoc[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      // POST :runQuery is a read-only structured query; unlike GET list it is
      // permitted by the deployed rules for public collections.
      const response = await fetch(`${base}:runQuery?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: collection }],
            limit: PAGE_SIZE,
            offset,
          },
        }),
      });
      if (!response.ok) {
        const body = await response.text();
        throw new Error(
          `REST read of ${collection} failed (${response.status}): ${body.slice(0, 200)}`
        );
      }
      const json = (await response.json()) as Array<{
        document?: { name: string; fields?: Record<string, any> };
        readTime?: string;
      }>;
      const page = (Array.isArray(json) ? json : []).filter(
        (row): row is { document: { name: string; fields?: Record<string, any> } } =>
          Boolean(row.document)
      );
      for (const row of page) {
        const doc = row.document;
        docs.push({
          ...decodeRestFields(doc.fields),
          id: doc.name.split('/').pop() || '',
        });
      }
      if (page.length < PAGE_SIZE) break;
    }
    return docs;
  };

  const [articles, users, films, ratings] = await Promise.all([
    listCollection('articles'),
    listCollection('users'),
    listCollection('films'),
    listCollection('ratings'),
  ]);
  return { articles, users, films, ratings };
};

const loadViaAdmin = async (): Promise<RawCollections> => {
  if (!getApps().length) {
    initializeApp({
      projectId: firebaseConfig.projectId,
      storageBucket: firebaseConfig.storageBucket || undefined,
    });
  }
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const db = getFirestore(getApp(), databaseId);
  const reads = await Promise.all(
    ['articles', 'users', 'films', 'ratings'].map(collection =>
      db.collection(collection).get()
    )
  );
  const toRaw = (snapshot: QuerySnapshot): RawDoc[] =>
    snapshot.docs.map(doc => ({ ...(doc.data() as Record<string, any>), id: doc.id }));
  return {
    articles: toRaw(reads[0]),
    users: toRaw(reads[1]),
    films: toRaw(reads[2]),
    ratings: toRaw(reads[3]),
  };
};

// ---------------------------------------------------------------------------
// Report types & pure projection helpers
// ---------------------------------------------------------------------------

export interface FilmReviewBackfillRow {
  section: 'film';
  articleId: string;
  title: string;
  slug: string;
  subCategory: string;
  status: string;
  authorId: string | null;
  authorRole: string | null;
  authorIsCritic: boolean;
  embeddedAuthorRole: string | null;
  filmId: string | null;
  filmExists: boolean;
  filmTitle: string | null;
  productName: string | null;
  productBrand: string | null;
  ratingStatus: ReviewRatingExtractionStatus;
  proposedRating: number | null;
  ratingSource: string | null;
  ratingSnippet: string | null;
  ratingCandidates: number[];
  existingRatingIds: string[];
  existingRatingScore: number | null;
  existingRatingRole: string | null;
  existingRatingSource: string | null;
  existingRatingArticleId: string | null;
  conflict: boolean;
  criticScoreBefore: number | null;
  criticVotesBefore: number | null;
  criticScoreAfter: number | null;
  criticVotesAfter: number | null;
  criticVoteDelta: number;
  flags: string[];
}

export interface GearReviewBackfillRow {
  section: 'gear';
  articleId: string;
  title: string;
  slug: string;
  subCategory: string;
  status: string;
  authorId: string | null;
  authorRole: string | null;
  authorIsCritic: boolean;
  embeddedAuthorRole: string | null;
  filmId: null;
  filmExists: false;
  filmTitle: null;
  productName: string | null;
  productBrand: string | null;
  ratingStatus: ReviewRatingExtractionStatus;
  proposedRating: number | null;
  ratingSource: string | null;
  ratingSnippet: string | null;
  ratingCandidates: number[];
  existingRatingIds: [];
  existingRatingScore: null;
  existingRatingRole: null;
  existingRatingSource: null;
  existingRatingArticleId: null;
  conflict: false;
  criticScoreBefore: null;
  criticVotesBefore: null;
  criticScoreAfter: null;
  criticVotesAfter: null;
  criticVoteDelta: 0;
  flags: string[];
}

export type ReviewBackfillRow = FilmReviewBackfillRow | GearReviewBackfillRow;

export interface ReviewBackfillReport {
  generatedAt: string;
  mode: 'dry-run';
  counts: {
    reviewArticlesPublished: number;
    filmReviewArticles: number;
    gearReviewArticles: number;
    nonLiveReviewArticlesSkipped: number;
    articlesMappedToFilm: number;
    distinctAuthors: number;
    criticAuthors: number;
    filmsResolved: number;
    distinctFilmsReferenced: number;
    conflicts: number;
    missingRatings: number;
    ambiguousRatings: number;
    invalidExplicitRatings: number;
    readyToSync: number;
    criticVoteDelta: number;
  };
  filmEntries: FilmReviewBackfillRow[];
  gearEntries: GearReviewBackfillRow[];
}

const flagsForAuthor = (
  authorId: string | null,
  user: RawDoc | undefined,
  liveRole: string | null,
  embeddedAuthorRole: string | null
): { flags: string[]; authorIsCritic: boolean } => {
  const flags: string[] = [];
  const authorIsCritic = isCriticRole(liveRole);
  if (!authorId) flags.push('author-missing');
  else if (!user) flags.push('author-user-not-found');
  else if (!authorIsCritic) flags.push('author-not-critic');
  if (embeddedAuthorRole && liveRole && embeddedAuthorRole !== liveRole) {
    flags.push('embedded-role-ignored');
  }
  return { flags, authorIsCritic };
};

const flagsForRating = (
  extraction: ReviewRatingExtraction,
  explicitFieldPresent: boolean
): string[] => {
  const flags: string[] = [];
  if (extraction.status === 'missing') {
    flags.push('missing-rating', 'manual-entry-required');
    if (explicitFieldPresent) flags.push('invalid-review-rating-field');
  } else if (extraction.status === 'ambiguous') {
    flags.push('ambiguous-rating', 'manual-entry-required');
  }
  return flags;
};

const selectExistingRatingForPair = (
  docs: RawDoc[],
  filmId: string,
  authorId: string,
  articleId: string
): RawDoc | null => {
  if (docs.length === 0) return null;
  const byId = new Map(docs.map(doc => [doc.id, doc]));
  const deterministicId = buildCriticRatingId(filmId, authorId);
  if (byId.has(deterministicId)) return byId.get(deterministicId)!;
  const fromArticle = docs.find(
    doc => doc.source === 'article' && doc.sourceArticleId === articleId
  );
  if (fromArticle) return fromArticle;
  const articleDocs = docs
    .filter(doc => doc.source === 'article')
    .sort((a, b) => a.id.localeCompare(b.id));
  if (articleDocs.length > 0) return articleDocs[0];
  return [...docs].sort((a, b) => a.id.localeCompare(b.id))[0];
};

interface CriticProjection {
  scoreBefore: number | null;
  votesBefore: number | null;
  scoreAfter: number | null;
  votesAfter: number | null;
  voteDelta: number;
}

const computeCriticProjection = (
  film: RawDoc | undefined,
  filmRatings: RawDoc[],
  proposed: { authorId: string; rating: number; role: string; targetDoc: RawDoc | null } | null
): CriticProjection => {
  if (!film) {
    return {
      scoreBefore: null,
      votesBefore: null,
      scoreAfter: null,
      votesAfter: null,
      voteDelta: 0,
    };
  }

  const filmTyped = film as unknown as Partial<FilmItem>;
  const before = buildAggregateUpdate(filmTyped, filmRatings).after;
  if (!proposed) {
    return {
      scoreBefore: before.criticsSkorSotoy,
      votesBefore: before.criticVotes,
      scoreAfter: before.criticsSkorSotoy,
      votesAfter: before.criticVotes,
      voteDelta: 0,
    };
  }

  const replacement = {
    ...(proposed.targetDoc || {}),
    filmId: film.id,
    userId: proposed.authorId,
    score: proposed.rating,
    scoreScale: 10,
    userRole: proposed.role,
  };
  const projectedRatings = proposed.targetDoc
    ? filmRatings.map(doc => (doc.id === proposed.targetDoc!.id ? replacement : doc))
    : [...filmRatings, replacement];
  const after = buildAggregateUpdate(filmTyped, projectedRatings).after;

  return {
    scoreBefore: before.criticsSkorSotoy,
    votesBefore: before.criticVotes,
    scoreAfter: after.criticsSkorSotoy,
    votesAfter: after.criticVotes,
    voteDelta: after.criticVotes - before.criticVotes,
  };
};

// ---------------------------------------------------------------------------
// Report assembly
// ---------------------------------------------------------------------------

export interface BuildReportInput {
  articles: RawDoc[];
  users: RawDoc[];
  films: RawDoc[];
  ratings: RawDoc[];
  now?: Date;
}

export const buildReviewBackfillReport = (input: BuildReportInput): ReviewBackfillReport => {
  const now = input.now ?? new Date();
  const usersById = new Map(input.users.map(user => [user.id, user]));
  const filmsById = new Map(input.films.map(film => [film.id, film]));
  const ratingsByFilmId = new Map<string, RawDoc[]>();
  for (const rating of input.ratings) {
    const filmId = typeof rating.filmId === 'string' ? rating.filmId : '';
    if (!filmId) continue;
    const list = ratingsByFilmId.get(filmId) || [];
    list.push(rating);
    ratingsByFilmId.set(filmId, list);
  }

  const reviewArticles = input.articles.filter(
    article => getArticleReviewKind(article.subCategory) !== null
  );
  const publishedReviewArticles = reviewArticles.filter(article =>
    isArticleLive(article as ReviewArticleSnapshot, now)
  );
  const nonLiveReviewArticlesSkipped =
    reviewArticles.length - publishedReviewArticles.length;

  const filmEntries: FilmReviewBackfillRow[] = [];
  const gearEntries: GearReviewBackfillRow[] = [];

  for (const rawArticle of publishedReviewArticles) {
    const article = rawArticle as RawDoc & Partial<Article>;
    const kind = getArticleReviewKind(article.subCategory);
    const authorId = getReviewArticleAuthorId(article as ReviewArticleSnapshot);
    const user = authorId ? usersById.get(authorId) : undefined;
    const liveRole = typeof user?.role === 'string' ? user.role : null;
    const embeddedAuthorRole =
      typeof article.author?.role === 'string' ? article.author.role : null;
    const authorInfo = flagsForAuthor(authorId, user, liveRole, embeddedAuthorRole);

    const extraction = extractReviewRating({
      reviewRating: article.reviewRating,
      title: article.title,
      excerpt: article.excerpt,
      content: article.content,
    });
    const explicitFieldPresent =
      article.reviewRating !== undefined &&
      article.reviewRating !== null &&
      !(typeof article.reviewRating === 'string' && article.reviewRating.trim() === '');
    const ratingFlags = flagsForRating(extraction, explicitFieldPresent);

    const productName =
      typeof article.reviewedProduct?.name === 'string' &&
      article.reviewedProduct.name.trim()
        ? article.reviewedProduct.name.trim()
        : null;
    const productBrand =
      typeof article.reviewedProduct?.brand === 'string' &&
      article.reviewedProduct.brand.trim()
        ? article.reviewedProduct.brand.trim()
        : null;

    const base = {
      articleId: article.id,
      title: typeof article.title === 'string' ? article.title : '(untitled)',
      slug:
        typeof article.slug === 'string' && article.slug
          ? article.slug
          : typeof article.id === 'string'
          ? article.id
          : '',
      subCategory: typeof article.subCategory === 'string' ? article.subCategory : '',
      status:
        typeof article.status === 'string'
          ? article.status
          : article.status === undefined
          ? '(legacy/no-status)'
          : String(article.status),
      authorId,
      authorRole: liveRole,
      authorIsCritic: authorInfo.authorIsCritic,
      embeddedAuthorRole,
      productName,
      productBrand,
      ratingStatus: extraction.status,
      proposedRating: extraction.rating,
      ratingSource: extraction.source,
      ratingSnippet: extraction.snippet,
      ratingCandidates: extraction.candidates,
    };

    if (kind === 'gear') {
      const flags = [...authorInfo.flags, ...ratingFlags];
      if (!productName) flags.push('missing-reviewed-product-name');
      gearEntries.push({
        ...base,
        section: 'gear',
        filmId: null,
        filmExists: false,
        filmTitle: null,
        existingRatingIds: [],
        existingRatingScore: null,
        existingRatingRole: null,
        existingRatingSource: null,
        existingRatingArticleId: null,
        conflict: false,
        criticScoreBefore: null,
        criticVotesBefore: null,
        criticScoreAfter: null,
        criticVotesAfter: null,
        criticVoteDelta: 0,
        flags,
      });
      continue;
    }

    const filmId =
      typeof article.relatedFilmId === 'string' && article.relatedFilmId.trim()
        ? article.relatedFilmId.trim()
        : null;
    const film = filmId ? filmsById.get(filmId) : undefined;
    const flags = [...authorInfo.flags, ...ratingFlags];
    if (!filmId) flags.push('related-film-missing');
    else if (!film) flags.push('film-not-found');

    const filmRatings = filmId ? ratingsByFilmId.get(filmId) || [] : [];
    const existingDocs =
      filmId && authorId
        ? filmRatings.filter(rating => rating.userId === authorId)
        : [];
    const targetDoc =
      filmId && authorId
        ? selectExistingRatingForPair(existingDocs, filmId, authorId, article.id)
        : null;

    if (existingDocs.length > 0) {
      flags.push('replaces-existing-rating');
      if (existingDocs.length > 1) flags.push('multiple-existing-ratings');
    }

    const canProject =
      Boolean(film) &&
      Boolean(authorId) &&
      authorInfo.authorIsCritic &&
      extraction.rating !== null;
    const projection = computeCriticProjection(
      film,
      filmRatings,
      canProject && filmId && authorId && liveRole && extraction.rating !== null
        ? {
            authorId,
            rating: extraction.rating,
            role: liveRole,
            targetDoc,
          }
        : null
    );

    filmEntries.push({
      ...base,
      section: 'film',
      filmId,
      filmExists: Boolean(film),
      filmTitle: film && typeof film.title === 'string' ? film.title : null,
      existingRatingIds: existingDocs.map(doc => doc.id),
      existingRatingScore:
        typeof targetDoc?.score === 'number' && Number.isFinite(targetDoc.score)
          ? targetDoc.score
          : null,
      existingRatingRole:
        typeof targetDoc?.userRole === 'string' ? targetDoc.userRole : null,
      existingRatingSource:
        typeof targetDoc?.source === 'string' ? targetDoc.source : null,
      existingRatingArticleId:
        typeof targetDoc?.sourceArticleId === 'string'
          ? targetDoc.sourceArticleId
          : null,
      conflict: existingDocs.length > 0,
      criticScoreBefore: projection.scoreBefore,
      criticVotesBefore: projection.votesBefore,
      criticScoreAfter: projection.scoreAfter,
      criticVotesAfter: projection.votesAfter,
      criticVoteDelta: projection.voteDelta,
      flags,
    });
  }

  // Flag multiple live review articles competing for the same film/author pair.
  const pairCounts = new Map<string, FilmReviewBackfillRow[]>();
  for (const row of filmEntries) {
    if (!row.filmId || !row.authorId) continue;
    const key = `${row.filmId}\u0000${row.authorId}`;
    const list = pairCounts.get(key) || [];
    list.push(row);
    pairCounts.set(key, list);
  }
  for (const rows of pairCounts.values()) {
    if (rows.length > 1) {
      for (const row of rows) {
        if (!row.flags.includes('multiple-live-articles-same-pair')) {
          row.flags.push('multiple-live-articles-same-pair');
        }
      }
    }
  }

  const allEntries: ReviewBackfillRow[] = [...filmEntries, ...gearEntries];
  const distinctAuthorIds = new Set(
    allEntries.map(entry => entry.authorId).filter((id): id is string => Boolean(id))
  );
  const criticAuthorIds = new Set(
    allEntries
      .filter(entry => entry.authorIsCritic && entry.authorId)
      .map(entry => entry.authorId as string)
  );
  const distinctFilmIds = new Set(
    filmEntries.map(entry => entry.filmId).filter((id): id is string => Boolean(id))
  );
  const resolvedFilmIds = [...distinctFilmIds].filter(id => filmsById.has(id));

  const invalidExplicitRatings = allEntries.filter(entry =>
    entry.flags.includes('invalid-review-rating-field')
  ).length;
  const missingRatings = allEntries.filter(
    entry => entry.ratingStatus === 'missing' && !entry.flags.includes('invalid-review-rating-field')
  ).length;
  const ambiguousRatings = allEntries.filter(
    entry => entry.ratingStatus === 'ambiguous'
  ).length;
  const readyToSync = filmEntries.filter(
    entry =>
      entry.filmExists &&
      entry.authorIsCritic &&
      entry.proposedRating !== null &&
      (entry.ratingStatus === 'explicit' || entry.ratingStatus === 'extracted')
  ).length;
  const conflicts = filmEntries.filter(entry => entry.conflict).length;
  const criticVoteDelta = filmEntries.reduce(
    (sum, entry) => sum + entry.criticVoteDelta,
    0
  );

  return {
    generatedAt: now.toISOString(),
    mode: 'dry-run',
    counts: {
      reviewArticlesPublished: publishedReviewArticles.length,
      filmReviewArticles: filmEntries.length,
      gearReviewArticles: gearEntries.length,
      nonLiveReviewArticlesSkipped,
      articlesMappedToFilm: filmEntries.filter(entry => entry.filmExists).length,
      distinctAuthors: distinctAuthorIds.size,
      criticAuthors: criticAuthorIds.size,
      filmsResolved: resolvedFilmIds.length,
      distinctFilmsReferenced: distinctFilmIds.size,
      conflicts,
      missingRatings,
      ambiguousRatings,
      invalidExplicitRatings,
      readyToSync,
      criticVoteDelta,
    },
    filmEntries,
    gearEntries,
  };
};

// ---------------------------------------------------------------------------
// CSV output
// ---------------------------------------------------------------------------

export const CSV_HEADERS = [
  'section',
  'articleId',
  'title',
  'slug',
  'subCategory',
  'status',
  'authorId',
  'authorRole',
  'authorIsCritic',
  'embeddedAuthorRole',
  'filmId',
  'filmExists',
  'filmTitle',
  'productName',
  'productBrand',
  'ratingStatus',
  'proposedRating',
  'ratingSource',
  'ratingSnippet',
  'ratingCandidates',
  'existingRatingIds',
  'existingRatingScore',
  'existingRatingRole',
  'existingRatingSource',
  'existingRatingArticleId',
  'conflict',
  'criticScoreBefore',
  'criticVotesBefore',
  'criticScoreAfter',
  'criticVotesAfter',
  'criticVoteDelta',
  'flags',
] as const;

const csvEscape = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  const text = Array.isArray(value)
    ? value.join('; ')
    : typeof value === 'string'
    ? value
    : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const buildBackfillCsv = (report: ReviewBackfillReport): string => {
  const lines: string[] = [CSV_HEADERS.join(',')];
  const rows: ReviewBackfillRow[] = [...report.filmEntries, ...report.gearEntries];
  for (const row of rows) {
    const record = row as unknown as Record<string, unknown>;
    lines.push(
      CSV_HEADERS.map(header => csvEscape(record[header])).join(',')
    );
  }
  return `${lines.join('\r\n')}\r\n`;
};

// ---------------------------------------------------------------------------
// Manifest + guarded --apply path (exported for test-review-backfill-apply.ts)
// ---------------------------------------------------------------------------

export interface ReviewBackfillManifestEntry {
  articleId: string;
  rating: number;
}

export type ReviewBackfillSyncMode = 'shadow' | 'apply';

export interface ReviewBackfillCliOptions {
  apply: boolean;
  only?: string;
  syncMode: ReviewBackfillSyncMode;
}

/** Parses scripts/review-backfill-manifest.csv (`articleId,rating`). */
export const parseReviewBackfillManifest = (csv: string): ReviewBackfillManifestEntry[] => {
  const rows = csv
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  if (rows.length === 0) throw new Error('Manifest is empty');
  const header = rows[0].split(',').map(cell => cell.trim());
  if (header.length !== 2 || header[0] !== 'articleId' || header[1] !== 'rating') {
    throw new Error('Manifest header must be exactly: articleId,rating');
  }
  const seen = new Set<string>();
  const entries: ReviewBackfillManifestEntry[] = [];
  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i].split(',').map(cell => cell.trim());
    if (cells.length !== 2) {
      throw new Error(`Manifest row ${i + 1} must have exactly 2 columns`);
    }
    const [articleId, rawRating] = cells;
    if (!isPlainArticleId(articleId)) {
      throw new Error(`Manifest row ${i + 1} has invalid articleId: ${articleId}`);
    }
    if (seen.has(articleId)) {
      throw new Error(`Manifest contains duplicate articleId: ${articleId}`);
    }
    const rating = rawRating === '' ? Number.NaN : Number(rawRating);
    if (!isValidReviewRating(rating)) {
      throw new Error(`Manifest row ${i + 1} has invalid rating: ${rawRating}`);
    }
    seen.add(articleId);
    entries.push({ articleId, rating });
  }
  if (entries.length === 0) throw new Error('Manifest has no entries');
  return entries;
};

export const loadReviewBackfillManifest = async (
  path: string = MANIFEST_PATH
): Promise<ReviewBackfillManifestEntry[]> =>
  parseReviewBackfillManifest(await readFile(path, 'utf8'));

export const parseReviewBackfillCliOptions = (argv: string[]): ReviewBackfillCliOptions => {
  let apply = false;
  let only: string | undefined;
  let syncMode: ReviewBackfillSyncMode = 'shadow';
  let syncModeSpecified = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const takeValue = (): string => {
      const eq = arg.indexOf('=');
      if (eq >= 0) {
        const inline = arg.slice(eq + 1);
        if (!inline.trim()) throw new Error(`Missing value for ${arg}`);
        return inline;
      }
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error(`Missing value for ${arg}`);
      }
      i++;
      return next;
    };

    if (arg === '--apply') {
      apply = true;
    } else if (arg === '--only' || arg.startsWith('--only=')) {
      const raw = takeValue().trim();
      if (!isPlainArticleId(raw)) {
        throw new Error('--only must be a plain article id');
      }
      if (only) throw new Error('--only may only be provided once');
      only = raw;
    } else if (arg === '--sync-mode' || arg.startsWith('--sync-mode=')) {
      const raw = takeValue().trim().toLowerCase();
      if (raw !== 'shadow' && raw !== 'apply') {
        throw new Error('--sync-mode must be shadow or apply');
      }
      if (syncModeSpecified) throw new Error('--sync-mode may only be provided once');
      syncMode = raw;
      syncModeSpecified = true;
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }

  if (!apply && (only !== undefined || syncModeSpecified)) {
    throw new Error(
      '--only and --sync-mode require --apply (no --apply means read-only report dry-run)'
    );
  }

  return {
    apply,
    ...(only !== undefined ? { only } : {}),
    syncMode,
  };
};

export interface ArticleSnapshotRecord {
  exists: boolean;
  data: Record<string, any> | null;
  updateTime: unknown;
}

export interface ArticleReviewRatingWrite {
  /** Firestore updateMask: the ONLY field this script may ever write. */
  updateMask: readonly ['reviewRating'];
  data: { reviewRating: number };
  precondition: { lastUpdateTime: unknown };
}

/** Minimal Firestore surface used by the apply path, injectable for tests. */
export interface ReviewBackfillApplyStore {
  getArticle(articleId: string): Promise<ArticleSnapshotRecord>;
  updateArticleReviewRating(
    articleId: string,
    write: ArticleReviewRatingWrite
  ): Promise<void>;
}

export const createAdminReviewApplyStore = (db: Firestore): ReviewBackfillApplyStore => ({
  async getArticle(articleId: string): Promise<ArticleSnapshotRecord> {
    const snap = await db.collection('articles').doc(articleId).get();
    if (!snap.exists) return { exists: false, data: null, updateTime: null };
    const data = snap.data();
    return {
      exists: true,
      data: data ? { ...(data as Record<string, any>) } : null,
      updateTime: snap.updateTime ?? null,
    };
  },
  async updateArticleReviewRating(articleId, write) {
    if (write.updateMask.length !== 1 || write.updateMask[0] !== 'reviewRating') {
      throw new Error('Refusing write: updateMask must be exactly reviewRating');
    }
    const keys = Object.keys(write.data);
    if (keys.length !== 1 || keys[0] !== 'reviewRating') {
      throw new Error('Refusing write: payload must contain only reviewRating');
    }
    if (write.precondition.lastUpdateTime == null) {
      throw new Error('Refusing write: lastUpdateTime precondition is required');
    }
    const ref = db.collection('articles').doc(articleId);
    // The Admin SDK turns this single-field update into updateMask
    // ["reviewRating"], so every other field (updatedAt, dateModified,
    // publishedAt, publishedAtTimestamp, ...) is untouched.
    await ref.update(
      { reviewRating: write.data.reviewRating },
      { lastUpdateTime: write.precondition.lastUpdateTime as Timestamp }
    );
  },
});

export type ReviewBackfillSyncArticle = (options: {
  articleId: string;
  before: Record<string, any> | null;
  after: Record<string, any> | null;
  mode: ReviewBackfillSyncMode;
  trigger: 'article-write';
  now?: Date;
}) => Promise<ArticleSyncResult>;

export type ReviewBackfillSkipReason =
  | 'not-found'
  | 'not-live'
  | 'already-equal'
  | 'missing-precondition'
  | 'failed-precondition';

export interface ReviewBackfillArticleResult {
  articleId: string;
  rating: number;
  status: 'updated' | 'skipped' | 'error';
  reason?: ReviewBackfillSkipReason;
  sync?: ArticleSyncResult | null;
  error?: string;
}

export interface ReviewBackfillApplySummary {
  manifestCount: number;
  selectedCount: number;
  updated: number;
  skipped: number;
  errors: string[];
  backupPath: string | null;
  results: ReviewBackfillArticleResult[];
}

export interface RunReviewBackfillApplyOptions {
  manifest: ReviewBackfillManifestEntry[];
  store: ReviewBackfillApplyStore;
  syncArticle: ReviewBackfillSyncArticle;
  syncMode?: ReviewBackfillSyncMode;
  only?: string;
  now?: Date;
  backupDir?: string;
  log?: (message: string) => void;
}

const isFailedPrecondition = (err: unknown): boolean => {
  const code = (err as { code?: unknown })?.code;
  const message = String((err as { message?: unknown })?.message || '');
  return (
    code === 9 ||
    code === 'failed-precondition' ||
    code === 'FAILED_PRECONDITION' ||
    message.includes('FAILED_PRECONDITION') ||
    message.includes('9 FAILED_PRECONDITION')
  );
};

const backupJsonReplacer = (_key: string, value: any): any => {
  if (
    value &&
    typeof value === 'object' &&
    typeof value.toDate === 'function' &&
    typeof value.toMillis === 'function'
  ) {
    try {
      return value.toDate().toISOString();
    } catch {
      return value;
    }
  }
  return value;
};

export const formatSyncPlanLines = (
  result: ArticleSyncResult,
  syncMode: ReviewBackfillSyncMode
): string[] => {
  const lines: string[] = [];
  const actions = result.plan?.actions ?? [];
  if (!result.plan) {
    lines.push(`Sync (${syncMode}) ${result.articleId}: skipped (${result.skipped ? 'mode/skipped' : 'no plan'})`);
    return lines;
  }
  if (actions.length === 0) {
    lines.push(`Sync (${syncMode}) ${result.articleId}: no rating actions planned`);
  } else {
    lines.push(`Sync (${syncMode}) ${result.articleId}: ${actions.length} planned action(s)`);
    for (const action of actions) {
      if (action.type === 'upsert') {
        lines.push(
          `  - upsert article=${action.articleId} film=${action.filmId} author=${action.authorId}` +
            ` ratingId=${action.ratingId} score=${action.fields.score} create=${action.create}`
        );
      } else if (action.type === 'restore-manual') {
        lines.push(
          `  - restore-manual article=${action.articleId} film=${action.filmId}` +
            ` author=${action.authorId} ratingId=${action.ratingId} score=${action.previousManual.score}`
        );
      } else {
        lines.push(
          `  - delete article=${action.articleId} film=${action.filmId}` +
            ` author=${action.authorId} ratingId=${action.ratingId}`
        );
      }
    }
  }
  for (const link of result.plan.links) {
    lines.push(
      `  - link article=${link.articleId} film=${link.filmId} ratingId=${link.ratingId} score=${link.score}`
    );
  }
  if (result.plan.removeLinkArticleIds.length > 0) {
    lines.push(`  - remove links: ${result.plan.removeLinkArticleIds.join(', ')}`);
  }
  if (result.plan.winners.length > 0) {
    lines.push(
      `  - winners: ${result.plan.winners
        .map(
          winner =>
            `${winner.filmId}/${winner.authorId}->${winner.articleId ?? '(none)'}`
        )
        .join(', ')}`
    );
  }
  if (result.shadowLogged) {
    lines.push('  - shadow mode: no rating/link writes performed');
  } else if (typeof result.changed === 'number') {
    lines.push(`  - applied writes: ${result.changed}`);
  }
  return lines;
};

export const runReviewBackfillApply = async (
  options: RunReviewBackfillApplyOptions
): Promise<ReviewBackfillApplySummary> => {
  const now = options.now ?? new Date();
  const syncMode = options.syncMode ?? 'shadow';
  const backupDir = options.backupDir ?? BACKUP_DIR;
  const log = options.log ?? ((message: string) => console.log(message));

  if (options.only !== undefined && !isPlainArticleId(options.only)) {
    throw new Error('--only must be a plain article id');
  }
  const selected = options.only
    ? options.manifest.filter(entry => entry.articleId === options.only)
    : options.manifest;
  if (options.only && selected.length === 0) {
    throw new Error(`--only article is not in the manifest: ${options.only}`);
  }

  interface PlannedWrite {
    index: number;
    entry: ReviewBackfillManifestEntry;
    before: Record<string, any>;
    after: Record<string, any>;
    updateTime: unknown;
  }

  interface SyncCandidate {
    index: number;
    entry: ReviewBackfillManifestEntry;
    before: Record<string, any>;
    after: Record<string, any>;
  }

  const resultByIndex = new Map<number, ReviewBackfillArticleResult>();
  const planned: PlannedWrite[] = [];
  const syncOnly: SyncCandidate[] = [];

  for (let index = 0; index < selected.length; index++) {
    const entry = selected[index];
    const snapshot = await options.store.getArticle(entry.articleId);
    if (!snapshot.exists || !snapshot.data) {
      resultByIndex.set(index, {
        articleId: entry.articleId,
        rating: entry.rating,
        status: 'skipped',
        reason: 'not-found',
      });
      continue;
    }
    if (!isArticleLive(snapshot.data as ReviewArticleSnapshot, now)) {
      resultByIndex.set(index, {
        articleId: entry.articleId,
        rating: entry.rating,
        status: 'skipped',
        reason: 'not-live',
      });
      continue;
    }
    if (snapshot.data.reviewRating === entry.rating) {
      resultByIndex.set(index, {
        articleId: entry.articleId,
        rating: entry.rating,
        status: 'skipped',
        reason: 'already-equal',
      });
      // Live article already has the manifest rating: no article write and no
      // backup entry, but still run the shared sync planner for it (e.g. an
      // earlier shadow run wrote the article without creating the film review).
      const current = { ...snapshot.data };
      syncOnly.push({
        index,
        entry,
        before: current,
        after: { ...current },
      });
      continue;
    }
    if (snapshot.updateTime == null) {
      resultByIndex.set(index, {
        articleId: entry.articleId,
        rating: entry.rating,
        status: 'skipped',
        reason: 'missing-precondition',
      });
      continue;
    }
    const before = { ...snapshot.data };
    planned.push({
      index,
      entry,
      before,
      after: { ...before, reviewRating: entry.rating },
      updateTime: snapshot.updateTime,
    });
  }

  const errors: string[] = [];
  let backupPath: string | null = null;

  const executeSync = async (
    candidate: SyncCandidate
  ): Promise<{ syncResult: ArticleSyncResult | null; syncError?: string }> => {
    let syncResult: ArticleSyncResult | null = null;
    let syncError: string | undefined;
    try {
      syncResult = await options.syncArticle({
        articleId: candidate.entry.articleId,
        before: candidate.before,
        after: candidate.after,
        mode: syncMode,
        trigger: 'article-write',
        now,
      });
    } catch (err: any) {
      syncError = err?.message || String(err);
      errors.push(`${candidate.entry.articleId} sync: ${syncError}`);
    }
    if (syncResult) {
      for (const line of formatSyncPlanLines(syncResult, syncMode)) log(line);
    } else if (syncError) {
      log(`Sync failed for ${candidate.entry.articleId}: ${syncError}`);
    }
    return { syncResult, ...(syncError ? { syncError } : {}) };
  };

  if (planned.length > 0) {
    const timestamp = now.toISOString().replace(/[:.]/g, '-');
    backupPath = resolve(backupDir, `review-articles-backup-${timestamp}.json`);
    await mkdir(dirname(backupPath), { recursive: true });
    const backup = {
      generatedAt: now.toISOString(),
      mode: 'apply',
      syncMode,
      ...(options.only ? { only: options.only } : {}),
      entries: planned.map(item => ({
        articleId: item.entry.articleId,
        updateTime: item.updateTime,
        before: item.before,
        new: { reviewRating: item.entry.rating },
      })),
    };
    await writeFile(
      backupPath,
      `${JSON.stringify(backup, backupJsonReplacer, 2)}\n`,
      'utf8'
    );
    log(`Backup written to: ${backupPath} (${planned.length} article(s))`);
  } else {
    log('No articles need a reviewRating write; no backup written.');
  }

  for (const item of planned) {
    const { entry } = item;
    try {
      await options.store.updateArticleReviewRating(entry.articleId, {
        updateMask: ['reviewRating'],
        data: { reviewRating: entry.rating },
        precondition: { lastUpdateTime: item.updateTime },
      });
    } catch (err: any) {
      if (isFailedPrecondition(err)) {
        resultByIndex.set(item.index, {
          articleId: entry.articleId,
          rating: entry.rating,
          status: 'skipped',
          reason: 'failed-precondition',
        });
        log(`Skipped ${entry.articleId}: changed during run (lastUpdateTime precondition failed).`);
      } else {
        const message = err?.message || String(err);
        errors.push(`${entry.articleId}: ${message}`);
        resultByIndex.set(item.index, {
          articleId: entry.articleId,
          rating: entry.rating,
          status: 'error',
          error: message,
        });
        log(`Error updating ${entry.articleId}: ${message}`);
      }
      continue;
    }

    log(`Updated ${entry.articleId}: reviewRating=${entry.rating} (mask: reviewRating)`);

    const outcome = await executeSync({
      index: item.index,
      entry,
      before: item.before,
      after: item.after,
    });
    const result: ReviewBackfillArticleResult = {
      articleId: entry.articleId,
      rating: entry.rating,
      status: 'updated',
      sync: outcome.syncResult,
      ...(outcome.syncError ? { error: `sync failed: ${outcome.syncError}` } : {}),
    };
    resultByIndex.set(item.index, result);
  }

  for (const item of syncOnly) {
    const outcome = await executeSync(item);
    const existing = resultByIndex.get(item.index)!;
    resultByIndex.set(item.index, {
      ...existing,
      sync: outcome.syncResult,
      ...(outcome.syncError ? { error: `sync failed: ${outcome.syncError}` } : {}),
    });
  }

  const results = selected.map((_, index) => resultByIndex.get(index)!);
  return {
    manifestCount: options.manifest.length,
    selectedCount: selected.length,
    updated: results.filter(result => result.status === 'updated').length,
    skipped: results.filter(result => result.status === 'skipped').length,
    errors,
    backupPath,
    results,
  };
};

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

async function writeOutputs(report: ReviewBackfillReport): Promise<void> {
  await mkdir(dirname(CSV_PATH), { recursive: true });
  await writeFile(CSV_PATH, buildBackfillCsv(report), 'utf8');
  await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`\nCSV written to:    ${CSV_PATH}`);
  console.log(`Report written to: ${REPORT_PATH}`);
}

function printUsage(): void {
  console.error('Usage:');
  console.error('  npx tsx scripts/backfill-review-articles.ts');
  console.error('  npx tsx scripts/backfill-review-articles.ts --apply [--only <articleId>]');
  console.error('      [--sync-mode shadow|apply]');
}

async function runReviewBackfillApplyCli(cli: ReviewBackfillCliOptions): Promise<void> {
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()) {
    throw new Error(
      'GOOGLE_APPLICATION_CREDENTIALS is set. --apply uses Application Default Credentials (ADC) only; ' +
        'unset it and run `gcloud auth application-default login`. Key files are never read or created.'
    );
  }

  const manifest = await loadReviewBackfillManifest();
  const applyAppName = 'review-backfill-apply';
  const existingApp = getApps().find(app => app.name === applyAppName);
  const app =
    existingApp ??
    initializeApp(
      {
        credential: applicationDefault(),
        projectId: firebaseConfig.projectId,
        storageBucket: firebaseConfig.storageBucket || undefined,
      },
      applyAppName
    );
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const db = getFirestore(app, databaseId);
  const syncStore = createAdminSyncStore(db);

  console.log('=====================================================');
  console.log('Review Articles Backfill (APPLY MODE)');
  console.log('=====================================================');
  console.log('Credentials: Application Default Credentials (ADC)');
  console.log(`Target Firestore database: ${databaseId}`);
  console.log(`Manifest: ${MANIFEST_PATH} (${manifest.length} entries)`);
  console.log(`Sync mode: ${cli.syncMode}${cli.syncMode === 'shadow' ? ' (default; planned only)' : ''}`);
  if (cli.only) console.log(`Canary filter (--only): ${cli.only}`);
  console.log('');

  const summary = await runReviewBackfillApply({
    manifest,
    store: createAdminReviewApplyStore(db),
    syncArticle: options => syncArticleReview(syncStore, options),
    syncMode: cli.syncMode,
    ...(cli.only ? { only: cli.only } : {}),
    backupDir: BACKUP_DIR,
  });

  console.log('\n=====================================================');
  console.log('APPLY SUMMARY');
  console.log('=====================================================');
  console.table(
    summary.results.map(result => ({
      Article: result.articleId,
      Rating: result.rating,
      Status: result.status,
      Reason: result.reason ?? result.error ?? '',
      Sync: result.sync
        ? `${result.sync.mode}${
            typeof result.sync.changed === 'number'
              ? ` (changed ${result.sync.changed})`
              : result.sync.shadowLogged
                ? ' (planned only)'
                : ''
          }`
        : '',
    }))
  );
  console.log(`Manifest entries:                  ${summary.manifestCount}`);
  console.log(`Selected entries:                  ${summary.selectedCount}`);
  console.log(`Updated:                           ${summary.updated}`);
  console.log(`Skipped:                           ${summary.skipped}`);
  console.log(`Errors:                            ${summary.errors.length}`);
  console.log(`Backup file:                       ${summary.backupPath ?? '(none)'}`);
  summary.errors.slice(0, 10).forEach(message => console.error(`  - ${message}`));
  console.log('=====================================================\n');

  if (summary.errors.length > 0) {
    throw new Error(`Apply completed with ${summary.errors.length} error(s)`);
  }
}

async function main(): Promise<void> {
  let cli: ReviewBackfillCliOptions;
  try {
    cli = parseReviewBackfillCliOptions(process.argv.slice(2));
  } catch (err: any) {
    console.error(`[Fatal] ${err?.message || String(err)}`);
    printUsage();
    process.exit(1);
    return;
  }

  if (cli.apply) {
    await runReviewBackfillApplyCli(cli);
    return;
  }

  const useAdmin = Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim());
  console.log('=====================================================');
  console.log('Review Articles Backfill (DRY-RUN / READ-ONLY)');
  console.log('=====================================================\n');
  console.log(
    useAdmin
      ? 'Data source: Firebase Admin SDK (GOOGLE_APPLICATION_CREDENTIALS)'
      : 'Data source: public read-only Firestore REST API (GOOGLE_APPLICATION_CREDENTIALS not set)'
  );
  if (useAdmin) {
    console.log(
      `Target Firestore database: ${firebaseConfig.firestoreDatabaseId || '(default)'}`
    );
  }

  const collections = useAdmin ? await loadViaAdmin() : await loadViaRest();
  console.log(
    `Loaded ${collections.articles.length} articles, ${collections.users.length} users, ${collections.films.length} films, ${collections.ratings.length} ratings.\n`
  );

  const report = buildReviewBackfillReport(collections);
  const { counts } = report;

  console.log('=====================================================');
  console.log('SUMMARY');
  console.log('=====================================================');
  console.log(`Published review articles scanned:        ${counts.reviewArticlesPublished}`);
  console.log(`  Film/series review articles:            ${counts.filmReviewArticles}`);
  console.log(`  Gear review articles:                   ${counts.gearReviewArticles}`);
  console.log(`  Non-live review articles skipped:       ${counts.nonLiveReviewArticlesSkipped}`);
  console.log(
    `Articles mapped to an existing film:      ${counts.articlesMappedToFilm}/${counts.filmReviewArticles}`
  );
  console.log(
    `Critic authors (distinct):                ${counts.criticAuthors}/${counts.distinctAuthors}`
  );
  console.log(
    `Films resolved:                           ${counts.filmsResolved}/${counts.distinctFilmsReferenced}`
  );
  console.log(`Conflicts (existing author rating):       ${counts.conflicts}`);
  console.log(
    `Missing or ambiguous ratings:             ${
      counts.missingRatings + counts.ambiguousRatings + counts.invalidExplicitRatings
    } (missing ${counts.missingRatings}, ambiguous ${counts.ambiguousRatings}, invalid explicit ${counts.invalidExplicitRatings})`
  );
  console.log(`Ready to sync:                            ${counts.readyToSync}`);
  console.log(
    `Projected critic vote count delta:        ${
      counts.criticVoteDelta >= 0 ? '+' : ''
    }${counts.criticVoteDelta}`
  );

  if (report.filmEntries.length > 0) {
    console.log('\nFilm/series reviews (first rows):');
    console.table(
      report.filmEntries.slice(0, SAMPLE_LIMIT).map(entry => ({
        ID: entry.articleId,
        Title:
          entry.title.length > 42 ? `${entry.title.slice(0, 39)}...` : entry.title,
        'Author role': entry.authorRole || '(none)',
        Film: entry.filmExists ? 'yes' : 'MISSING',
        Rating: entry.proposedRating ?? '-',
        Source: entry.ratingSource || entry.ratingStatus,
        Existing:
          entry.existingRatingScore !== null ? entry.existingRatingScore : '-',
        'Critic before': entry.criticScoreBefore ?? '-',
        'Critic after': entry.criticScoreAfter ?? '-',
        'Vote delta': entry.criticVoteDelta,
        Flags: entry.flags.join('; '),
      }))
    );
    if (report.filmEntries.length > SAMPLE_LIMIT) {
      console.log(
        `... and ${report.filmEntries.length - SAMPLE_LIMIT} more (full list in the CSV/JSON report).`
      );
    }
  }

  console.log(`\nGEAR REVIEW ARTICLES (${report.gearEntries.length})`);
  if (report.gearEntries.length === 0) {
    console.log('  (none)');
  } else {
    console.table(
      report.gearEntries.slice(0, SAMPLE_LIMIT).map(entry => ({
        ID: entry.articleId,
        Title:
          entry.title.length > 42 ? `${entry.title.slice(0, 39)}...` : entry.title,
        'Author role': entry.authorRole || '(none)',
        Product: entry.productName || 'MISSING',
        Brand: entry.productBrand || '-',
        Rating: entry.proposedRating ?? '-',
        Source: entry.ratingSource || entry.ratingStatus,
        Flags: entry.flags.join('; '),
      }))
    );
  }

  await writeOutputs(report);
  console.log('Dry-run complete. No Firestore writes were performed.');
  console.log('=====================================================\n');
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedDirectly) {
  main()
    .then(() => process.exit(0))
    .catch(err => {
      console.error('Unhandled failure:', err);
      process.exit(1);
    });
}
