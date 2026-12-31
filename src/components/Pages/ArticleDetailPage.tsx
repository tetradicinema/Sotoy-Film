import React, { useState, useEffect, useMemo, useRef } from 'react';
import { LinkifiedText } from '../Common/LinkifiedText';
import { LegacyMarkdownContent } from '../Common/LegacyMarkdownContent';
import { useParams } from 'react-router-dom';
import { collection, doc, setDoc, onSnapshot, updateDoc, increment } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { formatRelativeTime } from '../../utils/formatRelativeTime';
import {
  ArrowLeft,
  Clock,
  Eye,
  Heart,
  Share2,
  Bookmark,
  BookmarkCheck,
  MessageCircle,
  Star,
  Sparkles,
  ChevronRight,
  Send,
  Lock,
  LogIn,
  Film,
  Award,
  Check,
  Plus,
  UserPlus,
  Edit3,
  MessageSquare,
  BookOpen,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { Article, FilmItem } from '../../types';
import { isArticleUnpublished } from '../../utils/articleHelpers';
import {
  fetchArticleBySlugRest,
  mapArticleData,
  mapArticleRelatedFilm,
  mergeArticleWithPrefetch,
  readSeoPrefetch,
} from '../../utils/seoPrefetch';
import { useDynamicArticleAuthor } from '../../hooks/useDynamicArticleAuthor';
import { SEOHead } from '../SEO/SEOHead';
import { createArticleSchemaFromArticle, generateBreadcrumbSchema } from '../../utils/schemaHelpers';
import { buildArticleBreadcrumbs, toSchemaItems } from '../../utils/breadcrumbs';
import {
  buildReviewJsonLd,
  formatReviewScoreLabel,
  normalizeReviewAuthorName,
} from '../../utils/reviewJsonLd';
import { buildReviewFilmInfoBox } from '../../utils/filmInfoBox';
import { ReviewFilmInfoBox } from '../Common/ReviewFilmInfoBox';
import { StarRating } from '../Common/StarRating';
import { ScoreBadge } from '../Common/ScoreBadge';
import { AddToCollectionModal } from '../Modals/AddToCollectionModal';
import { CollectionPickerPopover } from '../Common/CollectionPickerPopover';
import { AdBannerSlot } from '../Common/AdBannerSlot';
import { BreadcrumbNavigation } from '../Navigation/BreadcrumbNavigation';
import { EditorialSidebar } from '../Common/EditorialSidebar';
import { RateFilmModal } from '../Modals/RateFilmModal';
import { ArticleDetailSkeleton } from '../Skeletons';
import { DEFAULT_AVATAR, DEFAULT_POSTER, DEFAULT_COVER } from '../../data/mockData';
import { slugify } from '../../utils/slugify';
import { buildArticlePath, buildFilmPath } from '../../utils/entityPaths';
import { resolveFilmDisplayScore } from '../../utils/filmRatings';
import { SmartLink } from '../Common/SmartLink';

// Code-split the Tiptap content renderer so readers don't download the editor runtime
const TiptapContentRenderer = React.lazy(() =>
  import('../Common/TiptapContentRenderer').then(m => ({ default: m.TiptapContentRenderer }))
);

export const ArticleDetailPage: React.FC = () => {
  const {
    selectedArticleId,
    articles,
    isLoadingArticles,
    films,
    currentUser,
    isLoggedIn,
    isAdmin,
    isWriter,
    setLoginModalOpen,
    likeArticle,
    toggleWatchlist,
    isFilmInWatchlist,
    toggleSaveArticle,
    isArticleSaved,
    navigateTo,
    showToast,
    openShareModal,
    toggleFollowUser,
    isFollowing,
    collections,
    isItemInAnyCollection,
  } = useApp();

  const { slug } = useParams<{ slug?: string }>();

  // A slug route must only resolve an article matching that slug/id. Never fall
  // back to a previously selected article, or navigating to another article
  // would keep rendering the old one while the new route is loading.
  const rawArticle = slug
    ? articles.find(a => (a.slug && a.slug === slug) || a.id === slug || slugify(a.title) === slug)
    : (selectedArticleId ? articles.find(a => a.id === selectedArticleId) : articles[0]);

  // Bot-prerendered payload: renders synchronously without any network stream.
  // It is still read when a context/list article exists so review fields and
  // the resolved related film can fill gaps in the light list projection.
  const prefetchedRaw = useMemo(() => {
    if (!slug) return null;
    return readSeoPrefetch('article', slug);
  }, [slug]);
  const prefetchedArticle = useMemo(
    () => (prefetchedRaw && slug ? mapArticleData(prefetchedRaw, slug) : null),
    [prefetchedRaw, slug]
  );
  const prefetchedRelatedFilm = useMemo(
    () => (prefetchedRaw ? mapArticleRelatedFilm(prefetchedRaw) : null),
    [prefetchedRaw]
  );

  const [restArticle, setRestArticle] = useState<Article | null>(null);
  const [restAttemptedSlug, setRestAttemptedSlug] = useState<string | null>(null);
  const [isRestFetching, setIsRestFetching] = useState(false);
  const restAttemptedSlugRef = useRef<string | null>(null);
  const restRequestIdRef = useRef(0);

  // Clear request-scoped REST state when the route slug changes so a previous
  // article can never leak into the next article's render.
  useEffect(() => {
    restAttemptedSlugRef.current = null;
    restRequestIdRef.current += 1;
    setRestArticle(null);
    setRestAttemptedSlug(null);
    setIsRestFetching(false);
  }, [slug]);

  const restKey = slug || rawArticle?.slug || rawArticle?.id;
  const restArticleForSlug = restArticle && (restArticle.slug === restKey || restArticle.id === restKey)
    ? restArticle
    : null;
  // List items loaded through the REST fallback carry no body; use the full
  // document fetched by slug once it arrives. A prefetched body fills the gap
  // immediately, while prefetched review fields always survive the merge.
  const rawHasBody = !!rawArticle && !!(rawArticle.content || rawArticle.contentJson);
  const prefetchedHasBody =
    !!prefetchedArticle && !!(prefetchedArticle.content || prefetchedArticle.contentJson);
  const rawArticleResolved = useMemo(
    () => mergeArticleWithPrefetch(rawArticle, prefetchedArticle),
    [rawArticle, prefetchedArticle]
  );
  const restArticleResolved = useMemo(
    () => mergeArticleWithPrefetch(restArticleForSlug, prefetchedArticle),
    [restArticleForSlug, prefetchedArticle]
  );
  const bodyKey = slug || rawArticle?.slug || rawArticle?.id || '';
  const needsFullBody = !!rawArticle && !rawHasBody && !!bodyKey;
  const resolvedArticle =
    (rawHasBody && rawArticleResolved) ||
    restArticleResolved ||
    rawArticleResolved ||
    prefetchedArticle;
  const resolvedHasBody =
    !!resolvedArticle && !!(resolvedArticle.content || resolvedArticle.contentJson);

  const unpublished = resolvedArticle ? isArticleUnpublished(resolvedArticle) : false;
  const isOwner = currentUser?.id && (resolvedArticle?.author?.id === currentUser.id || resolvedArticle?.authorId === currentUser.id);
  const isAuthorized = isOwner || isAdmin || isWriter;
  const article = (resolvedArticle && (!unpublished || isAuthorized)) ? resolvedArticle : null;
  const author = useDynamicArticleAuthor(article?.authorId || article?.author?.id, article?.author);
  const [commentText, setCommentText] = useState('');
  const [rateModalOpen, setRateModalOpen] = useState(false);
  const [collectionModalArticle, setCollectionModalArticle] = useState<any | null>(null);
  const [collectionModalFilm, setCollectionModalFilm] = useState<any | null>(null);

  interface ArticleCommentItem {
    id: string;
    name: string;
    avatar: string;
    text: string;
    time: string;
    userId?: string;
  }

  const DEFAULT_COMMENTS: ArticleCommentItem[] = [];

  const [comments, setComments] = useState<ArticleCommentItem[]>(DEFAULT_COMMENTS);

  // Real-time synchronization of persistent article comments from Firestore
  useEffect(() => {
    if (!article?.id) return;
    const commentsCol = collection(db, 'articles', article.id, 'comments');
    const unsub = onSnapshot(
      commentsCol,
      (snapshot) => {
        if (snapshot.empty) {
          setComments([]);
          return;
        }
        const loaded: ArticleCommentItem[] = [];
        snapshot.forEach((docSnap) => {
          const d = docSnap.data();
          loaded.push({
            id: docSnap.id,
            name: d.userName || 'Warga Sotoy',
            avatar: d.userAvatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=200&q=80',
            text: d.text || '',
            time: d.createdAt ? formatRelativeTime(d.createdAt) : 'Baru saja',
            userId: d.userId,
          });
        });
        loaded.sort((a, b) => b.id.localeCompare(a.id));
        setComments(loaded.length > 0 ? loaded : []);
      },
      (err) => {
        console.warn('[ArticleComments] Error loading comments:', err.message);
        setComments([]);
      }
    );
    return () => unsub();
  }, [article?.id]);

  const discussedFilms = useMemo(() => {
    if (!article) return [] as FilmItem[];
    const findFilm = (id: string): FilmItem | null =>
      films.find(f => f.id === id) ||
      (prefetchedRelatedFilm && prefetchedRelatedFilm.id === id ? prefetchedRelatedFilm : null);
    const list: FilmItem[] = [];
    if (article.relatedFilmIds && Array.isArray(article.relatedFilmIds)) {
      article.relatedFilmIds.forEach(id => {
        const found = findFilm(id);
        if (found && !list.some(item => item.id === found.id)) list.push(found);
      });
    }
    if (article.relatedFilmId) {
      const found = findFilm(article.relatedFilmId);
      if (found && !list.some(item => item.id === found.id)) list.push(found);
    }
    if (list.length === 0) {
      const fallback = films.find(f =>
        article.title.toLowerCase().includes(f.title.toLowerCase()) ||
        article.tags.some(t => t.toLowerCase() === f.title.toLowerCase()) ||
        (f.id === 'film-1' && (article.category === 'movies' || article.title.includes('Dune')))
      );
      if (fallback) list.push(fallback);
    }
    return list;
  }, [article, films, prefetchedRelatedFilm]);

  const [activeDiscussedFilmIndex, setActiveDiscussedFilmIndex] = useState(0);
  const discussedFilm = discussedFilms[activeDiscussedFilmIndex] || discussedFilms[0] || null;
  const discussedFilmScore = discussedFilm ? resolveFilmDisplayScore(discussedFilm) : null;

  // One REST lookup only after context loading finished and prefetch missed.
  // `restAttemptedSlug` is intentionally not a dependency: setting it must not
  // abort the request that is already in flight.
  useEffect(() => {
    const lookupKey = slug || rawArticle?.slug || rawArticle?.id || '';
    const bodyMissing = !!rawArticle && !(rawArticle.content || rawArticle.contentJson);
    if (
      !lookupKey ||
      (rawArticle && !bodyMissing) ||
      (prefetchedArticle && prefetchedHasBody) ||
      (!rawArticle && prefetchedArticle) ||
      isLoadingArticles
    ) return;
    if (restAttemptedSlugRef.current === lookupKey) return;

    restAttemptedSlugRef.current = lookupKey;
    const requestId = restRequestIdRef.current + 1;
    restRequestIdRef.current = requestId;
    setRestAttemptedSlug(lookupKey);
    setIsRestFetching(true);

    fetchArticleBySlugRest(lookupKey)
      .then(data => {
        if (restRequestIdRef.current !== requestId) return;
        setRestArticle(data ? mapArticleData(data, lookupKey) : null);
      })
      .catch(() => {
        if (restRequestIdRef.current !== requestId) return;
        setRestArticle(null);
      })
      .finally(() => {
        if (restRequestIdRef.current !== requestId) return;
        setIsRestFetching(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, rawArticle, prefetchedArticle, isLoadingArticles]);

  const shouldFetchRest =
    !rawArticle &&
    !prefetchedArticle &&
    !restArticleForSlug &&
    !!slug &&
    restAttemptedSlug !== slug;

  const bodyPending =
    needsFullBody &&
    !resolvedHasBody &&
    !restArticleForSlug &&
    (isRestFetching || restAttemptedSlug !== bodyKey);

  if ((!article && (isLoadingArticles || isRestFetching || shouldFetchRest)) || bodyPending) {
    return <ArticleDetailSkeleton />;
  }

  if (!article) {
    return (
      <div className="min-h-[60vh] py-16 flex items-center justify-center">
        <div className="text-center space-y-4 max-w-md mx-auto px-4">
          <div className="w-14 h-14 rounded-2xl bg-rose-500/20 text-rose-400 mx-auto flex items-center justify-center">
            <MessageSquare className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-display font-black text-white">Artikel Tidak Ditemukan</h2>
          <p className="text-slate-400 text-xs leading-relaxed">
            Artikel yang Anda cari mungkin telah dihapus, diarsipkan, atau tautan yang Anda tuju salah.
          </p>
          <button
            onClick={() => navigateTo('home')}
            className="px-5 py-2.5 rounded-xl bg-white text-slate-950 text-xs font-bold hover:bg-slate-200 transition-colors"
          >
            Kembali ke Beranda
          </button>
        </div>
      </div>
    );
  }

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    if (!isLoggedIn) {
      setLoginModalOpen(true);
      return;
    }

    const textToSave = commentText.trim();
    const commentId = `comment-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const newCommentItem: ArticleCommentItem = {
      id: commentId,
      name: currentUser.name,
      avatar: currentUser.avatar,
      text: textToSave,
      time: 'Baru saja',
      userId: currentUser.id,
    };

    setComments(prev => [newCommentItem, ...prev]);
    setCommentText('');
    showToast('Komentar kamu berhasil ditambahkan!');

    if (article?.id) {
      try {
        await setDoc(doc(db, 'articles', article.id, 'comments', commentId), {
          id: commentId,
          articleId: article.id,
          userId: currentUser.id,
          userName: currentUser.name,
          userAvatar: currentUser.avatar,
          text: textToSave,
          createdAt: new Date().toISOString(),
        });
        updateDoc(doc(db, 'articles', article.id), {
          commentsCount: increment(1),
        }).catch(() => {});
      } catch (err) {
        console.warn('[ArticleComments] Failed to persist comment to Firestore:', err);
      }
    }
  };

  const handleShare = () => {
    openShareModal({
      title: article.title,
      url: window.location.href,
      text: article.excerpt || `Simak ulasan mendalam "${article.title}" oleh ${article.author.name} di Sotoy Film!`,
      tags: article.tags,
      image: article.coverImage,
      imageUrl: article.coverImage,
      type: 'article',
      category: article.category,
      authorName: article.author.name,
      authorAvatar: article.author.avatar,
      meta: `${article.category.toUpperCase()} • ${article.author.name} (${article.readTime})`,
    });
  };

  const relatedArticles = articles
    .filter(a => a.id !== article.id && a.category === article.category)
    .slice(0, 3);

  // Prepare SEO Metadata & Structured Schemas
  const articleSlug = article.slug || article.id;
  const seoUrl = `https://www.sotoyfilm.my.id/artikel/${articleSlug}`;
  const breadcrumbItems = buildArticleBreadcrumbs(article);
  const breadcrumbSchema = generateBreadcrumbSchema(toSchemaItems(breadcrumbItems));

  const articleSchema = createArticleSchemaFromArticle(article, {
    currentUrl: seoUrl,
    authorName: author.displayName || author.name || article.author.name,
    authorAvatar: author.avatarURL || author.avatar || article.author.avatar,
  });

  // Review JSON-LD is emitted only for live film/series reviews with a valid
  // 1-10 score and an exact, resolvable related film. The same label is
  // rendered visibly below the title so marked-up ratings stay transparent.
  const relatedFilmId =
    typeof article.relatedFilmId === 'string' ? article.relatedFilmId.trim() : '';
  const embeddedRelatedFilm =
    prefetchedRelatedFilm && relatedFilmId && prefetchedRelatedFilm.id === relatedFilmId
      ? prefetchedRelatedFilm
      : null;
  const relatedFilm = relatedFilmId
    ? embeddedRelatedFilm ?? films.find(film => film.id === relatedFilmId) ?? null
    : null;
  const embeddedReviewAuthorName = normalizeReviewAuthorName(article.author?.name);
  const dynamicReviewAuthorName = !author.loading
    ? normalizeReviewAuthorName(author.displayName || author.name)
    : '';
  const reviewSchema = buildReviewJsonLd({
    article,
    film: relatedFilm,
    authorName: dynamicReviewAuthorName || embeddedReviewAuthorName || undefined,
    canonicalUrl: seoUrl,
  });
  const reviewScoreLabel = reviewSchema
    ? formatReviewScoreLabel(reviewSchema.reviewRating.ratingValue)
    : null;
  const filmInfoBox = buildReviewFilmInfoBox(article, relatedFilm);

  return (
    <div className="min-h-screen py-8">
      <SEOHead
        title={article.seoTitle || article.title}
        description={article.metaDescription || article.excerpt || article.content.slice(0, 160)}
        image={article.ogImage || article.coverImage}
        url={seoUrl}
        type="article"
        article={article}
        author={{
          name: author.displayName || author.name || article.author.name,
          avatar: author.avatarURL || author.avatar || article.author.avatar,
        }}
        keywords={[...(article.tags || []), 'sotoy film', article.category, article.subCategory]}
        schema={[
          breadcrumbSchema,
          articleSchema,
          ...(reviewSchema ? [reviewSchema as unknown as Record<string, any>] : []),
        ]}
      />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        
        {/* Navigation Breadcrumbs */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-900 pb-3">
          <button
            onClick={() => navigateTo('home')}
            className="inline-flex items-center gap-2 text-xs font-bold text-slate-400 hover:text-white transition-colors self-start"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Kembali ke Beranda</span>
          </button>

          <div className="flex-1 min-w-0 md:flex md:justify-end">
            <BreadcrumbNavigation items={breadcrumbItems} />
          </div>
        </div>

        {/* Global Page Ad Banner */}
        <AdBannerSlot variant="leaderboard" />

        {/* 2-Column Main Layout: Article Body (8 Cols) & Sidebar (4 Cols) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          
          {/* MAIN ARTICLE COLUMN (8 Columns) */}
          <div className="lg:col-span-8 space-y-8">
            {/* Article Container */}
            <article className="bg-[#171717] border border-slate-800 rounded-3xl overflow-hidden shadow-2xl p-6 sm:p-10 space-y-6">
          
          {/* Category & Tags Header */}
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <span className="bg-[#FF2E7E] text-white font-black text-xs uppercase px-3 py-1 rounded-full">
                {article.category}
              </span>
              <span className="bg-slate-800 text-slate-300 font-bold text-xs uppercase px-3 py-1 rounded-full">
                {article.subCategory}
              </span>
            </div>

            {/* Likes count pill */}
            <button
              onClick={() => likeArticle(article.id)}
              className="bg-pink-500/15 border border-pink-500/40 px-3 py-1 rounded-full text-pink-400 font-bold text-xs flex items-center gap-1.5 hover:bg-pink-500/25 transition-colors"
            >
              <Heart className="w-3.5 h-3.5 fill-current" />
              <span>{article.likes} Suka</span>
            </button>
          </div>

          {/* Article Title */}
          <h1 className="font-display font-black text-2xl sm:text-4xl text-white tracking-tight leading-tight">
            {article.title}
          </h1>

          {/* Visible Skor Sotoy for the Review JSON-LD ratingValue */}
          {reviewScoreLabel && reviewSchema && (
            <ScoreBadge
              id="article-review-score"
              score={reviewSchema.reviewRating.ratingValue}
              label="Skor Sotoy"
            />
          )}

          {/* Excerpt */}
          <p className="text-slate-300 text-sm sm:text-base leading-relaxed italic border-l-4 border-[#FF2E7E] pl-4">
            {article.excerpt}
          </p>

          {/* Author & Meta bar */}
          <div className="flex items-center justify-between flex-wrap gap-4 py-4 border-y border-slate-800">
            {author.loading ? (
              <div className="flex items-center gap-3 animate-pulse">
                <div className="w-10 h-10 rounded-full bg-slate-800 shrink-0" />
                <div className="space-y-1.5">
                  <div className="h-4 w-32 bg-slate-800 rounded" />
                  <div className="h-3 w-24 bg-slate-800/60 rounded" />
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-3">
                <img
                  onClick={() => navigateTo('user-profile', { userId: author.id })}
                  src={author.avatarURL || author.avatar}
                  alt={author.displayName || author.name}
                  className="w-10 h-10 rounded-full object-cover ring-2 ring-[#FF2E7E] cursor-pointer hover:scale-105 transition-transform"
                  title={`Kunjungi profil ${author.displayName || author.name}`}
                />
                <div>
                  <div className="text-sm font-bold text-white flex items-center gap-1.5 flex-wrap">
                    <span
                      onClick={() => navigateTo('user-profile', { userId: author.id })}
                      className="cursor-pointer hover:text-[#FF2E7E] transition-colors"
                      title={`Kunjungi profil ${author.displayName || author.name}`}
                    >
                      {author.displayName || author.name}
                    </span>

                    {(!isLoggedIn || author.id !== currentUser.id) && (
                      <button
                        onClick={() => {
                          if (!isLoggedIn) {
                            setLoginModalOpen(true);
                            showToast(`Silakan masuk untuk mengikuti ${author.displayName || author.name}!`);
                            return;
                          }
                          toggleFollowUser(author.id);
                        }}
                        className={`ml-1 px-2.5 py-0.5 rounded-lg text-[10px] font-bold transition-all flex items-center gap-1 ${
                          isLoggedIn && isFollowing(author.id)
                            ? 'bg-slate-800 text-slate-300 border border-slate-700 hover:bg-red-500/20 hover:text-red-400'
                            : 'bg-gradient-to-r from-[#FF2E7E] to-[#e0266e] text-white shadow-sm hover:brightness-110 active:scale-95'
                        }`}
                        title={isLoggedIn && isFollowing(author.id) ? 'Klik untuk batal ikuti' : 'Ikuti Penulis ini'}
                      >
                        {isLoggedIn && isFollowing(author.id) ? (
                          <>
                            <Check className="w-2.5 h-2.5 text-emerald-400" />
                            <span>Mengikuti</span>
                          </>
                        ) : (
                          <>
                            <UserPlus className="w-2.5 h-2.5" />
                            <span>+ Ikuti Penulis</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    Diterbitkan {article.publishedAt} • {article.readTime}
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center gap-2.5 flex-wrap text-xs text-slate-400">
              {/* Edit in CMS button for Admin & Author */}
              {isLoggedIn && (isAdmin || isWriter || currentUser.role === 'admin' || currentUser.role === 'penulis_sotoy' || currentUser.id === article.author.id || currentUser.id === article.authorId || currentUser.id === '0PCmaBvJrzeaQgpf3sSTC4mnsh02') && (
                <button
                  id="article-edit-cms-btn"
                  onClick={() => navigateTo('write-article', { articleId: article.id })}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl font-bold transition-all bg-gradient-to-r from-pink-600/80 to-purple-600/80 hover:brightness-110 text-white border border-pink-400/40 shadow-md shadow-pink-950/30"
                  title="Buka dan Sunting Artikel ini di CMS Editor"
                >
                  <Edit3 className="w-3.5 h-3.5 text-amber-300" />
                  <span>Sunting di CMS</span>
                </button>
              )}

              <CollectionPickerPopover
                itemId={article.id}
                itemType="article"
                itemName={article.title}
                buttonId="article-save-library-btn"
                variant="compact"
              />

              <button
                id="article-like-btn"
                onClick={() => likeArticle(article.id)}
                className="flex items-center gap-1.5 bg-slate-900 hover:bg-[#FF2E7E] hover:text-white px-3 py-1.5 rounded-xl border border-slate-800 transition-colors"
              >
                <Heart className="w-4 h-4" />
                <span>{article.likes} Suka</span>
              </button>

              <button
                id="article-share-btn"
                onClick={handleShare}
                className="flex items-center gap-1.5 bg-gradient-to-r from-cyan-500/20 to-blue-500/20 text-[#FF2E7E] border border-cyan-500/40 hover:bg-[#FF2E7E] hover:text-slate-950 px-3 py-1.5 rounded-xl transition-all font-bold"
                title="Bagikan ke WhatsApp, X, FB, dll"
              >
                <Share2 className="w-4 h-4" />
                <span>Bagikan (Share)</span>
              </button>
            </div>
          </div>

          {/* Cover Image */}
          {article.coverImage?.trim() ? (
            <div className="rounded-2xl overflow-hidden max-h-[440px] w-full relative">
              <img
                src={article.coverImage.trim()}
                alt={article.coverImageAlt?.trim() || article.title}
                width={article.coverImageWidth || undefined}
                height={article.coverImageHeight || undefined}
                className="w-full h-auto max-h-[440px] object-contain bg-black"
              />
            </div>
          ) : null}

          {/* Article Main Body Content */}
          <div className="w-full">
            {article.contentFormat === 'tiptap' && article.contentJson ? (
              <React.Suspense fallback={<ArticleDetailSkeleton />}>
                <TiptapContentRenderer contentJson={article.contentJson} />
              </React.Suspense>
            ) : (
              <LegacyMarkdownContent content={article.content} />
            )}
          </div>

          {/* Tags */}
          <div className="pt-6 border-t border-slate-800 flex flex-wrap gap-2 items-center">
            <span className="text-xs font-bold text-slate-400">Tag Terkait:</span>
            {article.tags.map(tag => (
              <span
                key={tag}
                className="bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs px-3 py-1 rounded-xl border border-slate-800"
              >
                #{tag}
              </span>
            ))}
          </div>

          {/* Social Media Share Section */}
          <div className="mt-6 p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-slate-900 via-[#181a30] to-slate-900 border border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="space-y-1 text-center sm:text-left">
              <div className="text-xs font-bold text-white flex items-center justify-center sm:justify-start gap-2">
                <Share2 className="w-4 h-4 text-[#FF2E7E]" />
                <span>Bagikan Artikel & Ulasan Ini ke Media Sosial</span>
              </div>
              <p className="text-[11px] text-slate-400">
                Sebarkan analisis film ini langsung ke WhatsApp, X (Twitter), Facebook, dan Telegram
              </p>
            </div>
            <button
              onClick={handleShare}
              className="px-5 py-2.5 bg-gradient-to-r from-[#FF2E7E] to-[#e0266e] text-white text-xs font-black rounded-xl shadow-lg shadow-[#FF2E7E]/25 hover:brightness-110 active:scale-95 transition-all flex items-center gap-2 shrink-0"
            >
              <Share2 className="w-4 h-4" />
              <span>Bagikan Sekarang</span>
            </button>
          </div>

          {/* Bottom Film Info Box: only for film/series reviews with a resolvable related film */}
          {filmInfoBox && <ReviewFilmInfoBox model={filmInfoBox} />}
        </article>

        {/* Section Film Terkait: Opsi Memberikan Ulasan & Skor Sotoy */}
        {discussedFilm && (
          <section
            id="article-discussed-film-box"
            className="bg-[#171717] border border-white/10 rounded-3xl p-6 sm:p-8 shadow-2xl relative overflow-hidden"
          >
            <div className="flex items-center justify-between pb-4 mb-4 border-b border-white/10 flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-[#FF2E7E]/20 flex items-center justify-center text-[#FF2E7E]">
                  <Film className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-[10px] font-black uppercase tracking-widest text-[#FF2E7E] block">
                    {discussedFilms.length > 1 ? `Film yang Dibahas (${discussedFilms.length} Film)` : 'Film yang Dibahas dalam Artikel Ini'}
                  </span>
                  <h3 className="font-display font-black text-xl text-white">
                    {discussedFilm.title} ({discussedFilm.year})
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <SmartLink
                  id="view-full-film-btn"
                  to={buildFilmPath(discussedFilm)}
                  className="px-3.5 py-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-xs font-bold text-white border border-slate-700 transition-colors"
                >
                  Buka Halaman Film Lengkap →
                </SmartLink>
              </div>
            </div>

            {/* If multiple films are discussed, show selector chips */}
            {discussedFilms.length > 1 && (
              <div className="flex items-center gap-2 flex-wrap mb-6 pb-3 border-b border-white/5">
                <span className="text-xs text-slate-400 font-semibold mr-1">Pilih Film:</span>
                {discussedFilms.map((df: FilmItem, idx: number) => (
                  <button
                    key={df.id}
                    onClick={() => setActiveDiscussedFilmIndex(idx)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                      activeDiscussedFilmIndex === idx
                        ? 'bg-[#FF2E7E] text-white shadow-md'
                        : 'bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10'
                    }`}
                  >
                    <span>{df.title}</span>
                    <span className="opacity-70 font-mono text-[11px]">({df.year})</span>
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
              {/* Poster Film */}
              <div className="md:col-span-3">
                <div className="relative rounded-2xl overflow-hidden shadow-2xl border border-white/10 aspect-[2/3] group">
                  {discussedFilm.poster?.trim() ? (
                    <img
                      src={discussedFilm.poster.trim()}
                      alt={discussedFilm.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-slate-900 text-slate-700">
                      <Film className="w-10 h-10" />
                    </div>
                  )}
                  {discussedFilmScore && discussedFilmScore.overall !== null && (
                    <div className="absolute top-2 right-2 bg-black/85 backdrop-blur-md px-2 py-0.5 rounded-lg border border-[#FF2E7E]/40 text-[#FF2E7E] font-black text-xs">
                      ★ {discussedFilmScore.overall.toFixed(1)}
                    </div>
                  )}
                </div>
              </div>

              {/* Details & Actions */}
              <div className="md:col-span-9 space-y-4">
                <div>
                  <div className="flex items-center gap-2 text-xs text-slate-400 mb-1 flex-wrap">
                    <span className="text-white font-bold">{discussedFilm.originalTitle || discussedFilm.title}</span>
                    <span>•</span>
                    <span>{discussedFilm.duration}</span>
                    <span>•</span>
                    <span>Sutradara: <strong className="text-slate-200">{discussedFilm.director}</strong></span>
                  </div>

                  <div className="flex flex-wrap gap-1.5 my-2">
                    {discussedFilm.genres.map((g: string) => (
                      <span
                        key={g}
                        className="bg-slate-800/90 text-slate-300 text-[11px] font-semibold px-2.5 py-0.5 rounded-full border border-slate-700"
                      >
                        {g}
                      </span>
                    ))}
                  </div>

                  <p className="text-slate-300 text-xs sm:text-sm leading-relaxed line-clamp-3">
                    {discussedFilm.synopsis}
                  </p>
                </div>

                {/* Rating score highlights */}
                <div className="p-3.5 rounded-2xl bg-black/40 border border-slate-800 grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div>
                    <div className="text-[10px] text-slate-400 font-medium">Skor Komunitas Sotoy</div>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="text-lg font-medium text-[#FF2E7E]">
                        {discussedFilmScore && discussedFilmScore.community !== null
                          ? `★ ${discussedFilmScore.community.toFixed(1)}`
                          : '—'}
                      </span>
                      <span className="text-[11px] text-slate-400">/ 10.0 ({discussedFilm.totalVotes} ulasan)</span>
                    </div>
                  </div>

                  <div>
                    <div className="text-[10px] text-slate-400 font-medium">Skor Kritikus Sotoy</div>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="text-lg font-medium text-[#FF2E7E]">
                        {discussedFilmScore && discussedFilmScore.critic !== null
                          ? `★ ${discussedFilmScore.critic.toFixed(1)}`
                          : '—'}
                      </span>
                      <span className="text-[11px] text-slate-400">/ 10.0 (Critic Verified)</span>
                    </div>
                  </div>

                  <div className="col-span-2 sm:col-span-1 flex items-center">
                    <span className="text-xs text-slate-300">
                      Apakah kamu sudah menonton film ini?
                    </span>
                  </div>
                </div>

                {/* Call-to-action buttons */}
                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    id="rate-discussed-film-btn"
                    onClick={() => {
                      if (!isLoggedIn) {
                        setLoginModalOpen(true);
                      } else {
                        setRateModalOpen(true);
                      }
                    }}
                    className="px-5 py-2.5 bg-gradient-to-r from-[#FF2E7E] to-[#e0266e] text-slate-950 font-black text-xs rounded-xl shadow-lg shadow-[#FF2E7E]/20 hover:brightness-110 active:scale-95 transition-all flex items-center gap-2"
                  >
                    <Star className="w-4 h-4 fill-current" />
                    <span>Beri Skor Sotoy & Ulas Film Ini</span>
                  </button>

                  <CollectionPickerPopover
                    itemId={discussedFilm.id}
                    itemType="film"
                    itemName={discussedFilm.title}
                    buttonId="watchlist-discussed-film-btn"
                    variant="full"
                  />
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Infeed Ad */}
        <AdBannerSlot variant="infeed" />

        {/* Comments Section */}
        <div id="article-comments" className="bg-[#171717] border border-slate-800 rounded-3xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-800">
            <MessageCircle className="w-5 h-5 text-[#FF2E7E]" />
            <h3 className="font-display font-black text-lg text-white">
              Diskusi Komentar ({comments.length})
            </h3>
          </div>

          {/* Comment input form or Login Requirement */}
          {!isLoggedIn ? (
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 text-center space-y-3">
              <div className="w-10 h-10 rounded-xl bg-cyan-500/20 text-[#FF2E7E] flex items-center justify-center mx-auto border border-cyan-500/30">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h4 className="font-bold text-white text-sm">Masuk untuk Menulis Komentar</h4>
                <p className="text-slate-400 text-xs mt-1 max-w-md mx-auto">
                  Anda harus Masuk (Log In) ke akun Sotoy Film terlebih dahulu untuk bergabung dalam diskusi dan memberikan komentar.
                </p>
              </div>
              <button
                type="button"
                id="login-to-comment-btn"
                onClick={() => setLoginModalOpen(true)}
                className="px-5 py-2.5 bg-gradient-to-r from-[#FF2E7E] to-[#e0266e] text-white text-xs font-bold rounded-xl shadow-md shadow-[#FF2E7E]/20 hover:brightness-110 active:scale-95 transition-all inline-flex items-center gap-2"
              >
                <LogIn className="w-4 h-4" />
                <span>Masuk (Log In) Sekarang</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleAddComment} className="flex gap-3 items-start">
              <img
                src={currentUser.avatar?.trim() || DEFAULT_AVATAR}
                alt={currentUser.name}
                className="w-9 h-9 rounded-xl object-cover shrink-0"
              />
              <div className="flex-1 space-y-2">
                <textarea
                  value={commentText}
                  onChange={e => setCommentText(e.target.value)}
                  placeholder="Bagikan pandangan atau pertanyaan kamu seputar ulasan ini..."
                  rows={3}
                  className="w-full bg-slate-900 border border-slate-800 rounded-2xl p-3 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#FF2E7E] resize-none"
                />
                <button
                  type="submit"
                  className="bg-[#FF2E7E] hover:bg-[#ff156d] text-white text-xs font-bold px-4 py-2 rounded-xl flex items-center gap-1.5 shadow-md transition-transform active:scale-95"
                >
                  <span>Kirim Komentar</span>
                  <Send className="w-3 h-3" />
                </button>
              </div>
            </form>
          )}

          {/* Comments List */}
          <div className="space-y-3 pt-2">
            {comments.length === 0 ? (
              <div className="text-center py-6 text-slate-500 text-xs italic">
                Belum ada komentar.
              </div>
            ) : (
              comments.map((c, i) => (
                <div key={c.id || i} className="p-3.5 rounded-2xl bg-slate-900/50 border border-slate-800/80 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <img
                        src={c.avatar?.trim() || DEFAULT_AVATAR}
                        alt={c.name}
                        className="w-6 h-6 rounded-full object-cover border border-white/10"
                      />
                      <span className="font-bold text-white">{c.name}</span>
                    </div>
                    <span className="text-slate-500 text-[10px]">{c.time}</span>
                  </div>
                  <p className="text-slate-300 text-xs leading-relaxed pl-8">
                    <LinkifiedText content={c.text} interactive={true} />
                  </p>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Related Articles */}
        {relatedArticles.length > 0 && (
          <div className="space-y-4 pt-4">
            <h3 className="font-display font-black text-xl text-white">
              Artikel Terkait dalam {article.category}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {relatedArticles.map(rel => (
                <article key={rel.id} className="group">
                  <SmartLink
                    to={buildArticlePath(rel)}
                    className="block bg-[#171717] border border-slate-800 rounded-2xl overflow-hidden p-3 hover:border-[#FF2E7E] cursor-pointer transition-all"
                  >
                  {rel.coverImage?.trim() ? (
                    <img
                      src={rel.coverImage.trim()}
                      alt={rel.title}
                      className="w-full h-28 object-cover rounded-xl mb-2 group-hover:scale-105 transition-transform"
                    />
                  ) : (
                    <div className="w-full h-28 rounded-xl mb-2 bg-slate-800 flex items-center justify-center text-slate-600">
                      <BookOpen className="w-6 h-6" />
                    </div>
                  )}
                  <h4 className="font-bold text-xs text-white group-hover:text-[#FF2E7E] line-clamp-2">
                    {rel.title}
                  </h4>
                  </SmartLink>
                </article>
              ))}
            </div>
          </div>
        )}

          </div>

          {/* RIGHT SIDEBAR COLUMN (4 Columns) - Matching Homepage */}
          <div className="lg:col-span-4 lg:sticky lg:top-20 space-y-6">
            <EditorialSidebar currentArticleId={article.id} />
          </div>
        </div>

        {/* Rate Film Modal for Discussed Film */}
        {discussedFilm && (
          <RateFilmModal
            film={discussedFilm}
            isOpen={rateModalOpen}
            onClose={() => setRateModalOpen(false)}
          />
        )}

        {collectionModalArticle && (
          <AddToCollectionModal
            isOpen={!!collectionModalArticle}
            onClose={() => setCollectionModalArticle(null)}
            itemId={collectionModalArticle.id}
            itemType="article"
            itemName={collectionModalArticle.title}
          />
        )}

        {collectionModalFilm && (
          <AddToCollectionModal
            isOpen={!!collectionModalFilm}
            onClose={() => setCollectionModalFilm(null)}
            itemId={collectionModalFilm.id}
            itemType="film"
            itemName={collectionModalFilm.title}
          />
        )}
      </div>
    </div>
  );
};
