/**
 * Crawler-only bodies for the community feed and Watch Next pages.
 *
 * The copy is derived from what the React components actually render:
 * CommunityFeedPage's Untukmu/Mengikuti tabs, Sotoy Leaderboard, and
 * "Etika Berdiskusi di Sotoy Buzz" card; FilmRecommendationsPage's
 * "Pick a mood, pick a platform, press play" header, Surprise me action, and
 * the editorial recommendation rows. No new Firestore query is performed:
 * community article links reuse the list payload already fetched for
 * #seo-lists.
 */

import { CATEGORY_HUB_LABELS } from '../../content/categoryPages.js';
import { buildArticlePath } from '../../utils/entityPaths.js';
import { isArticleCounted } from '../../utils/categoryIndexing.js';
import { escapeHtml } from './metaInjection.js';
import { SITE_NAV_HUB_SLUGS } from './siteChrome.js';

export interface FeatureBodyArticle {
  id?: string | null;
  slug?: string | null;
  title?: string | null;
  status?: string | null;
  scheduledAt?: unknown;
}

export interface CommunityBodyInput {
  /** Published articles already fetched for #seo-lists. */
  articles?: FeatureBodyArticle[] | null;
}

export const COMMUNITY_BODY_H1 = 'Komunitas Film & Diskusi Buzz Sinema';
export const RECOMMENDATIONS_BODY_H1 = 'Rekomendasi Film Sesuai Mood & Platform Streaming';

const COMMUNITY_ARTICLE_LIMIT = 5;

function toText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function buildCommunityArticleLinks(
  articles: FeatureBodyArticle[] | null | undefined
): string {
  if (!Array.isArray(articles) || articles.length === 0) return '';

  const items = articles
    .filter(article => {
      if (!article || typeof article !== 'object') return false;
      if (!isArticleCounted(article)) return false;
      return Boolean(toText(article.id) || toText(article.slug));
    })
    .slice(0, COMMUNITY_ARTICLE_LIMIT)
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

function buildHubLinks(): string {
  const items = SITE_NAV_HUB_SLUGS.map(slug => {
    const label = CATEGORY_HUB_LABELS[slug] || slug;
    return `<li><a href="/kategori/${escapeHtml(slug)}">${escapeHtml(label)}</a></li>`;
  }).join('');

  return `<nav aria-label="Jelajahi kategori"><h2>Jelajahi kategori</h2><ul>${items}</ul></nav>`;
}

/** Crawler body for /komunitas. */
export function buildCommunityBodyHtml(input: CommunityBodyInput = {}): string {
  const parts: string[] = [
    `<h1>${escapeHtml(COMMUNITY_BODY_H1)}</h1>`,
    '<p>Sotoy Buzz adalah ruang diskusi terbuka untuk warga Sotoy Film, dengan feed Untukmu, plus Mengikuti setelah masuk, berisi postingan Buzz, reaksi, dan balasan seputar film, series, dan pop culture.</p>',
    '<p>Halaman ini juga menampilkan Sotoy Leaderboard, papan peringkat warga teraktif, serta panduan etika berdiskusi: tandai #spoiler saat membahas plot twist, hargai perbedaan selera, dan tag film atau artikel terkait.</p>',
  ];

  const articleLinks = buildCommunityArticleLinks(input.articles);
  if (articleLinks) parts.push(articleLinks);

  return `<article>${parts.join('')}</article>`;
}

/** Crawler body for /rekomendasi-film (Watch Next). */
export function buildRecommendationsBodyHtml(): string {
  return `<article><h1>${escapeHtml(
    RECOMMENDATIONS_BODY_H1
  )}</h1><p>Pilih mood, pilih platform, tekan play — dari tontonan santai sampai film yang bikin mikir.</p><p>Watch Next mengumpulkan rekomendasi film dari kurasi redaksi — Press Play Tonight, Date Night, Sorted, Hidden in Plain Sight, dan Under 100 Minutes — lengkap dengan filter mood dan platform streaming.</p><p>Tombol Surprise me memilih satu film acak dari hasil yang sedang tampil.</p>${buildHubLinks()}</article>`;
}
