/**
 * Routes whose UI reads article `content`/`contentJson` need the full SDK
 * documents. Public list pages, /search and article detail use the light REST
 * list; ArticleDetailPage fetches its own full document when a body is missing.
 */
export const ARTICLE_BODY_ROUTE_PREFIXES = [
  '/admin',
  '/cms',
  '/workspace',
  '/writer',
  '/penulis',
  '/tulis-artikel',
  '/write-article',
] as const;

export function routeNeedsFullArticleBodies(pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return ARTICLE_BODY_ROUTE_PREFIXES.some(
    prefix => path === prefix || path.startsWith(`${prefix}/`)
  );
}
