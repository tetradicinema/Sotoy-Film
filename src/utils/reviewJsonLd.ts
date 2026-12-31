/**
 * Standalone Review JSON-LD builder shared by the client and bot middleware.
 *
 * Emits one Review node for an eligible live review article:
 * - Film/series reviews -> itemReviewed Movie or TVSeries resolved from
 *   `article.relatedFilmId` (name, image, url)
 * - Gear reviews        -> itemReviewed Product
 *
 * `datePublished` always comes from the article's stable publish date
 * (`pickArticleIsoDate`) and never from `new Date()`.
 */

import { pickArticleIsoDate } from '../lib/edge/isoDate.js';
import { isArticleLive } from './articleDates.js';
import { DEFAULT_BASE_URL, resolveAbsoluteUrl } from './seoMetadata.js';
import { PUBLISHER_NAME, stripHtmlTags } from './schemaHelpers.js';
import {
  getArticleReviewKind,
  getReviewArticleAuthorId,
  isValidReviewRating,
  type ReviewArticleSnapshot,
} from './articleReview.js';

export interface ReviewJsonLdFilm {
  id?: string;
  title?: string;
  slug?: string;
  /** FilmItem.type: 'movie' | 'series' | 'animation'. */
  type?: string | null;
  poster?: string | null;
  backdrop?: string | null;
  /** Director name (first director from the film's director field). */
  director?: string | null;
  /** Film release date as ISO date (YYYY-MM-DD). */
  releaseDate?: string | null;
}

export interface ReviewJsonLdInput {
  article: ReviewArticleSnapshot;
  /** Resolved film document for film/series reviews. */
  film?: ReviewJsonLdFilm | null;
  /** Optional live author display name override (users/{uid}.name). */
  authorName?: string;
  /** Optional article canonical URL override. */
  canonicalUrl?: string;
  /** Injectable clock for deterministic live/scheduled decisions. */
  now?: Date;
}

export interface ReviewJsonLdOutput {
  '@context': 'https://schema.org';
  '@type': 'Review';
  name?: string;
  reviewBody?: string;
  datePublished: string;
  url: string;
  itemReviewed:
    | {
        '@type': 'Movie' | 'TVSeries';
        name: string;
        image?: string;
        url?: string;
        director?:
          | { '@type': 'Person'; name: string }
          | { '@type': 'Person'; name: string }[];
        dateCreated?: string;
      }
    | {
        '@type': 'Product';
        name: string;
        brand?: {
          '@type': 'Brand';
          name: string;
        };
      };
  reviewRating: {
    '@type': 'Rating';
    ratingValue: number;
    bestRating: number;
    worstRating: number;
  };
  author: {
    '@type': 'Person';
    name: string;
    url: string;
  };
  publisher: {
    '@type': 'Organization';
    name: string;
    url: string;
  };
}

const PLACEHOLDER_AUTHOR_NAMES = new Set(['tim redaksi', 'redaksi sotoy film']);

/**
 * Normalizes a byline for Review JSON-LD. Synthetic editorial fallback names
 * are rejected so the markup never claims a real person/author that is absent.
 */
export const normalizeReviewAuthorName = (value: unknown): string => {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (PLACEHOLDER_AUTHOR_NAMES.has(trimmed.toLowerCase())) return '';
  return trimmed;
};

/**
 * Visible text that must accompany Review rating markup (Google requires the
 * rated value to be visible on the page). Shared by bot body and client UI so
 * both render exactly the same label.
 */
export const formatReviewScoreLabel = (ratingValue: unknown): string | null => {
  if (!isValidReviewRating(ratingValue)) return null;
  return `Skor Sotoy ${ratingValue.toFixed(1)}/10`;
};

/**
 * Builds a Review JSON-LD node, or null when the article is not eligible
 * (not live, not a review sub-category, missing/invalid rating, missing real
 * author, unresolved/mismatched film, missing product, or no stable publish
 * date).
 */
export const buildReviewJsonLd = (
  input: ReviewJsonLdInput | null | undefined
): ReviewJsonLdOutput | null => {
  const article = input?.article;
  if (!input || !article) return null;

  const kind = getArticleReviewKind(article.subCategory);
  if (!kind) return null;
  if (!isValidReviewRating(article.reviewRating)) return null;
  if (!isArticleLive(article, input.now ?? new Date())) return null;

  const authorId = getReviewArticleAuthorId(article);
  if (!authorId) return null;

  const datePublished = pickArticleIsoDate(
    {
      publishedAtTimestamp: article.publishedAtTimestamp ?? undefined,
      publishedAt: article.publishedAt ?? undefined,
      updatedAt: article.updatedAt ?? undefined,
    },
    'published'
  );
  if (!datePublished) return null;

  let itemReviewed: ReviewJsonLdOutput['itemReviewed'];
  if (kind === 'gear') {
    const productName =
      typeof article.reviewedProduct?.name === 'string'
        ? article.reviewedProduct.name.trim()
        : '';
    if (!productName) return null;
    const brand =
      typeof article.reviewedProduct?.brand === 'string'
        ? article.reviewedProduct.brand.trim()
        : '';
    itemReviewed = {
      '@type': 'Product',
      name: productName,
      ...(brand ? { brand: { '@type': 'Brand', name: brand } } : {}),
    };
  } else {
    const relatedFilmId =
      typeof article.relatedFilmId === 'string' ? article.relatedFilmId.trim() : '';
    if (!relatedFilmId) return null;
    const film = input.film;
    const filmId = typeof film?.id === 'string' ? film.id.trim() : '';
    if (!filmId || filmId !== relatedFilmId) return null;
    const filmTitle =
      typeof film?.title === 'string' ? film.title.trim() : '';
    if (!filmTitle) return null;
    const isSeries =
      typeof film?.type === 'string' && film.type.trim().toLowerCase() === 'series';
    const filmSlug =
      (typeof film?.slug === 'string' && film.slug.trim()) || filmId;
    const imageCandidate =
      [film?.poster, film?.backdrop].find(
        (value): value is string => typeof value === 'string' && value.trim().length > 0
      ) || '';
    const image = imageCandidate ? resolveAbsoluteUrl(imageCandidate.trim()) : '';

    // Director: first director from the film's director field.
    // If several directors exist as an array, emit an array of Person objects.
    // If a comma-separated string (e.g. "A, B"), split into several Persons.
    const rawDirector = film?.director;
    let directorOutput:
      | { '@type': 'Person'; name: string }
      | { '@type': 'Person'; name: string }[]
      | undefined;
    if (Array.isArray(rawDirector) && rawDirector.length > 0) {
      directorOutput = rawDirector
        .map((d: unknown) => {
          if (typeof d === 'string' && d.trim()) {
            return { '@type': 'Person', name: d.trim() };
          }
          return undefined;
        })
        .filter(Boolean) as { '@type': 'Person'; name: string }[];
    } else if (typeof rawDirector === 'string') {
      const trimmed = rawDirector.trim();
      if (!trimmed) {
        // blank string → omit
      } else if (trimmed.includes(',')) {
        // comma-separated: split into several Persons
        directorOutput = trimmed
          .split(',')
          .map((part: string) => {
            const name = part.trim();
            if (name) return { '@type': 'Person', name };
          })
          .filter(Boolean) as { '@type': 'Person'; name: string }[];
      } else {
        // single name → single Person
        directorOutput = { '@type': 'Person', name: trimmed };
      }
    }

    // dateCreated = the film's release date as an ISO date (YYYY-MM-DD).
    const rawReleaseDate = film?.releaseDate;
    const dateCreated =
      typeof rawReleaseDate === 'string' && rawReleaseDate.trim()
        ? rawReleaseDate.trim()
        : undefined;

    itemReviewed = {
      '@type': isSeries ? 'TVSeries' : 'Movie',
      name: filmTitle,
      ...(image ? { image } : {}),
      ...(filmSlug
        ? { url: `${DEFAULT_BASE_URL}/film/${encodeURIComponent(filmSlug)}` }
        : {}),
      ...(directorOutput !== undefined ? { director: directorOutput } : {}),
      ...(dateCreated !== undefined ? { dateCreated } : {}),
    };
  }

  const authorName =
    normalizeReviewAuthorName(input.authorName) ||
    normalizeReviewAuthorName(article.author?.name);
  if (!authorName) return null;

  const slug = article.slug || article.id;
  const canonicalUrl = resolveAbsoluteUrl(
    input.canonicalUrl || `${DEFAULT_BASE_URL}/artikel/${encodeURIComponent(slug)}`
  );

  const reviewBody = stripHtmlTags(article.excerpt || article.content || '');
  const reviewName = typeof article.title === 'string' ? article.title.trim() : '';

  return {
    '@context': 'https://schema.org',
    '@type': 'Review',
    ...(reviewName ? { name: reviewName } : {}),
    ...(reviewBody ? { reviewBody } : {}),
    datePublished,
    url: canonicalUrl,
    itemReviewed,
    reviewRating: {
      '@type': 'Rating',
      ratingValue: article.reviewRating,
      bestRating: 10,
      worstRating: 1,
    },
    author: {
      '@type': 'Person',
      name: authorName,
      url: `${DEFAULT_BASE_URL}/user/${encodeURIComponent(authorId)}`,
    },
    publisher: {
      '@type': 'Organization',
      name: PUBLISHER_NAME,
      url: DEFAULT_BASE_URL,
    },
  };
};
