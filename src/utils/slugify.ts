/**
 * Utility to generate URL-safe slugs from strings
 */
export function slugify(text: string): string {
  if (!text) return '';
  return text
    .toString()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // strip diacritics (e.g. ō -> o)
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '') // remove non-word characters except spaces and hyphens
    .replace(/[\s_-]+/g, '-') // replace spaces, underscores, and consecutive hyphens with single hyphen
    .replace(/^-+|-+$/g, ''); // remove leading and trailing hyphens
}

/**
 * Lenient sanitizer for the slug field while the user is still typing.
 *
 * It makes the value URL-safe (lowercase, diacritics stripped, invalid runs
 * collapsed to one hyphen) but deliberately keeps leading and trailing
 * hyphens so typing `review-film` does not delete the `-` on every keystroke.
 * The stricter `normalizeSlugInput` runs on blur and immediately before a
 * slug is used for conflict checks or persisted.
 */
export function sanitizeSlugTyping(text: string): string {
  if (!text) return '';
  return text
    .toString()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-');
}

/**
 * Normalizes a slug the user typed or pasted into a slug field.
 *
 * Unlike `slugify`, this keeps hyphen-separated words intact while still
 * making the value URL-safe: lowercase, invalid runs become one hyphen,
 * repeated hyphens collapse, and leading/trailing hyphens are trimmed. Using
 * it on save prevents newly stored slugs like `-review-film-...`, which are
 * unreachable at the canonical URL because browsers/crawlers normalize the
 * empty first segment away.
 */
export function normalizeSlugInput(text: string): string {
  if (!text) return '';
  return text
    .toString()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}
