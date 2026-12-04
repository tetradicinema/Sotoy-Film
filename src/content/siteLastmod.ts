/**
 * Stable lastmod dates for static pages, derived from the last git commit that
 * touched each page source (`git log -1 --format=%cs -- <source>`).
 *
 * Sitemap builders must not stamp "today" on pages that did not change: a fake
 * freshness signal trains crawlers to ignore lastmod. Update a date only when
 * the corresponding page source actually changes.
 *
 * Sources:
 * - /                          -> src/components/Home/*.tsx (2026-11-18)
 * - /rekomendasi-film          -> src/components/Pages/FilmRecommendationsPage.tsx
 * - /komunitas                 -> src/components/Pages/CommunityFeedPage.tsx
 * - /panduan-leaderboard       -> src/components/Pages/LeaderboardGuidePage.tsx
 * - /tentang-kami, /about-us   -> src/components/Pages/AboutUsPage.tsx
 * - /pedoman-redaksi           -> src/components/Pages/EditorialGuidelinesPage.tsx
 * - /kebijakan-privasi, alias  -> src/components/Pages/PrivacyPolicyPage.tsx
 * - /syarat-ketentuan, alias   -> src/components/Pages/TermsPage.tsx
 * - /kontak-bisnis, alias      -> src/components/Pages/BusinessInquiriesPage.tsx
 * - /gabung-kritikus, alias    -> src/components/Pages/CriticSubmissionPage.tsx
 * - /kriteria-kritikus, alias  -> src/components/Pages/CriticCriteriaPage.tsx
 */
export const STATIC_PAGE_LASTMOD: Record<string, string> = {
  '/': '2026-11-18',
  '/rekomendasi-film': '2026-11-18',
  '/komunitas': '2026-11-29',
  '/panduan-leaderboard': '2026-10-20',
  '/tentang-kami': '2026-11-28',
  '/about-us': '2026-11-28',
  '/pedoman-redaksi': '2026-11-28',
  '/kebijakan-privasi': '2026-11-28',
  '/privacy-policy': '2026-11-28',
  '/syarat-ketentuan': '2026-10-05',
  '/terms-conditions': '2026-10-05',
  '/kontak-bisnis': '2026-12-02',
  '/business-inquiries': '2026-12-02',
  '/gabung-kritikus': '2026-10-05',
  '/critic-submission': '2026-10-05',
  '/kriteria-kritikus': '2026-10-05',
  '/critic-criteria': '2026-10-05',
};

/** Falls back to the home-page date for an unmapped static route. */
export function getStaticPageLastmod(path: string): string {
  return STATIC_PAGE_LASTMOD[path] || STATIC_PAGE_LASTMOD['/'];
}
