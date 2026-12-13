import React, { useState, useMemo } from 'react';
import { LinkifiedText } from './LinkifiedText';
import {
  Sparkles,
  MessageSquare,
  Flame,
  Send,
  Heart,
  Film,
  ArrowRight,
  TrendingUp,
  Share2,
  User as UserIcon,
  Star,
  Trophy,
  Info,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { getRoleBadgeStyle } from '../../utils/roleStyles';
import { RoleBadge } from './RoleBadge';
import { AdBannerSlot } from './AdBannerSlot';
import { QuickReactionBar } from './QuickReactionBar';
import { buildArticlePath } from '../../utils/entityPaths';
import { SmartLink } from './SmartLink';
import { formatRelativeTime, formatFullDateTime } from '../../utils/formatRelativeTime';
import { getCombinedLeaderboard, LeaderboardPeriod } from '../../utils/leaderboard';
import { DEFAULT_AVATAR, DEFAULT_COVER } from '../../data/mockData';
import { HomeSidebarWidgetKey } from '../../types';
import { resolveSidebarWidgetOrder } from '../../utils/homepageConfigHelper';
import { resolveAuthor } from '../../utils/resolveAuthor';
import { resolveFilmDisplayScore } from '../../utils/filmRatings';

// Leaderboard widgets are deferred so motion/react is not part of the initial bundle.
// Both lazy components share the same dynamically-imported module (one chunk).
const LeaderboardCard = React.lazy(() =>
  import('./LeaderboardCard').then(m => ({ default: m.LeaderboardCard }))
);
const LeaderboardPeriodTabs = React.lazy(() =>
  import('./LeaderboardCard').then(m => ({ default: m.LeaderboardPeriodTabs }))
);

// Plain placeholders that mirror the real widgets' box model to avoid layout shift
// while the lazy chunk is being fetched.
const LeaderboardTabsPlaceholder: React.FC = () => (
  <div
    aria-hidden="true"
    className="flex items-center gap-1 p-1 bg-slate-900/90 border border-slate-800 rounded-2xl overflow-x-auto scrollbar-none whitespace-nowrap shrink-0"
  >
    {['This Week', 'This Month', 'All Time'].map(label => (
      <span
        key={label}
        className="px-3.5 py-1.5 rounded-xl text-xs font-bold shrink-0 text-transparent bg-white/[0.04] select-none"
      >
        {label}
      </span>
    ))}
  </div>
);

const LeaderboardRowsPlaceholder: React.FC<{ rows: number }> = ({ rows }) => (
  <div aria-hidden="true" className="flex flex-col justify-start space-y-3">
    {rows > 0 ? (
      Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center justify-between gap-2 sm:gap-3 py-1">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-6 h-6 rounded-full bg-slate-800/70 shrink-0" />
            <div className="w-8 h-8 rounded-full bg-slate-800/70 shrink-0" />
            <div className="h-3 w-24 sm:w-32 rounded bg-slate-800/70" />
          </div>
          <div className="flex items-center gap-2 sm:gap-4 shrink-0">
            <div className="h-3 w-8 rounded bg-slate-800/70" />
            <div className="h-3 w-8 rounded bg-slate-800/70" />
            <div className="h-3 w-8 rounded bg-slate-800/70" />
          </div>
        </div>
      ))
    ) : (
      <div className="text-center py-10 px-6 bg-slate-900/40 rounded-3xl border border-dashed border-slate-800/60 flex flex-col items-center gap-4">
        <div className="w-12 h-12 rounded-full bg-slate-800/70" />
        <div className="space-y-2">
          <div className="h-3 w-40 rounded bg-slate-800/70 mx-auto" />
          <div className="h-2.5 w-52 rounded bg-slate-800/70 mx-auto" />
        </div>
        <div className="h-8 w-36 rounded-xl bg-slate-800/70" />
      </div>
    )}
    <div className="pt-3 border-t border-slate-800/80 text-center">
      <div className="h-4 w-40 rounded bg-slate-800/70 mx-auto" />
    </div>
  </div>
);

interface EditorialSidebarProps {
  currentArticleId?: string;
  widgetOrder?: HomeSidebarWidgetKey[];
}

export const EditorialSidebar: React.FC<EditorialSidebarProps> = ({ currentArticleId, widgetOrder }) => {
  const {
    articles,
    films,
    buzzList,
    ratings,
    currentUser,
    isLoggedIn,
    setLoginModalOpen,
    addBuzzPost,
    likeBuzzPost,
    navigateTo,
    showToast,
    openShareModal,
    allUsers,
    usersById,
  } = useApp();

  const [quickBuzzText, setQuickBuzzText] = useState('');
  const [quickTaggedFilmId, setQuickTaggedFilmId] = useState('');
  const [quickFilmSearch, setQuickFilmSearch] = useState('');
  const [isQuickFilmPickerOpen, setIsQuickFilmPickerOpen] = useState(false);
  const [quickSkor, setQuickSkor] = useState<number | undefined>(undefined);
  const [newsletterEmail, setNewsletterEmail] = useState('');

  const [sidebarLeaderboardPeriod, setSidebarLeaderboardPeriod] = useState<LeaderboardPeriod>('all');

  const resolvedWidgets = useMemo(() => {
    return resolveSidebarWidgetOrder(widgetOrder);
  }, [widgetOrder]);

  // Combined top 5 leaderboard entries derived strictly from canonical getCombinedLeaderboard util
  const leaderboardData = useMemo(() => {
    return getCombinedLeaderboard(allUsers, ratings, sidebarLeaderboardPeriod);
  }, [allUsers, ratings, sidebarLeaderboardPeriod]);

  // Recommended articles for sidebar (excluding currently opened article if provided)
  const recommendedArticles = articles
    .filter(a => a.id !== currentArticleId)
    .filter(a => a.tags.includes('IMAX') || a.tags.includes('Denis Villeneuve') || a.tags.includes('Plot Twist') || a.featured)
    .slice(0, 4);

  // Keep the quick-buzz film picker lightweight: never render the whole catalog,
  // only the first 10 matches for the current query.
  const quickFilmMatches = useMemo(() => {
    const query = quickFilmSearch.trim().toLowerCase();
    const matches = query
      ? films.filter(f => f.title.toLowerCase().includes(query))
      : films;
    return matches.slice(0, 10);
  }, [films, quickFilmSearch]);

  const handleQuickFilmSelect = (film: { id: string; title: string }) => {
    setQuickTaggedFilmId(film.id);
    setQuickFilmSearch(film.title);
    setIsQuickFilmPickerOpen(false);
  };

  const handleQuickBuzzSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLoggedIn) {
      setLoginModalOpen(true);
      showToast('Silakan masuk terlebih dahulu untuk memposting buzz opini!');
      return;
    }
    if (!quickBuzzText.trim()) return;
    addBuzzPost(quickBuzzText, quickTaggedFilmId || undefined, quickSkor);
    setQuickBuzzText('');
    setQuickTaggedFilmId('');
    setQuickFilmSearch('');
    setIsQuickFilmPickerOpen(false);
    setQuickSkor(undefined);
    showToast('Buzz opini kamu berhasil diposting ke feed komunitas!');
  };

  const handleNewsletterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newsletterEmail) return;
    showToast(`Terima kasih! Email ${newsletterEmail} berhasil terdaftar di Warga Sotoy Club.`);
    setNewsletterEmail('');
  };

  const renderWidget = (key: HomeSidebarWidgetKey) => {
    switch (key) {
      case 'live_buzz':
        return (
          <div key="live_buzz" id="sidebar-live-buzz" className="bg-[#171717] border border-white/[0.08] rounded-3xl p-5 shadow-xl">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-white/[0.08]">
              <div className="flex items-center gap-2">
                <span className="w-1.5 h-3.5 bg-[#FF2E7E] rounded-full inline-block" />
                <h3 className="font-display font-bold text-sm text-white">
                  Buzz & Opini Warga
                </h3>
              </div>
              <button
                onClick={() => navigateTo('community-feed')}
                className="text-xs font-semibold text-[#FF2E7E] hover:underline"
              >
                Semua Feed →
              </button>
            </div>

            {/* Fast Quick-Post Box for Live Feed */}
            <form onSubmit={handleQuickBuzzSubmit} className="mb-4 bg-black/40 p-3 rounded-2xl border border-white/[0.08]">
              <div className="flex items-center gap-2 mb-2">
                {isLoggedIn ? (
                  <>
                    <img
                      src={currentUser.avatar?.trim() || DEFAULT_AVATAR}
                      alt={currentUser.name}
                      className="w-6 h-6 rounded-full object-cover ring-1 ring-white/10"
                    />
                    <span className="text-xs font-semibold text-white">{currentUser.name}</span>
                    <span className="text-[10px] text-slate-400 font-medium">({currentUser.roleTitle.split(' ')[0]})</span>
                  </>
                ) : (
                  <>
                    <div className="w-6 h-6 rounded-full bg-slate-800 flex items-center justify-center text-slate-500 shrink-0">
                      <UserIcon className="w-3.5 h-3.5" />
                    </div>
                    <span className="text-xs font-medium text-slate-400">Tamu Cinephile</span>
                  </>
                )}
              </div>

              <textarea
                value={quickBuzzText}
                onChange={e => setQuickBuzzText(e.target.value)}
                placeholder={isLoggedIn ? "Drop hot take, review kilat, atau tebakan box office kamu..." : "Masuk untuk drop opini sinema kamu..."}
                rows={2}
                className="w-full bg-transparent border-none text-xs text-white placeholder-slate-500 focus:outline-none resize-none"
              />

              <div className="flex items-center justify-between pt-2 border-t border-white/[0.08] mt-1">
                <div
                  className="relative"
                  onBlur={e => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setIsQuickFilmPickerOpen(false);
                    }
                  }}
                >
                  <input
                    type="text"
                    aria-label="Tag film (opsional)"
                    value={quickFilmSearch}
                    onChange={e => {
                      const value = e.target.value;
                      setQuickFilmSearch(value);
                      setIsQuickFilmPickerOpen(true);
                      if (quickTaggedFilmId) {
                        const selected = films.find(f => f.id === quickTaggedFilmId);
                        if (!selected || value !== selected.title) {
                          setQuickTaggedFilmId('');
                        }
                      }
                    }}
                    onFocus={() => setIsQuickFilmPickerOpen(true)}
                    onKeyDown={e => {
                      if (e.key === 'Escape') setIsQuickFilmPickerOpen(false);
                    }}
                    placeholder="Tag Film (Opsional)"
                    autoComplete="off"
                    className="bg-slate-900 text-[11px] text-slate-300 rounded-lg px-2 py-1 border border-white/10 w-[130px] max-w-[130px] placeholder:text-slate-500 focus:outline-none focus:border-[#FF2E7E]/60"
                  />

                  {isQuickFilmPickerOpen && (
                    <div className="absolute bottom-full left-0 mb-1 w-[220px] max-h-56 overflow-y-auto bg-slate-900 border border-white/10 rounded-xl shadow-2xl z-30 py-1">
                      {quickFilmMatches.length > 0 ? (
                        quickFilmMatches.map(film => (
                          <button
                            key={film.id}
                            type="button"
                            onClick={() => handleQuickFilmSelect(film)}
                            className={`w-full text-left px-2.5 py-1.5 text-[11px] truncate transition-colors ${
                              film.id === quickTaggedFilmId
                                ? 'bg-[#D81B60]/20 text-[#FF2E7E]'
                                : 'text-slate-300 hover:bg-white/5 hover:text-white'
                            }`}
                          >
                            {film.title}
                          </button>
                        ))
                      ) : (
                        <div className="px-2.5 py-1.5 text-[11px] text-slate-500">
                          Film tidak ditemukan
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  className="bg-[#D81B60] hover:bg-[#B5174F] text-white text-xs font-semibold px-3 py-1 rounded-lg flex items-center gap-1 transition-all active:scale-95 shadow-md shadow-[#FF2E7E]/20"
                >
                  <span>Buzz</span>
                  <Send className="w-3 h-3" />
                </button>
              </div>
            </form>

            {/* Recent Buzz Stream */}
            <div className="space-y-3">
              {buzzList.slice(0, 3).map(post => {
                const resolvedAuthor = resolveAuthor(post.author, usersById) ?? post.author;
                return (
                <div
                  key={post.id}
                  id={`sidebar-buzz-item-${post.id}`}
                  className="p-3 rounded-2xl bg-white/[0.02] border border-white/[0.06] hover:border-white/15 transition-colors"
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <div
                      onClick={() => navigateTo('user-profile', { userId: post.author.id })}
                      className="flex items-center gap-2 cursor-pointer group"
                    >
                      <img
                        src={(resolvedAuthor.avatar || post.author.avatar)?.trim() || DEFAULT_AVATAR}
                        alt={resolvedAuthor.name || post.author.name}
                        className="w-6 h-6 rounded-full object-cover ring-1 ring-white/10 group-hover:ring-[#FF2E7E] transition-all"
                      />
                      <div>
                        <div className="text-xs font-semibold text-white group-hover:text-[#FF2E7E] transition-colors leading-tight">
                          {resolvedAuthor.name || post.author.name}
                        </div>
                        <div
                          className="text-[10px] text-slate-400 font-mono tabular-nums"
                          title={formatFullDateTime(post.createdAt)}
                        >
                          {formatRelativeTime(post.createdAt)}
                        </div>
                      </div>
                    </div>
                    {(resolvedAuthor.role || post.author.role) && (
                      <RoleBadge role={(resolvedAuthor.role || post.author.role)!} size="xs" />
                    )}
                  </div>

                  {post.taggedFilm && (
                    <div
                      onClick={() => navigateTo('film-detail', { filmId: post.taggedFilm?.id })}
                      className="text-[11px] font-medium text-sky-400 hover:underline mb-1 flex items-center gap-1 cursor-pointer"
                    >
                      <Film className="w-3 h-3" />
                      <span>{post.taggedFilm.title}</span>
                      {post.skorSotoyMention && (
                        <span className="text-slate-300 ml-1 font-mono tabular-nums font-semibold">★ {post.skorSotoyMention.toFixed(1)}</span>
                      )}
                    </div>
                  )}

                  <p className="text-slate-300 text-xs leading-relaxed mb-2">
                    <LinkifiedText content={post.content} interactive={false} />
                  </p>

                  <div className="pt-2 border-t border-white/[0.06] space-y-2">
                    <QuickReactionBar
                      buzzId={post.id}
                      reactions={post.reactions}
                      myReaction={post.myReaction}
                      compact={true}
                    />
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <button
                        id={`sidebar-buzz-reply-${post.id}`}
                        onClick={() => navigateTo('buzz-detail', { buzzId: post.id })}
                        className="flex items-center gap-1 hover:text-white transition-colors"
                        title="Balas diskusi buzz ini"
                      >
                        <MessageSquare className="w-3.5 h-3.5 text-slate-500" />
                        <span className="font-mono tabular-nums">{(post.replies && post.replies.length > 0 ? post.replies.length : post.repliesCount) || 0} Balasan</span>
                      </button>
                      <button
                        onClick={() => {
                          const postFilm = post.taggedFilm ? films.find(f => f.id === post.taggedFilm?.id) || post.taggedFilm : null;
                          const postFilmScore = postFilm ? resolveFilmDisplayScore(postFilm).overall : null;
                          const postArticle = post.taggedArticle ? articles.find(a => a.id === post.taggedArticle?.id) || post.taggedArticle : null;
                          const authorHandle = (resolvedAuthor.handle || post.author.handle).startsWith('@')
                            ? (resolvedAuthor.handle || post.author.handle)
                            : `@${resolvedAuthor.handle || post.author.handle}`;
                          openShareModal({
                            title: `Buzz Diskusi: ${resolvedAuthor.name || post.author.name}`,
                            text: post.content,
                            tags: post.tags,
                            type: 'buzz',
                            image: resolvedAuthor.avatar || post.author.avatar,
                            imageUrl: resolvedAuthor.avatar || post.author.avatar,
                            authorAvatar: resolvedAuthor.avatar || post.author.avatar,
                            authorName: resolvedAuthor.name || post.author.name,
                            authorHandle: resolvedAuthor.handle || post.author.handle,
                            authorRole: resolvedAuthor.role || post.author.role,
                            likes: post.likes,
                            replies: (post.replies && post.replies.length > 0 ? post.replies.length : post.repliesCount) || 0,
                            meta: postFilm ? `Membahas film ${postFilm.title}` : `${authorHandle} di Sotoy Film`,
                            buzzImage: post.image,
                            taggedFilmPoster: (postFilm as any)?.posterUrl || (postFilm as any)?.poster,
                            taggedFilmTitle: postFilm?.title,
                            taggedFilmYear: postFilm?.year,
                            taggedFilmScore: postFilmScore ?? undefined,
                            taggedFilmGenres: (postFilm as any)?.genres,
                            taggedArticleTitle: postArticle?.title,
                            taggedArticleCover: (postArticle as any)?.coverImage,
                            taggedArticleCategory: (postArticle as any)?.category,
                            taggedArticleAuthor:
                              (postArticle as any)?.authorName || (postArticle as any)?.author?.name,
                            taggedCollectionName: post.sharedCollection?.name,
                            taggedCollectionItemCount: post.sharedCollection?.itemCount,
                            taggedCollectionPreviewImages: post.sharedCollection?.previewImages,
                          });
                        }}
                        className="flex items-center gap-1 hover:text-white transition-colors"
                        title="Bagikan Buzz ke Instagram / Medsos"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
              })}
            </div>
          </div>
        );

      case 'leaderboard':
        return (
          <div key="leaderboard" id="sidebar-sotoy-leaderboard" className="bg-[#171717] border border-white/[0.08] rounded-3xl p-5 shadow-xl space-y-3.5">
            {/* Plain Heading */}
            <div className="flex items-center justify-between pb-2 border-b border-white/[0.08]">
              <div className="flex items-center gap-2">
                <span className="w-1.5 h-3.5 bg-[#FF2E7E] rounded-full inline-block" />
                <h3 className="font-display font-bold text-sm text-white">
                  Sotoy Leaderboard
                </h3>
              </div>
              <button
                type="button"
                onClick={() => navigateTo('panduan-leaderboard')}
                title="Panduan Leaderboard"
                className="p-1.5 rounded-xl bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 hover:border-[#FF2E7E] transition-all cursor-pointer inline-flex items-center justify-center shadow-sm"
              >
                <Info className="w-3.5 h-3.5 text-[#FF2E7E]" />
              </button>
            </div>

            {/* Short Description */}
            <p className="text-xs text-slate-400 leading-relaxed -mt-1">
              Peringkat warga teraktif yang paling rajin mengulas dan memberi rating film.
            </p>

            {/* Period Tabs */}
            <div className="flex items-center justify-start">
              <React.Suspense fallback={<LeaderboardTabsPlaceholder />}>
                <LeaderboardPeriodTabs
                  activePeriod={sidebarLeaderboardPeriod}
                  onChangePeriod={setSidebarLeaderboardPeriod}
                />
              </React.Suspense>
            </div>

            {/* Flat Leaderboard List */}
            <React.Suspense
              fallback={<LeaderboardRowsPlaceholder rows={Math.min(leaderboardData.length, 5)} />}
            >
              <LeaderboardCard
                entries={leaderboardData}
                compact={true}
                limit={5}
                flat={true}
                minimal={false}
                hideHeader={true}
                showFooterLink={true}
              />
            </React.Suspense>
          </div>
        );

      case 'recommended_articles':
        return (
          <div key="recommended_articles" id="sidebar-recommended-articles" className="bg-[#171717] border border-white/[0.08] rounded-3xl p-5 shadow-xl">
            <div className="flex items-center gap-2 pb-3 mb-4 border-b border-white/[0.08]">
              <span className="w-1.5 h-3.5 bg-slate-300 rounded-full inline-block" />
              <h3 className="font-display font-bold text-sm text-white">
                Rekomendasi Redaksi
              </h3>
            </div>

            <div className="space-y-3">
              {recommendedArticles.map((rec, i) => (
                <article
                  key={rec.id}
                  className="relative flex items-center gap-3 p-2 rounded-2xl hover:bg-white/[0.04] transition-colors cursor-pointer group"
                >
                  <span className="font-mono tabular-nums font-bold text-xs text-slate-400 group-hover:text-slate-300 transition-colors w-5 text-center">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <img
                    src={rec.coverImage?.trim() || DEFAULT_COVER}
                    loading="lazy"
                    decoding="async"
                    alt={rec.title}
                    className="w-12 h-12 object-cover rounded-xl shrink-0 border border-white/10"
                  />
                  <div className="flex-1 min-w-0">
                    <h3 className="text-xs font-semibold text-white group-hover:text-slate-200 transition-colors line-clamp-2 leading-snug">
                      <SmartLink
                        to={buildArticlePath(rec)}
                        className="after:absolute after:inset-0 focus-visible:outline-none"
                      >
                        {rec.title}
                      </SmartLink>
                    </h3>
                    <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-400">
                      <span className="text-[#FF2E7E] font-medium">{rec.category}</span>
                      <span>{rec.readTime}</span>
                    </div>
                  </div>
                  <button
                    id={`sidebar-share-rec-btn-${rec.id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      openShareModal({
                        title: rec.title,
                        url: window.location.href,
                        text: rec.excerpt,
                        tags: rec.tags,
                        image: rec.coverImage,
                        imageUrl: rec.coverImage,
                        type: 'article',
                        category: rec.category,
                        authorName: rec.author.name,
                        authorAvatar: rec.author.avatar,
                        meta: `${rec.category.toUpperCase()} • ${rec.author.name} (${rec.readTime})`,
                      });
                    }}
                    className="relative z-10 p-1.5 rounded-lg hover:bg-white/10 text-slate-500 hover:text-white transition-colors shrink-0"
                    title="Bagikan Artikel"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                  </button>
                </article>
              ))}
            </div>
          </div>
        );

      case 'cta':
        return (
          <div
            key="cta"
            id="sidebar-community-cta"
            className="bg-[#171717] border border-[#FF2E7E]/30 rounded-3xl p-5 shadow-xl relative overflow-hidden"
          >
            <div className="text-[#FF2E7E] font-semibold text-xs uppercase tracking-wider mb-1">
              Warga Sotoy Club
            </div>
            <h3 className="font-display font-bold text-base text-white mb-2 leading-snug">
              Kurasi Mingguan & Akses Voting
            </h3>
            <p className="text-slate-400 text-xs mb-4 leading-relaxed">
              Dapatkan rangkuman ulasan festival film, riset teknologi sinema, dan hak suara di voting Skor Sotoy bulanan.
            </p>

            <form onSubmit={handleNewsletterSubmit} className="space-y-2.5">
              <input
                type="email"
                value={newsletterEmail}
                onChange={e => setNewsletterEmail(e.target.value)}
                placeholder="Masukkan email kamu..."
                required
                className="w-full bg-black/40 border border-white/[0.1] rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#FF2E7E]"
              />
              <button
                type="submit"
                className="w-full bg-[#D81B60] hover:bg-[#B5174F] text-white font-semibold text-xs py-2.5 rounded-xl shadow-lg shadow-[#FF2E7E]/20 transition-all active:scale-95"
              >
                Berlangganan Gratis
              </button>
            </form>
          </div>
        );

      case 'ad':
        return <AdBannerSlot key="ad" variant="sidebar" />;

      default:
        return null;
    }
  };

  return (
    <aside id="editorial-home-sidebar" className="space-y-6">
      {resolvedWidgets.map(key => renderWidget(key))}
    </aside>
  );
};
