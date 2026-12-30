/**
 * Standalone Review JSON-LD builder shared by the client and bot middleware.
 *
 * Emits one Review node for an eligible review article:
 * - Film/series reviews -> itemReviewed Movie or TVSeries
 * - Gear reviews        -> itemReviewed Product
 *
 * `datePublished` always comes from the article's stable publish date
 * (`pickArticleIsoDate`) and never from `new Date()`.
 *
 * NOTE: not wired into pages yet (later phase); the existing article schema
 * remains unchanged.
 */

import { pickArticleIsoDate } from '../lib/edge/isoDate.js';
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
}

export interface ReviewJsonLdInput {
  article: ReviewArticleSnapshot;
  /** Resolved film document for film/series reviews. */
  film?: ReviewJsonLdFilm | null;
  /** Optional live author display name override (users/{uid}.name). */
  authorName?: string;
  /** Optional article canonical URL override. */
  canonicalUrl?: string;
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
        url?: string;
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

/**
 * Builds a Review JSON-LD node, or null when the article is not eligible
 * (not a review sub-category, missing/invalid rating, missing author/item, or
 * no stable publish date).
 */
export const buildReviewJsonLd = (
  input: ReviewJsonLdInput | null | undefined
): ReviewJsonLdOutput | null => {
  const article = input?.article;
  if (!input || !article) return null;

  const kind = getArticleReviewKind(article.subCategory);
  if (!kind) return null;
  if (!isValidReviewRating(article.reviewRating)) return null;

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
    const film = input.film;
    const filmTitle =
      typeof film?.title === 'string' ? film.title.trim() : '';
    if (!filmTitle) return null;
    const isSeries =
      typeof film?.type === 'string' && film.type.trim().toLowerCase() === 'series';
    const filmSlug = film?.slug || film?.id;
    itemReviewed = {
      '@type': isSeries ? 'TVSeries' : 'Movie',
      name: filmTitle,
      ...(filmSlug
        ? { url: `${DEFAULT_BASE_URL}/film/${encodeURIComponent(filmSlug)}` }
        : {}),
    };
  }

  const authorName =
    (typeof input.authorName === 'string' && input.authorName.trim()) ||
    (typeof article.author?.name === 'string' && article.author.name.trim()) ||
    'Tim Redaksi';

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
