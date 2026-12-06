/**
 * Number of newest published articles kept in the client-wide shared list.
 *
 * The edge #seo-lists payload stays at SEO_LIST_ARTICLE_LIMIT (50); this
 * window is what the SDK refresh and the light REST fallback load afterwards
 * so search, related articles, profiles and homepage archives can see older
 * articles without a per-feature query.
 */
export const CLIENT_ARTICLE_WINDOW = 200;
