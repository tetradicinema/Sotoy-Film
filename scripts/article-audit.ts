import fs from 'node:fs/promises';
import path from 'node:path';

const SITEMAP_URL = 'https://www.sotoyfilm.my.id/sitemap.xml';
const SITE_ORIGIN = 'https://www.sotoyfilm.my.id';
const USER_AGENT = 'Googlebot';
const DELAY_MS = 300;
const OUT_PATH = path.resolve('data/article-audit.csv');

type ArticleRow = {
  url: string;
  slug: string;
  datePublished: string;
  dateModified: string;
  authorName: string;
  category: string;
  wordCount: number;
  internalLinksInBody: number;
  bacaJugaLinks: number;
  inbound_from_articles: number;
  inbound_from_hubs: number;
  inbound_total: number;
  is_orphan: boolean;
  is_weak: boolean;
  outboundArticleSlugs: string[];
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

function stripTags(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function countWords(text: string): number {
  if (!text) return 0;
  const tokens = text
    .trim()
    .split(/\s+/)
    .filter((t) => /[\p{L}\p{N}]/u.test(t));
  return tokens.length;
}

function extractLocs(xml: string): string[] {
  const locs: string[] = [];
  const re = /<loc>\s*([^<]+?)\s*<\/loc>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    locs.push(decodeXmlEntities(m[1].trim()));
  }
  return locs;
}

function normalizeUrl(raw: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith('#') ||
    trimmed.startsWith('mailto:') ||
    trimmed.startsWith('tel:') ||
    trimmed.startsWith('javascript:')
  ) {
    return null;
  }
  try {
    let u: URL;
    if (trimmed.startsWith('/')) {
      u = new URL(trimmed, SITE_ORIGIN);
    } else {
      u = new URL(trimmed);
    }
    if (u.hostname !== 'www.sotoyfilm.my.id' && u.hostname !== 'sotoyfilm.my.id') {
      return null;
    }
    u.hash = '';
    u.search = '';
    // normalize hostname
    u.hostname = 'www.sotoyfilm.my.id';
    u.protocol = 'https:';
    // strip trailing slash except root
    let pathname = u.pathname.replace(/\/+$/, '');
    if (!pathname) pathname = '/';
    u.pathname = pathname;
    return u.toString();
  } catch {
    return null;
  }
}

function slugFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const m = u.pathname.match(/^\/artikel\/([^/?#]+)/i);
    if (m) return decodeURIComponent(m[1]).trim();
    const parts = u.pathname.split('/').filter(Boolean);
    return parts[parts.length - 1] || '';
  } catch {
    return '';
  }
}

function articleSlugFromHref(href: string): string | null {
  const normalized = normalizeUrl(href);
  if (!normalized) return null;
  try {
    const u = new URL(normalized);
    const m = u.pathname.match(/^\/artikel\/([^/?#]+)/i);
    if (!m) return null;
    return decodeURIComponent(m[1]).trim().toLowerCase();
  } catch {
    return null;
  }
}

function extractJsonLdBlocks(html: string): any[] {
  const blocks: any[] = [];
  const re =
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const raw = m[1].trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) blocks.push(...parsed);
      else blocks.push(parsed);
    } catch {
      // ignore malformed JSON-LD block
    }
  }
  return blocks;
}

function isArticleSchema(obj: any): boolean {
  if (!obj || typeof obj !== 'object') return false;
  const t = obj['@type'];
  const types = Array.isArray(t) ? t : [t];
  return types.some((x) =>
    ['Article', 'NewsArticle', 'BlogPosting', 'ReviewNewsArticle'].includes(
      String(x),
    ),
  );
}

function isBreadcrumbSchema(obj: any): boolean {
  if (!obj || typeof obj !== 'object') return false;
  const t = obj['@type'];
  return t === 'BreadcrumbList' || (Array.isArray(t) && t.includes('BreadcrumbList'));
}

function pickArticleSchema(blocks: any[]): any | null {
  return blocks.find(isArticleSchema) ?? null;
}

function pickBreadcrumbSchema(blocks: any[]): any | null {
  return blocks.find(isBreadcrumbSchema) ?? null;
}

function getAuthorName(articleSchema: any): string {
  if (!articleSchema) return '';
  const a = articleSchema.author;
  if (!a) return '';
  if (typeof a === 'string') return a.trim();
  if (Array.isArray(a)) {
    const names = a
      .map((x: any) => (typeof x === 'string' ? x : x?.name))
      .filter((x: any) => typeof x === 'string' && x.trim());
    return names.join('; ');
  }
  if (typeof a === 'object') return String(a.name || '').trim();
  return '';
}

function getCategory(
  articleSchema: any,
  breadcrumbSchema: any,
): string {
  if (articleSchema) {
    const section = articleSchema.articleSection;
    if (typeof section === 'string' && section.trim()) return section.trim();
    if (Array.isArray(section) && section.length > 0) {
      const first = section.find((s: any) => typeof s === 'string' && s.trim());
      if (first) return String(first).trim();
    }
  }
  if (breadcrumbSchema && Array.isArray(breadcrumbSchema.itemListElement)) {
    const items = breadcrumbSchema.itemListElement
      .map((it: any) => {
        const name = it?.name ?? it?.item?.name ?? '';
        return typeof name === 'string' ? name.trim() : '';
      })
      .filter(Boolean);
    // Typical: [Home, Artikel, <Category>] or [Home, <Category>, <Title>]
    const filtered = items.filter(
      (n: string) =>
        !/^home$/i.test(n) && !/^artikel$/i.test(n) && !/^article$/i.test(n),
    );
    if (filtered.length >= 2) {
      // Usually [Category, Title] -> category is first
      return filtered[0];
    }
    if (filtered.length === 1) return filtered[0];
  }
  return '';
}

function extractArticleBlock(html: string): string {
  // Prefer the SEO article container injected by middleware
  const byId = html.match(
    /<article\b[^>]*id=["']seo-article["'][^>]*>([\s\S]*?)<\/article>/i,
  );
  if (byId) return byId[1];

  // Fallback: first <article>...</article>
  const byTag = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  if (byTag) return byTag[1];

  // Fallback: <main>...</main>
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  if (main) return main[1];

  return html;
}

function removeBacaJugaSection(articleHtml: string): {
  bodyWithoutBacaJuga: string;
  bacaJugaHtml: string;
} {
  // Match a section whose aria-label contains "baca juga" (case-insensitive)
  const re =
    /<section\b[^>]*aria-label=["'][^"']*baca\s+juga[^"']*["'][^>]*>[\s\S]*?<\/section>/gi;
  let bacaJugaHtml = '';
  let m: RegExpExecArray | null;
  while ((m = re.exec(articleHtml)) !== null) {
    bacaJugaHtml += m[0] + '\n';
  }
  const bodyWithoutBacaJuga = articleHtml.replace(re, ' ');
  return { bodyWithoutBacaJuga, bacaJugaHtml };
}

function extractHrefs(html: string): string[] {
  const hrefs: string[] = [];
  const re = /<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    hrefs.push(decodeXmlEntities(m[1].trim()));
  }
  return hrefs;
}

function isInternalHref(href: string): boolean {
  const normalized = normalizeUrl(href);
  return normalized !== null;
}

function csvEscape(value: string | number | boolean): string {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

async function fetchText(url: string, userAgent: string): Promise<string> {
  const res = await fetch(url, {
    headers: {
      'user-agent': userAgent,
      accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'id-ID,id;q=0.9,en;q=0.8',
    },
    redirect: 'follow',
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText} for ${url}`);
  }
  return await res.text();
}

async function main() {
  console.log(`Fetching sitemap: ${SITEMAP_URL}`);
  const sitemapXml = await fetchText(SITEMAP_URL, USER_AGENT);
  const allLocs = extractLocs(sitemapXml);

  const articleUrls = Array.from(
    new Set(
      allLocs
        .map((u) => normalizeUrl(u))
        .filter((u): u is string => Boolean(u))
        .filter((u) => /\/artikel\//i.test(u)),
    ),
  ).sort();

  const hubUrlsFromSitemap = allLocs
    .map((u) => normalizeUrl(u))
    .filter((u): u is string => Boolean(u))
    .filter((u) => {
      try {
        const p = new URL(u).pathname;
        return /^\/kategori(\/|$)/i.test(p);
      } catch {
        return false;
      }
    });

  const hubUrls = Array.from(
    new Set([normalizeUrl(SITE_ORIGIN + '/')!, ...hubUrlsFromSitemap]),
  ).sort();

  console.log(`Found ${articleUrls.length} artikel URLs in sitemap.`);
  console.log(`Found ${hubUrls.length} hub URLs (homepage + /kategori/).`);

  const rows: ArticleRow[] = [];
  const failedFetches: string[] = [];

  // --- Fetch & parse article pages ---
  for (let i = 0; i < articleUrls.length; i++) {
    const url = articleUrls[i];
    const slug = slugFromUrl(url);
    console.log(`[article ${i + 1}/${articleUrls.length}] ${slug}`);

    try {
      const html = await fetchText(url, USER_AGENT);
      const jsonLdBlocks = extractJsonLdBlocks(html);
      const articleSchema = pickArticleSchema(jsonLdBlocks);
      const breadcrumbSchema = pickBreadcrumbSchema(jsonLdBlocks);

      const datePublished = String(articleSchema?.datePublished || '').trim();
      const dateModified = String(articleSchema?.dateModified || '').trim();
      const authorName = getAuthorName(articleSchema);
      const category = getCategory(articleSchema, breadcrumbSchema);

      const articleBlock = extractArticleBlock(html);
      const { bodyWithoutBacaJuga, bacaJugaHtml } =
        removeBacaJugaSection(articleBlock);

      const bodyText = stripTags(bodyWithoutBacaJuga);
      const wordCount = countWords(bodyText);

      const bodyHrefs = extractHrefs(bodyWithoutBacaJuga).filter(isInternalHref);
      const bacaJugaHrefs = extractHrefs(bacaJugaHtml).filter(isInternalHref);

      // Outbound article slugs (from body, excluding baca juga) for inbound computation.
      // Count each target once per source article; ignore self-links.
      const outboundArticleSlugs = Array.from(
        new Set(
          bodyHrefs
            .map(articleSlugFromHref)
            .filter((s): s is string => Boolean(s))
            .filter((s) => s !== slug.trim().toLowerCase()),
        ),
      );

      // Note: "internal links inside the article body" = links in body excluding "Baca juga" block.
      // "Baca juga links" = links inside the Baca juga block.
      rows.push({
        url,
        slug,
        datePublished,
        dateModified,
        authorName,
        category,
        wordCount,
        internalLinksInBody: bodyHrefs.length,
        bacaJugaLinks: bacaJugaHrefs.length,
        inbound_from_articles: 0,
        inbound_from_hubs: 0,
        inbound_total: 0,
        is_orphan: false,
        is_weak: false,
        outboundArticleSlugs,
      });
    } catch (err: any) {
      const msg = err?.message || String(err);
      console.error(`  ERROR: ${msg}`);
      failedFetches.push(`${url} :: ${msg}`);
      rows.push({
        url,
        slug,
        datePublished: '',
        dateModified: '',
        authorName: '',
        category: '',
        wordCount: 0,
        internalLinksInBody: 0,
        bacaJugaLinks: 0,
        inbound_from_articles: 0,
        inbound_from_hubs: 0,
        inbound_total: 0,
        is_orphan: false,
        is_weak: false,
        outboundArticleSlugs: [],
      });
    }

    if (i < articleUrls.length - 1) {
      await sleep(DELAY_MS);
    }
  }

  // --- Fetch hub pages and collect internal /artikel/ links ---
  // Map: hubUrl -> Set of article slugs linked
  const hubLinks = new Map<string, Set<string>>();

  for (let i = 0; i < hubUrls.length; i++) {
    const hubUrl = hubUrls[i];
    console.log(`[hub ${i + 1}/${hubUrls.length}] ${hubUrl}`);
    try {
      const html = await fetchText(hubUrl, USER_AGENT);
      const hrefs = extractHrefs(html);
      const articleSlugs = new Set<string>();
      for (const href of hrefs) {
        const slug = articleSlugFromHref(href);
        if (slug) articleSlugs.add(slug);
      }
      hubLinks.set(hubUrl, articleSlugs);
    } catch (err: any) {
      const msg = err?.message || String(err);
      console.error(`  ERROR: ${msg}`);
      failedFetches.push(`${hubUrl} :: ${msg}`);
      hubLinks.set(hubUrl, new Set());
    }

    if (i < hubUrls.length - 1) {
      await sleep(DELAY_MS);
    }
  }

  // --- Compute inbound links ---
  const inboundFromArticles = new Map<string, number>();
  const inboundFromHubs = new Map<string, number>();
  for (const row of rows) {
    const key = row.slug.trim().toLowerCase();
    inboundFromArticles.set(key, 0);
    inboundFromHubs.set(key, 0);
  }

  // From other articles
  for (const row of rows) {
    const sourceSlug = row.slug.trim().toLowerCase();
    const uniqueTargets = new Set(row.outboundArticleSlugs);
    for (const target of uniqueTargets) {
      if (target === sourceSlug) continue; // ignore self-links
      if (!inboundFromArticles.has(target)) continue; // only count links to articles in our audit set
      inboundFromArticles.set(target, (inboundFromArticles.get(target) || 0) + 1);
    }
  }

  // From hubs (homepage + /kategori/). Count each linking page once per target.
  for (const [, slugs] of hubLinks) {
    for (const target of slugs) {
      if (!inboundFromHubs.has(target)) continue; // only count links to articles in our audit set
      inboundFromHubs.set(target, (inboundFromHubs.get(target) || 0) + 1);
    }
  }

  for (const row of rows) {
    const key = row.slug.trim().toLowerCase();
    const fromArticles = inboundFromArticles.get(key) || 0;
    const fromHubs = inboundFromHubs.get(key) || 0;
    const total = fromArticles + fromHubs;
    row.inbound_from_articles = fromArticles;
    row.inbound_from_hubs = fromHubs;
    row.inbound_total = total;
    row.is_orphan = total === 0;
    row.is_weak = total === 1 || total === 2;
  }

  // --- Write CSV ---
  await fs.mkdir(path.dirname(OUT_PATH), { recursive: true });

  const header = [
    'url',
    'slug',
    'datePublished',
    'dateModified',
    'authorName',
    'category',
    'wordCount',
    'internalLinksInBody',
    'bacaJugaLinks',
    'inbound_from_articles',
    'inbound_from_hubs',
    'inbound_total',
    'is_orphan',
    'is_weak',
  ];

  const lines = [header.join(',')];
  for (const row of rows) {
    lines.push(
      [
        row.url,
        row.slug,
        row.datePublished,
        row.dateModified,
        row.authorName,
        row.category,
        row.wordCount,
        row.internalLinksInBody,
        row.bacaJugaLinks,
        row.inbound_from_articles,
        row.inbound_from_hubs,
        row.inbound_total,
        row.is_orphan,
        row.is_weak,
      ]
        .map(csvEscape)
        .join(','),
    );
  }

  // UTF-8 BOM for Excel friendliness
  await fs.writeFile(OUT_PATH, '\uFEFF' + lines.join('\n') + '\n', 'utf8');

  // --- Summary ---
  const orphans = rows.filter((r) => r.is_orphan);
  const weak = rows.filter((r) => r.is_weak);

  console.log('');
  console.log('=== Article Audit Summary ===');
  console.log(`Total articles: ${rows.length}`);
  console.log(`Orphans (inbound_total == 0): ${orphans.length}`);
  console.log(`Weak (inbound_total == 1 or 2): ${weak.length}`);
  console.log('');
  console.log('Orphan slugs:');
  if (orphans.length === 0) {
    console.log('  (none)');
  } else {
    for (const r of orphans) {
      console.log(`  - ${r.slug}`);
    }
  }
  console.log('');
  console.log('Failed fetches:');
  if (failedFetches.length === 0) {
    console.log('  (none)');
  } else {
    for (const f of failedFetches) {
      console.log(`  - ${f}`);
    }
  }
  console.log('');
  console.log(`Wrote ${rows.length} rows to ${OUT_PATH}`);
  console.log(`Row count: ${rows.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
