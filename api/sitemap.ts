import type { IncomingMessage, ServerResponse } from 'http';
import fs from 'fs';
import path from 'path';
import {
  FIRESTORE_DOCUMENTS_URL,
  FIRESTORE_API_KEY,
  fetchWithTimeout,
  parseFirestoreFields,
  isArticlePublished,
} from '../src/lib/edge/firestoreRest.js';
import { slugify } from '../src/utils/slugify.js';
import { hasFilmEditorialValue } from '../src/utils/filmIndexing.js';
import { buildAuthorSitemapEntries } from '../src/lib/edge/authorSitemap.js';
import { getStaticPageLastmod } from '../src/content/siteLastmod.js';
import {
  CATEGORY_CONTENT,
  CATEGORY_SLUGS,
  normalizeCategorySlug,
} from '../src/content/categoryPages.js';
import {
  countArticlesByCategory,
  selectIndexableCategories,
} from '../src/utils/categoryIndexing.js';

const BASE_URL = 'https://www.sotoyfilm.my.id';

/**
 * Upper bound for the whole live Firestore read (articles plus every film
 * page). Keeping it below the function platform limit means a stalled read
 * always unwinds to the degraded snapshot path instead of being killed by the
 * platform without a body. The per-request timeout stays at 6 s.
 */
export const SITEMAP_READ_DEADLINE_MS = 8000;

const FIRESTORE_PAGE_SIZE = 300;

/**
 * Maximum number of pages fetched at once. Only paginated collections (films)
 * reach this; articles almost always finish on the first page.
 */
const SITEMAP_PAGE_CONCURRENCY = 3;

/**
 * Only fields required to build sitemap URLs and dates. Article bodies,
 * comments, author emails and admin fields are never requested.
 */
const SITEMAP_SELECT_FIELDS = [
  'id',
  'slug',
  'title',
  'authorId',
  'status',
  'scheduledAt',
  'updatedAt',
  'publishedAt',
  'publishedAtTimestamp',
  'createdAt',
  'excerpt',
  // Category hubs/sub-pages are only emitted when their published-article
  // counts pass the shared indexing threshold.
  'category',
  'subCategory',
  // Editorial-evidence counters: a film URL only enters the sitemap when one
  // of these shows real Sotoy ratings (see src/utils/filmIndexing.ts).
  'totalVotes',
  'criticVotes',
  // TMDB collection ("franchise") grouping is no longer emitted, but the
  // fields stay harmless for older documents.
  'collectionId',
  'collectionName',
];

interface SitemapItem {
  link: string;
  title: string;
  metaDescription: string;
  type: 'Halaman' | 'Kategori' | 'Artikel' | 'Film/Series/Animation';
  lastmod: string;
  changefreq: string;
  priority: string;
}

function escapeXml(unsafe: string): string {
  if (!unsafe) return '';
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatDateToYMD(val: any, fallbackDate: string): string {
  if (!val) return fallbackDate;
  if (typeof val === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      const year = parseInt(val.slice(0, 4), 10);
      if (year >= 2020) return val;
      return fallbackDate;
    }
    const parsed = new Date(val);
    if (!isNaN(parsed.getTime())) {
      const formatted = parsed.toISOString().split('T')[0];
      const year = parsed.getFullYear();
      if (year >= 2020) return formatted;
      return fallbackDate;
    }
  }
  if (val && typeof val.toDate === 'function') {
    try {
      const parsed = val.toDate();
      const formatted = parsed.toISOString().split('T')[0];
      const year = parsed.getFullYear();
      if (year >= 2020) return formatted;
      return fallbackDate;
    } catch {
      // ignore
    }
  }
  if (val && typeof val.seconds === 'number') {
    const parsed = new Date(val.seconds * 1000);
    const formatted = parsed.toISOString().split('T')[0];
    const year = parsed.getFullYear();
    if (year >= 2020) return formatted;
    return fallbackDate;
  }
  return fallbackDate;
}

function staticItem(
  path: string,
  title: string,
  changefreq: string,
  priority: string
): SitemapItem {
  return {
    link: `${BASE_URL}${path}`,
    title,
    metaDescription: '',
    type: 'Halaman',
    lastmod: getStaticPageLastmod(path),
    changefreq,
    priority,
  };
}

function getStaticItems(): SitemapItem[] {
  // Category hubs/sub-pages are appended after the article scan so they can be
  // filtered by real published counts and use the newest article date.
  return [
    staticItem('/', 'Sotoy Film - Beranda', 'daily', '1.0'),
    staticItem('/rekomendasi-film', 'Rekomendasi Film', 'weekly', '0.8'),
    staticItem('/komunitas', 'Komunitas', 'daily', '0.8'),
    staticItem('/panduan-leaderboard', 'Panduan Leaderboard', 'monthly', '0.6'),
    staticItem('/tentang-kami', 'Tentang Kami', 'monthly', '0.5'),
    staticItem('/pedoman-redaksi', 'Pedoman Redaksi', 'monthly', '0.5'),
    staticItem('/kebijakan-privasi', 'Kebijakan Privasi', 'monthly', '0.5'),
    staticItem('/syarat-ketentuan', 'Syarat & Ketentuan', 'monthly', '0.5'),
    staticItem('/kontak-bisnis', 'Kontak Bisnis', 'monthly', '0.5'),
    staticItem('/gabung-kritikus', 'Gabung Kritikus', 'monthly', '0.5'),
    staticItem('/kriteria-kritikus', 'Kriteria Kritikus', 'monthly', '0.5'),
  ];
}

/**
 * Quotes a string value per RFC 4180
 */
function toCsvField(value: string | undefined | null): string {
  if (value === undefined || value === null) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsv(items: SitemapItem[]): string {
  const header = 'Link,Title,MetaDescription,Type,Lastmod,Priority';
  const rows = items.map(item =>
    [
      toCsvField(item.link),
      toCsvField(item.title),
      toCsvField(item.metaDescription),
      toCsvField(item.type),
      toCsvField(item.lastmod),
      toCsvField(item.priority),
    ].join(',')
  );
  return [header, ...rows].join('\r\n');
}

function buildXml(items: SitemapItem[]): string {
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n';
  xml += '        xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"\n';
  xml += '        xsi:schemaLocation="http://www.sitemaps.org/schemas/sitemap/0.9 http://www.sitemaps.org/schemas/sitemap/0.9/sitemap.xsd">\n';
  for (const item of items) {
    xml += '  <url>\n';
    xml += `    <loc>${escapeXml(item.link)}</loc>\n`;
    if (item.lastmod) {
      xml += `    <lastmod>${escapeXml(item.lastmod)}</lastmod>\n`;
    }
    xml += `    <changefreq>${escapeXml(item.changefreq)}</changefreq>\n`;
    xml += `    <priority>${escapeXml(item.priority)}</priority>\n`;
    xml += '  </url>\n';
  }
  xml += '</urlset>\n';
  return xml;
}

/**
 * A degraded response may only fall back to a snapshot that is actually useful.
 * TMDB-derived URLs no longer enter the sitemap, so the old 300-URL floor is
 * unreachable by design. The floor now covers the durable content: published
 * articles, static pages and category hubs.
 */
const MIN_SNAPSHOT_LOCS = 100;

function countOccurrences(value: string, pattern: RegExp): number {
  return (value.match(pattern) || []).length;
}

function countSnapshotLocs(xml: string): number {
  return countOccurrences(xml, /<loc>/g);
}

/**
 * A snapshot is only usable when it is structurally complete and carries at
 * least MIN_SNAPSHOT_LOCS URLs (articles + static pages + categories; TMDB
 * pages are intentionally absent). A truncated/partial snapshot must never be
 * cached as if it were a healthy live sitemap.
 */
function isValidSnapshotXml(xml: string): boolean {
  if (!xml || !xml.includes('<urlset') || !xml.trimEnd().endsWith('</urlset>')) {
    return false;
  }

  const urlOpen = countOccurrences(xml, /<url>/g);
  const urlClose = countOccurrences(xml, /<\/url>/g);
  const locOpen = countOccurrences(xml, /<loc>/g);
  const locClose = countOccurrences(xml, /<\/loc>/g);

  return (
    urlOpen === urlClose &&
    locOpen === locClose &&
    locOpen === urlOpen &&
    locOpen >= MIN_SNAPSHOT_LOCS
  );
}

/**
 * Returns the build-time snapshot only when it is a complete sitemap with at
 * least MIN_SNAPSHOT_LOCS URLs.
 */
function getSnapshotXml(): string | null {
  const candidatePaths = [
    path.join(process.cwd(), 'data', 'sitemap-snapshot.xml'),
    path.join(process.cwd(), 'sitemap-snapshot.xml'),
  ];
  for (const p of candidatePaths) {
    try {
      if (fs.existsSync(p)) {
        const content = fs.readFileSync(p, 'utf-8');
        if (isValidSnapshotXml(content)) {
          return content;
        }
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function decodeXmlText(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function inferSitemapType(link: string): SitemapItem['type'] {
  const pathName = link.startsWith(BASE_URL) ? link.slice(BASE_URL.length) : link;
  if (pathName.startsWith('/artikel/')) return 'Artikel';
  if (pathName.startsWith('/film/')) return 'Film/Series/Animation';
  if (pathName.startsWith('/kategori/') || pathName.startsWith('/category/')) {
    return 'Kategori';
  }
  return 'Halaman';
}

/**
 * Builds a CSV view of the valid build-time snapshot for degraded CSV
 * requests. The XML snapshot stays the canonical fallback and its URL rules are
 * not changed.
 */
function getSnapshotCsv(): string | null {
  const snapshotXml = getSnapshotXml();
  if (!snapshotXml) return null;

  const blocks = snapshotXml.match(/<url>[\s\S]*?<\/url>/g) || [];
  const items: SitemapItem[] = [];

  for (const block of blocks) {
    const loc = /<loc>([\s\S]*?)<\/loc>/.exec(block)?.[1];
    if (!loc) continue;
    const link = decodeXmlText(loc);
    const lastmod = /<lastmod>([\s\S]*?)<\/lastmod>/.exec(block)?.[1] || '';
    const priority = /<priority>([\s\S]*?)<\/priority>/.exec(block)?.[1] || '';
    items.push({
      link,
      title: '',
      metaDescription: '',
      type: inferSitemapType(link),
      lastmod: decodeXmlText(lastmod),
      changefreq: '',
      priority: decodeXmlText(priority),
    });
  }

  return items.length > 0 ? buildCsv(items) : null;
}

async function fetchCollectionPage(
  collectionId: 'articles' | 'films',
  offset: number,
  signal?: AbortSignal
): Promise<any[]> {
  const url = `${FIRESTORE_DOCUMENTS_URL}:runQuery?key=${FIRESTORE_API_KEY}`;
  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        select: {
          fields: SITEMAP_SELECT_FIELDS.map(fieldPath => ({ fieldPath })),
        },
        offset,
        limit: FIRESTORE_PAGE_SIZE,
      },
    }),
    signal,
  }, 6000);

  if (!res.ok) {
    throw new Error(`Firestore REST query failed with status ${res.status}`);
  }

  const results = await res.json();
  if (!Array.isArray(results)) {
    // An OK response without a runQuery result array cannot be trusted as a
    // complete collection; surface it as a failed fetch so the handler uses
    // the degraded fallback instead of caching a truncated sitemap.
    throw new Error('Firestore REST query returned a non-array result');
  }

  return results
    .filter((r: any) => r && r.document)
    .map((r: any) => {
      const parsed = parseFirestoreFields(r.document);
      if (r.document.name && !parsed.id) {
        parsed.id = r.document.name.split('/').pop();
      }
      // Firestore REST returns the server-side creation time as document
      // metadata, not as a field. Keep it only as a last-resort date fallback
      // for films. Never use updateTime: any write (votes, likes, scores)
      // bumps it, so it is not a real content-change signal.
      if (r.document.createTime && !parsed.createTime) {
        parsed.createTime = r.document.createTime;
      }
      return parsed;
    });
}

/**
 * Reads every document in a collection. The first page is fetched alone to
 * learn whether pagination is needed; the remaining pages are fetched in
 * offset order with bounded concurrency.
 *
 * Pages are appended in offset order, so the returned array is identical to
 * the previous sequential scan (same documents, same order, same dates). The
 * query has no orderBy, and Firestore returns documents in a stable
 * document-id order; the sequential scan already relied on that stability.
 */
async function fetchAllCollectionDocs(
  collectionId: 'articles' | 'films',
  signal?: AbortSignal
): Promise<any[]> {
  const firstPage = await fetchCollectionPage(collectionId, 0, signal);
  if (firstPage.length < FIRESTORE_PAGE_SIZE) return firstPage;

  const pages: any[][] = [firstPage];
  let nextOffset = FIRESTORE_PAGE_SIZE;

  while (true) {
    const offsets = Array.from(
      { length: SITEMAP_PAGE_CONCURRENCY },
      (_, index) => nextOffset + index * FIRESTORE_PAGE_SIZE
    );
    const batch = await Promise.all(
      offsets.map(offset => fetchCollectionPage(collectionId, offset, signal))
    );

    for (const page of batch) {
      pages.push(page);
      if (page.length < FIRESTORE_PAGE_SIZE) {
        // Everything after the first short page is past the end. Stop exactly
        // where the sequential scan would have stopped.
        return pages.flat();
      }
    }

    nextOffset += SITEMAP_PAGE_CONCURRENCY * FIRESTORE_PAGE_SIZE;
  }
}

/**
 * Builds hub/sub-category entries only for pages that pass the shared
 * indexability threshold. The lastmod is the newest published article date in
 * that category, never a synthetic "today" value.
 */
function buildCategorySitemapItems(rawArticles: any[]): SitemapItem[] {
  const counts = countArticlesByCategory(rawArticles, normalizeCategorySlug);
  // This builder only runs after a successful article read; a failed read
  // falls back to the committed snapshot, which is the fail-open path.
  const selection = selectIndexableCategories(counts, CATEGORY_SLUGS, true);
  const lastmods: Record<string, string> = {};

  for (const article of rawArticles) {
    if (!isArticlePublished(article)) continue;
    const hub = normalizeCategorySlug(article.category);
    if (!hub) continue;

    const sub =
      typeof article.subCategory === 'string'
        ? article.subCategory.trim().toLowerCase()
        : '';
    const date = formatDateToYMD(
      article.updatedAt ||
        article.publishedAtTimestamp ||
        article.publishedAt ||
        article.createdAt,
      ''
    );
    if (!date) continue;

    const keys = sub ? [hub, `${hub}/${sub}`] : [hub];
    for (const key of keys) {
      if (!lastmods[key] || date > lastmods[key]) lastmods[key] = date;
    }
  }

  const items: SitemapItem[] = [];

  for (const hub of selection.hubs) {
    const hubContent = CATEGORY_CONTENT[hub];
    if (!hubContent) continue;

    items.push({
      link: `${BASE_URL}/kategori/${hub}`,
      title: `Kategori ${hubContent.displayName}`,
      metaDescription: '',
      type: 'Kategori',
      lastmod: lastmods[hub] || '',
      changefreq: 'weekly',
      priority: '0.7',
    });

    for (const sub of selection.subs[hub] || []) {
      const key = `${hub}/${sub}`;
      const subContent = CATEGORY_CONTENT[key];
      if (!subContent) continue;

      items.push({
        link: `${BASE_URL}/kategori/${hub}/${sub}`,
        title: `Kategori ${subContent.displayName}`,
        metaDescription: '',
        type: 'Kategori',
        lastmod: lastmods[key] || '',
        changefreq: 'weekly',
        priority: '0.6',
      });
    }
  }

  return items;
}

interface LiveSitemapResult {
  items: SitemapItem[];
  /** Raw Firestore rows, used to detect an empty/degraded live result. */
  rawArticles: any[];
  rawFilms: any[];
}

async function generateLiveSitemapItems(): Promise<LiveSitemapResult> {
  const staticItems = getStaticItems();
  const items: SitemapItem[] = [...staticItems];

  // One deadline covers the whole read, including every film page. If it
  // fires, the request unwinds to sendDegradedResponse (snapshot or 503)
  // instead of letting the platform kill the function first.
  const deadline = new AbortController();
  const deadlineTimer = setTimeout(
    () => deadline.abort(),
    SITEMAP_READ_DEADLINE_MS
  );

  let rawArticles: any[];
  let rawFilms: any[];
  try {
    // Fetch both collections in parallel: the sitemap only needs one
    // round-trip worth of latency per collection instead of two sequential
    // waits. Pages inside each collection are bounded separately.
    const result = await Promise.all([
      fetchAllCollectionDocs('articles', deadline.signal),
      fetchAllCollectionDocs('films', deadline.signal),
    ]);
    rawArticles = result[0];
    rawFilms = result[1];
  } finally {
    clearTimeout(deadlineTimer);
  }

  // Articles
  const seenArticleSlugs = new Set<string>();
  const publishedArticlesForAuthors: any[] = [];

  for (const art of rawArticles) {
    if (!isArticlePublished(art)) continue;
    // Derive author URLs from the published articles themselves: no user
    // document is fetched and draft-only authors never enter the sitemap.
    publishedArticlesForAuthors.push(art);

    const slug = art.slug || art.id;
    if (!slug || seenArticleSlugs.has(slug)) continue;
    seenArticleSlugs.add(slug);

    // Never fall back to "today": omit <lastmod> when the document has no
    // valid updatedAt/publishedAtTimestamp/publishedAt/createdAt value.
    // publishedAt is stored as localized text (e.g. "6 Okt 2026") that the
    // date parser cannot read, so prefer the ISO publishedAtTimestamp.
    const lastmod = formatDateToYMD(
      art.updatedAt || art.publishedAtTimestamp || art.publishedAt || art.createdAt,
      ''
    );
    items.push({
      link: `${BASE_URL}/artikel/${encodeURIComponent(slug)}`,
      title: art.title || 'Artikel',
      metaDescription: art.excerpt || '',
      type: 'Artikel',
      lastmod,
      changefreq: 'weekly',
      priority: '0.8',
    });
  }

  // Public author profiles, one per distinct published article author.
  for (const author of buildAuthorSitemapEntries(
    publishedArticlesForAuthors,
    BASE_URL,
    formatDateToYMD
  )) {
    items.push({
      link: author.loc,
      title: 'Penulis Sotoy Film',
      metaDescription: '',
      type: 'Halaman',
      lastmod: author.lastmod,
      changefreq: 'weekly',
      priority: '0.6',
    });
  }

  // Category hubs and sub-pages, only when their published counts qualify.
  items.push(...buildCategorySitemapItems(rawArticles));

  // Films
  const seenFilmSlugs = new Set<string>();

  for (const film of rawFilms) {
    // TMDB pages stay out of the index unless the film carries real editorial
    // evidence; the same predicate drives the meta robots tag in the edge and
    // client layers.
    if (!hasFilmEditorialValue(film)) continue;

    const slug = film.slug || (film.title ? slugify(film.title) : film.id);
    if (!slug || seenFilmSlugs.has(slug)) continue;
    seenFilmSlugs.add(slug);

    const lastmod = formatDateToYMD(film.updatedAt || film.createdAt || film.createTime, '');
    items.push({
      link: `${BASE_URL}/film/${encodeURIComponent(slug)}`,
      title: film.title || 'Film',
      metaDescription: '',
      type: 'Film/Series/Animation',
      lastmod,
      changefreq: 'monthly',
      priority: '0.9',
    });
  }

  return { items, rawArticles, rawFilms };
}

const HEALTHY_CACHE_CONTROL = 'public, s-maxage=3600, stale-while-revalidate=86400';
const DEGRADED_CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=600';

function sendResponse(
  res: any,
  status: number,
  contentType: string,
  body: string,
  cacheControl: string = HEALTHY_CACHE_CONTROL
) {
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('X-Robots-Tag', 'all');
  if (typeof res.removeHeader === 'function') {
    res.removeHeader('Content-Disposition');
  }
  if (typeof res.status === 'function') {
    return res.status(status).send(body);
  } else {
    res.writeHead(status);
    return res.end(body);
  }
}

/**
 * Serves the validated build-time snapshot (short cache) or, when even that is
 * unusable, 503 + Retry-After so crawlers retry later instead of caching an
 * empty/degraded sitemap for an hour.
 */
function sendDegradedResponse(res: any, isCsv: boolean) {
  if (isCsv) {
    const snapshotCsv = getSnapshotCsv();
    if (snapshotCsv) {
      console.warn('[Live Sitemap] Degraded CSV result, serving snapshot CSV with short cache');
      return sendResponse(
        res,
        200,
        'text/csv; charset=utf-8',
        snapshotCsv,
        DEGRADED_CACHE_CONTROL
      );
    }
  } else {
    const snapshotXml = getSnapshotXml();
    if (snapshotXml) {
      console.warn('[Live Sitemap] Degraded XML result, serving snapshot XML with short cache');
      return sendResponse(
        res,
        200,
        'application/xml; charset=utf-8',
        snapshotXml,
        DEGRADED_CACHE_CONTROL
      );
    }
  }

  console.warn('[Live Sitemap] No valid snapshot available, responding 503');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Retry-After', '300');
  res.setHeader('Cache-Control', 'no-store');
  if (typeof res.removeHeader === 'function') {
    res.removeHeader('Content-Disposition');
  }
  if (typeof res.status === 'function') {
    return res.status(503).send('Service Unavailable');
  } else {
    res.writeHead(503);
    return res.end('Service Unavailable');
  }
}

/**
 * Shared sitemap request handler for Express and Vercel Serverless
 */
export async function handleSitemapRequest(req: any, res: any) {
  const rawUrl = req.url || '/';
  const isCsv =
    req.query?.format === 'csv' ||
    rawUrl.includes('format=csv') ||
    rawUrl.endsWith('.csv') ||
    rawUrl.includes('/sitemap.csv');

  try {
    const live = await generateLiveSitemapItems();

    // A live result is only healthy when both collections were read as arrays
    // and both contain at least one row. Articles/films can legitimately be
    // filtered down to zero URLs, but an empty Firestore collection almost
    // always means the read was degraded, so it must not receive the 1-hour
    // healthy cache header.
    const degraded =
      !Array.isArray(live.rawArticles) ||
      !Array.isArray(live.rawFilms) ||
      live.rawArticles.length === 0 ||
      live.rawFilms.length === 0;

    if (degraded) {
      return sendDegradedResponse(res, isCsv);
    }

    if (isCsv) {
      const csv = buildCsv(live.items);
      return sendResponse(res, 200, 'text/csv; charset=utf-8', csv);
    } else {
      const xml = buildXml(live.items);
      return sendResponse(res, 200, 'application/xml; charset=utf-8', xml);
    }
  } catch (err) {
    console.warn('[Live Sitemap] Error querying Firestore, serving degraded fallback:', err);
    return sendDegradedResponse(res, isCsv);
  }
}

export default async function handler(req: any, res: any) {
  return handleSitemapRequest(req, res);
}
