import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { initializeApp, deleteApp } from 'firebase/app';
import { getFirestore, collection, getDocs, terminate } from 'firebase/firestore';
import { buildAuthorSitemapEntries } from '../src/lib/edge/authorSitemap';
import { hasFilmEditorialValue } from '../src/utils/filmIndexing';
import { getStaticPageLastmod } from '../src/content/siteLastmod';
import {
  CATEGORY_CONTENT,
  CATEGORY_SLUGS,
  normalizeCategorySlug,
} from '../src/content/categoryPages';
import {
  countArticlesByCategory,
  selectIndexableCategories,
} from '../src/utils/categoryIndexing';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function slugify(text: string): string {
  if (!text) return '';
  return text
    .toString()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // strip diacritics (e.g. ō -> o)
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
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

function formatDateToYMD(val: any, fallbackDate: string = ''): string {
  if (!val) {
    return fallbackDate;
  }
  if (typeof val === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      // Validate year is not ancient (e.g. >= 2020 for website lastmod)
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

interface SitemapEntry {
  loc: string;
  lastmod?: string;
  changefreq: 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'never';
  priority: string;
}

/** Static entries use the last git commit date of each page source. */
function staticEntry(
  path: string,
  changefreq: SitemapEntry['changefreq'],
  priority: string
): SitemapEntry {
  return {
    loc: `https://www.sotoyfilm.my.id${path}`,
    lastmod: getStaticPageLastmod(path),
    changefreq,
    priority,
  };
}

/**
 * Category entries are appended after the article scan. When Firestore is
 * unavailable, counts are unknown and the rule fails open: keep every hub/sub
 * so a degraded build does not deindex real pages.
 */
function buildCategoryEntries(
  articles: any[],
  failOpen: boolean
): SitemapEntry[] {
  const counts = failOpen
    ? { hubs: {} as Record<string, number>, subs: {} as Record<string, number> }
    : countArticlesByCategory(articles, normalizeCategorySlug);
  // One shared decision for every builder: strict when counts are known,
  // fail open only when the article read itself failed.
  const selection = selectIndexableCategories(counts, CATEGORY_SLUGS, !failOpen);
  const lastmods: Record<string, string> = {};

  if (!failOpen) {
    for (const article of articles) {
      if (article.status === 'trash' || article.status === 'draft') continue;
      if (article.status === 'scheduled') {
        if (!article.scheduledAt) continue;
        const scheduledTime = new Date(article.scheduledAt).getTime();
        if (isNaN(scheduledTime) || scheduledTime > Date.now()) continue;
      }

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
  }

  const entries: SitemapEntry[] = [];
  for (const hub of selection.hubs) {
    const hubContent = CATEGORY_CONTENT[hub];
    if (!hubContent) continue;

    const hubEntry: SitemapEntry = {
      loc: `https://www.sotoyfilm.my.id/kategori/${hub}`,
      changefreq: 'weekly',
      priority: '0.7',
    };
    if (lastmods[hub]) hubEntry.lastmod = lastmods[hub];
    entries.push(hubEntry);

    for (const sub of selection.subs[hub] || []) {
      const key = `${hub}/${sub}`;
      const subContent = CATEGORY_CONTENT[key];
      if (!subContent) continue;

      const subEntry: SitemapEntry = {
        loc: `https://www.sotoyfilm.my.id/kategori/${hub}/${sub}`,
        changefreq: 'weekly',
        priority: '0.6',
      };
      if (lastmods[key]) subEntry.lastmod = lastmods[key];
      entries.push(subEntry);
    }
  }

  return entries;
}

async function run() {
  console.log('[Sitemap Builder] Starting build-time static sitemap generation...');
  const baseUrl = 'https://www.sotoyfilm.my.id';
  const nowMs = Date.now();

  // 1. Static Core Routes (no /panduan: it is noindex, follow).
  const entries: SitemapEntry[] = [
    staticEntry('/', 'daily', '1.0'),
    staticEntry('/rekomendasi-film', 'weekly', '0.8'),
    staticEntry('/komunitas', 'daily', '0.8'),
    staticEntry('/tentang-kami', 'monthly', '0.5'),
    staticEntry('/pedoman-redaksi', 'monthly', '0.5'),
    staticEntry('/kebijakan-privasi', 'monthly', '0.5'),
    staticEntry('/syarat-ketentuan', 'monthly', '0.5'),
    staticEntry('/kontak-bisnis', 'monthly', '0.5'),
    staticEntry('/gabung-kritikus', 'monthly', '0.5'),
    staticEntry('/kriteria-kritikus', 'monthly', '0.5'),
  ];

  const seenArticleSlugs = new Set<string>();
  const seenFilmSlugs = new Set<string>();
  const publishedArticlesForAuthors: any[] = [];
  const publishedArticlesForCategories: any[] = [];
  let articlesCount = 0;
  let filmsCount = 0;

  let app: any = null;
  let db: any = null;
  let isOfflineFallback = false;

  try {
    // 2. Connect to Firestore using client configuration (Read-only)
    const configPath = path.join(rootDir, 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) {
      console.warn(`[Sitemap Builder] Config not found at: ${configPath}. Falling back to static catalog entries.`);
      isOfflineFallback = true;
    } else {
      const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      app = initializeApp(firebaseConfig, `sitemap-builder-${Date.now()}`);
      db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }

    if (db) {
      // 3. Fetch Published Articles from Firestore
      console.log('[Sitemap Builder] Querying articles from Firestore...');
      const articlesCol = collection(db, 'articles');
      const articlesSnap = await getDocs(articlesCol);

      articlesSnap.forEach(docSnap => {
        const article = docSnap.data();
        if (article.status === 'trash' || article.status === 'draft') return;
        if (article.status === 'scheduled') {
          if (!article.scheduledAt) return;
          const schedTime = new Date(article.scheduledAt).getTime();
          if (isNaN(schedTime) || schedTime > nowMs) return;
        }

        // One entry per distinct author among published articles; no user
        // documents are fetched, matching api/sitemap.ts exactly.
        publishedArticlesForAuthors.push(article);
        publishedArticlesForCategories.push(article);

        const slug = article.slug || article.id || docSnap.id;
        if (!slug || seenArticleSlugs.has(slug)) return;

        seenArticleSlugs.add(slug);
        const lastmod = formatDateToYMD(article.updatedAt || article.publishedAtTimestamp || article.publishedAt || article.createdAt, '');
        const entry: SitemapEntry = {
          loc: `${baseUrl}/artikel/${encodeURIComponent(slug)}`,
          changefreq: 'weekly',
          priority: '0.8',
        };
        if (lastmod) {
          entry.lastmod = lastmod;
        }
        entries.push(entry);
        articlesCount++;
      });
    }

    console.log(`[Sitemap Builder] Indexed ${articlesCount} published articles.`);

    const authorEntries = buildAuthorSitemapEntries(
      publishedArticlesForAuthors,
      baseUrl,
      formatDateToYMD
    ).map(author => ({
      loc: author.loc,
      lastmod: author.lastmod,
      changefreq: 'weekly' as const,
      priority: '0.6',
    }));
    entries.push(...authorEntries);
    console.log(`[Sitemap Builder] Indexed ${authorEntries.length} public authors.`);

    if (db) {
      // 4. Fetch Films Catalog from Firestore
      console.log('[Sitemap Builder] Querying films catalog from Firestore...');
      const filmsCol = collection(db, 'films');
      const filmsSnap = await getDocs(filmsCol);

      filmsSnap.forEach(docSnap => {
        const film = docSnap.data();
        const docId = docSnap.id;

        // TMDB-derived pages stay out of the index unless the film has real
        // editorial evidence (same predicate as the edge/client robots tag).
        if (!hasFilmEditorialValue(film)) return;

        const slug = film.slug || slugify(film.title) || docId;

        if (!slug || seenFilmSlugs.has(slug)) return;

        seenFilmSlugs.add(slug);
        const lastmod = formatDateToYMD(film.updatedAt || film.createdAt, '');
        const entry: SitemapEntry = {
          loc: `${baseUrl}/film/${encodeURIComponent(slug)}`,
          changefreq: 'monthly',
          priority: '0.9',
        };
        if (lastmod) {
          entry.lastmod = lastmod;
        }
        entries.push(entry);
        filmsCount++;
      });
    }

    console.log(`[Sitemap Builder] Indexed ${filmsCount} films.`);
  } catch (dbError: any) {
    const errorMsg = dbError?.message || String(dbError);
    const isQuotaExceeded = errorMsg.includes('Quota limit exceeded') || errorMsg.includes('quota') || dbError?.code === 'resource-exhausted';

    if (isQuotaExceeded) {
      console.log('[Sitemap Builder] Info: Firestore quota limit exceeded (Free Tier). Gracefully falling back to build-time offline static catalog.');
    } else {
      console.log(`[Sitemap Builder] Info: Firestore offline or unreachable (${errorMsg}). Gracefully falling back to build-time offline static catalog.`);
    }

    isOfflineFallback = true;
    // In offline fallback, no film URLs are added
    filmsCount = 0;
  } finally {
    try {
      if (db) await terminate(db);
      if (app) await deleteApp(app);
    } catch {
      // ignore
    }
  }

  // Category hubs/sub-pages: conditional when the article scan succeeded,
  // fail-open (all categories, no lastmod) when Firestore was unreachable.
  const categoryEntries = buildCategoryEntries(
    publishedArticlesForCategories,
    isOfflineFallback
  );
  entries.push(...categoryEntries);
  console.log(`[Sitemap Builder] Indexed ${categoryEntries.length} category pages.`);

  // 5. Construct XML string with standard compliant tags & XML entity escaping
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n';
  xml += '        xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"\n';
  xml += '        xsi:schemaLocation="http://www.sitemaps.org/schemas/sitemap/0.9 http://www.sitemaps.org/schemas/sitemap/0.9/sitemap.xsd">\n';

  for (const item of entries) {
    xml += '  <url>\n';
    xml += `    <loc>${escapeXml(item.loc)}</loc>\n`;
    if (item.lastmod) {
      xml += `    <lastmod>${escapeXml(item.lastmod)}</lastmod>\n`;
    }
    xml += `    <changefreq>${escapeXml(item.changefreq)}</changefreq>\n`;
    xml += `    <priority>${escapeXml(item.priority)}</priority>\n`;
    xml += '  </url>\n';
  }
  xml += '</urlset>\n';

  // 7. Write only the snapshot served by the API fallback
  const dataDir = path.join(rootDir, 'data');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const sitemapDest = path.join(dataDir, 'sitemap-snapshot.xml');
  const totalUrls = entries.length;

  if (isOfflineFallback && fs.existsSync(sitemapDest)) {
    const existingContent = fs.readFileSync(sitemapDest, 'utf-8');
    const existingUrlCount = (existingContent.match(/<url>/g) || []).length;
    if (existingUrlCount > totalUrls) {
      console.warn(`[Sitemap Builder] WARNING: Firestore cannot be read (offline fallback). Existing ${sitemapDest} has ${existingUrlCount} URLs which is more than fallback generated ${totalUrls} URLs. Keeping existing sitemap file.`);
      console.log(`[Sitemap Builder] Generated fallback counts: ${articlesCount} articles, ${filmsCount} films, ${totalUrls} total URLs.`);
      return;
    }
  }

  fs.writeFileSync(sitemapDest, xml, 'utf-8');

  // Static copy served straight from the CDN (no serverless function, no Firestore read at
  // request time). Used to test whether Google can read a fast static sitemap. Only written
  // from a real Firestore read; refreshed on every deploy.
  if (!isOfflineFallback) {
    const publicDir = path.join(rootDir, 'public');
    if (!fs.existsSync(publicDir)) fs.mkdirSync(publicDir, { recursive: true });
    fs.writeFileSync(path.join(publicDir, 'sitemap-static.xml'), xml, 'utf-8');
  }

  console.log(`[Sitemap Builder] Successfully wrote ${totalUrls} URLs (${articlesCount} articles, ${filmsCount} films) to ${sitemapDest}`);

}

run().catch(err => {
  console.error('[Sitemap Builder] Fatal error:', err);
  process.exit(1);
});
