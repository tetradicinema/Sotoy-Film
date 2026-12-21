/**
 * Pure helpers shared by the SocialShareModal previews and their 1080x1920
 * canvas renderers. Keeping the text decisions here means the on-screen card
 * and the exported PNG use the same copy, line wrapping, font fitting, and
 * vertical budget.
 */

import { isCriticRole } from './filmRatings';

export interface ShareReviewAudienceCounts {
  critic: number;
  community: number;
}

export interface WrappedShareText {
  lines: string[];
  truncated: boolean;
}

export interface ShareLayoutBlock {
  height: number;
  gapBefore?: number;
}

export interface ShareLayoutInput {
  availableTop: number;
  availableBottom: number;
  blocks: ShareLayoutBlock[];
  /** 0 = top aligned, 1 = bottom aligned, 0.5 = balanced. */
  bias?: number;
}

export interface ShareLayoutBudget {
  availableSpace: number;
  contentHeight: number;
  startY: number;
  endY: number;
  fits: boolean;
  overflow: number;
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** Accepts only finite, non-negative whole counts. */
export function normalizeShareCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}

/**
 * Builds the community line for a film share:
 * "N Reviews Kritikus Sotoy & M Reviews Warga Sotoy".
 * Returns null when there is nothing to show. A count of one uses the
 * singular "Review" while larger counts use "Reviews".
 */
export function formatReviewCountsLine(
  critic: number,
  community: number
): string | null {
  const criticCount = normalizeShareCount(critic);
  const communityCount = normalizeShareCount(community);

  if (criticCount === 0 && communityCount === 0) return null;

  const criticLabel = `${criticCount} ${
    criticCount === 1 ? 'Review' : 'Reviews'
  } Kritikus Sotoy`;
  const communityLabel = `${communityCount} ${
    communityCount === 1 ? 'Review' : 'Reviews'
  } Warga Sotoy`;

  return `${criticLabel} & ${communityLabel}`;
}

/**
 * Returns the largest font size between `minSize` and `baseSize` that fits
 * the supplied measured text width inside `maxWidth`.
 */
export function fitFontSize(
  textWidthAtBase: number,
  maxWidth: number,
  baseSize: number,
  minSize: number
): number {
  const base = Number.isFinite(baseSize) && baseSize > 0 ? baseSize : 0;
  if (base === 0) return 0;

  const minimum =
    Number.isFinite(minSize) && minSize > 0 ? Math.min(minSize, base) : base;

  if (!Number.isFinite(textWidthAtBase) || textWidthAtBase <= 0) return base;
  if (!Number.isFinite(maxWidth) || maxWidth <= 0) return minimum;

  const scaled = base * (maxWidth / textWidthAtBase);
  if (scaled >= base) return base;

  return Math.round(clamp(scaled, minimum, base));
}

/**
 * Greedy word wrapping with a hard maximum line count. When the copy runs
 * longer than `maxLines`, the final line receives an ellipsis that is kept
 * inside `maxWidth`. The measure callback is supplied by the caller because
 * the DOM preview and the canvas use different text engines.
 */
export function wrapShareText(
  text: string,
  maxWidth: number,
  maxLines: number,
  measure: (value: string) => number
): WrappedShareText {
  const normalized = typeof text === 'string' ? text.trim() : '';
  if (!normalized || !Number.isFinite(maxWidth) || maxWidth <= 0 || maxLines <= 0) {
    return { lines: [], truncated: false };
  }

  const words = normalized.split(/\s+/).filter(Boolean);
  if (words.length === 0) return { lines: [], truncated: false };

  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (measure(word) > maxWidth) {
      if (current) {
        lines.push(current);
        current = '';
      }
      let remainder = word;
      while (remainder.length > 0) {
        let chunkLength = remainder.length;
        while (
          chunkLength > 1 &&
          measure(remainder.slice(0, chunkLength)) > maxWidth
        ) {
          chunkLength -= 1;
        }
        lines.push(remainder.slice(0, chunkLength));
        remainder = remainder.slice(chunkLength);
      }
      continue;
    }

    const candidate = current ? `${current} ${word}` : word;
    if (!current || measure(candidate) <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }

  if (current) lines.push(current);

  if (lines.length <= maxLines) {
    return { lines, truncated: false };
  }

  const visible = lines.slice(0, maxLines);
  let lastLine = visible[visible.length - 1];
  const withEllipsis = (value: string) =>
    `${value.replace(/[.,:;!?…-]+$/g, '').trimEnd()}...`;

  if (measure(withEllipsis(lastLine)) <= maxWidth) {
    visible[visible.length - 1] = withEllipsis(lastLine);
    return { lines: visible, truncated: true };
  }

  while (lastLine.includes(' ')) {
    lastLine = lastLine.slice(0, lastLine.lastIndexOf(' ')).trimEnd();
    if (measure(withEllipsis(lastLine)) <= maxWidth) {
      visible[visible.length - 1] = withEllipsis(lastLine);
      return { lines: visible, truncated: true };
    }
  }

  while (lastLine.length > 1 && measure(withEllipsis(lastLine)) > maxWidth) {
    lastLine = lastLine.slice(0, -1);
  }
  visible[visible.length - 1] = withEllipsis(lastLine);
  return { lines: visible, truncated: true };
}

/**
 * Classifies existing rating/review rows into the two public review audiences.
 * Critic vs citizen uses the same `isCriticRole` helper as the aggregate, so
 * verified critics and editorial staff are never reported as citizens. Only
 * known roles are counted; unknown or legacy roles stay out of both totals so
 * callers can apply their own fallback.
 */
export function countReviewAudiences(
  reviews: Array<{ userRole?: string | null }> | null | undefined
): ShareReviewAudienceCounts {
  const counts: ShareReviewAudienceCounts = { critic: 0, community: 0 };

  for (const review of reviews || []) {
    const role = (review?.userRole || '').toLowerCase().trim();
    if (isCriticRole(role)) {
      counts.critic += 1;
    } else if (role === 'warga_sotoy') {
      counts.community += 1;
    }
  }

  return counts;
}

/**
 * Returns a balanced vertical placement for the measured blocks while keeping
 * the block bottom inside the available range whenever the content fits.
 */
export function getShareLayoutBudget({
  availableTop,
  availableBottom,
  blocks,
  bias = 0.5,
}: ShareLayoutInput): ShareLayoutBudget {
  const top = Number.isFinite(availableTop) ? availableTop : 0;
  const bottom = Number.isFinite(availableBottom) ? availableBottom : top;
  const availableSpace = Math.max(0, bottom - top);

  let contentHeight = 0;
  (blocks || []).forEach((block, index) => {
    const height = Number.isFinite(block?.height)
      ? Math.max(0, block.height)
      : 0;
    const gap =
      index > 0 && Number.isFinite(block?.gapBefore)
        ? Math.max(0, block.gapBefore as number)
        : 0;
    contentHeight += height + gap;
  });

  const fits = contentHeight <= availableSpace;
  const safeBias = Number.isFinite(bias) ? clamp(bias, 0, 1) : 0.5;
  const startY = fits
    ? top + (availableSpace - contentHeight) * safeBias
    : top;

  return {
    availableSpace,
    contentHeight,
    startY,
    endY: startY + contentHeight,
    fits,
    overflow: Math.max(0, contentHeight - availableSpace),
  };
}

// =============================================================================
// SOCIAL SHARE CARDS (movie-ticket rating card + light editorial article card)
// Pure text + geometry helpers shared by the canvas preview and PNG export.
// =============================================================================

export type ShareCardFormat = 'story' | 'feed';
export type ShareCardMeasure = (font: string, text: string) => number;

export const SHARE_LOGO_PATH = '/sotoy-logo-full.webp';
/** Intrinsic aspect ratio of public/sotoy-logo-full.webp (616 x 225). */
export const SHARE_LOGO_ASPECT = 225 / 616;
/**
 * Aspect ratio (height / width) of the visible artwork inside
 * public/sotoy-logo-full.webp after trimming transparent padding
 * (visible bounds: x 20..593, y 51..175 on the 616 x 225 source).
 */
export const SHARE_LOGO_VISIBLE_ASPECT = 125 / 574;

export const ARCHIVO_FAMILY = "'Archivo', 'Plus Jakarta Sans', sans-serif";
export const SPACE_MONO_FAMILY = "'Space Mono', monospace";

export const archivoFont = (weight: number, size: number): string =>
  `${weight} ${size}px ${ARCHIVO_FAMILY}`;
export const spaceMonoFont = (size: number): string =>
  `700 ${size}px ${SPACE_MONO_FAMILY}`;

export interface ShareCardSafeArea {
  width: number;
  height: number;
  padTop: number;
  padBottom: number;
  padSide: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
  contentWidth: number;
  contentHeight: number;
}

export const getShareSafeArea = (format: ShareCardFormat): ShareCardSafeArea => {
  const isFeed = format === 'feed';
  const width = 1080;
  const height = isFeed ? 1440 : 1920;
  const padTop = isFeed ? 90 : 250;
  const padBottom = isFeed ? 90 : 340;
  const padSide = 80;
  const left = padSide;
  const top = padTop;
  const right = width - padSide;
  const bottom = height - padBottom;
  return {
    width,
    height,
    padTop,
    padBottom,
    padSide,
    left,
    top,
    right,
    bottom,
    contentWidth: right - left,
    contentHeight: bottom - top,
  };
};

export const measureTrackedText = (
  measure: ShareCardMeasure,
  font: string,
  text: string,
  letterSpacing = 0
): number => {
  const width = measure(font, text);
  if (!Number.isFinite(width)) return 0;
  // Canvas 2D `letterSpacing` adds tracking after every character (including
  // the last), so measuring with text.length matches the pixels Canvas draws
  // and keeps positively tracked labels inside their backgrounds/safe area.
  if (!letterSpacing || text.length === 0) return width;
  return width + letterSpacing * text.length;
};

export const truncateTextWithEllipsis = (
  text: string,
  maxWidth: number,
  font: string,
  measure: ShareCardMeasure,
  letterSpacing = 0
): string => {
  const normalized = typeof text === 'string' ? text.trim() : '';
  if (!normalized) return '';
  if (measureTrackedText(measure, font, normalized, letterSpacing) <= maxWidth) {
    return normalized;
  }
  let result = normalized;
  while (result.length > 1) {
    const candidate = `${result.replace(/[.,:;!?…\s-]+$/g, '').trimEnd()}…`;
    if (measureTrackedText(measure, font, candidate, letterSpacing) <= maxWidth) {
      return candidate;
    }
    result = result.slice(0, -1);
  }
  return '…';
};

/**
 * Wraps every word without ellipsis, line-clamp, or truncation. Words longer
 * than a line are split by character so the text always stays inside maxWidth.
 */
export const wrapTextComplete = (
  text: string,
  maxWidth: number,
  font: string,
  measure: ShareCardMeasure,
  letterSpacing = 0
): string[] => {
  const normalized =
    typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
  if (!normalized || !Number.isFinite(maxWidth) || maxWidth <= 0) return [];

  const words = normalized.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  const widthOf = (value: string) =>
    measureTrackedText(measure, font, value, letterSpacing);

  for (const word of words) {
    if (widthOf(word) > maxWidth) {
      if (current) {
        lines.push(current);
        current = '';
      }
      let chunk = '';
      for (const char of Array.from(word)) {
        const candidate = `${chunk}${char}`;
        if (chunk && widthOf(candidate) > maxWidth) {
          lines.push(chunk);
          chunk = char;
        } else {
          chunk = candidate;
        }
      }
      current = chunk;
      continue;
    }

    const candidate = current ? `${current} ${word}` : word;
    if (!current || widthOf(candidate) <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }

  if (current) lines.push(current);
  return lines;
};

export interface ExcerptSentence {
  text: string;
  complete: boolean;
}

/**
 * Splits an excerpt at sentence-ending punctuation that is followed by
 * whitespace (or the end of the text). Decimal points and mid-word periods are
 * kept inside the sentence.
 */
export const splitExcerptSentences = (text: string): ExcerptSentence[] => {
  const normalized =
    typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
  if (!normalized) return [];

  const result: ExcerptSentence[] = [];
  let current = '';
  let index = 0;
  const isTerminal = (char: string) =>
    char === '.' || char === '!' || char === '?' || char === '…';
  const isCloser = (char: string) =>
    char === '"' ||
    char === "'" ||
    char === '”' ||
    char === '’' ||
    char === ')' ||
    char === ']';

  while (index < normalized.length) {
    const char = normalized[index];
    current += char;
    index += 1;

    if (isTerminal(char)) {
      while (
        index < normalized.length &&
        (isTerminal(normalized[index]) || isCloser(normalized[index]))
      ) {
        current += normalized[index];
        index += 1;
      }
      const next = normalized[index];
      if (next === undefined || /\s/.test(next)) {
        const sentence = current.trim();
        if (sentence) result.push({ text: sentence, complete: true });
        current = '';
      }
    }
  }

  const remainder = current.trim();
  if (remainder) result.push({ text: remainder, complete: false });
  return result;
};

/**
 * Returns the full text when it fits; otherwise the longest prefix made only
 * of complete sentences that fits. Never cuts mid-sentence and never adds an
 * ellipsis. Returns an empty string when even the first sentence cannot fit.
 */
export const fitExcerptBySentences = (
  text: string,
  fits: (candidate: string) => boolean
): string => {
  const normalized =
    typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
  if (!normalized) return '';
  if (fits(normalized)) return normalized;

  const sentences = splitExcerptSentences(normalized);
  let prefix = '';
  let best = '';
  for (const sentence of sentences) {
    if (!sentence.complete) break;
    prefix = prefix ? `${prefix} ${sentence.text}` : sentence.text;
    if (fits(prefix)) {
      best = prefix;
    } else {
      break;
    }
  }
  return best;
};

/** Shows only the role name: everything before the first "(" trimmed. */
export const stripRoleDescription = (role?: string | null): string => {
  if (!role) return '';
  const value = String(role);
  const parenIndex = value.indexOf('(');
  return (parenIndex >= 0 ? value.slice(0, parenIndex) : value).trim();
};

export const splitCreditNames = (value?: string | null, max = 2): string[] => {
  if (!value) return [];
  const seen = new Set<string>();
  const names: string[] = [];
  for (const part of String(value).split(',')) {
    const name = part.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
    if (names.length >= max) break;
  }
  return names;
};

export interface FilmCreditLike {
  name?: string | null;
  job?: string | null;
  department?: string | null;
}

/**
 * Extracts up to `max` unique writer names from existing film credits:
 * crew jobs "Screenplay" or "Writer", falling back to "Story".
 */
export const extractWriterNames = (
  credits?: FilmCreditLike[] | null,
  max = 2
): string[] => {
  if (!Array.isArray(credits) || credits.length === 0) return [];

  const collect = (jobs: Set<string>) => {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const credit of credits) {
      const job = String(credit?.job || '').trim().toLowerCase();
      const name = typeof credit?.name === 'string' ? credit.name.trim() : '';
      if (!name || !jobs.has(job)) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      names.push(name);
      if (names.length >= max) break;
    }
    return names;
  };

  const primary = collect(new Set(['screenplay', 'writer']));
  if (primary.length > 0) return primary;
  return collect(new Set(['story']));
};

export const formatArticleReadTime = (
  readTime?: string | null,
  meta?: string | null
): string => {
  const clean = (value?: string | null) => {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!trimmed || trimmed === 'undefined' || trimmed === 'null') return '';
    return trimmed;
  };

  let raw = clean(readTime);
  const metaText = clean(meta);
  if (!raw && metaText) {
    const match =
      metaText.match(/\(?(\d+)\s*(?:mnt|menit)\s*baca\)?/i) ||
      metaText.match(/\(?(\d+)\s*(?:mnt|menit)\)?/i);
    if (match) raw = `${match[1]} mnt baca`;
  }
  if (!raw) return '';

  const numeric = raw.match(/(\d+)/);
  if (
    numeric &&
    (/^\d+$/.test(raw) || /(?:mnt|menit|min(?:ute)?s?\s*read|min)/i.test(raw))
  ) {
    return `${numeric[1]} mnt baca`;
  }
  return raw;
};

// -----------------------------------------------------------------------------
// (A) FILM RATING CARD — MOVIE TICKET
// -----------------------------------------------------------------------------

export interface FilmTicketLayoutInput {
  title?: string;
  year?: number | string;
  genres?: string[];
  directorNames?: string[];
  writerNames?: string[];
  hasScore: boolean;
  displayScore: number;
  hasReviewer: boolean;
  reviewerName?: string;
  reviewerRole?: string;
  // Film-level card: critic and citizen scores shown side by side.
  criticScore?: number | null;
  communityScore?: number | null;
  criticShownCount?: number;
  communityShownCount?: number;
}

export interface FilmTicketChipLayout {
  text: string;
  centerX: number;
  centerY: number;
  w: number;
  h: number;
  rotationDeg: number;
  fontSize: number;
  padX: number;
  bg: string;
}

export interface FilmTicketCreditColumnLayout {
  role: 'director' | 'writer';
  label: string;
  x: number;
  y: number;
  width: number;
  labelWidth: number;
  labelHeight: number;
  nameX: number;
  nameTop: number;
  nameFontSize: number;
  nameLineHeight: number;
  nameLines: string[];
}

export interface FilmTicketLayout {
  format: ShareCardFormat;
  safe: ShareCardSafeArea;
  header: {
    top: number;
    height: number;
    logo: { x: number; y: number; w: number; h: number };
    pill: {
      centerX: number;
      centerY: number;
      w: number;
      h: number;
      rotationDeg: number;
      fontSize: number;
    };
  };
  ticket: {
    x: number;
    y: number;
    w: number;
    h: number;
    border: number;
    radius: number;
    padding: number;
    shadowDx: number;
    shadowDy: number;
    innerX: number;
    innerY: number;
    innerW: number;
    innerH: number;
  };
  poster: { x: number; y: number; w: number; h: number; radius: number };
  title: {
    x: number;
    y: number;
    lines: string[];
    fontSize: number;
    lineHeight: number;
    letterSpacing: number;
    height: number;
  };
  chips: { y: number; height: number; items: FilmTicketChipLayout[] };
  credits: {
    y: number;
    height: number;
    columns: FilmTicketCreditColumnLayout[];
  };
  perforation: {
    y: number;
    lineY: number;
    lineWidth: number;
    lineX1: number;
    lineX2: number;
    notchRadius: number;
    notchBorder: number;
    notchLeftX: number;
    notchRightX: number;
  };
  stub: {
    y: number;
    height: number;
    scoreBox: {
      centerX: number;
      centerY: number;
      w: number;
      h: number;
      rotationDeg: number;
      shadowDx: number;
      shadowDy: number;
      border: number;
      radius: number;
      padX: number;
      padY: number;
      hasScore: boolean;
      scoreText: string;
      scoreFontSize: number;
      denomText: string;
      denomFontSize: number;
      emptyText: string;
      emptyFontSize: number;
    };
    reviewer: {
      visible: boolean;
      blockX: number;
      blockY: number;
      blockW: number;
      avatarX: number;
      avatarY: number;
      avatarSize: number;
      avatarBorder: number;
      textX: number;
      nameFontSize: number;
      nameText: string;
      nameLines: string[];
      nameLineHeight: number;
      nameTop: number;
      roleFontSize: number;
      roleText: string;
      roleLineHeight: number;
      roleTop: number;
    };
  };
}

interface FittedFilmTitle {
  lines: string[];
  fontSize: number;
  lineHeight: number;
  height: number;
}

const fitFilmTicketTitle = (
  rawTitle: string,
  maxWidth: number,
  baseSize: number,
  measure: ShareCardMeasure
): FittedFilmTitle => {
  const title = rawTitle.replace(/\s+/g, ' ').trim();
  if (!title) {
    return { lines: [], fontSize: baseSize, lineHeight: baseSize * 1.02, height: 0 };
  }

  const singleLine = (size: number) => {
    const font = archivoFont(900, size);
    return measureTrackedText(measure, font, title, -2) <= maxWidth;
  };
  const wrappedAt = (size: number, maxLines: number) => {
    const font = archivoFont(900, size);
    const lines = wrapTextComplete(title, maxWidth, font, measure, -2);
    return lines.length <= maxLines ? lines : null;
  };

  // 1) One line, shrinking from base (76/62) to 44 in 2px steps.
  for (let size = baseSize; size >= 44; size -= 2) {
    if (singleLine(size)) {
      const lineHeight = size * 1.02;
      return { lines: [title], fontSize: size, lineHeight, height: lineHeight };
    }
  }

  // 2) At most two lines, shrinking from 44 to 40 in 2px steps.
  for (let size = 44; size >= 40; size -= 2) {
    const lines = wrappedAt(size, 2);
    if (lines) {
      const lineHeight = size * 1.02;
      return { lines, fontSize: size, lineHeight, height: lines.length * lineHeight };
    }
  }

  // 3) Still too long for 2 lines at the 40px floor: keep the two-line cap
  // and the "always fully visible" rule by shrinking further.
  for (let size = 38; size >= 8; size -= 2) {
    const lines = wrappedAt(size, 2);
    if (lines) {
      const lineHeight = size * 1.02;
      return { lines, fontSize: size, lineHeight, height: lines.length * lineHeight };
    }
  }

  // Last resort for absurdly long titles: fully visible at 8px with no cap.
  const font = archivoFont(900, 8);
  const lines = wrapTextComplete(title, maxWidth, font, measure, -2);
  return { lines, fontSize: 8, lineHeight: 8 * 1.02, height: lines.length * 8 * 1.02 };
};

const fitFilmCreditName = (
  text: string,
  maxWidth: number,
  measure: ShareCardMeasure
): { lines: string[]; fontSize: number; lineHeight: number } => {
  // Keep credit names fully visible (no ellipsis). Two names per role at 32px
  // normally fit in 1-2 lines; only pathologically long names shrink, and the
  // final fallback wraps every line rather than cutting a name.
  for (let size = 32; size >= 14; size -= 2) {
    const lines = wrapTextComplete(text, maxWidth, archivoFont(800, size), measure);
    if (lines.length <= 3) {
      return { lines, fontSize: size, lineHeight: size * 1.2 };
    }
  }
  const size = 14;
  return {
    lines: wrapTextComplete(text, maxWidth, archivoFont(800, size), measure),
    fontSize: size,
    lineHeight: size * 1.2,
  };
};

export const buildFilmTicketLayout = (
  input: FilmTicketLayoutInput,
  format: ShareCardFormat,
  measure: ShareCardMeasure
): FilmTicketLayout => {
  const safe = getShareSafeArea(format);
  const headerGap = format === 'feed' ? 22 : 28;

  // Header: logo left, rotated pill right.
  const logoW = 340;
  const logoH = logoW * SHARE_LOGO_ASPECT;
  const pillText = 'SKOR & ULASAN';
  const pillFontSize = 28;
  const pillFont = archivoFont(800, pillFontSize);
  const pillTextW = measure(pillFont, pillText);
  const pillPadX = 28;
  const pillPadY = 12;
  const pillW = pillTextW + pillPadX * 2;
  const pillH = pillFontSize * 1.2 + pillPadY * 2;
  const pillRotDeg = 3;
  const pillRot = (pillRotDeg * Math.PI) / 180;
  const pillowBBoxW =
    Math.abs(pillW * Math.cos(pillRot)) + Math.abs(pillH * Math.sin(pillRot));
  const pillBBoxH =
    Math.abs(pillW * Math.sin(pillRot)) + Math.abs(pillH * Math.cos(pillRot));
  const headerH = Math.max(logoH, pillBBoxH);
  const header = {
    top: safe.top,
    height: headerH,
    logo: {
      x: safe.left,
      y: safe.top + (headerH - logoH) / 2,
      w: logoW,
      h: logoH,
    },
    pill: {
      centerX: safe.right - pillowBBoxW / 2,
      centerY: safe.top + headerH / 2,
      w: pillW,
      h: pillH,
      rotationDeg: pillRotDeg,
      fontSize: pillFontSize,
    },
  };

  // Ticket keeps its bottom-only shadow (0 12px 0 #0a0a0a) inside the safe
  // area: the ticket spans the full safe width and stops 12px above the safe
  // bottom, so nothing sticks out on the left or right.
  //
  // Notches are half-circle cutouts (outer diameter 68px) flush with the
  // ticket's outer edges, centred on the dashed line. The left cutout bulges
  // right and the right cutout bulges left (pixel mirrors); the dashed line
  // runs from arc to arc (ticketX + 34 .. ticketX + ticketW - 34).
  const notchRadius = 34;
  const notchBorder = 6;
  const ticketShadow = 12;
  const ticketX = safe.left;
  const ticketW = safe.contentWidth;
  const ticketY = safe.top + headerH + headerGap;
  const ticketBottom = safe.bottom - ticketShadow;
  const ticketH = Math.max(0, ticketBottom - ticketY);
  const border = 6;
  const padding = 32;
  const innerX = ticketX + border + padding;
  const innerY = ticketY + border + padding;
  const innerW = ticketW - border * 2 - padding * 2;
  const innerH = ticketH - border * 2 - padding * 2;

  // Title.
  const fittedTitle = fitFilmTicketTitle(
    typeof input.title === 'string' ? input.title : '',
    innerW,
    format === 'story' ? 76 : 62,
    measure
  );

  // Chips: year then up to 3 genres.
  const chipTexts = [
    input.year !== undefined && input.year !== null ? String(input.year).trim() : '',
    ...(Array.isArray(input.genres) ? input.genres.slice(0, 3) : []),
  ]
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const chipBgs = ['#ffffff', '#ff2e7e', '#ffd60a', '#00e5ff'];
  const chipGap = 14;
  const chipBorder = 4;
  const makeChips = (fontSize: number, padX: number) =>
    chipTexts.map((text, index) => {
      const font = archivoFont(800, fontSize);
      const textW = measure(font, text);
      const w = textW + padX * 2 + chipBorder * 2;
      const h = fontSize * 1.2 + 6 * 2 + chipBorder * 2;
      const rotationDeg = index % 2 === 0 ? -2 : 2;
      const rad = (rotationDeg * Math.PI) / 180;
      const bboxW = Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad));
      const bboxH = Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad));
      return { text, fontSize, padX, w, h, rotationDeg, bboxW, bboxH, bg: chipBgs[index % chipBgs.length] };
    });
  let chipFontSize = 26;
  let chipPadX = 20;
  let chipDrafts = makeChips(chipFontSize, chipPadX);
  const chipsTotalW = (drafts: ReturnType<typeof makeChips>) =>
    drafts.reduce((sum, chip) => sum + chip.bboxW, 0) +
    Math.max(0, drafts.length - 1) * chipGap;
  while (chipDrafts.length > 0 && chipsTotalW(chipDrafts) > innerW && chipFontSize > 12) {
    chipFontSize -= 1;
    chipPadX = chipFontSize >= 18 ? 20 : Math.max(8, Math.round((20 * chipFontSize) / 26));
    chipDrafts = makeChips(chipFontSize, chipPadX);
  }
  if (chipDrafts.length > 0 && chipsTotalW(chipDrafts) > innerW) {
    const available = Math.max(0, innerW - (chipDrafts.length - 1) * chipGap);
    const perChip = available / chipDrafts.length;
    chipDrafts = chipDrafts.map((chip) => {
      const font = archivoFont(800, chip.fontSize);
      const maxTextW = Math.max(0, perChip - chip.padX * 2 - chipBorder * 2);
      const text = truncateTextWithEllipsis(chip.text, maxTextW, font, measure);
      const textW = measure(font, text);
      const w = textW + chip.padX * 2 + chipBorder * 2;
      const h = chip.fontSize * 1.2 + 6 * 2 + chipBorder * 2;
      const rad = (chip.rotationDeg * Math.PI) / 180;
      const bboxW = Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad));
      const bboxH = Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad));
      return { ...chip, text, w, h, bboxW, bboxH };
    });
  }
  const chipsH = chipDrafts.length
    ? Math.max(...chipDrafts.map((chip) => chip.bboxH))
    : 0;

  // Credits row.
  const directorText = (Array.isArray(input.directorNames) ? input.directorNames : [])
    .map((name) => String(name || '').trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(', ');
  const writerText = (Array.isArray(input.writerNames) ? input.writerNames : [])
    .map((name) => String(name || '').trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(', ');
  const creditsRoles: Array<{ role: 'director' | 'writer'; label: string; text: string }> = [];
  if (directorText) creditsRoles.push({ role: 'director', label: 'SUTRADARA', text: directorText });
  if (writerText) creditsRoles.push({ role: 'writer', label: 'PENULIS', text: writerText });
  const creditsGap = 44;
  const creditLabelFontSize = 20;
  const creditLabelPadX = 12;
  const creditLabelH = creditLabelFontSize * 1.2 + 4 * 2;
  const creditLabelTracking = 3;
  const creditColW =
    creditsRoles.length >= 2 ? (innerW - creditsGap) / 2 : innerW;
  const creditDrafts = creditsRoles.map((entry, index) => {
    const labelFont = spaceMonoFont(creditLabelFontSize);
    const labelWidth =
      measureTrackedText(measure, labelFont, entry.label, creditLabelTracking) +
      creditLabelPadX * 2;
    const fittedName = fitFilmCreditName(entry.text, creditColW, measure);
    const height =
      creditLabelH +
      8 +
      fittedName.lines.length * fittedName.lineHeight;
    return {
      ...entry,
      x: innerX + index * (creditColW + creditsGap),
      width: creditColW,
      labelWidth,
      labelHeight: creditLabelH,
      nameFontSize: fittedName.fontSize,
      nameLineHeight: fittedName.lineHeight,
      nameLines: fittedName.lines,
      height,
    };
  });
  const creditsH = creditDrafts.length
    ? Math.max(...creditDrafts.map((column) => column.height))
    : 0;

  // Stub row: score box left, reviewer right.
  const scoreFontSize = format === 'story' ? 104 : 84;
  const denomFontSize = 40;
  const emptyFontSize = 40;
  const scorePadX = 32;
  const scorePadY = 8;
  const scoreBorder = 6;
  const scoreShadow = 8;
  const hasScore = Boolean(input.hasScore) && Number.isFinite(input.displayScore);
  const scoreText = hasScore
    ? Math.min(10, Math.max(0, input.displayScore)).toFixed(1)
    : '';
  const scoreW = hasScore
    ? measure(archivoFont(900, scoreFontSize), scoreText)
    : 0;
  const denomW = hasScore
    ? measure(archivoFont(800, denomFontSize), '/10')
    : 0;
  const emptyText = 'Belum ada skor';
  const emptyTextW = hasScore
    ? 0
    : measure(archivoFont(800, emptyFontSize), emptyText);
  const scoreBoxW = hasScore
    ? scoreW + 4 + denomW + scorePadX * 2 + scoreBorder * 2
    : emptyTextW + scorePadX * 2 + scoreBorder * 2;
  const scoreBoxH = hasScore
    ? scoreFontSize * 1.05 + scorePadY * 2 + scoreBorder * 2
    : emptyFontSize * 1.2 + scorePadY * 2 + scoreBorder * 2;
  const scoreRotDeg = -3;
  const scoreRot = (Math.abs(scoreRotDeg) * Math.PI) / 180;
  const scoreBBoxW =
    Math.abs(scoreBoxW * Math.cos(scoreRot)) +
    Math.abs(scoreBoxH * Math.sin(scoreRot));
  const scoreBBoxH =
    Math.abs(scoreBoxW * Math.sin(scoreRot)) +
    Math.abs(scoreBoxH * Math.cos(scoreRot));
  // Visual footprint of the rotated score box: its rotated bbox plus the
  // rotated 8px shadow offset (so the stub row can centre and space-between
  // the score box and the reviewer block against the real drawn pixels).
  const scoreShadowShiftX =
    scoreShadow * (Math.cos(scoreRot) + Math.sin(scoreRot));
  const scoreShadowShiftY =
    scoreShadow * (Math.cos(scoreRot) - Math.sin(scoreRot));
  const scoreExtentW = scoreBBoxW + scoreShadowShiftX;
  const scoreExtentH = scoreBBoxH + scoreShadowShiftY;

  // Reviewer block (right side of the stub row). It gets the whole remaining
  // row width: row width minus the score box extent minus a 24px gap.
  const isStory = format !== 'feed';
  const hasReviewer = Boolean(input.hasReviewer);
  const reviewerNameRaw =
    String(input.reviewerName || '').replace(/\s+/g, ' ').trim() || 'Pengulas Sotoy';
  const reviewerRoleText = stripRoleDescription(input.reviewerRole);
  const reviewerGap = 24;
  const reviewerAvailW = hasReviewer
    ? Math.max(0, innerW - scoreExtentW - reviewerGap)
    : 0;
  const avatarSize = isStory ? 104 : 92;
  const avatarBorder = 5;
  const avatarTextGap = 18;
  const reviewerTextX = avatarSize + avatarTextGap;
  const reviewerTextW = Math.max(0, reviewerAvailW - reviewerTextX);
  const reviewerNameBase = isStory ? 38 : 34;
  const reviewerRoleBase = isStory ? 30 : 28;
  const reviewerNameMin = 28;

  // Fitting: single line, shrinking the name in 2px steps from base down to
  // 28px. If it still does not fit, wrap the name to at most 2 lines starting
  // at 28px (no truncation, no ellipsis). Only pathological names that need
  // more than 2 lines at 28px keep shrinking below the floor so the name and
  // role always stay fully visible and inside the ticket.
  let reviewerNameSize = reviewerNameBase;
  let reviewerNameLines: string[] = [];
  if (hasReviewer) {
    for (let size = reviewerNameBase; size >= reviewerNameMin; size -= 2) {
      if (measure(archivoFont(800, size), reviewerNameRaw) <= reviewerTextW) {
        reviewerNameSize = size;
        reviewerNameLines = [reviewerNameRaw];
        break;
      }
    }
    if (reviewerNameLines.length === 0) {
      for (let size = reviewerNameMin; size >= 12; size -= 2) {
        const lines = wrapTextComplete(
          reviewerNameRaw,
          reviewerTextW,
          archivoFont(800, size),
          measure
        );
        if (lines.length <= 2) {
          reviewerNameSize = size;
          reviewerNameLines = lines;
          break;
        }
      }
    }
    if (reviewerNameLines.length === 0) {
      // Absurdly long name: keep it complete at the 12px floor rather than cut it.
      reviewerNameSize = 12;
      reviewerNameLines = wrapTextComplete(
        reviewerNameRaw,
        reviewerTextW,
        archivoFont(800, 12),
        measure
      );
    }
  }
  // The role shrinks in proportion with the name (same 2px steps, never below 12px).
  const reviewerRoleSize = Math.max(
    12,
    reviewerRoleBase - (reviewerNameBase - reviewerNameSize)
  );
  const reviewerNameLH = reviewerNameSize * 1.12;
  const reviewerRoleLH = reviewerRoleText ? reviewerRoleSize * 1.15 : 0;
  const reviewerTextH =
    reviewerNameLines.length * reviewerNameLH + reviewerRoleLH;
  const reviewerH = hasReviewer ? Math.max(avatarSize, reviewerTextH) : 0;
  const stubH = Math.max(reviewerH, scoreExtentH);

  // Vertical placement with 20px inner gaps and a flexible poster.
  const sectionGap = 20;
  const hasTitle = fittedTitle.lines.length > 0;
  const hasChips = chipDrafts.length > 0;
  const hasCredits = creditDrafts.length > 0;
  const perfH = 4;
  const fixedHeights = [
    ...(hasTitle ? [fittedTitle.height] : []),
    ...(hasChips ? [chipsH] : []),
    ...(hasCredits ? [creditsH] : []),
    perfH,
    stubH,
  ];
  const fixedTotal =
    fixedHeights.reduce((sum, value) => sum + value, 0) +
    sectionGap * fixedHeights.length;
  const posterH = Math.max(0, innerH - fixedTotal);
  void fixedTotal;

  const poster = {
    x: innerX,
    y: innerY,
    w: innerW,
    h: posterH,
    radius: 20,
  };

  let cursor = innerY + posterH;
  let titleY = cursor;
  if (hasTitle) {
    cursor += sectionGap;
    titleY = cursor;
    cursor += fittedTitle.height;
  }

  let chipsY = cursor;
  const chipItems: FilmTicketChipLayout[] = [];
  if (hasChips) {
    cursor += sectionGap;
    chipsY = cursor;
    const centerY = chipsY + chipsH / 2;
    let chipCursorX = innerX;
    for (const chip of chipDrafts) {
      const centerX = chipCursorX + chip.bboxW / 2;
      chipItems.push({
        text: chip.text,
        centerX,
        centerY,
        w: chip.w,
        h: chip.h,
        rotationDeg: chip.rotationDeg,
        fontSize: chip.fontSize,
        padX: chip.padX,
        bg: chip.bg,
      });
      chipCursorX += chip.bboxW + chipGap;
    }
    cursor += chipsH;
  }

  let creditsY = cursor;
  const creditColumns: FilmTicketCreditColumnLayout[] = [];
  if (hasCredits) {
    cursor += sectionGap;
    creditsY = cursor;
    for (const column of creditDrafts) {
      creditColumns.push({
        role: column.role,
        label: column.label,
        x: column.x,
        y: creditsY,
        width: column.width,
        labelWidth: column.labelWidth,
        labelHeight: column.labelHeight,
        nameX: column.x,
        nameTop: creditsY + column.labelHeight + 8,
        nameFontSize: column.nameFontSize,
        nameLineHeight: column.nameLineHeight,
        nameLines: column.nameLines,
      });
    }
    cursor += creditsH;
  }

  cursor += sectionGap;
  const perforationY = cursor;
  const lineY = perforationY + perfH / 2;
  cursor += perfH;

  cursor += sectionGap;
  const stubY = cursor;

  const scoreCenterY = stubY + (stubH - scoreExtentH) / 2 + scoreBBoxH / 2;
  // Reviewer block starts right after the score box + 24px gap and fills the
  // remaining row width; both blocks share the same vertical centre.
  const reviewerBlockX = innerX + scoreExtentW + reviewerGap;
  const reviewerBlockW = reviewerAvailW;
  const reviewerBlockY = stubY + (stubH - reviewerH) / 2;
  const reviewerAvatarY = reviewerBlockY + (reviewerH - avatarSize) / 2;
  const reviewerTextTop = reviewerBlockY + (reviewerH - reviewerTextH) / 2;

  return {
    format,
    safe,
    header,
    ticket: {
      x: ticketX,
      y: ticketY,
      w: ticketW,
      h: ticketH,
      border,
      radius: 36,
      padding,
      shadowDx: 0,
      shadowDy: ticketShadow,
      innerX,
      innerY,
      innerW,
      innerH,
    },
    poster,
    title: {
      x: innerX,
      y: titleY,
      lines: fittedTitle.lines,
      fontSize: fittedTitle.fontSize,
      lineHeight: fittedTitle.lineHeight,
      letterSpacing: -2,
      height: fittedTitle.height,
    },
    chips: { y: chipsY, height: chipsH, items: chipItems },
    credits: { y: creditsY, height: creditsH, columns: creditColumns },
    perforation: {
      y: perforationY,
      lineY,
      lineWidth: 4,
      lineX1: ticketX + notchRadius,
      lineX2: ticketX + ticketW - notchRadius,
      notchRadius,
      notchBorder,
      notchLeftX: ticketX,
      notchRightX: ticketX + ticketW,
    },
    stub: {
      y: stubY,
      height: stubH,
      scoreBox: {
        centerX: innerX + scoreBBoxW / 2,
        centerY: scoreCenterY,
        w: scoreBoxW,
        h: scoreBoxH,
        rotationDeg: scoreRotDeg,
        shadowDx: scoreShadow,
        shadowDy: scoreShadow,
        border: scoreBorder,
        radius: 28,
        padX: scorePadX,
        padY: scorePadY,
        hasScore,
        scoreText,
        scoreFontSize,
        denomText: '/10',
        denomFontSize,
        emptyText,
        emptyFontSize,
      },
      reviewer: {
        visible: hasReviewer,
        blockX: reviewerBlockX,
        blockY: reviewerBlockY,
        blockW: reviewerBlockW,
        avatarX: reviewerBlockX,
        avatarY: reviewerAvatarY,
        avatarSize,
        avatarBorder,
        textX: reviewerBlockX + reviewerTextX,
        nameFontSize: reviewerNameSize,
        nameText: hasReviewer ? reviewerNameRaw : '',
        nameLines: reviewerNameLines,
        nameLineHeight: reviewerNameLH,
        nameTop: reviewerTextTop,
        roleFontSize: reviewerRoleSize,
        roleText: hasReviewer ? reviewerRoleText : '',
        roleLineHeight: reviewerRoleLH,
        roleTop: reviewerTextTop + reviewerNameLines.length * reviewerNameLH,
      },
    },
  };
};

// -----------------------------------------------------------------------------
// (A2) FILM RATING CARD — PORTRAIT POSTER VARIANT (full 2:3 poster ticket)
// Built at a 600 x 1226 base and uniformly scaled: 1.2 (story) / 0.945 (feed).
// Falls back to the landscape ticket layout when there is no portrait poster.
// -----------------------------------------------------------------------------

export interface PortraitFilmTicketChipLayout {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
  border: number;
  fontSize: number;
  padX: number;
  bg: string;
  textColor: string;
}

export interface PortraitFilmTicketCreditColumnLayout {
  role: 'director' | 'writer';
  label: string;
  x: number;
  width: number;
  centerX: number;
  labelX: number;
  labelY: number;
  labelWidth: number;
  labelHeight: number;
  labelFontSize: number;
  labelLetterSpacing: number;
  nameTop: number;
  nameFontSize: number;
  nameLineHeight: number;
  nameLines: string[];
}

export interface PortraitDualScoreLayout {
  label: string;
  labelFontSize: number;
  labelCenterY: number;
  x: number;
  y: number;
  w: number;
  h: number;
  centerX: number;
  bg: string;
  valueText: string;
  valueFontSize: number;
  countText: string;
  countFontSize: number;
  countCenterY: number;
}

export interface PortraitFilmTicketLayout {
  dualScores?: PortraitDualScoreLayout[];
  format: ShareCardFormat;
  canvas: { width: number; height: number; background: string };
  scale: number;
  logo: { x: number; y: number; w: number; h: number };
  ticket: {
    x: number;
    y: number;
    w: number;
    h: number;
    radius: number;
    padding: number;
    scale: number;
    baseW: number;
    baseH: number;
  };
  poster: { x: number; y: number; w: number; h: number; radius: number; bg: string };
  title: {
    centerX: number;
    y: number;
    lines: string[];
    fontSize: number;
    lineHeight: number;
    height: number;
    maxWidth: number;
  };
  chips: { y: number; height: number; items: PortraitFilmTicketChipLayout[] };
  credits: {
    y: number;
    height: number;
    columns: PortraitFilmTicketCreditColumnLayout[];
  };
  perforation: {
    rowY: number;
    rowH: number;
    centerY: number;
    circleRadius: number;
    leftCircleX: number;
    rightCircleX: number;
    lineY: number;
    lineX1: number;
    lineX2: number;
    lineWidth: number;
    dashOn: number;
    dashOff: number;
  };
  bottomRow: { y: number; height: number; centerY: number };
  scoreBox: {
    x: number;
    y: number;
    w: number;
    h: number;
    radius: number;
    border: number;
    bg: string;
    centerX: number;
    centerY: number;
    hasScore: boolean;
    scoreText: string;
    scoreFontSize: number;
    scoreTextX: number;
    scoreGap: number;
    denomText: string;
    denomFontSize: number;
    emptyText: string;
    emptyFontSize: number;
  };
  reviewer: {
    visible: boolean;
    blockX: number;
    blockY: number;
    blockW: number;
    avatarX: number;
    avatarY: number;
    avatarSize: number;
    avatarBorder: number;
    textX: number;
    textTop: number;
    textMaxWidth: number;
    nameFontSize: number;
    nameText: string;
    nameLines: string[];
    nameLineHeight: number;
    roleFontSize: number;
    roleText: string;
    roleLines: string[];
    roleLineHeight: number;
    roleGap: number;
    roleTop: number;
    textHeight: number;
    blockHeight: number;
  };
}

export const buildPortraitFilmTicketLayout = (
  input: FilmTicketLayoutInput,
  format: ShareCardFormat,
  measure: ShareCardMeasure
): PortraitFilmTicketLayout => {
  const isFeed = format === 'feed';
  const scale = isFeed ? 0.945 : 1.2;
  const u = (value: number) => value * scale;
  const canvasW = 1080;
  const canvasH = isFeed ? 1440 : 1920;

  // 600 x 1226 ticket scaled uniformly, centered horizontally.
  const baseTicketW = 600;
  const baseTicketH = 1226;
  const ticketW = u(baseTicketW);
  const ticketH = u(baseTicketH);
  const ticketX = (canvasW - ticketW) / 2;
  const ticketY = isFeed ? 188 : 262;
  const Y = (baseY: number) => ticketY + u(baseY);

  const ticketCenterX = ticketX + ticketW / 2;
  const innerWidth = u(540);
  const contentTopY = Y(30);
  const perfRowTopY = Y(1036);
  const perfCenterY = Y(1060);
  const bottomRowHeight = u(104);
  // Vertically centered between the perforation line and the ticket bottom.
  const bottomRowCenterY = (perfCenterY + ticketY + ticketH) / 2;
  const bottomRowTopY = bottomRowCenterY - bottomRowHeight / 2;

  // Centered visible logo, 320px wide with proportional height, kept at
  // least 30px above the ticket (ticket position/size unchanged).
  const logoW = 320;
  const logoH = logoW * SHARE_LOGO_VISIBLE_ASPECT;
  const logoGap = 30;
  const logo = {
    x: (canvasW - logoW) / 2,
    y: ticketY - logoGap - logoH,
    w: logoW,
    h: logoH,
  };

  // Title: one line from 46px down to 34px, then wrap to at most 2 lines
  // (shrinking below 34px only when a long title cannot fit 2 lines at 34px).
  const normalizedTitle = String(input.title || '').replace(/\s+/g, ' ').trim();
  let titleBaseSize = 46;
  let titleLines: string[] = [];
  if (normalizedTitle) {
    let singleLineFound = false;
    for (let size = 46; size >= 34; size -= 2) {
      const font = archivoFont(900, u(size));
      if (measure(font, normalizedTitle) <= innerWidth) {
        titleLines = [normalizedTitle];
        titleBaseSize = size;
        singleLineFound = true;
        break;
      }
    }
    if (!singleLineFound) {
      for (let size = 34; size >= 8; size -= 2) {
        const font = archivoFont(900, u(size));
        const lines = wrapTextComplete(normalizedTitle, innerWidth, font, measure);
        if (lines.length <= 2 || size === 8) {
          titleLines = lines;
          titleBaseSize = size;
          break;
        }
      }
    }
  }
  const titleFontSize = u(titleBaseSize);
  const titleLineHeight = titleFontSize * 1.12;
  const titleHeight = titleLines.length * titleLineHeight;

  // Chips: year first, then genres, keeping only what fits on one row.
  const chipCandidates = [
    input.year !== undefined && input.year !== null ? String(input.year).trim() : '',
    ...(Array.isArray(input.genres) ? input.genres : []),
  ]
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const chipFontSize = u(20);
  const chipFont = archivoFont(800, chipFontSize);
  const chipPadX = u(14);
  const chipBorder = u(3);
  const chipHeight = u(32);
  const chipGap = u(8);
  const chipBgs = ['#ffd60a', '#ffffff', '#ff2e7e', '#00e5ff'];
  const chipDrafts: Array<{ text: string; w: number }> = [];
  let chipsTotalW = 0;
  for (const text of chipCandidates) {
    const w = measure(chipFont, text) + chipPadX * 2 + chipBorder * 2;
    const nextTotal = chipsTotalW + (chipDrafts.length > 0 ? chipGap : 0) + w;
    if (nextTotal > innerWidth) break;
    chipDrafts.push({ text, w });
    chipsTotalW = nextTotal;
  }
  const chipsHeight = chipDrafts.length > 0 ? chipHeight : 0;

  // Credits: director + writer as one centered group (64px gap, max 238px
  // per block). Each block uses its measured content width, not equal columns.
  const directorText = (Array.isArray(input.directorNames) ? input.directorNames : [])
    .map((name) => String(name || '').trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(', ');
  const writerText = (Array.isArray(input.writerNames) ? input.writerNames : [])
    .map((name) => String(name || '').trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(', ');
  const creditRoles: Array<{ role: 'director' | 'writer'; label: string; text: string }> = [];
  if (directorText) creditRoles.push({ role: 'director', label: 'SUTRADARA', text: directorText });
  if (writerText) creditRoles.push({ role: 'writer', label: 'PENULIS', text: writerText });
  const creditGap = u(64);
  const creditMaxBlockW = u(238);
  const creditLabelFontSize = u(15);
  const creditLabelLineHeight = creditLabelFontSize * 1.15;
  const creditLabelTracking = u(1.5);
  const creditLabelGap = u(3);
  const creditNameFontSize = u(21);
  const creditDrafts = creditRoles.map((entry) => {
    const labelFont = archivoFont(800, creditLabelFontSize);
    const labelWidth = measureTrackedText(measure, labelFont, entry.label, creditLabelTracking);
    let nameFontSize = creditNameFontSize;
    let nameLines = wrapTextComplete(
      entry.text,
      creditMaxBlockW,
      archivoFont(700, nameFontSize),
      measure
    );
    // Names normally wrap at 21px to at most 2 lines; only pathological names
    // that still need more than 2 lines shrink to stay within the 2-line cap.
    for (let size = 21; nameLines.length > 2 && size > 10; size -= 1) {
      nameFontSize = u(size);
      nameLines = wrapTextComplete(
        entry.text,
        creditMaxBlockW,
        archivoFont(700, nameFontSize),
        measure
      );
    }
    const nameWidth = Math.max(
      0,
      ...nameLines.map((line) =>
        measure(archivoFont(700, nameFontSize), line)
      )
    );
    const blockW = Math.max(labelWidth, nameWidth);
    const nameLineHeight = nameFontSize * 1.15;
    const height =
      creditLabelLineHeight + creditLabelGap + nameLines.length * nameLineHeight;
    return {
      ...entry,
      labelWidth,
      nameFontSize,
      nameLineHeight,
      nameLines,
      blockW,
      height,
    };
  });
  const creditsGap = creditDrafts.length > 1 ? creditGap : 0;
  const creditsGroupW =
    creditDrafts.reduce((sum, block) => sum + block.blockW, 0) + creditsGap;
  let creditCursorX = ticketCenterX - creditsGroupW / 2;
  const creditBlocks = creditDrafts.map((block) => {
    const columnX = creditCursorX;
    const centerX = columnX + block.blockW / 2;
    creditCursorX += block.blockW + creditGap;
    return { ...block, columnX, centerX };
  });
  const creditsHeight =
    creditBlocks.length > 0
      ? Math.max(...creditBlocks.map((column) => column.height))
      : 0;

  // Flexible 2:3 poster: 540 x 810 target, reduced (width too) when wrapped
  // title / wrapped credits need more room above the pinned perforation row.
  let fixedBelowPoster = 0;
  if (titleLines.length > 0) fixedBelowPoster += u(14) + titleHeight;
  if (chipsHeight > 0) fixedBelowPoster += u(8) + chipsHeight;
  if (creditsHeight > 0) fixedBelowPoster += u(16) + creditsHeight;
  const availablePosterH = Math.max(0, perfRowTopY - contentTopY - fixedBelowPoster);
  const posterH = Math.min(u(810), availablePosterH);
  const posterW = posterH * (540 / 810);
  const posterX = ticketCenterX - posterW / 2;
  const posterY = contentTopY;

  let cursorY = posterY + posterH;
  let titleY = cursorY;
  if (titleLines.length > 0) {
    cursorY += u(14);
    titleY = cursorY;
    cursorY += titleHeight;
  }
  let chipsY = cursorY;
  if (chipDrafts.length > 0) {
    cursorY += u(8);
    chipsY = cursorY;
    cursorY += chipsHeight;
  }
  let creditsY = cursorY;
  if (creditBlocks.length > 0) {
    cursorY += u(16);
    creditsY = cursorY;
    cursorY += creditsHeight;
  }

  const chipItems: PortraitFilmTicketChipLayout[] = [];
  let chipCursorX = ticketCenterX - chipsTotalW / 2;
  chipDrafts.forEach((draft, index) => {
    chipItems.push({
      text: draft.text,
      x: chipCursorX,
      y: chipsY,
      w: draft.w,
      h: chipHeight,
      radius: chipHeight / 2,
      border: chipBorder,
      fontSize: chipFontSize,
      padX: chipPadX,
      bg: chipBgs[index % chipBgs.length],
      textColor: '#0a0a0a',
    });
    chipCursorX += draft.w + chipGap;
  });

  const creditColumns: PortraitFilmTicketCreditColumnLayout[] = creditBlocks.map(
    (column) => ({
      role: column.role,
      label: column.label,
      x: column.columnX,
      width: column.blockW,
      centerX: column.centerX,
      labelX: column.centerX - column.labelWidth / 2,
      labelY: creditsY,
      labelWidth: column.labelWidth,
      labelHeight: creditLabelLineHeight,
      labelFontSize: creditLabelFontSize,
      labelLetterSpacing: creditLabelTracking,
      nameTop: creditsY + creditLabelLineHeight + creditLabelGap,
      nameFontSize: column.nameFontSize,
      nameLineHeight: column.nameLineHeight,
      nameLines: column.nameLines,
    })
  );

  // Perforation: two 48px pink circles centered on the ticket's left/right
  // edges (no stroke) and a 4px dashed line that stops short of both circles.
  const circleRadius = u(24);
  const perforationGap = u(10);
  const lineWidth = u(4);
  const dashOn = u(12);
  const dashOff = u(8);
  const lineX1 = ticketX + circleRadius + perforationGap;
  const lineX2 = ticketX + ticketW - circleRadius - perforationGap;

  // Bottom row: score box left + reviewer right (or centered score box).
  const hasScore = Boolean(input.hasScore) && Number.isFinite(input.displayScore);
  const scoreText = hasScore
    ? Math.min(10, Math.max(0, input.displayScore)).toFixed(1)
    : '';
  const scoreFontSize = u(56);
  const denomFontSize = u(24);
  const emptyFontSize = u(22);
  const scorePadX = u(22);
  const emptyPadX = u(20);
  const scoreBorder = u(5);
  const scoreRadius = u(22);
  const scoreGap = u(4);
  const scoreTextW = hasScore
    ? measure(archivoFont(900, scoreFontSize), scoreText)
    : 0;
  const denomW = hasScore
    ? measure(archivoFont(800, denomFontSize), '/10')
    : 0;
  const emptyText = 'Belum ada skor';
  const emptyTextW = hasScore
    ? 0
    : measure(archivoFont(800, emptyFontSize), emptyText);
  const scoreBoxW = hasScore
    ? scoreTextW + scoreGap + denomW + scorePadX * 2 + scoreBorder * 2
    : emptyTextW + emptyPadX * 2 + scoreBorder * 2;
  const scoreBoxH = u(96);

  const hasReviewer = Boolean(input.hasReviewer);
  const scoreReviewerGap = u(32);
  const avatarSize = u(80);
  const avatarBorder = u(4);
  const avatarTextGap = u(14);
  const maxBottomGroupW = u(540);
  const reviewerNameRaw =
    String(input.reviewerName || '').replace(/\s+/g, ' ').trim() || 'Pengulas Sotoy';
  const reviewerRoleRaw = stripRoleDescription(input.reviewerRole);
  const reviewerTextMaxW = Math.max(
    1,
    maxBottomGroupW - scoreBoxW - scoreReviewerGap - avatarSize - avatarTextGap
  );

  let reviewerBlockX = 0;
  let reviewerBlockW = 0;
  let reviewerTextX = 0;
  let reviewerNameBase = 24;
  let reviewerNameLines: string[] = [];
  let reviewerRoleBase = 20;
  let reviewerRoleLines: string[] = [];

  if (hasReviewer) {
    // Shrink a long name on one line first (24 -> 16), then wrap at the floor.
    let chosen = false;
    for (let size = 24; size >= 16; size -= 2) {
      if (
        measure(archivoFont(800, u(size)), reviewerNameRaw) <= reviewerTextMaxW
      ) {
        reviewerNameBase = size;
        reviewerNameLines = [reviewerNameRaw];
        chosen = true;
        break;
      }
    }
    if (!chosen) {
      for (let size = 16; size >= 10; size -= 2) {
        const lines = wrapTextComplete(
          reviewerNameRaw,
          reviewerTextMaxW,
          archivoFont(800, u(size)),
          measure
        );
        if (lines.length <= 2) {
          reviewerNameBase = size;
          reviewerNameLines = lines;
          chosen = true;
          break;
        }
      }
    }
    if (!chosen) {
      reviewerNameBase = 10;
      reviewerNameLines = wrapTextComplete(
        reviewerNameRaw,
        reviewerTextMaxW,
        archivoFont(800, u(10)),
        measure
      );
    }

    if (reviewerRoleRaw) {
      // Role starts at 20px and only follows the name down when the name had
      // to shrink below its 24px base (so the role never outgrows the name).
      const preferredRoleBase = Math.max(12, 20 - (24 - reviewerNameBase));
      let roleChosen = false;
      for (let size = preferredRoleBase; size >= 12; size -= 2) {
        if (
          measure(archivoFont(800, u(size)), reviewerRoleRaw) <= reviewerTextMaxW
        ) {
          reviewerRoleBase = size;
          reviewerRoleLines = [reviewerRoleRaw];
          roleChosen = true;
          break;
        }
      }
      if (!roleChosen) {
        reviewerRoleBase = 12;
        reviewerRoleLines = wrapTextComplete(
          reviewerRoleRaw,
          reviewerTextMaxW,
          archivoFont(800, u(12)),
          measure
        );
      }
    } else {
      reviewerRoleBase = 20;
      reviewerRoleLines = [];
    }
  }

  const reviewerNameFontSize = u(reviewerNameBase);
  const reviewerNameLineHeight = reviewerNameFontSize * 1.12;
  const reviewerRoleFontSize = u(reviewerRoleBase);
  const reviewerRoleLineHeight = reviewerRoleFontSize * 1.15;
  const reviewerNameWidth = Math.max(
    0,
    ...reviewerNameLines.map((line) =>
      measure(archivoFont(800, reviewerNameFontSize), line)
    )
  );
  const reviewerRoleWidth = Math.max(
    0,
    ...reviewerRoleLines.map((line) =>
      measure(archivoFont(800, reviewerRoleFontSize), line)
    )
  );
  const reviewerTextW = hasReviewer
    ? Math.max(reviewerNameWidth, reviewerRoleWidth)
    : 0;
  reviewerBlockW = hasReviewer
    ? avatarSize + avatarTextGap + reviewerTextW
    : 0;
  // Score box + reviewer block as ONE centered group.
  const bottomGroupW = hasReviewer
    ? scoreBoxW + scoreReviewerGap + reviewerBlockW
    : scoreBoxW;
  const bottomGroupX = ticketCenterX - bottomGroupW / 2;
  const scoreBoxX = bottomGroupX;
  if (hasReviewer) {
    reviewerBlockX = scoreBoxX + scoreBoxW + scoreReviewerGap;
    reviewerTextX = reviewerBlockX + avatarSize + avatarTextGap;
  }

  const reviewerRoleGap = reviewerRoleLines.length > 0 ? u(3) : 0;
  const reviewerNameBlockH = reviewerNameLines.length * reviewerNameLineHeight;
  const reviewerRoleBlockH = reviewerRoleLines.length * reviewerRoleLineHeight;
  const reviewerTextH = hasReviewer
    ? reviewerNameBlockH + reviewerRoleGap + reviewerRoleBlockH
    : 0;
  const reviewerBlockH = hasReviewer
    ? Math.max(avatarSize, reviewerTextH)
    : 0;
  const bottomGroupH = hasReviewer
    ? Math.max(scoreBoxH, reviewerBlockH)
    : scoreBoxH;
  const bottomGroupTop = bottomRowCenterY - bottomGroupH / 2;
  const scoreBoxY = bottomGroupTop + (bottomGroupH - scoreBoxH) / 2;
  const scoreBoxCenterX = scoreBoxX + scoreBoxW / 2;
  const reviewerBlockY = hasReviewer
    ? bottomGroupTop + (bottomGroupH - reviewerBlockH) / 2
    : 0;
  const reviewerAvatarY = hasReviewer
    ? bottomGroupTop + (bottomGroupH - avatarSize) / 2
    : 0;
  const reviewerTextTop = hasReviewer
    ? bottomGroupTop + (bottomGroupH - reviewerTextH) / 2
    : 0;
  const reviewerRoleTop =
    reviewerTextTop + reviewerNameBlockH + reviewerRoleGap;

  // Film-level card: label + box + count, two columns, centered as one block.
  let dualScores: PortraitDualScoreLayout[] | undefined;
  if (!hasReviewer && input.criticScore !== undefined) {
    const boxW = u(200);
    const boxH = u(80);
    const boxGap = u(32);
    const labelH = u(20);
    const countH = u(26);
    const rowGap = u(5);
    const top = bottomRowCenterY - (labelH + boxH + countH + rowGap * 2) / 2;
    const startX = ticketCenterX - (boxW * 2 + boxGap) / 2;
    dualScores = [
      { label: 'KRITIKUS SOTOY', score: input.criticScore, count: input.criticShownCount, bg: '#ffd60a' },
      { label: 'WARGA SOTOY', score: input.communityScore, count: input.communityShownCount, bg: '#00e5ff' },
    ].map(({ label, score, count = 0, bg }, index) => {
      const x = startX + index * (boxW + boxGap);
      const y = top + labelH + rowGap;
      return {
        label,
        labelFontSize: u(17),
        labelCenterY: top + labelH / 2,
        x,
        y,
        w: boxW,
        h: boxH,
        centerX: x + boxW / 2,
        bg,
        valueText: score != null ? `${score.toFixed(1)} /10` : '–',
        valueFontSize: u(44),
        countText: `${count} ${count > 1 ? 'reviews' : 'review'}`,
        countFontSize: u(21),
        countCenterY: y + boxH + rowGap + countH / 2,
      };
    });
  }

  return {
    dualScores,
    format,
    canvas: { width: canvasW, height: canvasH, background: '#ff2e7e' },
    scale,
    logo,
    ticket: {
      x: ticketX,
      y: ticketY,
      w: ticketW,
      h: ticketH,
      radius: u(32),
      padding: u(30),
      scale,
      baseW: baseTicketW,
      baseH: baseTicketH,
    },
    poster: {
      x: posterX,
      y: posterY,
      w: posterW,
      h: posterH,
      radius: u(18),
      bg: '#0a0a0a',
    },
    title: {
      centerX: ticketCenterX,
      y: titleY,
      lines: titleLines,
      fontSize: titleFontSize,
      lineHeight: titleLineHeight,
      height: titleHeight,
      maxWidth: innerWidth,
    },
    chips: { y: chipsY, height: chipsHeight, items: chipItems },
    credits: { y: creditsY, height: creditsHeight, columns: creditColumns },
    perforation: {
      rowY: perfRowTopY,
      rowH: u(48),
      centerY: perfCenterY,
      circleRadius,
      leftCircleX: ticketX,
      rightCircleX: ticketX + ticketW,
      lineY: perfCenterY,
      lineX1,
      lineX2,
      lineWidth,
      dashOn,
      dashOff,
    },
    bottomRow: {
      y: bottomRowTopY,
      height: bottomRowHeight,
      centerY: bottomRowCenterY,
    },
    scoreBox: {
      x: scoreBoxX,
      y: scoreBoxY,
      w: scoreBoxW,
      h: scoreBoxH,
      radius: scoreRadius,
      border: scoreBorder,
      bg: '#ffd60a',
      centerX: scoreBoxCenterX,
      centerY: bottomRowCenterY,
      hasScore,
      scoreText,
      scoreFontSize,
      scoreTextX: scoreBoxX + scoreBorder + scorePadX,
      scoreGap,
      denomText: '/10',
      denomFontSize,
      emptyText,
      emptyFontSize,
    },
    reviewer: {
      visible: hasReviewer,
      blockX: reviewerBlockX,
      blockY: reviewerBlockY,
      blockW: reviewerBlockW,
      avatarX: reviewerBlockX,
      avatarY: reviewerAvatarY,
      avatarSize,
      avatarBorder,
      textX: reviewerTextX,
      textTop: reviewerTextTop,
      textMaxWidth: reviewerTextMaxW,
      nameFontSize: reviewerNameFontSize,
      nameText: hasReviewer ? reviewerNameRaw : '',
      nameLines: hasReviewer ? reviewerNameLines : [],
      nameLineHeight: reviewerNameLineHeight,
      roleFontSize: reviewerRoleFontSize,
      roleText: hasReviewer ? reviewerRoleRaw : '',
      roleLines: hasReviewer ? reviewerRoleLines : [],
      roleLineHeight: reviewerRoleLineHeight,
      roleGap: reviewerRoleGap,
      roleTop: reviewerRoleTop,
      textHeight: reviewerTextH,
      blockHeight: reviewerBlockH,
    },
  };
};

// -----------------------------------------------------------------------------
// (B) ARTICLE CARD — LIGHT EDITORIAL
// -----------------------------------------------------------------------------

export interface ArticleCardLayoutInput {
  title?: string;
  excerpt?: string;
  category?: string;
  authorName?: string;
  readTimeText?: string;
}

export interface ArticleCardLayout {
  format: ShareCardFormat;
  safe: ShareCardSafeArea;
  logo: { x: number; y: number; w: number; h: number };
  cover: { x: number; y: number; w: number; h: number; radius: number };
  category: {
    visible: boolean;
    y: number;
    height: number;
    ruleX: number;
    ruleY: number;
    ruleW: number;
    ruleH: number;
    textX: number;
    text: string;
    fontSize: number;
    letterSpacing: number;
  };
  title: {
    x: number;
    y: number;
    lines: string[];
    fontSize: number;
    lineHeight: number;
    letterSpacing: number;
    height: number;
  };
  excerpt: {
    visible: boolean;
    x: number;
    y: number;
    lines: string[];
    fontSize: number;
    lineHeight: number;
    height: number;
  };
  divider: { x: number; y: number; w: number; h: number };
  author: {
    y: number;
    height: number;
    avatarX: number;
    avatarY: number;
    avatarSize: number;
    avatarBorder: number;
    textX: number;
    authorText: string;
    metaText: string;
    fontSize: number;
    lineHeight: number;
  };
  /** Debug/display values for the fitting pass. */
  titleBaseSize: number;
  titleMinSize: number;
  excerptBaseSize: number;
  excerptMinSize: number;
  coverMinUsed: number;
}

export const buildArticleCardLayout = (
  input: ArticleCardLayoutInput,
  format: ShareCardFormat,
  measure: ShareCardMeasure
): ArticleCardLayout => {
  const safe = getShareSafeArea(format);
  const isFeed = format === 'feed';
  const gap = isFeed ? 20 : 24;
  const contentX = safe.left;
  const contentTop = safe.top;
  const contentW = safe.contentWidth;
  const contentH = safe.contentHeight;

  const logoW = isFeed ? 250 : 280;
  const logoH = logoW * SHARE_LOGO_ASPECT;
  const logo = { x: contentX, y: contentTop, w: logoW, h: logoH };

  // Category line.
  const rawCategory = String(input.category || '').replace(/\s+/g, ' ').trim().toUpperCase();
  const categoryRuleW = 48;
  const categoryRuleH = 4;
  const categoryRuleGap = 16;
  const categoryLetterSpacing = 4;
  const categoryMaxW = contentW - categoryRuleW - categoryRuleGap;
  let categoryFontSize = 24;
  let categoryDisplay = rawCategory;
  if (rawCategory) {
    while (
      categoryFontSize > 14 &&
      measureTrackedText(
        measure,
        archivoFont(700, categoryFontSize),
        rawCategory,
        categoryLetterSpacing
      ) > categoryMaxW
    ) {
      categoryFontSize -= 1;
    }
    categoryDisplay = truncateTextWithEllipsis(
      rawCategory,
      categoryMaxW,
      archivoFont(700, categoryFontSize),
      measure,
      categoryLetterSpacing
    );
  }
  const categoryVisible = Boolean(categoryDisplay);
  const categoryH = categoryVisible
    ? Math.max(categoryRuleH, categoryFontSize * 1.2)
    : 0;

  // Title + excerpt fitting.
  const titleBase = isFeed ? 60 : 72;
  const titleMin = isFeed ? 42 : 48;
  const excerptBase = isFeed ? 28 : 32;
  const excerptMin = isFeed ? 24 : 26;
  const coverMinBase = isFeed ? 300 : 420;
  const coverMinHard = isFeed ? 200 : 240;
  const titleLetterSpacing = -1;
  const titleNormalized =
    typeof input.title === 'string' ? input.title.replace(/\s+/g, ' ').trim() : '';
  const excerptFull =
    typeof input.excerpt === 'string' ? input.excerpt.replace(/\s+/g, ' ').trim() : '';

  const wrapTitle = (size: number) =>
    wrapTextComplete(
      titleNormalized,
      contentW,
      archivoFont(800, size),
      measure,
      titleLetterSpacing
    );
  const wrapExcerpt = (text: string, size: number) =>
    wrapTextComplete(text, contentW, archivoFont(500, size), measure);
  const titleHeightAt = (size: number) => {
    const lines = wrapTitle(size);
    return { lines, lineHeight: size * 1.08, height: lines.length * size * 1.08 };
  };
  const excerptHeightAt = (text: string, size: number) => {
    if (!text) return { lines: [] as string[], lineHeight: size * 1.4, height: 0 };
    const lines = wrapExcerpt(text, size);
    return { lines, lineHeight: size * 1.4, height: lines.length * size * 1.4 };
  };

  const dividerH = 1;
  const authorH = 56;
  const nonTextFixed =
    logoH + (categoryVisible ? categoryH : 0) + dividerH + authorH;
  const gapsFor = (hasExcerpt: boolean) =>
    gap * ((4 + (categoryVisible ? 1 : 0)) + (hasExcerpt ? 1 : 0));
  const availableForText = (coverMin: number, hasExcerpt: boolean) =>
    contentH - coverMin - nonTextFixed - gapsFor(hasExcerpt);
  const fits = (
    titleH: number,
    excerptH: number,
    hasExcerpt: boolean,
    coverMin: number
  ) => titleH + excerptH <= availableForText(coverMin, hasExcerpt) + 0.01;

  let titleSize = titleBase;
  let excerptSize = excerptBase;
  let coverMinUsed = coverMinBase;
  let excerptText = excerptFull;

  const currentFits = () =>
    fits(
      titleHeightAt(titleSize).height,
      excerptHeightAt(excerptText, excerptSize).height,
      Boolean(excerptText),
      coverMinUsed
    );

  while (!currentFits() && titleSize > titleMin) titleSize -= 2;
  while (!currentFits() && excerptSize > excerptMin) excerptSize -= 2;
  if (!currentFits()) {
    coverMinUsed = coverMinHard;
  }
  if (!currentFits()) {
    // Safeguard: if the title alone cannot fit next to the hard cover minimum,
    // keep the title fully visible by shrinking it further.
    while (
      titleHeightAt(titleSize).height >
        availableForText(coverMinUsed, false) &&
      titleSize > 20
    ) {
      titleSize -= 2;
    }
    excerptText = fitExcerptBySentences(excerptFull, (candidate) =>
      fits(
        titleHeightAt(titleSize).height,
        excerptHeightAt(candidate, excerptSize).height,
        Boolean(candidate),
        coverMinUsed
      )
    );
  }

  const titleBlock = titleHeightAt(titleSize);
  const excerptBlock = excerptHeightAt(excerptText, excerptSize);
  const hasExcerpt = Boolean(excerptText);
  const coverH = Math.max(
    0,
    contentH -
      nonTextFixed -
      titleBlock.height -
      excerptBlock.height -
      gapsFor(hasExcerpt)
  );

  // Author row text (name only + reading time).
  const authorName = String(input.authorName || '').trim();
  const readTimeText = String(input.readTimeText || '').trim();
  let authorPart = authorName ? `Oleh ${authorName}` : '';
  let metaPart = readTimeText
    ? `${authorPart ? ' · ' : ''}${readTimeText}`
    : '';
  const avatarSize = 56;
  const avatarBorder = 2;
  const authorTextX = contentX + avatarSize + 16;
  const authorTextMaxW = contentW - avatarSize - 16;
  let authorFontSize = 28;
  const authorWidth = (nameText: string, metaTextValue: string, size: number) =>
    (nameText ? measure(archivoFont(700, size), nameText) : 0) +
    (metaTextValue ? measure(archivoFont(500, size), metaTextValue) : 0);
  while (
    authorFontSize > 18 &&
    authorWidth(authorPart, metaPart, authorFontSize) > authorTextMaxW
  ) {
    authorFontSize -= 2;
  }
  if (authorWidth(authorPart, metaPart, authorFontSize) > authorTextMaxW) {
    if (authorPart && metaPart) {
      const metaW = measure(archivoFont(500, authorFontSize), metaPart);
      const maxAuthorW = Math.max(0, authorTextMaxW - metaW);
      authorPart = truncateTextWithEllipsis(
        authorPart,
        maxAuthorW,
        archivoFont(700, authorFontSize),
        measure
      );
    } else if (authorPart) {
      authorPart = truncateTextWithEllipsis(
        authorPart,
        authorTextMaxW,
        archivoFont(700, authorFontSize),
        measure
      );
    } else if (metaPart) {
      metaPart = truncateTextWithEllipsis(
        metaPart,
        authorTextMaxW,
        archivoFont(500, authorFontSize),
        measure
      );
    }
  }
  const authorLineH = authorFontSize * 1.2;

  // Positions.
  let cursorY = contentTop + logoH + gap;
  const cover = { x: contentX, y: cursorY, w: contentW, h: coverH, radius: 20 };
  cursorY += coverH + gap;

  const categoryLayout = {
    visible: categoryVisible,
    y: cursorY,
    height: categoryH,
    ruleX: contentX,
    ruleY: cursorY + (categoryH - categoryRuleH) / 2,
    ruleW: categoryRuleW,
    ruleH: categoryRuleH,
    textX: contentX + categoryRuleW + categoryRuleGap,
    text: categoryDisplay,
    fontSize: categoryFontSize,
    letterSpacing: categoryLetterSpacing,
  };
  if (categoryVisible) cursorY += categoryH + gap;

  const titleLayout = {
    x: contentX,
    y: cursorY,
    lines: titleBlock.lines,
    fontSize: titleSize,
    lineHeight: titleBlock.lineHeight,
    letterSpacing: titleLetterSpacing,
    height: titleBlock.height,
  };
  cursorY += titleBlock.height + gap;

  const excerptLayout = {
    visible: hasExcerpt,
    x: contentX,
    y: cursorY,
    lines: excerptBlock.lines,
    fontSize: excerptSize,
    lineHeight: excerptBlock.lineHeight,
    height: excerptBlock.height,
  };
  if (hasExcerpt) cursorY += excerptBlock.height + gap;

  const divider = { x: contentX, y: cursorY, w: contentW, h: dividerH };
  cursorY += dividerH + gap;

  const author = {
    y: cursorY,
    height: authorH,
    avatarX: contentX,
    avatarY: cursorY,
    avatarSize,
    avatarBorder,
    textX: authorTextX,
    authorText: authorPart,
    metaText: metaPart,
    fontSize: authorFontSize,
    lineHeight: authorLineH,
  };

  return {
    format,
    safe,
    logo,
    cover,
    category: categoryLayout,
    title: titleLayout,
    excerpt: excerptLayout,
    divider,
    author,
    titleBaseSize: titleBase,
    titleMinSize: titleMin,
    excerptBaseSize: excerptBase,
    excerptMinSize: excerptMin,
    coverMinUsed,
  };
};
