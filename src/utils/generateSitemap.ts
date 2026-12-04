import { collection, getDocs, Firestore } from 'firebase/firestore';
import { slugify } from './slugify';
import { hasFilmEditorialValue } from './filmIndexing';
import { getStaticPageLastmod } from '../content/siteLastmod';
import {
  CATEGORY_CONTENT,
  CATEGORY_SLUGS,
  normalizeCategorySlug,
} from '../content/categoryPages';
import {
  countArticlesByCategory,
  isArticleCounted,
  selectIndexableCategories,
} from './categoryIndexing';


interface SitemapUrl {
  loc: string;
  lastmod?: string;
  changefreq?: 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'never';
  priority?: string;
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

/**
 * Generates a compliant XML sitemap from Firestore data
 */
function toYMD(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return '';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().split('T')[0];
}

export async function generateSitemapXml(db: Firestore): Promise<string> {
  const baseUrl = 'https://www.sotoyfilm.my.id';
  const nowMs = Date.now();

  const staticUrl = (
    path: string,
    changefreq: SitemapUrl['changefreq'],
    priority: string
  ): SitemapUrl => ({
    loc: `${baseUrl}${path}`,
    lastmod: getStaticPageLastmod(path),
    changefreq,
    priority,
  });

  const urls: SitemapUrl[] = [
    staticUrl('/', 'daily', '1.0'),
    staticUrl('/rekomendasi-film', 'weekly', '0.8'),
    staticUrl('/komunitas', 'daily', '0.8'),
    staticUrl('/panduan-leaderboard', 'monthly', '0.6'),
    staticUrl('/tentang-kami', 'monthly', '0.5'),
    staticUrl('/kebijakan-privasi', 'monthly', '0.5'),
    staticUrl('/syarat-ketentuan', 'monthly', '0.5'),
    staticUrl('/kontak-bisnis', 'monthly', '0.5'),
    staticUrl('/gabung-kritikus', 'monthly', '0.5'),
    staticUrl('/kriteria-kritikus', 'monthly', '0.5'),
  ];

  const seenArticleSlugs = new Set<string>();
  const seenFilmSlugs = new Set<string>();
  const publishedArticles: Record<string, any>[] = [];
  let articlesReadOk = false;

  // Fetch Articles
  try {
    const articlesSnap = await getDocs(collection(db, 'articles'));
    articlesReadOk = true;
    articlesSnap.forEach((doc) => {
      const data = doc.data();
      // Same public filter as the client and edge: drafts/trash never count,
      // and a scheduled article only counts once scheduledAt has passed.
      if (!isArticleCounted(data, nowMs)) return;

      publishedArticles.push(data);

      const slug = data.slug || (data.title ? slugify(data.title) : doc.id);
      if (!slug || seenArticleSlugs.has(slug)) return;
      seenArticleSlugs.add(slug);

      urls.push({
        loc: `${baseUrl}/artikel/${encodeURIComponent(slug)}`,
        lastmod: toYMD(data.updatedAt) || toYMD(data.publishedAtTimestamp) || toYMD(data.publishedAt),
        changefreq: 'weekly',
        priority: '0.8',
      });
    });
  } catch (error) {
    console.error('Sitemap: Failed to fetch articles', error);
  }

  // Category hubs/sub-pages: conditional on published counts. When the article
  // read failed, counts are unavailable, so fail open and keep every category.
  const counts = articlesReadOk
    ? countArticlesByCategory(publishedArticles, normalizeCategorySlug)
    : { hubs: {} as Record<string, number>, subs: {} as Record<string, number> };
  // Strict when the article read succeeded; fail open only when it did not.
  const selection = selectIndexableCategories(counts, CATEGORY_SLUGS, articlesReadOk);
  const categoryLastmods: Record<string, string> = {};

  if (articlesReadOk) {
    for (const article of publishedArticles) {
      const hub = normalizeCategorySlug(article.category);
      if (!hub) continue;
      const sub =
        typeof article.subCategory === 'string'
          ? article.subCategory.trim().toLowerCase()
          : '';
      const date =
        toYMD(article.updatedAt) ||
        toYMD(article.publishedAtTimestamp) ||
        toYMD(article.publishedAt) ||
        toYMD(article.createdAt);
      if (!date) continue;
      const keys = sub ? [hub, `${hub}/${sub}`] : [hub];
      for (const key of keys) {
        if (!categoryLastmods[key] || date > categoryLastmods[key]) {
          categoryLastmods[key] = date;
        }
      }
    }
  }

  for (const hub of selection.hubs) {
    const hubContent = CATEGORY_CONTENT[hub];
    if (!hubContent) continue;

    urls.push({
      loc: `${baseUrl}/kategori/${hub}`,
      lastmod: categoryLastmods[hub] || undefined,
      changefreq: 'weekly',
      priority: '0.7',
    });

    for (const sub of selection.subs[hub] || []) {
      const key = `${hub}/${sub}`;
      const subContent = CATEGORY_CONTENT[key];
      if (!subContent) continue;

      urls.push({
        loc: `${baseUrl}/kategori/${hub}/${sub}`,
        lastmod: categoryLastmods[key] || undefined,
        changefreq: 'weekly',
        priority: '0.6',
      });
    }
  }

  // Fetch Films
  try {
    const filmsSnap = await getDocs(collection(db, 'films'));
    filmsSnap.forEach((doc) => {
      const data = doc.data();
      // Only films with real editorial evidence are indexable.
      if (!hasFilmEditorialValue(data)) return;
      if (data.title) {
        const filmSlug = data.slug || slugify(data.title) || doc.id;
        if (!filmSlug || seenFilmSlugs.has(filmSlug)) return;
        seenFilmSlugs.add(filmSlug);

        urls.push({
          loc: `${baseUrl}/film/${encodeURIComponent(filmSlug)}`,
          lastmod: toYMD(data.updatedAt) || toYMD(data.createdAt) || undefined,
          changefreq: 'monthly',
          priority: '0.9',
        });
      }
    });
  } catch (error) {
    console.error('Sitemap: Failed to fetch films', error);
  }



  // Generate XML
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
  
  urls.forEach((url) => {
    xml += '  <url>\n';
    xml += `    <loc>${escapeXml(url.loc)}</loc>\n`;
    if (url.lastmod) xml += `    <lastmod>${escapeXml(url.lastmod)}</lastmod>\n`;
    if (url.changefreq) xml += `    <changefreq>${escapeXml(url.changefreq)}</changefreq>\n`;
    if (url.priority) xml += `    <priority>${escapeXml(url.priority)}</priority>\n`;
    xml += '  </url>\n';
  });

  xml += '</urlset>\n';
  return xml;
}
