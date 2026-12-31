import { next } from '@vercel/edge';
import { isBotUserAgent, isSearchCrawlerUserAgent } from './src/lib/edge/botDetection.js';
import {
  fetchEntityDataResult,
  fetchFullEntityDoc,
  getEntityDocumentId,
  isArticlePublished,
  fetchWithTimeout,
  fetchCollectionPreview,
  buildCollectionTitle,
  buildCollectionDescription,
  fetchListCollectionDocuments,
  fetchCategoryArticleData,
  fetchAuthorProfileForSeo,
  fetchAuthorPublishedArticles,
} from './src/lib/edge/firestoreRest.js';
import { injectMetaTags, injectRootContent, injectPrefetchData, injectSeoLists, buildArticleBodyHtml, buildAuthorBodyHtml, buildFilmBodyHtml, buildAboutPageBodyHtml, buildEditorialGuidelinesBodyHtml, buildBusinessInquiriesBodyHtml, buildCriticCriteriaBodyHtml, buildCriticSubmissionBodyHtml, FALLBACK_HTML_TEMPLATE } from './src/lib/edge/metaInjection.js';
import {
  CATEGORY_HUB_LABELS,
  CATEGORY_SLUGS,
  getCategoryContent,
  normalizeCategorySlug,
  type CategoryContent,
} from './src/content/categoryPages.js';
import {
  normalizeCategoryCounts,
  resolveCategoryIndexing,
} from './src/utils/categoryIndexing.js';
import { buildCategoryBodyHtml } from './src/lib/edge/categoryBody.js';
import { buildHomeBodyHtml } from './src/lib/edge/homeBody.js';
import { buildPrivacyPolicyBodyHtml, buildTermsBodyHtml } from './src/lib/edge/staticPageBody.js';
import { withSiteChrome } from './src/lib/edge/siteChrome.js';
import {
  buildCommunityBodyHtml,
  buildRecommendationsBodyHtml,
} from './src/lib/edge/featureBody.js';
import { selectRelatedArticlePreviews } from './src/lib/edge/relatedArticles.js';
import {
  SEO_LIST_FILM_TRIM,
  selectSeoListFilms,
} from './src/lib/edge/seoListFilms.js';
import {
  buildPeopleListBodyHtml,
  buildPersonBodyHtml,
  buildPersonMeta,
  fetchPersonForSeo,
  fetchPopularPeopleForSeo,
} from './src/lib/edge/personMeta.js';
import {
  buildFranchiseBodyHtml,
  buildFranchiseMeta,
  fetchFranchiseForSeo,
  parseFranchiseRouteId,
} from './src/lib/edge/franchiseMeta.js';
import { buildRouteMetadata, buildUserMetadata, resolveAbsoluteUrl, resolveArticleSchemaImage, resolveArticleSchemaType, resolveOgImageDimensions, STATIC_ROUTE_METADATA_CONFIG } from './src/utils/seoMetadata.js';
import { hasFilmEditorialValue } from './src/utils/filmIndexing.js';
import type { User } from './src/types/index.js';
import { resolveAggregateRating } from './src/utils/aggregateRating.js';
import { getArticleReviewKind, isValidReviewRating } from './src/utils/articleReview.js';
import { buildReviewFilmInfoBox } from './src/utils/filmInfoBox.js';
import {
  buildReviewJsonLd,
  formatReviewScoreLabel,
  type ReviewJsonLdOutput,
} from './src/utils/reviewJsonLd.js';
import { pickArticleIsoDate } from './src/lib/edge/isoDate.js';
import {
  generateAboutPageSchema,
  generateOrganizationSchema,
  generateWebSiteSchema,
  stripHtmlTags,
  PUBLISHER_LOGO_HEIGHT,
  PUBLISHER_LOGO_URL,
  PUBLISHER_LOGO_WIDTH,
  PUBLISHER_NAME,
} from './src/utils/schemaHelpers.js';

// Re-export for unit tests and external consumers
export { isBotUserAgent, isSearchCrawlerUserAgent };

export const config = {
  runtime: 'nodejs',
  // NOTE: Vercel Routing Middleware's `config.matcher` only accepts strings
  // (path patterns); it does not support `has` header conditions. The
  // non-bot `safeNext()` below therefore runs before any expensive work.
  matcher: [
    '/',
    '/film-database',
    '/rekomendasi-film',
    '/film-recommendations',
    '/komunitas',
    '/community-feed',
    '/tulis-artikel',
    '/write-article',
    '/gabung-kritikus',
    '/gabung-penulis',
    '/tiket-bantuan',
    '/critic-submission',
    '/kriteria-kritikus',
    '/critic-criteria',
    '/search',
    '/tentang-kami',
    '/about-us',
    '/pedoman-redaksi',
    '/kebijakan-privasi',
    '/privacy-policy',
    '/syarat-ketentuan',
    '/terms-conditions',
    '/kontak-bisnis',
    '/business-inquiries',
    '/panduan-leaderboard',
    '/panduan',
    '/guide',
    '/faq',
    '/settings',
    '/onboarding',
    '/profil',
    '/profile',
    '/user/:path*',
    '/film/:path*',
    '/artikel/:path*',
    '/article/:path*',
    '/koleksi/:path*',
    '/kategori/:path*',
    '/category/:path*',
    '/person/:path*',
    '/franchise/:path*',
    '/people',
  ],
};

const AUTHOR_PROFILE_BASE_URL = 'https://www.sotoyfilm.my.id';

const LEGACY_CATEGORY_PATH = /^\/(?:kategori|category)\/(?:anime|animasi)(?=\/|$)/i;

/** English article alias. The article route only has one canonical prefix. */
const ARTICLE_ALIAS_PATH = /^\/article(?=\/|$)/i;

/** English category alias. Every path consolidates on /kategori in one hop. */
const CATEGORY_ALIAS_PATH = /^\/category(?=\/|$)/i;

/** English business contact alias. */
const BUSINESS_INQUIRIES_ALIAS_PATH = /^\/business-inquiries\/?$/i;

/** Any path under the category prefix, including unknown taxonomy values. */
const CATEGORY_PREFIX_PATH = /^\/(?:kategori|category)(?:\/|$)/i;

/** Routes that receive the bot-only #seo-lists payload. */
const LIST_ROUTE_PATHS = new Set([
  '/',
  '/film-database',
  '/rekomendasi-film',
  '/film-recommendations',
  '/komunitas',
  '/community-feed',
]);

/** Static route whose crawler body is built from TMDB, not Firestore. */
const PEOPLE_ROUTE_PATH = '/people';

/**
 * Reads the leading numeric TMDB id from `/person/:idSlug`.
 * Re-implemented locally because `src/utils/personHelpers.ts` cannot be
 * imported into the middleware graph: its internal imports lack the ".js"
 * extension. Accepts `287`, `287-brad-pitt`; rejects anything without
 * leading digits.
 */
function parsePersonRouteId(param: string): number | null {
  if (typeof param !== 'string') return null;

  let value = param.trim();
  try {
    value = decodeURIComponent(value);
  } catch {
    // keep the raw value when it contains malformed escapes
  }

  const match = /^(\d+)/.exec(value);
  if (!match) return null;

  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Every exact static route known to the central metadata config. */
const STATIC_ROUTE_PATHS = new Set(Object.keys(STATIC_ROUTE_METADATA_CONFIG));

interface CategoryRouteInfo {
  hub: string;
  subCategory: string | null;
  isHub: boolean;
  known: boolean;
  content: CategoryContent | null;
}

interface StaticRouteInfo {
  isStatic: boolean;
  isList: boolean;
  cleanPath: string;
  category?: CategoryRouteInfo;
}

/**
 * Resolves static/list/category routes. Every path under /kategori or /category
 * is claimed so an unknown hub/sub-category can return a real 404 instead of
 * silently rendering the Movies page.
 */
function resolveStaticRoute(pathname: string): StaticRouteInfo {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';

  if (CATEGORY_PREFIX_PATH.test(cleanPath)) {
    const rest = cleanPath.replace(/^\/(?:kategori|category)\/?/i, '');
    const segments = rest ? rest.split('/').filter(Boolean) : [];
    // Bare /kategori is the SPA's redirect route, not a category page. Let it
    // pass through exactly as before instead of returning a false 404.
    if (segments.length === 0) {
      return { isStatic: false, isList: false, cleanPath };
    }
    const rawHub = segments[0] || '';
    const rawSub = segments[1] || null;
    const hub = normalizeCategorySlug(rawHub) || rawHub.toLowerCase();
    const content =
      rawHub && segments.length <= 2
        ? getCategoryContent(rawHub, rawSub)
        : null;

    return {
      isStatic: true,
      isList: true,
      cleanPath,
      category: {
        hub,
        subCategory: rawSub ? rawSub.toLowerCase() : null,
        isHub: !rawSub,
        known: content !== null,
        content,
      },
    };
  }

  if (!STATIC_ROUTE_PATHS.has(cleanPath)) {
    return { isStatic: false, isList: false, cleanPath };
  }

  return {
    isStatic: true,
    isList: LIST_ROUTE_PATHS.has(cleanPath),
    cleanPath,
  };
}

/**
 * The immutable SPA shell is fetched at most once every 5 minutes per isolate.
 * Only successful origin responses are cached; the local fallback template is
 * never stored. An expired shell is served if a refresh fails.
 */
const BASE_HTML_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
let baseHtmlCache: { html: string; timestamp: number } | null = null;

/** Test/maintenance helper: clears the in-memory bot response caches. */
export function clearBotResilienceCaches(): void {
  baseHtmlCache = null;
  entityResponseCache.clear();
  forcedBotRenderError = false;
}

/**
 * Test-only seam: makes the next bot entity render throw once, so the outer
 * catch's fail-closed 503 path can be exercised deterministically.
 */
export function forceNextBotRenderError(): void {
  forcedBotRenderError = true;
}

let forcedBotRenderError = false;

/** Fetches the SPA shell from origin, falling back to the local template. */
async function fetchBaseHtml(request: Request, signal?: AbortSignal): Promise<string> {
  const cached = baseHtmlCache;
  if (cached && Date.now() - cached.timestamp < BASE_HTML_CACHE_TTL_MS) {
    return cached.html;
  }

  try {
    const indexUrl = new URL('/index.html', request.url);
    const htmlRes = await fetchWithTimeout(
      indexUrl.toString(),
      { headers: { 'x-middleware-subrequest': '1' }, signal },
      2000
    );
    if (htmlRes.ok) {
      const html = await htmlRes.text();
      if (html && html.trim()) {
        baseHtmlCache = { html, timestamp: Date.now() };
        return html;
      }
    }
  } catch {
    // Fall back to the cached shell (stale-if-error) or local template.
  }

  return cached ? cached.html : '';
}

/**
 * Resolved bot entity responses (meta fields plus the full document) keyed by
 * `collection:slug`. Capped and short-lived, and never used for errors or
 * missing slugs. An expired entry is kept as a stale-if-error fallback.
 */
const ENTITY_RESPONSE_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const ENTITY_RESPONSE_MAX_STALE_MS = 6 * 60 * 60 * 1000; // 6 hours
const ENTITY_RESPONSE_CACHE_MAX_ENTRIES = 200;

interface CachedEntityResponse {
  data: Record<string, any>;
  timestamp: number;
}

const entityResponseCache = new Map<string, CachedEntityResponse>();

function writeEntityResponseCache(cacheKey: string, data: Record<string, any>): void {
  entityResponseCache.delete(cacheKey);
  entityResponseCache.set(cacheKey, { data, timestamp: Date.now() });
  while (entityResponseCache.size > ENTITY_RESPONSE_CACHE_MAX_ENTRIES) {
    const oldestKey = entityResponseCache.keys().next().value as string | undefined;
    if (oldestKey === undefined) break;
    entityResponseCache.delete(oldestKey);
  }
}

interface ResolvedBotEntity {
  status: 'ok' | 'not-found' | 'error';
  data: Record<string, any> | null;
  /** True when the data came from an expired cache entry (stale-if-error). */
  stale?: boolean;
}

/**
 * Resolves the entity for a bot request through the cached Firestore lookup,
 * enriching it with the full document when possible. A transient failure with
 * no cache returns `error`; a real missing slug returns `not-found`.
 */
async function resolveBotEntity(
  collection: 'films' | 'articles',
  slug: string,
  signal?: AbortSignal
): Promise<ResolvedBotEntity> {
  const cacheKey = `${collection}:${slug}`;
  const cached = entityResponseCache.get(cacheKey) || null;
  const cachedAge = cached ? Date.now() - cached.timestamp : Infinity;
  if (cached && cachedAge < ENTITY_RESPONSE_CACHE_TTL_MS) {
    return { status: 'ok', data: cached.data };
  }

  // Expired responses are only a bounded stale-if-error fallback; beyond the
  // 6-hour ceiling they are dropped so the SPA shell is not fed old metadata.
  const stale = cached && cachedAge <= ENTITY_RESPONSE_MAX_STALE_MS ? cached : null;
  if (cached && cachedAge > ENTITY_RESPONSE_MAX_STALE_MS) {
    entityResponseCache.delete(cacheKey);
  }

  const result = await fetchEntityDataResult(collection, slug, signal);

  if (result.status === 'not-found') {
    entityResponseCache.delete(cacheKey);
    return result;
  }

  if (result.status === 'error' || !result.data) {
    if (stale) return { status: 'ok', data: stale.data, stale: true };
    return { status: 'error', data: null };
  }

  // Keep full-document fields from the last good response when the follow-up
  // full read fails; the meta fields from the lookup still win.
  let data: Record<string, any> = stale
    ? { ...stale.data, ...result.data }
    : { ...result.data };

  const requestedDocId =
    typeof data.id === 'string' && data.id.trim() ? data.id.trim() : '';
  const docId = requestedDocId || getEntityDocumentId(data);
  if (docId) {
    const fullDoc = await fetchFullEntityDoc(collection, docId, signal);
    if (fullDoc) {
      data = { ...data, ...fullDoc };
    }
  }

  // Re-check publication on the merged document: never expose a draft.
  if (collection === 'articles' && !isArticlePublished(data)) {
    entityResponseCache.delete(cacheKey);
    return { status: 'not-found', data: null };
  }

  // Serving stale data must not renew freshness, or an outage could pin the
  // response for another full TTL after Firestore recovers.
  if (result.stale) {
    return { status: 'ok', data, stale: true };
  }

  writeEntityResponseCache(cacheKey, data);
  return { status: 'ok', data };
}

/** Diagnostic header describing how a bot page was produced. */
const BOT_PRERENDER_HEADER = 'x-sotoy-prerender';
/** One shared deadline for a bot entity render, so a slow lookup can't hang. */
const BOT_PRERENDER_DEADLINE_MS = 8000;

/**
 * 503 used when a bot entity page cannot be resolved or rendered. The body is
 * a small standalone noindex page rather than the SPA shell, so a transient
 * outage is never cached or indexed as the entity page.
 */
function serviceUnavailableResponse(): Response {
  const html = [
    '<!doctype html>',
    '<html lang="id">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex, nofollow">',
    '<title>Sementara tidak tersedia — Sotoy Film</title>',
    '</head>',
    '<body>',
    '<h1>Sementara tidak tersedia</h1>',
    '<p>Halaman ini sedang tidak dapat dimuat. Silakan coba beberapa saat lagi.</p>',
    '</body>',
    '</html>',
  ].join('');

  return new Response(html, {
    status: 503,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'x-robots-tag': 'noindex, nofollow',
      'retry-after': '120',
      'cache-control': 'no-store',
      [BOT_PRERENDER_HEADER]: 'error',
    },
  });
}

/**
 * Real 404 for an unknown or unpublished entity, modeled on
 * buildCategoryNotFoundResponse: the shell carries noindex meta and status
 * 404, and the response is never cached.
 */
async function buildEntityNotFoundResponse(
  request: Request,
  collection: 'films' | 'articles',
  slug: string,
  signal?: AbortSignal,
  baseHtmlPromise?: Promise<string>
): Promise<Response> {
  let html = baseHtmlPromise ? await baseHtmlPromise : await fetchBaseHtml(request, signal);
  if (!html) html = FALLBACK_HTML_TEMPLATE;

  const pathSegment = collection === 'films' ? 'film' : 'artikel';
  const canonicalUrl = `${'https://www.sotoyfilm.my.id'}/${pathSegment}/${encodeURIComponent(slug)}`;
  const defaultImage = 'https://www.sotoyfilm.my.id/og-default.png';
  const imageDimensions = resolveOgImageDimensions(defaultImage);
  const isFilm = collection === 'films';

  const metaHtml = injectMetaTags(html, {
    title: isFilm ? 'Film tidak ditemukan — Sotoy Film' : 'Artikel tidak ditemukan — Sotoy Film',
    description: isFilm
      ? 'Film yang Anda cari tidak tersedia di Sotoy Film.'
      : 'Artikel yang Anda cari tidak tersedia di Sotoy Film.',
    image: defaultImage,
    imageWidth: imageDimensions?.width,
    imageHeight: imageDimensions?.height,
    url: canonicalUrl,
    type: 'website',
    locale: 'id_ID',
    robots: 'noindex, follow',
  });

  return new Response(metaHtml, {
    status: 404,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'x-robots-tag': 'noindex, follow',
      'cache-control': 'no-store',
      [BOT_PRERENDER_HEADER]: 'not-found',
    },
  });
}

/** Filters a bot list payload down to the articles shown on one category. */
function filterCategoryArticles(
  articles: any[] | null,
  hub: string,
  subCategory: string | null
): any[] {
  if (!Array.isArray(articles)) return [];

  return articles.filter(article => {
    if (!article || typeof article !== 'object') return false;
    if (!isArticlePublished(article)) return false;
    if (normalizeCategorySlug(article.category) !== hub) return false;
    if (
      subCategory &&
      String(article.subCategory || '').trim().toLowerCase() !== subCategory
    ) {
      return false;
    }
    return true;
  });
}

/** BreadcrumbList JSON-LD for a hub or sub-category page. */
function buildCategoryBreadcrumbSchema(
  content: CategoryContent,
  canonicalUrl: string
): Record<string, any> {
  const items: Record<string, any>[] = [
    {
      '@type': 'ListItem',
      position: 1,
      name: 'Home',
      item: `${AUTHOR_PROFILE_BASE_URL}/`,
    },
  ];

  if (content.subCategorySlug) {
    items.push({
      '@type': 'ListItem',
      position: 2,
      name: CATEGORY_HUB_LABELS[content.hubSlug] || content.hubSlug,
      item: `${AUTHOR_PROFILE_BASE_URL}/kategori/${content.hubSlug}`,
    });
    items.push({
      '@type': 'ListItem',
      position: 3,
      name: content.displayName,
      item: canonicalUrl,
    });
  } else {
    items.push({
      '@type': 'ListItem',
      position: 2,
      name: content.displayName,
      item: canonicalUrl,
    });
  }

  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items,
  };
}

/**
 * Serves bots the real page metadata for static/list/category routes, plus the
 * list-card payload used to hydrate AppContext before the SDK connects.
 */
async function buildStaticRouteResponse(
  request: Request,
  cleanPath: string,
  isListRoute: boolean,
  categoryInfo?: CategoryRouteInfo
): Promise<Response> {
  // Start the shell fetch alongside the entity/list work below; the HTML is
  // only needed when the response is assembled.
  const baseHtmlPromise = fetchBaseHtml(request);

  const categoryContent = categoryInfo?.content || null;
  const categoryCanonicalUrl = categoryContent
    ? `${AUTHOR_PROFILE_BASE_URL}/kategori/${categoryContent.hubSlug}${
        categoryContent.subCategorySlug ? `/${categoryContent.subCategorySlug}` : ''
      }`
    : undefined;

  const metadata = buildRouteMetadata(
    cleanPath,
    categoryCanonicalUrl
      ? { currentUrl: categoryCanonicalUrl, canonicalUrl: categoryCanonicalUrl }
      : {}
  );

  const isAboutPage = cleanPath === '/tentang-kami' || cleanPath === '/about-us';
  const isEditorialGuidelines = cleanPath === '/pedoman-redaksi';
  const isPrivacyPolicy =
    cleanPath === '/kebijakan-privasi' || cleanPath === '/privacy-policy';
  const isBusinessInquiries =
    cleanPath === '/kontak-bisnis' || cleanPath === '/business-inquiries';
  const isTermsPage = cleanPath === '/syarat-ketentuan';
  const isCommunityPage = cleanPath === '/komunitas';
  const isRecommendationsPage = cleanPath === '/rekomendasi-film';
  const isCriticCriteriaPage =
    cleanPath === '/kriteria-kritikus' || cleanPath === '/critic-criteria';
  const isCriticSubmissionPage =
    cleanPath === '/gabung-kritikus' || cleanPath === '/critic-submission';

  let films: any[] | null = null;
  let articles: any[] | null = null;

  if (isListRoute) {
    const [filmResult, articleResult] = await Promise.allSettled([
      fetchListCollectionDocuments('films'),
      fetchListCollectionDocuments('articles'),
    ]);

    films = filmResult.status === 'fulfilled' ? filmResult.value : null;
    articles = articleResult.status === 'fulfilled' ? articleResult.value : null;
  }

  let robots = metadata.noindex ? 'noindex, follow' : undefined;
  let categoryBodyHtml = '';

  if (categoryInfo && categoryContent) {
    // Counts come from the complete article scan shared with the sitemap, so
    // the meta robots and X-Robots-Tag decision cannot drift from it. A failed
    // or capped scan falls back to the legacy first-page counts.
    const categoryData = await fetchCategoryArticleData();
    const counts = categoryData?.counts;
    // A successful read with a missing key means zero articles. Only a null
    // counts result (the read failed) is allowed to fail open.
    const normalizedCounts = counts
      ? normalizeCategoryCounts(counts, CATEGORY_SLUGS)
      : null;
    const indexing = resolveCategoryIndexing({
      isHub: categoryInfo.isHub,
      hubCount: normalizedCounts?.hubs[categoryInfo.hub],
      subCount: categoryInfo.subCategory
        ? normalizedCounts?.subs[
            `${categoryInfo.hub}/${categoryInfo.subCategory}`
          ]
        : undefined,
    });

    robots = indexing.indexable ? undefined : indexing.robots;

    // The full scan keeps the newest 20 articles per hub/sub. Use them so the
    // crawler body is not limited to the 50 newest articles overall. If the
    // scan failed (null), fall back to the old list-based filter.
    const previews = categoryData
      ? categoryInfo.isHub
        ? categoryData.articles.hubs[categoryInfo.hub]
        : categoryData.articles.subs[
            `${categoryInfo.hub}/${categoryInfo.subCategory}`
          ]
      : null;
    const bodyArticles = categoryData
      ? previews || []
      : filterCategoryArticles(
          articles,
          categoryInfo.hub,
          categoryInfo.subCategory
        );

    categoryBodyHtml = buildCategoryBodyHtml({
      content: categoryContent,
      articles: bodyArticles,
    });
  }

  let html = await baseHtmlPromise;
  if (!html) {
    html = FALLBACK_HTML_TEMPLATE;
  }

  let finalHtml = injectMetaTags(html, {
    title: metadata.title,
    description: metadata.description,
    image: metadata.primaryImage,
    url: metadata.canonicalUrl || metadata.url,
    type: metadata.type || 'website',
    imageAlt: metadata.imageAlt,
    imageWidth: metadata.imageWidth,
    imageHeight: metadata.imageHeight,
    locale: 'id_ID',
    keywords: metadata.keywords,
    robots,
    schemaJson: isAboutPage
      ? generateAboutPageSchema(AUTHOR_PROFILE_BASE_URL)
      : cleanPath === '/'
        ? [
            generateWebSiteSchema(AUTHOR_PROFILE_BASE_URL),
            generateOrganizationSchema(AUTHOR_PROFILE_BASE_URL),
          ]
        : categoryContent && categoryCanonicalUrl
          ? buildCategoryBreadcrumbSchema(categoryContent, categoryCanonicalUrl)
          : undefined,
  });

  // One failed fetch still injects the other; both failing leaves the page
  // without a list payload instead of failing the request.
  if (isListRoute && (films !== null || articles !== null)) {
    // Home and category routes only need enough films to hydrate their first
    // client render. /film-database, /rekomendasi-film, /komunitas and every
    // other list route intentionally keep the full scan.
    const trimsFilmList = cleanPath === '/' || Boolean(categoryInfo);
    const seoListFilms =
      trimsFilmList && films !== null
        ? selectSeoListFilms(films, SEO_LIST_FILM_TRIM)
        : films;

    finalHtml = injectSeoLists(finalHtml, {
      films: seoListFilms || [],
      articles: articles || [],
    });
  }

  // /people: the crawler body lists the popular people as links to their
  // canonical /person/<id>-<slug> pages. A TMDB failure keeps the metadata-only
  // response instead of failing the request.
  if (cleanPath === PEOPLE_ROUTE_PATH) {
    const people = await fetchPopularPeopleForSeo();
    if (people.length > 0) {
      finalHtml = injectRootContent(finalHtml, buildPeopleListBodyHtml(people));
    }
  }

  // The homepage body reuses the articles already fetched for #seo-lists.
  // A failed article fetch leaves the array null and still renders the
  // heading, intro, category links, and legal links.
  if (cleanPath === '/') {
    finalHtml = injectRootContent(finalHtml, withSiteChrome(buildHomeBodyHtml({ articles })));
  } else if (isAboutPage) {
    // Shared editorial pages: the crawler body comes from the same module the
    // React pages render, so bots and humans see identical text.
    finalHtml = injectRootContent(finalHtml, withSiteChrome(buildAboutPageBodyHtml()));
  } else if (isEditorialGuidelines) {
    finalHtml = injectRootContent(finalHtml, withSiteChrome(buildEditorialGuidelinesBodyHtml()));
  } else if (isPrivacyPolicy) {
    finalHtml = injectRootContent(finalHtml, withSiteChrome(buildPrivacyPolicyBodyHtml()));
  } else if (isBusinessInquiries) {
    finalHtml = injectRootContent(finalHtml, withSiteChrome(buildBusinessInquiriesBodyHtml()));
  } else if (isTermsPage) {
    finalHtml = injectRootContent(finalHtml, withSiteChrome(buildTermsBodyHtml()));
  } else if (isCommunityPage) {
    finalHtml = injectRootContent(
      finalHtml,
      withSiteChrome(buildCommunityBodyHtml({ articles }))
    );
  } else if (isRecommendationsPage) {
    finalHtml = injectRootContent(finalHtml, withSiteChrome(buildRecommendationsBodyHtml()));
  } else if (isCriticCriteriaPage) {
    finalHtml = injectRootContent(finalHtml, withSiteChrome(buildCriticCriteriaBodyHtml()));
  } else if (isCriticSubmissionPage) {
    finalHtml = injectRootContent(finalHtml, withSiteChrome(buildCriticSubmissionBodyHtml()));
  } else if (categoryBodyHtml) {
    finalHtml = injectRootContent(finalHtml, withSiteChrome(categoryBodyHtml));
  }

  return new Response(finalHtml, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'x-robots-tag': robots ?? 'all',
      'cache-control': 'public, s-maxage=60, stale-while-revalidate=300',
    },
  });
}

/**
 * Real 404 for an unknown category or sub-category. The SPA shell is returned
 * so the client can render its own not-found state, but both the meta tag and
 * X-Robots-Tag say noindex, follow.
 */
async function buildCategoryNotFoundResponse(
  request: Request,
  cleanPath: string
): Promise<Response> {
  let html = await fetchBaseHtml(request);
  if (!html) html = FALLBACK_HTML_TEMPLATE;

  const canonicalUrl = `${AUTHOR_PROFILE_BASE_URL}${cleanPath}`;
  const defaultImage = `${AUTHOR_PROFILE_BASE_URL}/og-default.png`;
  const imageDimensions = resolveOgImageDimensions(defaultImage);
  const metaHtml = injectMetaTags(html, {
    title: 'Kategori tidak ditemukan - Sotoy Film',
    description:
      'Kategori atau sub-kategori yang Anda cari tidak tersedia di Sotoy Film.',
    image: defaultImage,
    imageWidth: imageDimensions?.width,
    imageHeight: imageDimensions?.height,
    url: canonicalUrl,
    type: 'website',
    locale: 'id_ID',
    robots: 'noindex, follow',
  });

  return new Response(metaHtml, {
    status: 404,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'x-robots-tag': 'noindex, follow',
      'cache-control': 'no-store',
    },
  });
}

/**
 * Non-indexable author fallback: missing user (404) or a user with no
 * published articles (200). No article list, no user document fields beyond
 * the optional allowlisted name/bio supplied by the caller.
 */
async function buildNonIndexableAuthorResponse(
  request: Request,
  userId: string,
  status: number,
  profile?: { name: string; bio: string }
): Promise<Response> {
  const canonicalUrl = `${AUTHOR_PROFILE_BASE_URL}/user/${encodeURIComponent(userId)}`;
  let baseHtml = await fetchBaseHtml(request);
  if (!baseHtml) baseHtml = FALLBACK_HTML_TEMPLATE;

  const defaultImage = `${AUTHOR_PROFILE_BASE_URL}/og-default.png`;
  const imageDimensions = resolveOgImageDimensions(defaultImage);
  let html = injectMetaTags(baseHtml, {
    title: status === 404 ? 'Penulis tidak ditemukan — Sotoy Film' : 'Penulis di Sotoy Film',
    description:
      status === 404
        ? 'Profil penulis ini tidak ditemukan di Sotoy Film.'
        : 'Profil penulis ini belum memiliki artikel terbit di Sotoy Film.',
    image: defaultImage,
    imageWidth: imageDimensions?.width,
    imageHeight: imageDimensions?.height,
    url: canonicalUrl,
    type: 'website',
    locale: 'id_ID',
    robots: 'noindex, follow',
  });

  if (profile) {
    html = injectRootContent(html, buildAuthorBodyHtml(profile, []));
  }

  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'x-robots-tag': 'noindex, follow',
      'cache-control': 'no-store',
    },
  });
}

/**
 * Safely invokes Vercel next() with fallback to raw x-middleware-next header
 * if helper throws an unexpected runtime error.
 */
function safeNext(): Response {
  try {
    return next();
  } catch {
    return new Response(null, {
      headers: { 'x-middleware-next': '1' },
    });
  }
}

/**
 * Truncates text to about maxLength characters at a word boundary.
 */
function truncateDescription(desc: string, maxLength = 200): string {
  if (!desc || desc.length <= maxLength) return desc;
  const truncated = desc.slice(0, maxLength);
  const lastSpace = truncated.lastIndexOf(' ');
  if (lastSpace > maxLength - 40 && lastSpace > 0) {
    return truncated.slice(0, lastSpace) + '...';
  }
  return truncated + '...';
}

/**
 * Vercel Routing Middleware entrypoint (Node.js runtime).
 * Intercepts incoming requests from search engine bots and social media crawlers
 * to serve dynamically injected OpenGraph, Twitter, and Search Engine meta tags.
 */
export default async function middleware(request: Request): Promise<Response> {
  let botEntityRoute = false;
  let botDeadlineTimer: ReturnType<typeof setTimeout> | null = null;
  try {
    if (!request || !request.headers) {
      return safeNext();
    }

    const url = new URL(request.url);
    const pathname = url.pathname;

    // 0. Permanently redirect the legacy "anime"/"animasi" taxonomy URLs.
    // This runs for humans and crawlers alike so old links consolidate cleanly.
    if (LEGACY_CATEGORY_PATH.test(pathname)) {
      const suffix = pathname.replace(LEGACY_CATEGORY_PATH, '');
      return new Response(null, {
        status: 301,
        headers: {
          location: `/kategori/animation${suffix}${url.search}`,
        },
      });
    }

    // 0b. The legacy English article prefix is an alias, not a second page.
    // Redirect before bot detection so humans and crawlers consolidate on the
    // same URL in a single hop.
    if (ARTICLE_ALIAS_PATH.test(pathname)) {
      const canonicalPath = pathname.replace(ARTICLE_ALIAS_PATH, '/artikel');
      return new Response(null, {
        status: 301,
        headers: {
          location: `${canonicalPath}${url.search}`,
        },
      });
    }

    // 0c. English category alias. Legacy anime/animasi URLs were already
    // redirected above, so /category/movies goes directly to /kategori/movies
    // in a single hop.
    if (CATEGORY_ALIAS_PATH.test(pathname)) {
      const canonicalPath = pathname.replace(CATEGORY_ALIAS_PATH, '/kategori');
      return new Response(null, {
        status: 301,
        headers: {
          location: `${canonicalPath}${url.search}`,
        },
      });
    }

    // 0d. English business contact alias.
    if (BUSINESS_INQUIRIES_ALIAS_PATH.test(pathname)) {
      return new Response(null, {
        status: 301,
        headers: {
          location: `/kontak-bisnis${url.search}`,
        },
      });
    }

    const userAgent = request.headers.get('user-agent');

    // 1. Pass through immediately for normal human visitors with zero latency penalty
    if (!isBotUserAgent(userAgent)) {
      return safeNext();
    }

    // 2. Collection link previews (/koleksi/:userId/:collectionId).
    // Only public collections render preview HTML; anything else falls through.
    const collectionMatch = /^\/koleksi\/([^/]+)\/([^/]+)\/?$/.exec(pathname);
    if (collectionMatch) {
      let collectionUserId = '';
      let collectionId = '';
      try {
        collectionUserId = decodeURIComponent(collectionMatch[1]);
        collectionId = decodeURIComponent(collectionMatch[2]);
      } catch {
        return safeNext();
      }

      if (!collectionUserId || !collectionId) {
        return safeNext();
      }

      const preview = await fetchCollectionPreview(collectionUserId, collectionId);
      if (!preview) {
        return safeNext();
      }

      const collectionCanonicalUrl = `https://www.sotoyfilm.my.id/koleksi/${encodeURIComponent(collectionUserId)}/${encodeURIComponent(collectionId)}`;
      const collectionTitle = buildCollectionTitle(preview.name, preview.ownerName);
      const collectionDescription = truncateDescription(
        buildCollectionDescription(preview.description, preview.itemCount),
        200
      );
      const collectionImage = preview.image || 'https://www.sotoyfilm.my.id/og-default.png';
      const collectionImageDimensions = resolveOgImageDimensions(collectionImage);

      // Fetch the base index.html from origin (5-minute shell cache).
      // Failures fall back to the local template, exactly like the
      // film/article path.
      let collectionBaseHtml = await fetchBaseHtml(request);
      if (!collectionBaseHtml) {
        collectionBaseHtml = FALLBACK_HTML_TEMPLATE;
      }

      const collectionHtml = injectMetaTags(collectionBaseHtml, {
        title: collectionTitle,
        description: collectionDescription,
        image: collectionImage,
        url: collectionCanonicalUrl,
        type: 'website',
        imageAlt: preview.name || collectionTitle,
        imageWidth: collectionImageDimensions?.width,
        imageHeight: collectionImageDimensions?.height,
        locale: 'id_ID',
        twitterCard: 'summary_large_image',
        robots: 'noindex, follow',
      });

      return new Response(collectionHtml, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'x-robots-tag': 'noindex, follow',
          'cache-control': 'public, s-maxage=60, stale-while-revalidate=300',
        },
      });
    }

    // 3. Static, list and category routes. The raw HTML gets the same title,
    // description, canonical, OpenGraph and Twitter tags that SEOHead renders
    // client-side, and list pages additionally receive #seo-lists.
    const staticRoute = resolveStaticRoute(pathname);
    if (staticRoute.isStatic) {
      if (staticRoute.category && !staticRoute.category.known) {
        return buildCategoryNotFoundResponse(request, staticRoute.cleanPath);
      }
      return buildStaticRouteResponse(
        request,
        staticRoute.cleanPath,
        staticRoute.isList,
        staticRoute.category
      );
    }

    // 3a. Public author profiles (/user/:id). Humans already passed through
    // above; crawlers only see a page when the user exists and has at least
    // one published article. No new fields are read beyond the allowlisted
    // name/bio/avatar and the projected article title/slug.
    const userMatch = /^\/user\/([^/]+)\/?$/.exec(pathname);
    if (userMatch) {
      let userId = '';
      try {
        userId = decodeURIComponent(userMatch[1]);
      } catch {
        return safeNext();
      }
      if (!userId) return safeNext();

      const profileResult = await fetchAuthorProfileForSeo(userId);
      if (profileResult.status === 'error') return safeNext();
      if (profileResult.status === 'not-found' || !profileResult.data) {
        return buildNonIndexableAuthorResponse(request, userId, 404);
      }

      const profile = profileResult.data;
      const articles = await fetchAuthorPublishedArticles(userId, 30);
      if (articles.length === 0) {
        return buildNonIndexableAuthorResponse(request, userId, 200, {
          name: profile.name,
          bio: profile.bio,
        });
      }

      const canonicalUrl = `${AUTHOR_PROFILE_BASE_URL}/user/${encodeURIComponent(userId)}`;
      const metadata = buildUserMetadata(profile as Partial<User>, {
        currentUrl: canonicalUrl,
        canonicalUrl,
        overrides: {
          title: `${profile.name} - Penulis di Sotoy Film`,
          description: truncateDescription(
            profile.bio || `${profile.name} telah menulis ${articles.length} artikel di Sotoy Film.`,
            200
          ),
        },
      });

      const schemaJson = {
        '@context': 'https://schema.org',
        '@type': 'ProfilePage',
        url: canonicalUrl,
        mainEntity: {
          '@type': 'Person',
          name: profile.name,
          url: canonicalUrl,
          image: metadata.primaryImage || undefined,
          description: metadata.description,
        },
      };

      let authorBaseHtml = await fetchBaseHtml(request);
      if (!authorBaseHtml) authorBaseHtml = FALLBACK_HTML_TEMPLATE;

      const authorMetaHtml = injectMetaTags(authorBaseHtml, {
        title: metadata.title,
        description: metadata.description,
        image: metadata.primaryImage,
        url: metadata.canonicalUrl || canonicalUrl,
        type: metadata.type || 'profile',
        imageAlt: metadata.imageAlt,
        imageWidth: metadata.imageWidth,
        imageHeight: metadata.imageHeight,
        locale: 'id_ID',
        keywords: metadata.keywords,
        schemaJson,
      });

      const authorHtml = injectRootContent(
        authorMetaHtml,
        withSiteChrome(buildAuthorBodyHtml(profile, articles))
      );
      return new Response(authorHtml, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'x-robots-tag': 'all',
          'cache-control': 'public, s-maxage=60, stale-while-revalidate=300',
        },
      });
    }

    // 3b. Person profiles (/person/:id-slug) are backed by TMDB, not Firestore.
    // Any failure (invalid id, missing key, timeout, TMDB 404, adult entry)
    // falls through so the SPA still renders normally.
    const personMatch = /^\/person\/([^/]+)\/?$/.exec(pathname);
    if (personMatch) {
      const personId = parsePersonRouteId(personMatch[1]);
      if (personId === null) {
        return safeNext();
      }

      const person = await fetchPersonForSeo(personId);
      if (!person) {
        return safeNext();
      }

      const personMeta = buildPersonMeta(person);
      const personImageDimensions = resolveOgImageDimensions(personMeta.image);

      let personBaseHtml = await fetchBaseHtml(request);
      if (!personBaseHtml) {
        personBaseHtml = FALLBACK_HTML_TEMPLATE;
      }

      const personMetaHtml = injectMetaTags(personBaseHtml, {
        title: personMeta.title,
        description: personMeta.description,
        image: personMeta.image,
        url: personMeta.canonicalUrl,
        type: personMeta.ogType,
        imageAlt: person.name,
        imageWidth: personImageDimensions?.width,
        imageHeight: personImageDimensions?.height,
        locale: 'id_ID',
        robots: 'noindex, follow',
        schemaJson: personMeta.schema,
      });

      const personHtml = injectRootContent(personMetaHtml, buildPersonBodyHtml(person));

      return new Response(personHtml, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'x-robots-tag': 'noindex, follow',
          'cache-control': 'public, s-maxage=60, stale-while-revalidate=300',
        },
      });
    }

    // 3c. Franchise pages (/franchise/:id-slug) are backed by the TMDB
    // collection endpoint, not Firestore. Any failure (invalid id, missing
    // key, timeout, TMDB 404, zero usable parts) falls through so the SPA
    // still renders normally. Franchise pages are TMDB mirrors and are always
    // noindex, follow, matching the client page and the sitemap.
    const franchiseMatch = /^\/franchise\/([^/]+)\/?$/.exec(pathname);
    if (franchiseMatch) {
      const franchiseId = parseFranchiseRouteId(franchiseMatch[1]);
      if (franchiseId === null) {
        return safeNext();
      }

      const franchise = await fetchFranchiseForSeo(franchiseId);
      if (!franchise) {
        return safeNext();
      }

      const franchiseMeta = buildFranchiseMeta(franchise);
      const franchiseImageDimensions = resolveOgImageDimensions(franchiseMeta.image);

      let franchiseBaseHtml = await fetchBaseHtml(request);
      if (!franchiseBaseHtml) {
        franchiseBaseHtml = FALLBACK_HTML_TEMPLATE;
      }

      const franchiseMetaHtml = injectMetaTags(franchiseBaseHtml, {
        title: franchiseMeta.title,
        description: franchiseMeta.description,
        image: franchiseMeta.image,
        url: franchiseMeta.canonicalUrl,
        type: franchiseMeta.ogType,
        imageAlt: franchise.name,
        imageWidth: franchiseImageDimensions?.width,
        imageHeight: franchiseImageDimensions?.height,
        locale: 'id_ID',
        robots: 'noindex, follow',
        schemaJson: franchiseMeta.schema,
      });

      const franchiseHtml = injectRootContent(
        franchiseMetaHtml,
        buildFranchiseBodyHtml(franchise)
      );

      return new Response(franchiseHtml, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'x-robots-tag': 'noindex, follow',
          'cache-control': 'public, s-maxage=60, stale-while-revalidate=300',
        },
      });
    }

    let collection: 'films' | 'articles' | null = null;
    let slug = '';
    /** Season sub-route of a film URL, when applicable. */
    let filmSubpath: { kind: 'seasons' } | { kind: 'season'; season: string } | null = null;

    if (pathname.startsWith('/film/')) {
      collection = 'films';
      const filmRest = pathname.replace(/^\/film\/?/, '').replace(/\/$/, '');
      const filmSegments = filmRest.split('/');

      if (filmSegments.length === 2 && filmSegments[1] === 'seasons') {
        filmSubpath = { kind: 'seasons' };
      } else if (
        filmSegments.length === 3 &&
        filmSegments[1] === 'season' &&
        /^\d+$/.test(filmSegments[2])
      ) {
        filmSubpath = { kind: 'season', season: filmSegments[2] };
      } else if (filmSegments.length > 1) {
        // Unknown film subpath: keep the normal SPA response untouched.
        return safeNext();
      }

      try {
        slug = decodeURIComponent(filmSubpath ? filmSegments[0] : filmRest);
      } catch {
        return safeNext();
      }
    } else if (pathname.startsWith('/artikel/')) {
      collection = 'articles';
      slug = decodeURIComponent(pathname.replace(/^\/artikel\/?/, '')).replace(/\/$/, '');
    }

    if (!collection || !slug) {
      return safeNext();
    }

    // From here the request is a bot asking for a prerenderable entity page.
    // It must never pass through to the raw SPA shell: a transient failure,
    // uncertain miss, or render exception becomes a noindex 503; only a
    // confirmed missing/unpublished entity becomes a noindex 404.
    botEntityRoute = true;
    const deadlineController = new AbortController();
    const deadlineSignal = deadlineController.signal;
    botDeadlineTimer = setTimeout(() => deadlineController.abort(), BOT_PRERENDER_DEADLINE_MS);
    const stopDeadline = () => {
      if (botDeadlineTimer !== null) {
        clearTimeout(botDeadlineTimer);
        botDeadlineTimer = null;
      }
    };

    // 2. Resolve the entity through the cached lookup, which distinguishes a
    // real missing slug from a transient Firestore failure or an uncertain
    // (degraded/incomplete/stale) miss. All bots get the same contract.
    // The shell fetch runs in parallel; it is reused by both the 200 and 404
    // branches so the origin is not asked for index.html twice.
    const baseHtmlPromise = fetchBaseHtml(request, deadlineSignal);
    const resolved = await resolveBotEntity(collection, slug, deadlineSignal);
    if (deadlineSignal.aborted) {
      stopDeadline();
      return serviceUnavailableResponse();
    }
    if (resolved.status === 'error') {
      stopDeadline();
      return serviceUnavailableResponse();
    }
    if (resolved.status === 'not-found' || !resolved.data) {
      const notFoundResponse = await buildEntityNotFoundResponse(
        request,
        collection,
        slug,
        deadlineSignal,
        baseHtmlPromise
      );
      stopDeadline();
      return notFoundResponse;
    }

    // The resolver has already merged the full document (when available) and
    // re-checked publication status on the merged result.
    const data = resolved.data;

    if (forcedBotRenderError) {
      forcedBotRenderError = false;
      throw new Error('forced bot entity render error');
    }

    // Films are TMDB-derived and noindex by default. Only a film with real
    // editorial evidence (critic ratings or enough community votes) stays
    // indexable; season subpages never do. Article pages are untouched.
    const filmRobots =
      collection === 'films' && (filmSubpath !== null || !hasFilmEditorialValue(data))
        ? 'noindex, follow'
        : undefined;

    // Articles have exactly one canonical path segment: the document slug, or
    // the document id when no slug exists (the same rule as
    // entityPaths.buildArticlePath and the client). A request that arrives via
    // the doc id, a slugified title, or a slugified seoTitle must not render a
    // second self-canonical page, so collapse it with a single 301 hop.
    if (collection === 'articles') {
      const documentSlug =
        (typeof data.slug === 'string' && data.slug.trim()) ||
        (typeof data.id === 'string' && data.id.trim()) ||
        slug;

      if (documentSlug !== slug) {
        stopDeadline();
        return new Response(null, {
          status: 301,
          headers: {
            location: `/artikel/${encodeURIComponent(documentSlug)}`,
          },
        });
      }
    }

    // 3. Prepare metadata based on collection type
    const baseUrl = 'https://www.sotoyfilm.my.id';
    const canonicalUrl = `${baseUrl}/${collection === 'films' ? 'film' : 'artikel'}/${encodeURIComponent(slug)}`;

    let title = 'Sotoy Film';
    let rawDescription = 'Platform komunitas & media pop-culture film, series, animation, dan ulasan Skor Sotoy.';
    let rawImage = '';
    const type = collection === 'films' ? 'video.movie' : 'article';

    if (collection === 'films') {
      title = `${data.title || 'Film'}${data.year ? ` (${data.year})` : ''} — Skor Sotoy & Review Film`;
      rawDescription = data.synopsis || data.curatorNote || `Lihat ulasan sinema, rating Skor Sotoy, dan tempat nonton film ${data.title}.`;
      rawImage = data.poster || data.backdrop || '';

      if (filmSubpath?.kind === 'seasons') {
        title = `${data.title || 'Film'}${data.year ? ` (${data.year})` : ''} – Semua Season`;
      } else if (filmSubpath?.kind === 'season') {
        title = `${data.title || 'Film'} – Season ${filmSubpath.season} – Daftar Episode & Rating`;
      }
    } else {
      const articleTitle = data.seoTitle || data.title || 'Artikel';
      title = articleTitle.includes('Sotoy Film')
        ? articleTitle
        : `${articleTitle} — Sotoy Film`;
      rawDescription = data.metaDescription || data.excerpt || (typeof data.content === 'string' ? data.content.slice(0, 160) : rawDescription);
      rawImage = data.ogImage || data.coverImage || '';
    }

    // Robust image handling:
    // If it starts with "//" prefix https:, if it starts with "/" prefix https://www.sotoyfilm.my.id.
    // If it is a data: URI, empty, or not http(s), fall back to og-default.png
    let image = '';
    if (rawImage) {
      let trimmed = rawImage.trim();
      if (trimmed.startsWith('//')) {
        image = `https:${trimmed}`;
      } else if (trimmed.startsWith('/')) {
        image = `https://www.sotoyfilm.my.id${trimmed}`;
      } else if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        image = trimmed;
      }
    }

    if (!image || image.startsWith('data:') || (!image.startsWith('http://') && !image.startsWith('https://'))) {
      image = 'https://www.sotoyfilm.my.id/og-default.png';
    }

    // Dimensions are known only for the default fallback, or for an article
    // whose selected share image is the cover and whose stored dimensions are
    // real. Film posters/backdrops and ogImage overrides stay unset.
    const articleOgImage =
      collection === 'articles' && typeof data.ogImage === 'string' ? data.ogImage.trim() : '';
    const articleCoverImage =
      collection === 'articles' && typeof data.coverImage === 'string' ? data.coverImage.trim() : '';
    const selectedImageIsCover =
      collection === 'articles' && (!articleOgImage || articleOgImage === articleCoverImage);
    const imageDimensions = resolveOgImageDimensions(
      image,
      selectedImageIsCover
        ? { width: data.coverImageWidth, height: data.coverImageHeight }
        : null
    );

    // Truncate description to about 200 characters at word boundary
    const description = truncateDescription(rawDescription, 200);

    const publishedTime = collection === 'articles' ? pickArticleIsoDate(data, 'published') : undefined;
    const modifiedTime = collection === 'articles' ? pickArticleIsoDate(data, 'modified') : undefined;
    const authorId =
      typeof data.authorId === 'string' && data.authorId.trim()
        ? data.authorId.trim()
        : data.author && typeof data.author === 'object' && typeof data.author.id === 'string'
          ? data.author.id.trim()
          : '';

    // Keep the article JSON-LD field set aligned with the client so crawlers
    // see the same values before and after hydration (wordCount/articleBody
    // stay client-only because the edge may only have meta fields).
    const articleAuthorName =
      typeof data.author?.name === 'string' && data.author.name.trim()
        ? data.author.name.trim()
        : 'Tim Redaksi';
    const articleAuthorAvatar =
      typeof data.author?.avatar === 'string' && data.author.avatar.trim()
        ? data.author.avatar.trim()
        : typeof data.author?.avatarURL === 'string' && data.author.avatarURL.trim()
          ? data.author.avatarURL.trim()
          : '';
    const articleSchemaImage = resolveArticleSchemaImage([data.ogImage, data.coverImage]);
    const articleKeywords = Array.isArray(data.tags)
      ? data.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0)
      : [];
    const articleSchemaDescription = stripHtmlTags(rawDescription).slice(0, 250);

    // Film/series review extras: resolve the related film once for both the
    // Review JSON-LD (when score/author are valid) and the bottom film info
    // box (whenever the related film resolves). Gear/non-review articles never
    // enter this branch.
    let articleReviewSchema: ReviewJsonLdOutput | null = null;
    let articleReviewScoreLabel: string | null = null;
    let articleFilmInfoBox: ReturnType<typeof buildReviewFilmInfoBox> = null;
    let resolvedRelatedFilm: Record<string, any> | null = null;
    if (
      collection === 'articles' &&
      getArticleReviewKind(data.subCategory) === 'film'
    ) {
      const relatedFilmId =
        typeof data.relatedFilmId === 'string' ? data.relatedFilmId.trim() : '';
      if (relatedFilmId) {
        const needsReviewSchema = isValidReviewRating(data.reviewRating);
        const [filmDoc, authorProfile] = await Promise.all([
          fetchFullEntityDoc('films', relatedFilmId, deadlineSignal),
          needsReviewSchema && authorId
            ? fetchAuthorProfileForSeo(authorId)
            : Promise.resolve(null),
        ]);
        const resolvedFilm = filmDoc
          ? { ...filmDoc, id: filmDoc.id || relatedFilmId }
          : null;
        resolvedRelatedFilm = resolvedFilm;
        if (resolvedFilm) {
          articleFilmInfoBox = buildReviewFilmInfoBox(data as any, resolvedFilm);
        }
        if (needsReviewSchema) {
          articleReviewSchema = buildReviewJsonLd({
            article: data as any,
            film: resolvedFilm,
            authorName:
              authorProfile?.status === 'ok' ? authorProfile.data?.name : undefined,
            canonicalUrl,
          });
          if (articleReviewSchema) {
            articleReviewScoreLabel = formatReviewScoreLabel(
              articleReviewSchema.reviewRating.ratingValue
            );
          }
        }
      }
    }

    // 4. Await the shell fetch started before the entity lookup.
    const baseHtml = await baseHtmlPromise;
    if (deadlineSignal.aborted) {
      stopDeadline();
      return serviceUnavailableResponse();
    }
    if (!baseHtml) {
      // A failed shell fetch means we cannot produce a trustworthy prerender.
      // Treat it as a failed render instead of serving the local fallback as a
      // cacheable 200 entity page.
      stopDeadline();
      return serviceUnavailableResponse();
    }

    let schemaJson: Record<string, any> | Record<string, any>[] = collection === 'films' ? {
      '@context': 'https://schema.org',
      '@type': data.type === 'series' ? 'TVSeries' : 'Movie',
      name: data.title || title,
      alternateName: data.originalTitle || undefined,
      description,
      image: [image],
      datePublished: data.releaseDate || (data.year ? `${data.year}-01-01` : undefined),
      director: data.director ? { '@type': 'Person', name: data.director } : undefined,
      actor: (data.castDetails?.map((c: any) => ({ '@type': 'Person', name: c.name })) || data.cast?.map((name: string) => ({ '@type': 'Person', name }))),
      genre: data.genres,
      // Shared guard: combined 1-10 display score plus real community + critic
      // votes. No review documents are loaded on this path, so reviewCount is
      // intentionally omitted.
      aggregateRating: resolveAggregateRating({
        skorSotoy: data.skorSotoy,
        criticsSkorSotoy: data.criticsSkorSotoy,
        criticVotes: data.criticVotes,
        scoreScale: data.scoreScale,
        totalVotes: data.totalVotes,
      }) ?? undefined,
    } : {
      '@context': 'https://schema.org',
      '@type': resolveArticleSchemaType(data),
      headline: (data.seoTitle || data.title || title).slice(0, 110),
      description: articleSchemaDescription,
      image: articleSchemaImage ?? image,
      datePublished: publishedTime,
      dateModified: modifiedTime || publishedTime,
      inLanguage: 'id',
      articleSection: data.category || 'Movies',
      keywords: articleKeywords.length > 0 ? articleKeywords.join(', ') : undefined,
      author: {
        '@type': 'Person',
        name: articleAuthorName,
        url: authorId ? `${baseUrl}/user/${encodeURIComponent(authorId)}` : undefined,
        image: articleAuthorAvatar ? resolveAbsoluteUrl(articleAuthorAvatar) : undefined,
      },
      publisher: {
        '@type': 'Organization',
        name: PUBLISHER_NAME,
        url: baseUrl,
        logo: {
          '@type': 'ImageObject',
          url: PUBLISHER_LOGO_URL,
          width: PUBLISHER_LOGO_WIDTH,
          height: PUBLISHER_LOGO_HEIGHT,
        },
      },
      mainEntityOfPage: { '@type': 'WebPage', '@id': canonicalUrl },
    };

    // Keep existing article schema and append the Review node in the same
    // single JSON-LD block (the client emits both after hydration).
    if (collection === 'articles' && articleReviewSchema) {
      schemaJson = [
        schemaJson as Record<string, any>,
        articleReviewSchema as unknown as Record<string, any>,
      ];
    }

    // 5. Inject meta tags and a server-rendered body block, then return HTML
    const storedCoverAlt =
      collection === 'articles' && typeof data.coverImageAlt === 'string'
        ? data.coverImageAlt.trim()
        : '';
    const metaHtml = injectMetaTags(baseHtml, {
      title,
      description,
      image,
      url: canonicalUrl,
      type,
      imageAlt: storedCoverAlt || data.title || title,
      imageWidth: imageDimensions?.width,
      imageHeight: imageDimensions?.height,
      locale: 'id_ID',
      publishedTime,
      modifiedTime,
      videoDirector: collection === 'films' ? data.director : undefined,
      videoReleaseDate: collection === 'films' && data.year ? `${data.year}-01-01` : undefined,
      videoDuration: collection === 'films' ? data.duration : undefined,
      videoTags: collection === 'films' ? data.genres : undefined,
      videoActors: collection === 'films' && data.castDetails ? data.castDetails.map((c: any) => c.name) : data.cast,
      schemaJson,
      // Season subpages render no Movie/TVSeries JSON-LD on the client, so
      // keep the bot block out of Helmet's ownership instead of losing it.
      preserveSchemaOnHydration: Boolean(filmSubpath),
      robots: filmRobots,
    });

    let bodyHtml: string;
    if (collection === 'films') {
      const filmBodyHtml = buildFilmBodyHtml(data);
      bodyHtml = filmRobots === undefined ? withSiteChrome(filmBodyHtml) : filmBodyHtml;
    } else {
      // "Baca juga" reuses the shared cached category scan (the same data the
      // category hubs render); no bespoke related-articles query is issued.
      // A failed/missing scan omits the section instead of failing the page.
      let alsoRead: ReturnType<typeof selectRelatedArticlePreviews> = [];
      try {
        const categoryData = await fetchCategoryArticleData(deadlineSignal);
        alsoRead = selectRelatedArticlePreviews(data, categoryData);
      } catch {
        alsoRead = [];
      }
      bodyHtml = withSiteChrome(
        buildArticleBodyHtml(
          data,
          alsoRead,
          articleReviewScoreLabel,
          articleFilmInfoBox
        )
      );
    }
    if (deadlineSignal.aborted) {
      stopDeadline();
      return serviceUnavailableResponse();
    }
    const withRootContent = injectRootContent(metaHtml, bodyHtml);
    // Keep the crawler-visible block above, and also embed the same entity as
    // JSON so JS-rendering crawlers can mount the real detail page even when
    // Firestore Listen streams fail. The payload slug always matches the URL.
    const prefetchPayload: Record<string, any> = { ...data, slug };
    if (collection === 'articles') {
      if (resolvedRelatedFilm) {
        prefetchPayload.relatedFilm = resolvedRelatedFilm;
      } else {
        delete prefetchPayload.relatedFilm;
      }
    }
    const modifiedHtml = injectPrefetchData(
      withRootContent,
      collection === 'films' ? 'film' : 'article',
      prefetchPayload
    );

    stopDeadline();
    return new Response(modifiedHtml, {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'x-robots-tag': filmRobots ?? 'all',
        'cache-control': 'public, s-maxage=60, stale-while-revalidate=300',
        [BOT_PRERENDER_HEADER]: resolved.stale ? 'stale' : 'ok',
      },
    });
  } catch (err) {
    if (botDeadlineTimer !== null) {
      clearTimeout(botDeadlineTimer);
      botDeadlineTimer = null;
    }
    console.error('[Middleware Error]', err);
    // Once a bot entity route is being prerendered, an exception is a failed
    // render: answer 503 (never the raw SPA shell) so the URL is not cached or
    // indexed as a degraded page.
    if (botEntityRoute) {
      return serviceUnavailableResponse();
    }
    return safeNext();
  }
}

