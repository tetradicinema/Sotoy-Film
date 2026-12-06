/**
 * Crawler-only body for the homepage.
 *
 * The list route already fetches the newest published articles for
 * #seo-lists, so the same array feeds this block without a second Firestore
 * query. Exactly one `<h1>` is emitted, followed by the shared site
 * description, the five editorial hubs, the newest published article links,
 * and the about/legal pages. Every value is escaped before it reaches the
 * HTML, and an empty or failed article fetch still renders the rest.
 */

import { CATEGORY_HUB_LABELS } from '../../content/categoryPages.js';
import { buildArticlePath } from '../../utils/entityPaths.js';
import { isArticleCounted } from '../../utils/categoryIndexing.js';
import { DEFAULT_DESCRIPTION } from '../../utils/seoMetadata.js';
import { escapeHtml } from './metaInjection.js';

export interface HomeBodyArticle {
  id?: string | null;
  slug?: string | null;
  title?: string | null;
  status?: string | null;
  scheduledAt?: unknown;
}

export interface HomeBodyInput {
  /** Newest-first published articles from fetchListCollectionDocuments. */
  articles?: HomeBodyArticle[] | null;
}

export const HOME_BODY_ARTICLE_LIMIT = 20;

/** Hub order matches the React homepage category navigation. */
const HOME_HUB_SLUGS = [
  'movies',
  'series',
  'animation',
  'cinema-gear',
  'film-studies',
] as const;

const HOME_LEGAL_LINKS = [
  { href: '/tentang-kami', label: 'Tentang Kami' },
  { href: '/pedoman-redaksi', label: 'Pedoman Redaksi' },
  { href: '/kebijakan-privasi', label: 'Kebijakan Privasi' },
  { href: '/kontak-bisnis', label: 'Kontak Bisnis' },
] as const;

function toText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function buildCategoryLinks(): string {
  const items = HOME_HUB_SLUGS.map(slug => {
    const label = CATEGORY_HUB_LABELS[slug] || slug;
    return `<li><a href="/kategori/${escapeHtml(slug)}">${escapeHtml(label)}</a></li>`;
  }).join('');

  return `<nav aria-label="Kategori"><h2>Kategori</h2><ul>${items}</ul></nav>`;
}

function buildArticleLinks(articles: HomeBodyArticle[] | null | undefined): string {
  if (!Array.isArray(articles) || articles.length === 0) return '';

  const items = articles
    .filter(article => {
      if (!article || typeof article !== 'object') return false;
      if (!isArticleCounted(article)) return false;
      return Boolean(toText(article.id) || toText(article.slug));
    })
    .slice(0, HOME_BODY_ARTICLE_LIMIT)
    .map(article => {
      const id = toText(article.id);
      const slug = toText(article.slug);
      const href = buildArticlePath({ id: id || slug, slug: slug || undefined });
      const label = toText(article.title) || slug || id;
      return `<li><a href="${escapeHtml(href)}">${escapeHtml(label)}</a></li>`;
    });

  if (items.length === 0) return '';
  return `<h2>Artikel terbaru</h2><ul>${items.join('')}</ul>`;
}

function buildLegalLinks(): string {
  const items = HOME_LEGAL_LINKS.map(
    link => `<li><a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a></li>`
  ).join('');

  return `<nav aria-label="Tentang Sotoy Film"><h2>Tentang Sotoy Film</h2><ul>${items}</ul></nav>`;
}

/** Builds the crawler-visible homepage block for route "/". */
export function buildHomeBodyHtml(input: HomeBodyInput = {}): string {
  const parts: string[] = [
    '<h1>Sotoy Film: Ulasan, Berita, dan Kritik Film</h1>',
    `<p>${escapeHtml(DEFAULT_DESCRIPTION)}</p>`,
    buildCategoryLinks(),
  ];

  const articleLinks = buildArticleLinks(input.articles);
  if (articleLinks) parts.push(articleLinks);

  parts.push(buildLegalLinks());

  return `<main>${parts.join('')}</main>`;
}
