/**
 * Crawler-only site chrome shared by every indexable bot body.
 *
 * The navigation lists the homepage plus the five editorial hubs (labels come
 * from the shared category copy). The footer mirrors the public links in
 * Footer.tsx, but only routes that are indexable in
 * STATIC_ROUTE_METADATA_CONFIG: /film-database and /panduan are intentionally
 * omitted because both are noindex.
 *
 * Plain string building only: no React, no DOM, no side effects. The chrome
 * never emits an <h1> (or any heading), so the page body keeps exactly one.
 */

import { CATEGORY_HUB_LABELS } from '../../content/categoryPages.js';
import { escapeHtml } from './metaInjection.js';

export interface SiteChromeLink {
  href: string;
  label: string;
}

/** Hub order matches the homepage category navigation and the footer. */
export const SITE_NAV_HUB_SLUGS = [
  'movies',
  'series',
  'animation',
  'cinema-gear',
  'film-studies',
] as const;

export const SITE_NAV_LINKS: readonly SiteChromeLink[] = [
  { href: '/', label: 'Beranda' },
  ...SITE_NAV_HUB_SLUGS.map(slug => ({
    href: `/kategori/${slug}`,
    label: CATEGORY_HUB_LABELS[slug] || slug,
  })),
];

/**
 * Public Footer.tsx links that are indexable. Keep this list in sync with the
 * real footer; scripts/test-middleware.ts fails when the two drift apart.
 */
export const SITE_FOOTER_LINKS: readonly SiteChromeLink[] = [
  { href: '/tentang-kami', label: 'Tentang Kami' },
  { href: '/pedoman-redaksi', label: 'Pedoman Redaksi' },
  { href: '/kebijakan-privasi', label: 'Kebijakan Privasi' },
  { href: '/kontak-bisnis', label: 'Kontak Bisnis' },
  { href: '/syarat-ketentuan', label: 'Syarat & Ketentuan' },
  { href: '/rekomendasi-film', label: 'Rekomendasi Film' },
  { href: '/komunitas', label: 'Komunitas' },
  { href: '/kriteria-kritikus', label: 'Kriteria Kritikus' },
  { href: '/gabung-kritikus', label: 'Gabung Jadi Kritikus' },
];

function renderLinkList(links: readonly SiteChromeLink[]): string {
  return `<ul>${links
    .map(
      link =>
        `<li><a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a></li>`
    )
    .join('')}</ul>`;
}

/** Navigation block injected before the crawler body. */
export function buildSiteNavHtml(): string {
  return `<nav aria-label="Navigasi situs">${renderLinkList(SITE_NAV_LINKS)}</nav>`;
}

/** Footer block injected after the crawler body. */
export function buildSiteFooterHtml(): string {
  return `<footer aria-label="Footer situs">${renderLinkList(SITE_FOOTER_LINKS)}</footer>`;
}

/**
 * Wraps a crawler body with the shared site chrome. An empty body is left
 * untouched so noindex/failed branches never gain navigation by accident.
 */
export function withSiteChrome(bodyHtml: string): string {
  if (!bodyHtml) return bodyHtml;
  return `${buildSiteNavHtml()}${bodyHtml}${buildSiteFooterHtml()}`;
}
