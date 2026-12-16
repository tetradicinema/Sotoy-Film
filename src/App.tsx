import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/react";
import React, { useEffect, useRef, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom';
import { HelmetProvider } from '@dr.pogodin/react-helmet';
import { SEOHead } from './components/SEO/SEOHead';
import { initAnalytics, trackPageView, isExcludedAnalyticsRoute } from './lib/analytics';
import { initClarity, syncClarityRoute } from './lib/clarity';
import { getConsentState, subscribeToConsent, type ConsentState } from './lib/analyticsConsent';
import { isCookieConsentBannerVisible } from './utils/cookieConsentVisibility';
import { AppProvider, useApp } from './context/AppContext';
import { CookieConsentBanner } from './components/CookieConsentBanner';
import { Navbar } from './components/Navigation/Navbar';
import { Footer } from './components/Navigation/Footer';
import { HeroSection } from './components/Home/HeroSection';
import { FeaturedNews } from './components/Home/FeaturedNews';
import { HomeFilmRecommendations } from './components/Home/HomeFilmRecommendations';
import { HomeStreamingBlock } from './components/Home/HomeStreamingBlock';
import { HomeFilmIndonesiaBlock } from './components/Home/HomeFilmIndonesiaBlock';
import { HomeWatchlistsBlock } from './components/Home/HomeWatchlistsBlock';
import { HomeCinemaGearBlock } from './components/Home/HomeCinemaGearBlock';
import { HomeReviewsBlock } from './components/Home/HomeReviewsBlock';
import { HomeAnimationNewsBlock } from './components/Home/HomeAnimationNewsBlock';
import { HomeFilmStudiesBlock } from './components/Home/HomeFilmStudiesBlock';
import { HomeExploreBlock } from './components/Home/HomeExploreBlock';
import { EditorialSidebar } from './components/Common/EditorialSidebar';
import { HomeBlockKey } from './types';
import {
  resolveBlockOrder,
  resolveHiddenBlocks,
  resolveSidebarWidgetOrder,
  getCachedHomepageLayout,
} from './utils/homepageConfigHelper';
import { EmailVerificationBanner } from './components/Common/EmailVerificationBanner';
import { MobileBottomNav } from './components/Navigation/MobileBottomNav';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Sparkles, CheckCircle, X } from 'lucide-react';

// Code-split large/rarely-visited dashboard and admin modules
const AdminDashboard = React.lazy(() =>
  import('./components/Admin/AdminDashboard').then(m => ({ default: m.AdminDashboard }))
);
const WriterDashboard = React.lazy(() =>
  import('./components/Writer/WriterDashboard').then(m => ({ default: m.WriterDashboard }))
);
const CriticDashboard = React.lazy(() =>
  import('./components/Critic/CriticDashboard').then(m => ({ default: m.CriticDashboard }))
);
const CMSPage = React.lazy(() =>
  import('./components/Pages/CMSPage').then(m => ({ default: m.CMSPage }))
);
const AdminHomepageSectionsPage = React.lazy(() =>
  import('./components/Pages/AdminHomepageSectionsPage').then(m => ({ default: m.AdminHomepageSectionsPage }))
);
// Code-split the article editor page (pulls in @tiptap editor runtime)
const WriteArticlePage = React.lazy(() =>
  import('./components/Pages/WriteArticlePage').then(m => ({ default: m.WriteArticlePage }))
);

// Route-level code splitting for page views so first paint only ships the home shell
const CategoryPage = React.lazy(() =>
  import('./components/Pages/CategoryPage').then(m => ({ default: m.CategoryPage }))
);
const FilmDatabasePage = React.lazy(() =>
  import('./components/Pages/FilmDatabasePage').then(m => ({ default: m.FilmDatabasePage }))
);
const FilmDetailPage = React.lazy(() =>
  import('./components/Pages/FilmDetailPage').then(m => ({ default: m.FilmDetailPage }))
);
const PersonPage = React.lazy(() =>
  import('./components/Pages/PersonPage').then(m => ({ default: m.PersonPage }))
);
const PeoplePage = React.lazy(() =>
  import('./components/Pages/PeoplePage').then(m => ({ default: m.PeoplePage }))
);

const FranchisePage = React.lazy(() =>
  import('./components/Pages/FranchisePage').then(m => ({ default: m.FranchisePage }))
);
const FilmSeasonsPage = React.lazy(() =>
  import('./components/Pages/FilmSeasonsPage').then(m => ({ default: m.FilmSeasonsPage }))
);
const FilmSeasonPage = React.lazy(() =>
  import('./components/Pages/FilmSeasonPage').then(m => ({ default: m.FilmSeasonPage }))
);
const FilmRecommendationsPage = React.lazy(() =>
  import('./components/Pages/FilmRecommendationsPage').then(m => ({ default: m.FilmRecommendationsPage }))
);
const CommunityFeedPage = React.lazy(() =>
  import('./components/Pages/CommunityFeedPage').then(m => ({ default: m.CommunityFeedPage }))
);
const BuzzDetailPage = React.lazy(() =>
  import('./components/Pages/BuzzDetailPage').then(m => ({ default: m.BuzzDetailPage }))
);
const ArticleDetailPage = React.lazy(() =>
  import('./components/Pages/ArticleDetailPage').then(m => ({ default: m.ArticleDetailPage }))
);
const UserPage = React.lazy(() =>
  import('./components/Pages/UserPage').then(m => ({ default: m.UserPage }))
);
const CollectionDetailPage = React.lazy(() =>
  import('./components/Pages/CollectionDetailPage').then(m => ({ default: m.CollectionDetailPage }))
);
const SettingsPage = React.lazy(() =>
  import('./components/Pages/SettingsPage').then(m => ({ default: m.SettingsPage }))
);
const SearchPage = React.lazy(() =>
  import('./components/Pages/SearchPage').then(m => ({ default: m.SearchPage }))
);
const AboutUsPage = React.lazy(() =>
  import('./components/Pages/AboutUsPage').then(m => ({ default: m.AboutUsPage }))
);
const EditorialGuidelinesPage = React.lazy(() =>
  import('./components/Pages/EditorialGuidelinesPage').then(m => ({
    default: m.EditorialGuidelinesPage,
  }))
);
const PrivacyPolicyPage = React.lazy(() =>
  import('./components/Pages/PrivacyPolicyPage').then(m => ({ default: m.PrivacyPolicyPage }))
);
const TermsPage = React.lazy(() =>
  import('./components/Pages/TermsPage').then(m => ({ default: m.TermsPage }))
);
const BusinessInquiriesPage = React.lazy(() =>
  import('./components/Pages/BusinessInquiriesPage').then(m => ({ default: m.BusinessInquiriesPage }))
);
const CriticSubmissionPage = React.lazy(() =>
  import('./components/Pages/CriticSubmissionPage').then(m => ({ default: m.CriticSubmissionPage }))
);
const WriterApplicationPage = React.lazy(() =>
  import('./components/Pages/WriterApplicationPage').then(m => ({ default: m.WriterApplicationPage }))
);
const CriticCriteriaPage = React.lazy(() =>
  import('./components/Pages/CriticCriteriaPage').then(m => ({ default: m.CriticCriteriaPage }))
);
const AdminCriticSubmissionsPage = React.lazy(() =>
  import('./components/Pages/AdminCriticSubmissionsPage').then(m => ({ default: m.AdminCriticSubmissionsPage }))
);
const SupportTicketPage = React.lazy(() =>
  import('./components/Pages/SupportTicketPage').then(m => ({ default: m.SupportTicketPage }))
);
const AdminSupportTicketsPage = React.lazy(() =>
  import('./components/Pages/AdminSupportTicketsPage').then(m => ({ default: m.AdminSupportTicketsPage }))
);
const AdminWriterApplicationsPage = React.lazy(() =>
  import('./components/Pages/AdminWriterApplicationsPage').then(m => ({ default: m.AdminWriterApplicationsPage }))
);
const LeaderboardGuidePage = React.lazy(() =>
  import('./components/Pages/LeaderboardGuidePage').then(m => ({ default: m.LeaderboardGuidePage }))
);
const GuidePage = React.lazy(() =>
  import('./components/Pages/GuidePage').then(m => ({ default: m.GuidePage }))
);
const OnboardingPage = React.lazy(() =>
  import('./components/Pages/OnboardingPage').then(m => ({ default: m.OnboardingPage }))
);
// Code-split the share modal: it pulls in canvas/export helpers and is only needed while open
const SocialShareModal = React.lazy(() =>
  import('./components/Modals/SocialShareModal').then(m => ({ default: m.SocialShareModal }))
);

// Code-split conditionally-mounted modals so their code (and dependencies like
// the image compression library) is never part of the initial homepage bundle.
const LoginModal = React.lazy(() =>
  import('./components/Modals/LoginModal').then(m => ({ default: m.LoginModal }))
);
const ComposeBuzzModal = React.lazy(() =>
  import('./components/Modals/ComposeBuzzModal').then(m => ({ default: m.ComposeBuzzModal }))
);
const SuspendedAccountModal = React.lazy(() =>
  import('./components/Modals/SuspendedAccountModal').then(m => ({ default: m.SuspendedAccountModal }))
);

import { GenericPageSkeleton } from './components/Skeletons';

// Fallback loader matching Sotoy Film aesthetic using structured skeleton
const PageLoadingFallback: React.FC = () => <GenericPageSkeleton />;

// Redirects the legacy "anime"/"animasi" taxonomy URLs to /kategori/animation,
// preserving the optional subcategory segment.
const LegacyCategoryRedirect: React.FC<{ target: string }> = ({ target }) => {
  const { subCategory } = useParams<{ subCategory?: string }>();
  return <Navigate to={subCategory ? `${target}/${subCategory}` : target} replace />;
};

const WIDE_BLOCK_KEYS: Set<HomeBlockKey> = new Set([
  'hero',
  'featured_news',
  'film_recommendations',
  'streaming',
  'film_indonesia',
]);

// Dynamic Home Page view rendering sections according to saved layout order
const HomeView: React.FC = () => {
  const { homepageSectionsConfig, homepageConfigLoaded } = useApp();

  // Try reading cached layout synchronously so repeat visits render without flash
  const cachedLayout = React.useMemo(() => getCachedHomepageLayout(), []);

  // No config gate: first-time visitors render the default layout immediately and
  // reconcile to the configured layout when the siteConfig snapshot arrives (or
  // fails). Only the cached-layout path can pre-empt the defaults before that.
  // Active configuration: use cachedLayout ONLY while !homepageConfigLoaded.
  // Once the config has loaded, use only live values (falling back to defaults, not cache).
  const rawBlockOrder = homepageConfigLoaded
    ? homepageSectionsConfig?.blockOrder
    : (homepageSectionsConfig?.blockOrder ?? cachedLayout?.blockOrder);
  const rawSidebarPos = homepageConfigLoaded
    ? homepageSectionsConfig?.sidebarPosition
    : (homepageSectionsConfig?.sidebarPosition ?? cachedLayout?.sidebarPosition);
  const rawWidgetOrder = homepageConfigLoaded
    ? homepageSectionsConfig?.sidebarWidgetOrder
    : (homepageSectionsConfig?.sidebarWidgetOrder ?? cachedLayout?.sidebarWidgetOrder);
  const rawHiddenBlocks = homepageConfigLoaded
    ? homepageSectionsConfig?.hiddenBlocks
    : (homepageSectionsConfig?.hiddenBlocks ?? cachedLayout?.hiddenBlocks);

  // String deps for memoization stability
  const rawBlockOrderKey = rawBlockOrder ? rawBlockOrder.join(',') : '';
  const rawHiddenBlocksKey = rawHiddenBlocks ? rawHiddenBlocks.join(',') : '';

  // Wrap effectiveBlockOrder in useMemo so segments actually memoizes
  const effectiveBlockOrder = React.useMemo(() => {
    const fullBlockOrder = resolveBlockOrder(rawBlockOrder);
    const hiddenBlocksSet = new Set(resolveHiddenBlocks(rawHiddenBlocks));
    const visibleBlockOrder = fullBlockOrder.filter((key) => !hiddenBlocksSet.has(key));
    return visibleBlockOrder.length > 0 ? visibleBlockOrder : [fullBlockOrder[0] || 'hero'];
  }, [rawBlockOrderKey, rawHiddenBlocksKey]);

  const sidebarPosition = rawSidebarPos || 'right';
  const sidebarWidgetOrder = rawWidgetOrder ? resolveSidebarWidgetOrder(rawWidgetOrder) : undefined;

  // Group items into segments: either a single wide block or a band of consecutive column blocks
  const segments = React.useMemo(() => {
    type Segment =
      | { type: 'wide'; key: HomeBlockKey }
      | { type: 'band'; keys: HomeBlockKey[]; isFirstBand: boolean };

    const result: Segment[] = [];
    let currentBand: HomeBlockKey[] = [];
    let firstBandCreated = false;

    for (const key of effectiveBlockOrder) {
      if (WIDE_BLOCK_KEYS.has(key)) {
        if (currentBand.length > 0) {
          result.push({
            type: 'band',
            keys: currentBand,
            isFirstBand: !firstBandCreated,
          });
          firstBandCreated = true;
          currentBand = [];
        }
        result.push({ type: 'wide', key });
      } else {
        currentBand.push(key);
      }
    }

    if (currentBand.length > 0) {
      result.push({
        type: 'band',
        keys: currentBand,
        isFirstBand: !firstBandCreated,
      });
    }

    return result;
  }, [effectiveBlockOrder]);

  const renderSingleBlock = (key: HomeBlockKey) => {
    switch (key) {
      case 'hero':
        return <HeroSection key="hero" />;
      case 'featured_news':
        return <FeaturedNews key="featured_news" />;
      case 'film_recommendations':
        return <HomeFilmRecommendations key="film_recommendations" />;
      case 'streaming':
        return <HomeStreamingBlock key="streaming" />;
      case 'film_indonesia':
        return <HomeFilmIndonesiaBlock key="film_indonesia" />;
      case 'watchlists':
        return <HomeWatchlistsBlock key="watchlists" />;
      case 'cinema_gear':
        return <HomeCinemaGearBlock key="cinema_gear" />;
      case 'reviews':
        return <HomeReviewsBlock key="reviews" />;
      case 'anime_news':
        return <HomeAnimationNewsBlock key="anime_news" />;
      case 'film_studies':
        return <HomeFilmStudiesBlock key="film_studies" />;
      case 'explore':
        return <HomeExploreBlock key="explore" />;
      default:
        return null;
    }
  };

  return (
    <>
      {segments.map((segment, idx) => {
        if (segment.type === 'wide') {
          return (
            <div key={`wide-${segment.key}`}>
              {renderSingleBlock(segment.key)}
            </div>
          );
        }

        // Column band segment
        if (segment.isFirstBand) {
          return (
            <section
              key={`band-${idx}`}
              id="category-articles-section"
              className="py-6 sm:py-8"
            >
              <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                  <div
                    className={`${
                      sidebarPosition === 'hidden'
                        ? 'lg:col-span-12'
                        : 'lg:col-span-8'
                    } space-y-12`}
                  >
                    {segment.keys.map((key) => (
                      <div key={`col-${key}`}>
                        {renderSingleBlock(key)}
                      </div>
                    ))}
                  </div>

                  {sidebarPosition !== 'hidden' && (
                    <div
                      className={`lg:col-span-4 lg:sticky lg:top-24 self-start space-y-6 ${
                        sidebarPosition === 'left' ? 'lg:order-first' : ''
                      }`}
                    >
                      <EditorialSidebar widgetOrder={sidebarWidgetOrder} />
                    </div>
                  )}
                </div>
              </div>
            </section>
          );
        }

        // Secondary / Later bands without sidebar: wrapped in max-w-4xl so column blocks don't stretch awkwardly
        return (
          <section
            key={`band-${idx}`}
            className="py-6 sm:py-8"
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
              <div className="max-w-4xl mx-auto space-y-12">
                {segment.keys.map((key) => (
                  <div key={`col-${key}`}>
                    {renderSingleBlock(key)}
                  </div>
                ))}
              </div>
            </div>
          </section>
        );
      })}
    </>
  );
};

const AppContent: React.FC = () => {
  const {
    toastMessage,
    toastType,
    shareModalData,
    loginModalOpen,
    isComposeBuzzOpen,
    currentUser,
    cookieSettingsOpen,
  } = useApp();
  const location = useLocation();

  const isOnboarding = location.pathname === '/onboarding';

  const [cookieConsent, setCookieConsent] = useState<ConsentState>(() => getConsentState());

  const cookieBannerVisible = isCookieConsentBannerVisible(
    location.pathname,
    cookieConsent,
    cookieSettingsOpen
  );

  // Initialize GA4 once on client mount; consent changes are handled by the store.
  useEffect(() => {
    initAnalytics();
    initClarity();
  }, []);

  useEffect(() => subscribeToConsent(setCookieConsent), []);

  // Track page_view on every route change after the page title has updated (exactly one per navigation)
  const lastTrackedPathRef = useRef<string | null>(null);

  useEffect(() => {
    const pathname = location.pathname;
    syncClarityRoute(pathname);
    if (isExcludedAnalyticsRoute(pathname)) {
      lastTrackedPathRef.current = null;
      return;
    }

    const currentPath = pathname + location.search;

    const timer = setTimeout(() => {
      if (lastTrackedPathRef.current === currentPath) return;
      lastTrackedPathRef.current = currentPath;
      trackPageView(currentPath);
    }, 150);

    return () => {
      clearTimeout(timer);
    };
  }, [location.pathname, location.search]);

  return (
    <div className="min-h-screen flex flex-col bg-[#0A0A0A] text-slate-100 relative selection:bg-[#FF2E7E] selection:text-white pb-16 lg:pb-0">
      {/* Default SEO Metadata fallback */}
      <SEOHead />

      {/* Toast Notification Alert - positioned above bottom bar on mobile */}
      {toastMessage && (
        <div
          id="global-toast-notification"
          className={`fixed ${
            cookieBannerVisible ? 'bottom-64 sm:bottom-64 lg:bottom-40' : 'bottom-20 sm:bottom-6'
          } right-4 sm:right-6 left-4 sm:left-auto z-[100] bg-[#171717]/95 backdrop-blur-md border ${
            toastType === 'success' ? 'border-emerald-500/60' : 
            toastType === 'error' ? 'border-red-500/60' : 
            'border-[#FF2E7E]/60'
          } text-white px-4 py-3 rounded-xl shadow-2xl flex items-center gap-3 animate-in slide-in-from-bottom-5 duration-200`}
        >
          <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
            toastType === 'success' ? 'bg-emerald-500/20 text-emerald-400' : 
            toastType === 'error' ? 'bg-red-500/20 text-red-400' : 
            'bg-[#FF2E7E]/20 text-[#FF2E7E]'
          }`}>
            {toastType === 'success' ? <CheckCircle className="w-3.5 h-3.5" /> : 
             toastType === 'error' ? <X className="w-3.5 h-3.5" /> : 
             <Sparkles className="w-3.5 h-3.5" />}
          </div>
          <span className="text-xs font-bold flex-1">{toastMessage}</span>
        </div>
      )}

      {/* Cookie consent banner (global, never rendered for bots or workspaces) */}
      <CookieConsentBanner visible={cookieBannerVisible} />

      {/* Login / Auth Modal (lazy, mounted only while open so form state resets) */}
      {loginModalOpen && (
        <React.Suspense fallback={null}>
          <LoginModal />
        </React.Suspense>
      )}

      {/* Social Media Share Modal (lazy: only mounted while a share payload exists) */}
      {shareModalData && (
        <React.Suspense fallback={null}>
          <SocialShareModal />
        </React.Suspense>
      )}

      {/* Compose Buzz Modal (lazy, mounted only while open so form state resets) */}
      {isComposeBuzzOpen && (
        <React.Suspense fallback={null}>
          <ComposeBuzzModal />
        </React.Suspense>
      )}

      {/* Suspended Account Blocking Modal & Appeal Form (lazy, only while suspended) */}
      {currentUser?.isSuspended && (
        <React.Suspense fallback={null}>
          <SuspendedAccountModal />
        </React.Suspense>
      )}

      {/* Persistent Email Verification Banner for unverified email/password accounts */}
      <EmailVerificationBanner />

      {/* Main Navigation Bar */}
      {!isOnboarding && <Navbar />}

      {/* Mobile Fixed Bottom Navigation Dock */}
      {!isOnboarding && <MobileBottomNav />}

      {/* Main URL-based Route Switcher */}
      <main className="flex-1">
        {/* Route-level safety net: a crashed page never blanks the nav/footer */}
        <ErrorBoundary resetKey={location.pathname}>
        <React.Suspense fallback={<PageLoadingFallback />}>
          <Routes>
            <Route path="/" element={<HomeView />} />
            <Route path="/onboarding" element={<OnboardingPage />} />
          
            {/* Film Routes */}
            <Route path="/film" element={<Navigate to="/film-database" replace />} />
            <Route path="/film/:slug/seasons" element={<FilmSeasonsPage />} />
            <Route path="/film/:slug/season/:seasonNumber" element={<FilmSeasonPage />} />
            <Route path="/film/:slug" element={<FilmDetailPage />} />
            <Route path="/person/:idSlug" element={<PersonPage />} />
            <Route path="/people" element={<PeoplePage />} />
            <Route path="/franchise/:idSlug" element={<FranchisePage />} />
            <Route path="/film-database" element={<FilmDatabasePage />} />
            <Route path="/rekomendasi-film" element={<FilmRecommendationsPage />} />
            <Route path="/film-recommendations" element={<FilmRecommendationsPage />} />

            {/* Article & Editorial Routes */}
            <Route path="/artikel" element={<Navigate to="/kategori/movies" replace />} />
            <Route path="/article" element={<Navigate to="/kategori/movies" replace />} />
            <Route path="/artikel/:slug" element={<ArticleDetailPage />} />
            <Route path="/article/:slug" element={<ArticleDetailPage />} />
            <Route
              path="/tulis-artikel"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <WriteArticlePage />
                </React.Suspense>
              }
            />
            <Route
              path="/write-article"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <WriteArticlePage />
                </React.Suspense>
              }
            />

            {/* Category & Exploration Routes */}
            <Route path="/kategori" element={<Navigate to="/kategori/movies" replace />} />
            <Route path="/category" element={<Navigate to="/kategori/movies" replace />} />
            <Route path="/kategori/anime" element={<Navigate to="/kategori/animation" replace />} />
            <Route path="/kategori/anime/:subCategory" element={<LegacyCategoryRedirect target="/kategori/animation" />} />
            <Route path="/kategori/animasi" element={<Navigate to="/kategori/animation" replace />} />
            <Route path="/kategori/animasi/:subCategory" element={<LegacyCategoryRedirect target="/kategori/animation" />} />
            <Route path="/category/anime" element={<Navigate to="/kategori/animation" replace />} />
            <Route path="/category/anime/:subCategory" element={<LegacyCategoryRedirect target="/kategori/animation" />} />
            <Route path="/category/animasi" element={<Navigate to="/kategori/animation" replace />} />
            <Route path="/category/animasi/:subCategory" element={<LegacyCategoryRedirect target="/kategori/animation" />} />
            <Route path="/kategori/:name" element={<CategoryPage />} />
            <Route path="/kategori/:name/:subCategory" element={<CategoryPage />} />
            <Route path="/category/:name" element={<CategoryPage />} />
            <Route path="/category/:name/:subCategory" element={<CategoryPage />} />

            {/* Community & Buzz Routes */}
            <Route path="/komunitas" element={<CommunityFeedPage />} />
            <Route path="/community-feed" element={<CommunityFeedPage />} />
            <Route path="/buzz/:id" element={<BuzzDetailPage />} />

            {/* User & Settings Routes */}
            <Route path="/user/:id" element={<UserPage />} />
            <Route path="/profil" element={<UserPage />} />
            <Route path="/profile" element={<UserPage />} />
            <Route path="/koleksi/:userId/:collectionId" element={<CollectionDetailPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/search" element={<SearchPage />} />

            {/* Informational & Legal Pages */}
            <Route path="/tentang-kami" element={<AboutUsPage />} />
            <Route path="/about-us" element={<AboutUsPage />} />
            <Route path="/pedoman-redaksi" element={<EditorialGuidelinesPage />} />
            <Route path="/kebijakan-privasi" element={<PrivacyPolicyPage />} />
            <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
            <Route path="/syarat-ketentuan" element={<TermsPage />} />
            <Route path="/terms-conditions" element={<TermsPage />} />
            <Route path="/kontak-bisnis" element={<BusinessInquiriesPage />} />
            <Route path="/business-inquiries" element={<BusinessInquiriesPage />} />

            {/* Critic Program & Leaderboard Routes */}
            <Route path="/gabung-kritikus" element={<CriticSubmissionPage />} />
            <Route path="/critic-submission" element={<CriticSubmissionPage />} />
            <Route path="/gabung-penulis" element={<WriterApplicationPage />} />
            <Route path="/tiket-bantuan" element={<SupportTicketPage />} />
            <Route path="/kriteria-kritikus" element={<CriticCriteriaPage />} />
            <Route path="/critic-criteria" element={<CriticCriteriaPage />} />
            <Route path="/panduan-leaderboard" element={<LeaderboardGuidePage />} />
            <Route path="/panduan" element={<GuidePage />} />
            <Route path="/guide" element={<GuidePage />} />
            <Route path="/faq" element={<GuidePage />} />
            <Route path="/admin/submissions" element={<AdminCriticSubmissionsPage />} />
            <Route path="/admin/penulis" element={<AdminWriterApplicationsPage />} />
            <Route path="/admin/tiket" element={<AdminSupportTicketsPage />} />

            {/* Admin Control Center Standalone URLs */}
            <Route
              path="/admin"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <AdminDashboard />
                </React.Suspense>
              }
            />
            <Route
              path="/admin/analytics"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <AdminDashboard />
                </React.Suspense>
              }
            />
            <Route
              path="/admin/users"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <AdminDashboard />
                </React.Suspense>
              }
            />
            <Route
              path="/admin/moderation"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <AdminDashboard />
                </React.Suspense>
              }
            />
            <Route
              path="/admin/catalog"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <AdminDashboard />
                </React.Suspense>
              }
            />
            <Route
              path="/admin/storage"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <AdminDashboard />
                </React.Suspense>
              }
            />
            <Route
              path="/admin/appeals"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <AdminDashboard />
                </React.Suspense>
              }
            />
            <Route
              path="/admin/audit"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <AdminDashboard />
                </React.Suspense>
              }
            />
            <Route
              path="/admin/homepage"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <AdminHomepageSectionsPage />
                </React.Suspense>
              }
            />
            <Route
              path="/admin/beranda"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <AdminHomepageSectionsPage />
                </React.Suspense>
              }
            />
            <Route
              path="/admin/seksi-beranda"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <AdminHomepageSectionsPage />
                </React.Suspense>
              }
            />
            <Route
              path="/writer"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <WriterDashboard />
                </React.Suspense>
              }
            />
            <Route
              path="/penulis"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <WriterDashboard />
                </React.Suspense>
              }
            />
            <Route
              path="/critic"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <CriticDashboard />
                </React.Suspense>
              }
            />
            <Route
              path="/kritikus"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <CriticDashboard />
                </React.Suspense>
              }
            />

            {/* Dedicated Full Control CMS & Editorial Workspace Routes */}
            <Route
              path="/cms"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <CMSPage />
                </React.Suspense>
              }
            />
            <Route
              path="/workspace"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <CMSPage />
                </React.Suspense>
              }
            />
            <Route
              path="/admin/cms"
              element={
                <React.Suspense fallback={<PageLoadingFallback />}>
                  <CMSPage />
                </React.Suspense>
              }
            />

            {/* Catch-all Fallback */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </React.Suspense>
        </ErrorBoundary>
      </main>

      {/* Footer */}
      {!isOnboarding && <Footer />}
    </div>
  );
};

export default function App() {
  return (
    <HelmetProvider>
      <BrowserRouter>
        <AppProvider>
          <AppContent />
        </AppProvider>
      </BrowserRouter>
      <SpeedInsights />
      <Analytics />
    </HelmetProvider>
  );
}
