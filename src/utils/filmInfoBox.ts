/**
 * Shared view model for the film info box shown at the bottom of film/series
 * review articles (client page + middleware bot body).
 *
 * Pure and import-light so the same model can be built on both render paths.
 * Every optional field is normalized to null/empty when absent so renderers
 * can omit rows instead of inventing placeholders.
 */

import { getArticleReviewKind, isValidReviewRating } from './articleReview.js';
import { buildFilmPath } from './entityPaths.js';

export const FILM_INFO_BOX_CAST_LIMIT = 8;

export interface FilmInfoBoxArticle {
  subCategory?: unknown;
  relatedFilmId?: unknown;
  reviewRating?: unknown;
}

export interface FilmInfoBoxFilm {
  id?: unknown;
  slug?: unknown;
  title?: unknown;
  year?: unknown;
  poster?: unknown;
  director?: unknown;
  writer?: unknown;
  genres?: unknown;
  duration?: unknown;
  releaseDate?: unknown;
  studio?: unknown;
  whereToWatch?: unknown;
  cast?: unknown;
  castDetails?: unknown;
  trailerUrl?: unknown;
  trailerTitle?: unknown;
  /** Ignored on purpose: the info box score must come from the article. */
  skorSotoy?: unknown;
}

export interface FilmInfoBoxWhereToWatch {
  platform: string;
  type: string | null;
}

export interface FilmInfoBoxReleaseDate {
  iso: string;
  label: string;
}

export interface FilmInfoBoxTrailer {
  url: string;
  title: string | null;
}

export interface FilmInfoBoxModel {
  filmId: string;
  filmPath: string;
  poster: string | null;
  title: string | null;
  year: number | null;
  score: string | null;
  director: string | null;
  writer: string | null;
  genres: string[];
  duration: string | null;
  releaseDate: FilmInfoBoxReleaseDate | null;
  studio: string | null;
  whereToWatch: FilmInfoBoxWhereToWatch[];
  cast: string[];
  trailer: FilmInfoBoxTrailer | null;
}

const MONTHS_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const readText = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed || null;
};

const readImageSrc = (value: unknown): string | null => {
  const raw = readText(value);
  if (!raw) return null;
  if (/^(?:javascript|vbscript):/i.test(raw)) return null;
  return raw;
};

const readUniqueStrings = (value: unknown, limit?: number): string[] => {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    let text: string | null = null;
    if (typeof item === 'string') {
      text = readText(item);
    } else if (
      item &&
      typeof item === 'object' &&
      typeof (item as { name?: unknown }).name === 'string'
    ) {
      text = readText((item as { name: string }).name);
    }
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
    if (limit !== undefined && out.length >= limit) break;
  }
  return out;
};

const readWhereToWatch = (value: unknown): FilmInfoBoxWhereToWatch[] => {
  if (!Array.isArray(value)) return [];
  const out: FilmInfoBoxWhereToWatch[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const record = item as { platform?: unknown; type?: unknown };
    const platform = readText(record.platform);
    if (!platform) continue;
    // Legacy fake/manual availability placeholders are not real providers.
    const normalizedPlatform = platform.toLowerCase();
    if (
      normalizedPlatform === 'tmdb global' ||
      normalizedPlatform === 'bioskop / cinema'
    ) {
      continue;
    }
    const type = readText(record.type);
    const key = `${normalizedPlatform}|${(type || '').toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ platform, type });
  }
  return out;
};

const readHttpUrl = (value: unknown): string | null => {
  const raw = readText(value);
  if (!raw || /[\u0000-\u001F\u007F\s]/.test(raw)) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? raw : null;
  } catch {
    return null;
  }
};

export const formatFilmReleaseDateLabel = (value: unknown): string | null => {
  const raw = readText(value);
  if (!raw) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(raw);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const date = new Date(Date.UTC(year, month - 1, day));
      if (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
      ) {
        return `${day} ${MONTHS_ID[month - 1]} ${year}`;
      }
    }
  }
  return raw;
};

/**
 * Builds the info box model only for a film/series review article with an
 * exact, resolvable `relatedFilmId` match. The score always comes from the
 * article's `reviewRating`, never from the film aggregate.
 */
export const buildReviewFilmInfoBox = (
  article: FilmInfoBoxArticle | null | undefined,
  film: FilmInfoBoxFilm | null | undefined
): FilmInfoBoxModel | null => {
  if (!article || !film) return null;
  if (getArticleReviewKind(article.subCategory) !== 'film') return null;

  const relatedFilmId = readText(article.relatedFilmId);
  const filmId = readText(film.id);
  if (!relatedFilmId || !filmId || filmId !== relatedFilmId) return null;

  const title = readText(film.title);
  const rawYear =
    typeof film.year === 'number'
      ? film.year
      : typeof film.year === 'string' && film.year.trim()
        ? Number(film.year)
        : NaN;
  const year =
    Number.isFinite(rawYear) && rawYear > 0 ? Math.trunc(rawYear) : null;

  const score = isValidReviewRating(article.reviewRating)
    ? `${article.reviewRating.toFixed(1)}/10`
    : null;

  const genres = readUniqueStrings(film.genres);
  const castFromArray = readUniqueStrings(film.cast, FILM_INFO_BOX_CAST_LIMIT);
  const cast =
    castFromArray.length > 0
      ? castFromArray
      : readUniqueStrings(film.castDetails, FILM_INFO_BOX_CAST_LIMIT);

  const releaseDateIso = readText(film.releaseDate);
  const releaseDateLabel = formatFilmReleaseDateLabel(releaseDateIso);
  const releaseDate =
    releaseDateIso && releaseDateLabel
      ? { iso: releaseDateIso, label: releaseDateLabel }
      : null;

  const trailerUrl = readHttpUrl(film.trailerUrl);

  return {
    filmId,
    filmPath: buildFilmPath({ id: filmId, slug: readText(film.slug), title }),
    poster: readImageSrc(film.poster),
    title,
    year,
    score,
    director: readText(film.director),
    writer: readText(film.writer),
    genres,
    duration: readText(film.duration),
    releaseDate,
    studio: readText(film.studio),
    whereToWatch: readWhereToWatch(film.whereToWatch),
    cast,
    trailer: trailerUrl
      ? { url: trailerUrl, title: readText(film.trailerTitle) }
      : null,
  };
};
