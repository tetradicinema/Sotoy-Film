import React, { useMemo } from 'react';
import { useParams } from 'react-router-dom';
import {
  Film,
  Tv,
  Sparkles,
  Camera,
  BookOpen,
  Clock,
  MessageCircle,
  Eye,
  Filter,
  ArrowRight,
  ChevronRight,
  Search,
  ArrowLeft,
  AlertCircle,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { MainCategory, SubCategory } from '../../types';
import { buildArticlePath, buildCategoryPath } from '../../utils/entityPaths';
import { SmartLink } from '../Common/SmartLink';
import { AdBannerSlot } from '../Common/AdBannerSlot';
import { SEOHead } from '../SEO/SEOHead';
import { generateBreadcrumbSchema } from '../../utils/schemaHelpers';
import { buildCategoryBreadcrumbs, toSchemaItems } from '../../utils/breadcrumbs';
import { normalizeArticleCategory } from '../../utils/articleCategory';
import {
  CATEGORY_SLUGS,
  getCategoryContent,
  normalizeCategorySlug,
} from '../../content/categoryPages';
import {
  countArticlesByCategory,
  normalizeCategoryCounts,
  resolveClientCategoryRobots,
} from '../../utils/categoryIndexing';
import { useCategoryArticles } from '../../hooks/useCategoryArticles';
import { BreadcrumbNavigation } from '../Navigation/BreadcrumbNavigation';
import { ArticleListSkeleton } from '../Skeletons';

export const CategoryPage: React.FC = () => {
  const {
    publishedArticles,
    navigateTo,
    goBack,
  } = useApp();

  const { name, subCategory } = useParams<{ name?: string; subCategory?: string }>();

  // The shared content module is the source of truth for the display name,
  // title, description and hub intro. An unknown hub or sub-category returns
  // null and renders the not-found state instead of silently falling back to
  // Movies.
  const content = getCategoryContent(name, subCategory);
  const normalizedName = normalizeCategorySlug(name);
  const currentCategory = (content?.hubSlug ||
    normalizedName ||
    'movies') as MainCategory;
  const currentSubCategory = (content?.subCategorySlug || undefined) as
    | SubCategory
    | undefined;

  // The hook reads the whole hub (not the newest-50 public list). An unknown
  // category passes null so the 404 path never needs article data.
  const { articles: categoryArticles, status: categoryStatus } = useCategoryArticles(
    content ? currentCategory : null
  );

  // The edge injects its category robots tag as a non-Helmet tag (no data-rh).
  // When present, the edge already made this page noindex; suppressing the
  // client copy prevents a duplicate tag after hydration.
  const edgeRobotsTagPresent = useMemo(
    () =>
      typeof document !== 'undefined' &&
      Boolean(document.querySelector('meta[name="robots"]:not([data-rh])')),
    []
  );

  // Full hub data drives counts once the hook is ready. While loading or after
  // an error the truncated public list is only a display fallback; the robots
  // decision below stays fail-open until the full counts are available.
  const sourceArticles =
    categoryStatus === 'ready' ? categoryArticles : publishedArticles;

  // Counts drive both the visible pill numbers and the indexability decision,
  // so the client and the edge always agree on the same published-article data.
  const categoryCounts = useMemo(
    () => countArticlesByCategory(sourceArticles, normalizeCategorySlug),
    [sourceArticles]
  );

  // Once the full hub read succeeds, a missing key means "no published
  // articles" rather than "count unavailable". Fill every known sub of this hub
  // (and the hub total) with zero before deriving robots.
  const readyCategoryCounts = useMemo(
    () =>
      categoryStatus === 'ready'
        ? normalizeCategoryCounts(categoryCounts, CATEGORY_SLUGS)
        : null,
    [categoryStatus, categoryCounts]
  );

  const countSource = readyCategoryCounts ?? categoryCounts;
  const hubCount = countSource.hubs[currentCategory] ?? 0;
  const subCount = currentSubCategory
    ? countSource.subs[`${currentCategory}/${currentSubCategory}`] ?? 0
    : 0;

  // Category visual metadata
  const categoryMetadata: Record<
    MainCategory,
    {
      title: string;
      subtitle: string;
      accentColor: string;
      icon: React.ComponentType<{ className?: string }>;
      allSubCategories: { id: SubCategory; label: string }[];
    }
  > = {
    movies: {
      title: 'Movies',
      subtitle: 'Ulasan film layar lebar, kabar festival internasional, dan analisis sinematik terpercaya.',
      accentColor: '#FF2E7E',
      icon: Film,
      allSubCategories: [
        { id: 'news', label: 'News' },
        { id: 'lists', label: 'Lists' },
        { id: 'reviews', label: 'Reviews' },
      ],
    },
    series: {
      title: 'Series',
      subtitle: 'Dunia serial televisi prestisius, drama streaming HBO, Netflix, Disney+, dan serial terbatas.',
      accentColor: '#FF2E7E',
      icon: Tv,
      allSubCategories: [
        { id: 'news', label: 'News' },
        { id: 'lists', label: 'Lists' },
        { id: 'reviews', label: 'Reviews' },
      ],
    },
    animation: {
      title: 'Animation',
      subtitle: 'Kabar rilisan sakuga, manga adaptasi, animation musiman, dan film animation layar lebar Jepang.',
      accentColor: '#FF2E7E',
      icon: Sparkles,
      allSubCategories: [
        { id: 'news', label: 'News' },
        { id: 'lists', label: 'Lists' },
      ],
    },
    'cinema-gear': {
      title: 'Cinema Gear',
      subtitle: 'Bedah kamera sinema, lensa anamorphic, gimbal rig, lighting, dan perlengkapan produksi film.',
      accentColor: '#10B981',
      icon: Camera,
      allSubCategories: [
        { id: 'gear-news', label: 'Gear News' },
        { id: 'gear-reviews', label: 'Gear Reviews' },
      ],
    },
    'film-studies': {
      title: 'Film Studies',
      subtitle: 'Pusat edukasi & keahlian filmmaking: Producing, Directing, Sinematografi, Tata Cahaya, dan Post-Production.',
      accentColor: '#FF2E7E',
      icon: BookOpen,
      allSubCategories: [
        { id: 'producing', label: 'Producing' },
        { id: 'directing', label: 'Directing' },
        { id: 'cinematography', label: 'Cinematography' },
        { id: 'lighting', label: 'Lighting' },
        { id: 'post-production', label: 'Post-Production' },
      ],
    },
  };

  if (!content) {
    return (
      <>
        <SEOHead
          title="Kategori tidak ditemukan - Sotoy Film"
          description="Kategori yang Anda cari tidak tersedia di Sotoy Film."
          robots="noindex, follow"
        />
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-24">
          <div
            className="bg-[#171717] border border-slate-800 rounded-3xl p-8 sm:p-12 text-center shadow-xl"
            role="status"
          >
            <div className="w-16 h-16 rounded-2xl mx-auto flex items-center justify-center border bg-slate-900 border-slate-800 text-slate-400">
              <AlertCircle className="w-8 h-8" />
            </div>

            <h1 className="mt-6 text-2xl sm:text-3xl font-black text-white">
              Kategori tidak ditemukan
            </h1>
            <p className="mt-3 text-sm text-slate-400 leading-relaxed max-w-md mx-auto">
              Kategori atau sub-kategori yang Anda cari tidak tersedia atau sudah
              dipindahkan.
            </p>

            <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => navigateTo('home')}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#FF2E7E] hover:bg-[#e0266e] text-white text-sm font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF2E7E]"
              >
                <Search className="w-4 h-4" />
                Ke Beranda
              </button>

              <button
                type="button"
                onClick={goBack}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 text-slate-300 text-sm font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF2E7E]"
              >
                <ArrowLeft className="w-4 h-4" />
                Kembali
              </button>
            </div>
          </div>
        </div>
      </>
    );
  }

  const meta = categoryMetadata[currentCategory];
  const Icon = meta.icon;
  // Derive robots only from full counts (`ready`). Loading/error returns
  // undefined, so the client can never contradict the edge decision.
  const clientRobots = resolveClientCategoryRobots({
    status: categoryStatus,
    isHub: !currentSubCategory,
    hubCount,
    subCount,
  });
  const robots = clientRobots && !edgeRobotsTagPresent ? clientRobots : undefined;

  // The hook returns the whole hub; sub-category pages narrow it in place.
  const filteredArticles = sourceArticles.filter(a => {
    if (normalizeArticleCategory(a.category) !== currentCategory) return false;
    if (currentSubCategory && a.subCategory !== currentSubCategory) return false;
    return true;
  });

  const seoUrl = currentSubCategory
    ? `https://www.sotoyfilm.my.id/kategori/${currentCategory}/${currentSubCategory}`
    : `https://www.sotoyfilm.my.id/kategori/${currentCategory}`;

  const breadcrumbItems = buildCategoryBreadcrumbs(currentCategory, currentSubCategory);
  const breadcrumbSchema = generateBreadcrumbSchema(toSchemaItems(breadcrumbItems));

  return (
    <div className="min-h-screen py-8">
      <SEOHead
        title={content.title}
        description={content.description}
        url={seoUrl}
        type="website"
        robots={robots}
        keywords={['sotoy film', content.displayName, currentCategory, currentSubCategory || '']}
        schema={breadcrumbSchema}
      />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        
        {/* Breadcrumb Navigation */}
        <BreadcrumbNavigation items={breadcrumbItems} />

        {/* Category Hero Banner */}
        <div
          id="category-header-banner"
          className="relative rounded-3xl p-6 sm:p-10 overflow-hidden border border-slate-800 shadow-2xl bg-[#171717] flex flex-col items-start gap-5"
        >
          <div
            className="absolute -right-16 -top-16 w-80 h-80 rounded-full blur-3xl opacity-20 pointer-events-none"
            style={{ backgroundColor: meta.accentColor }}
          />

          <div className="max-w-3xl relative z-10">
            <h1 className="font-display font-black text-3xl sm:text-5xl text-white tracking-tight mb-3">
              {content.displayName}
            </h1>
            <p className="text-slate-300 text-sm sm:text-base leading-relaxed">
              {meta.subtitle}
            </p>

            {/* Hub intro copy lives only on hub pages, matching the edge body. */}
            {!currentSubCategory && content.intro.length > 0 && (
              <div className="mt-4 space-y-3">
                {content.intro.map((paragraph, index) => (
                  <p
                    key={index}
                    className="text-slate-400 text-sm sm:text-base leading-relaxed"
                  >
                    {paragraph}
                  </p>
                ))}
              </div>
            )}
          </div>

          {/* Subcategories Filter Pills */}
          <div className="flex items-center gap-2 flex-wrap relative z-10">
            <SmartLink
              id="cat-subcat-all"
              to={buildCategoryPath(currentCategory)}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                !currentSubCategory
                  ? 'bg-white text-slate-950 shadow-md font-black'
                  : 'bg-slate-900/80 text-slate-400 hover:text-white border border-slate-800'
              }`}
            >
              Semua ({hubCount})
            </SmartLink>

            {meta.allSubCategories.map(sub => {
              const isCurrent = currentSubCategory === sub.id;
              const count = categoryCounts.subs[`${currentCategory}/${sub.id}`] || 0;

              return (
                <SmartLink
                  key={sub.id}
                  id={`cat-subcat-${sub.id}`}
                  to={buildCategoryPath(currentCategory, sub.id)}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                    isCurrent
                      ? 'text-white shadow-md'
                      : 'bg-slate-900/80 text-slate-400 hover:text-white border border-slate-800'
                  }`}
                  style={{
                    backgroundColor: isCurrent ? meta.accentColor : undefined,
                    color: isCurrent && meta.accentColor === '#FF2E7E' ? '#0f172a' : undefined,
                  }}
                >
                  <span>{sub.label}</span>
                  <span className="opacity-70 text-[10px]">({count})</span>
                </SmartLink>
              );
            })}
          </div>
        </div>

        {/* Global Page Ad Banner */}
        <AdBannerSlot variant="leaderboard" />

        {/* Articles Grid for this category */}
        {categoryStatus === 'loading' && filteredArticles.length === 0 ? (
          <ArticleListSkeleton count={6} showHeroBanner={false} />
        ) : filteredArticles.length === 0 ? (
          <div className="text-center py-16 bg-[#171717] rounded-3xl border border-slate-800">
            <p className="text-slate-400 text-sm">Belum ada artikel untuk sub-kategori ini saat ini.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredArticles.map(article => (
              <article
                key={article.id}
                id={`category-article-${article.id}`}
                className="group"
              >
                <SmartLink
                  to={buildArticlePath(article)}
                  className="bg-[#171717] border border-slate-800 rounded-3xl overflow-hidden hover:border-[#FF2E7E]/60 transition-all duration-300 flex flex-col cursor-pointer shadow-lg"
                >
                <div className="relative h-48 w-full overflow-hidden">
                  <img
                    src={article.coverImage || 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?auto=format&fit=crop&w=600&q=80'}
                    alt={article.title}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#171717] via-transparent to-transparent" />
                  <span className="absolute top-3 left-3 bg-[#FF2E7E] text-white text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full">
                    {article.subCategory}
                  </span>
                  <span className="absolute top-3 right-3 bg-black/80 backdrop-blur text-pink-400 text-xs font-bold px-2.5 py-0.5 rounded-full border border-pink-500/30 flex items-center gap-1">
                    ♥ {article.likes}
                  </span>
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-2 text-slate-400 text-xs mb-2">
                      <span className="text-slate-300">{article.author.name}</span>
                      <span>•</span>
                      <span>{article.readTime}</span>
                    </div>

                    <h3 className="font-display font-bold text-base sm:text-lg text-white group-hover:text-[#FF2E7E] transition-colors leading-snug mb-2 line-clamp-2">
                      {article.title}
                    </h3>
                    <p className="text-slate-400 text-xs line-clamp-2 mb-4 leading-relaxed">
                      {article.excerpt}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400">
                    <span className="flex items-center gap-1">
                      <MessageCircle className="w-3.5 h-3.5" />
                      {article.commentsCount} komentar
                    </span>
                    <span className="text-[#FF2E7E] font-bold group-hover:translate-x-1 transition-transform">
                      Selengkapnya →
                    </span>
                  </div>
                </div>
                </SmartLink>
              </article>
            ))}
          </div>
        )}

        {/* Bottom Infeed Ad Banner */}
        <AdBannerSlot variant="infeed" />
      </div>
    </div>
  );
};
