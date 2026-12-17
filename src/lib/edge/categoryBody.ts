/**
 * Crawler-only body for category hubs and sub-category pages.
 *
 * The same shared category copy that the React page renders feeds this module,
 * so bots always see the hub intro, the sub-category links, and the newest
 * published article links. Only allowlisted fields are rendered and every value
 * is escaped before it reaches the HTML.
 */

import {
  CATEGORY_SUB_LABELS,
  CATEGORY_SLUGS,
  type CategoryContent,
} from '../../content/categoryPages.js';
import { buildArticlePath } from '../../utils/entityPaths.js';
import { escapeHtml } from './metaInjection.js';

export interface CategoryBodyArticle {
  id?: string | null;
  slug?: string | null;
  title?: string | null;
}

export interface CategoryBodySubCategory {
  slug: string;
  label: string;
  count?: number;
}

export interface CategoryBodyInput {
  content: CategoryContent;
  /** Optional counts keyed by sub slug, used only for the visible pill text. */
  subCategoryCounts?: Record<string, number>;
  articles?: CategoryBodyArticle[];
}

const CATEGORY_BODY_ARTICLE_LIMIT = 300;

function toText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function buildSubCategoryLinks(content: CategoryContent): string {
  const subSlugs = CATEGORY_SLUGS[content.hubSlug] || [];
  if (subSlugs.length === 0) return '';

  const items = subSlugs
    .map(slug => {
      const key = `${content.hubSlug}/${slug}`;
      const label = CATEGORY_SUB_LABELS[key] || slug;
      return `<li><a href="/kategori/${escapeHtml(content.hubSlug)}/${escapeHtml(
        slug
      )}">${escapeHtml(label)}</a></li>`;
    })
    .join('');

  return `<nav aria-label="Sub-kategori ${escapeHtml(
    content.displayName
  )}"><ul>${items}</ul></nav>`;
}

function buildArticleLinks(articles: CategoryBodyArticle[] | undefined): string {
  if (!Array.isArray(articles) || articles.length === 0) return '';

  const items = articles
    .slice(0, CATEGORY_BODY_ARTICLE_LIMIT)
    .map(article => {
      if (!article || typeof article !== 'object') return '';
      const id = toText(article.id);
      const slug = toText(article.slug);
      if (!id && !slug) return '';
      const href = buildArticlePath({ id: id || slug, slug: slug || undefined });
      const label = toText(article.title) || slug || id;
      return `<li><a href="${escapeHtml(href)}">${escapeHtml(label)}</a></li>`;
    })
    .filter(Boolean);

  if (items.length === 0) return '';
  return `<h2>Artikel terbaru</h2><ul>${items.join('')}</ul>`;
}

/**
 * Builds the crawler-visible category block. Exactly one `<h1>` is emitted:
 * the hub display name on a hub, or the sub-category display name on a sub
 * page. Hub intros are only rendered on hubs, matching the React page.
 */
export function buildCategoryBodyHtml(input: CategoryBodyInput): string {
  const content = input?.content;
  if (!content || typeof content !== 'object') return '';

  const parts: string[] = [`<h1>${escapeHtml(content.displayName)}</h1>`];

  if (!content.subCategorySlug) {
    for (const paragraph of content.intro || []) {
      const text = toText(paragraph);
      if (text) parts.push(`<p>${escapeHtml(text)}</p>`);
    }
    const subLinks = buildSubCategoryLinks(content);
    if (subLinks) parts.push(subLinks);
  }

  const articleLinks = buildArticleLinks(input.articles);
  if (articleLinks) parts.push(articleLinks);

  return `<article>${parts.join('')}</article>`;
}
