import { normalizeTitle } from './tmdbSync';

export type TmdbMediaType = 'movie' | 'tv';

export interface TmdbMediaCandidateDetails {
  /** 'movie' or 'tv' endpoint this payload came from */
  mediaType: TmdbMediaType;
  title?: string | null;
  originalTitle?: string | null;
  /** ISO date string like 2015-10-05 or 2015 */
  releaseDate?: string | null;
}

export interface FilmMediaMatchInput {
  title?: string | null;
  originalTitle?: string | null;
  year?: number | null;
  duration?: string | null;
}

export type MediaMatchDecision = TmdbMediaType | 'none';

const parseYear = (value?: string | null): number | undefined => {
  if (!value) return undefined;
  const match = String(value).trim().match(/^(\d{4})/);
  if (!match) return undefined;
  const year = Number(match[1]);
  return Number.isFinite(year) ? year : undefined;
};

export const durationLooksLikeEpisode = (duration?: string | null): boolean => {
  const raw = String(duration || '').trim().toLowerCase();
  if (!raw) return false;
  if (/episode/.test(raw)) return true;

  // Common formats: "1h 20m", "1h", "45m", "24 min", "24 menit", "00:24:00", "24:00"
  const hm = raw.match(/^(\d+)\s*h(?:ours?|rs?)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?)?$/i);
  if (hm) {
    const hours = Number(hm[1]);
    const mins = Number(hm[2] || 0);
    const total = hours * 60 + mins;
    return total > 0 && total < 40;
  }

  const colon = raw.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
  if (colon) {
    const a = Number(colon[1]);
    const b = Number(colon[2]);
    const c = colon[3] !== undefined ? Number(colon[3]) : undefined;
    // hh:mm:ss
    if (c !== undefined) {
      const totalMinutes = a * 60 + b;
      return totalMinutes > 0 && totalMinutes < 40;
    }
    // mm:ss (or hh:mm ambiguous) - treat as minutes:seconds when first part < 10 hours-like? 
    // For durations like "24:00" (24 min) treat as minutes.
    return a > 0 && a < 40;
  }

  const minsOnly = raw.match(/^(\d+)\s*(m|min|mins|minute|minutes|menit)$/i);
  if (minsOnly) {
    const mins = Number(minsOnly[1]);
    return mins > 0 && mins < 40;
  }

  return false;
};

const titlesMatchCandidate = (film: FilmMediaMatchInput, candidate: TmdbMediaCandidateDetails): boolean => {
  const filmTitles = [film.title, film.originalTitle]
    .map(normalizeTitle)
    .filter((v): v is string => Boolean(v));
  const candidateTitles = [candidate.title, candidate.originalTitle]
    .map(normalizeTitle)
    .filter((v): v is string => Boolean(v));

  if (filmTitles.length === 0 || candidateTitles.length === 0) return false;
  return filmTitles.some((ft) => candidateTitles.includes(ft));
};

const yearMatchesCandidate = (filmYear: number | null | undefined, candidate: TmdbMediaCandidateDetails): boolean => {
  const fy = typeof filmYear === 'number' && Number.isFinite(filmYear) ? filmYear : undefined;
  const cy = parseYear(candidate.releaseDate);
  if (fy === undefined || cy === undefined) return false;
  return Math.abs(fy - cy) <= 1;
};

/**
 * Pure decision for ambiguous animation TMDB media type.
 *
 * Rules (in order):
 * 1. Pick the endpoint whose title/originalTitle matches (normalized) AND
 *    whose release/first-air year matches film.year (+-1).
 * 2. If exactly one matches => that endpoint.
 * 3. If none or both match => prefer 'tv' when duration looks like an episode
 *    (under 40 minutes or contains "episode"), otherwise 'movie'.
 * 4. If still unsure => 'none' (caller should show stored credits only).
 *
 * `candidates` may contain 0-2 entries (missing/failed endpoints are omitted).
 */
export const resolveAmbiguousAnimationMediaType = (
  film: FilmMediaMatchInput,
  candidates: TmdbMediaCandidateDetails[]
): MediaMatchDecision => {
  const matching = candidates.filter(
    (c) => titlesMatchCandidate(film, c) && yearMatchesCandidate(film.year, c)
  );

  const movieMatch = matching.find((c) => c.mediaType === 'movie');
  const tvMatch = matching.find((c) => c.mediaType === 'tv');

  if (movieMatch && !tvMatch) return 'movie';
  if (tvMatch && !movieMatch) return 'tv';

  // none or both match
  const hasDuration = Boolean(String(film.duration || '').trim());
  if (hasDuration) {
    return durationLooksLikeEpisode(film.duration) ? 'tv' : 'movie';
  }

  return 'none';
};

export const extractTmdbCandidateDetails = (
  mediaType: TmdbMediaType,
  details: any
): TmdbMediaCandidateDetails | null => {
  if (!details || typeof details !== 'object') return null;
  const title = mediaType === 'movie' ? details.title : details.name;
  const originalTitle = mediaType === 'movie' ? details.original_title : details.original_name;
  const releaseDate = mediaType === 'movie' ? details.release_date : details.first_air_date;
  return {
    mediaType,
    title: title ?? null,
    originalTitle: originalTitle ?? null,
    releaseDate: releaseDate ?? null,
  };
};

// Session cache (per tmdbId) for visitor-side ambiguous animation resolution.
// Never written to Firestore.
const ambiguousMediaTypeCache = new Map<number, MediaMatchDecision>();

export const getCachedAmbiguousMediaType = (tmdbId: number): MediaMatchDecision | undefined =>
  ambiguousMediaTypeCache.get(tmdbId);

export const setCachedAmbiguousMediaType = (tmdbId: number, decision: MediaMatchDecision): void => {
  ambiguousMediaTypeCache.set(tmdbId, decision);
};

export const clearAmbiguousMediaTypeCache = (): void => {
  ambiguousMediaTypeCache.clear();
};
