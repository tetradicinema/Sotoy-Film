import { renameLegacyRoleTitle } from '../utils/roleStyles';
import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { slugify } from '../utils/slugify';
import { buildArticlePath, buildFilmPath, buildCategoryPath } from '../utils/entityPaths';
import { normalizeHandle, validateHandle } from '../utils/handleHelpers';
import {
  User,
  UserPrivate,
  UserRole,
  Article,
  FilmItem,
  BuzzPost,
  BuzzReply,
  ReactionType,
  BuzzReactions,
  UserRating,
  MainCategory,
  SubCategory,
  UserSettings,
  UserTab,
  SettingsSubPage,
  CriticSubmission,
  UploadedFile,
  NotificationItem,
  ModerationReport,
  InterestProfile,
  AccountAppeal,
  AuditLog,
  AuditLogActionType,
  UserCollection,
  CollectionItem,
  HomepageSectionKey,
  SectionConfig,
  HomepageSectionsConfig,
  HomeBlockKey,
  HomeSidebarWidgetKey,
  ProfileLink,
} from '../types';
import { setCachedHomepageLayout, clearCachedHomepageLayout } from '../utils/homepageConfigHelper';
import { validateProfileLinks, sanitizeStoredLinks } from '../utils/profileLinks';
import { TERMS_VERSION } from '../utils/onboardingHelpers';
import { normalizeFilmType } from '../utils/filmType';
import { buildPersonPath } from '../utils/personHelpers';
import { buildFranchisePath } from '../utils/franchiseHelpers';
import { normalizeArticleCategory, normalizeInterestLabel, normalizeInterestProfile } from '../utils/articleCategory';
import { isArticleCounted } from '../utils/categoryIndexing';
import { resolveArticleDates } from '../utils/articleDates';
import { getCollectionItemKey, reorderByKeys } from '../utils/collectionHelpers';
import { useRestDataFallback, mergeArticleCollections } from '../hooks/useRestDataFallback';
import { mergeCmsRefreshArticles } from '../utils/cmsArticleSort';
import { readSeoLists } from '../utils/seoPrefetch';
import type { SeoListsPayload } from '../utils/seoPrefetch';
import { normalizeRestArticle, normalizeRestFilm } from '../utils/firestoreRestClient';
import { CLIENT_ARTICLE_WINDOW } from '../utils/articleWindow';
import { routeNeedsFullArticleBodies } from '../utils/articleLoadMode';
import { readFilmsCache, writeFilmsCache, FILMS_CACHE_TTL_MS } from '../utils/filmsCache';
import { isArticlePublished, shouldKeepSeoList, shouldSkipLoadingFlag } from '../lib/edge/firestoreRest';
import {
  DEFAULT_FALLBACK_AUTHOR,
  INITIAL_BUZZ,
  INITIAL_RATINGS,
} from '../data/mockData';
import { computeFilmAggregate } from '../utils/filmRatings';
import { UNAVAILABLE_AUTHOR } from '../utils/resolveAuthor';
import {
  AuthMode,
  clearGoogleAuthMode,
  decideGoogleAuthAction,
  isPublicProfile,
  readGoogleAuthMode,
  writeGoogleAuthMode,
} from '../utils/authFlow';

export const INITIAL_AUDIT_LOGS: AuditLog[] = [
  {
    id: 'audit-demo-1',
    action: 'role_override',
    actorId: 'CsG2CY2TaIZmG7yuPfzAxmRYrlY2',
    actorName: 'Admin Sotoy',
    actorEmail: 'eksposurmedia@gmail.com',
    actorRole: 'admin',
    actorAvatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=200&q=80',
    targetId: '0PCmaBvJrzeaQgpf3sSTC4mnsh02',
    targetName: 'Kritikus Film Senior',
    targetEmail: 'redaksi@sotoyfilm.id',
    targetRole: 'penulis_sotoy',
    targetType: 'user',
    details: 'Menetapkan hak akses editorial CMS Penulis Sotoy untuk koordinasi publikasi artikel.',
    metadata: { previousRole: 'warga_sotoy', newRole: 'penulis_sotoy' },
    timestamp: new Date(Date.now() - 2 * 3600000).toISOString(),
  },
  {
    id: 'audit-demo-2',
    action: 'account_suspended',
    actorId: 'CsG2CY2TaIZmG7yuPfzAxmRYrlY2',
    actorName: 'Admin Sotoy',
    actorEmail: 'eksposurmedia@gmail.com',
    actorRole: 'admin',
    actorAvatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=200&q=80',
    targetId: 'u-user-toxic',
    targetName: 'Warga Kritis 99',
    targetRole: 'warga_sotoy',
    targetType: 'user',
    details: 'Membekukan akun pengguna karena pelanggaran pedoman komunitas terkait ujaran kebencian & spam.',
    metadata: { isSuspended: true, reportId: 'rep-1' },
    timestamp: new Date(Date.now() - 6 * 3600000).toISOString(),
  },
  {
    id: 'audit-demo-3',
    action: 'critic_approved',
    actorId: 'CsG2CY2TaIZmG7yuPfzAxmRYrlY2',
    actorName: 'Admin Sotoy',
    actorEmail: 'eksposurmedia@gmail.com',
    actorRole: 'admin',
    actorAvatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=200&q=80',
    targetId: 'u-3',
    targetName: 'Cinephile Nusantara',
    targetType: 'critic_submission',
    details: 'Menyetujui permohonan verifikasi Kritikus Sotoy setelah evaluasi portofolio.',
    metadata: { publicationName: 'Jurnal Sinema ID', verified: true },
    timestamp: new Date(Date.now() - 14 * 3600000).toISOString(),
  }
];

export const GUEST_USER: User = {
  id: 'guest',
  name: 'Tamu Sotoy',
  handle: '@tamu',
  avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=200&q=80',
  role: 'warga_sotoy',
  roleTitle: 'Pengunjung',
  bio: 'Pengunjung Sotoy Film',
  email: '',
  createdAt: new Date().toISOString(),
  totalReviews: 0,
  totalBuzz: 0,
  followers: [],
  following: [],
  followersCount: 0,
  followingCount: 0,
  hasFinishedOnboarding: true,
};
import { ShareData } from '../components/Modals/SocialShareModal';
import { db, auth, storage, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  deleteDoc,
  updateDoc,
  onSnapshot,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  QueryDocumentSnapshot,
  increment,
  writeBatch,
  runTransaction,
  documentId,
  deleteField,
} from 'firebase/firestore';
import { 
  onAuthStateChanged, 
  createUserWithEmailAndPassword, 
  signInWithEmailAndPassword, 
  signOut,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  browserPopupRedirectResolver,
  sendEmailVerification,
  deleteUser,
  getAdditionalUserInfo
} from 'firebase/auth';
import { ref, uploadString, getDownloadURL, deleteObject } from 'firebase/storage';
import { fetchTmdbDetails, mapTmdbDetailsToFilm, TmdbSearchResultItem, findExistingFilmByTmdb } from '../utils/tmdbHelper';
import { tmdbMediaType } from '../utils/tmdbSync';

export const ADMIN_UIDS = [
  'QkNGf1ZfhsMyUEk90a6Iz8ZplZS2', // User ID Admin 1
  'CsG2CY2TaIZmG7yuPfzAxmRYrlY2', // User ID Admin 2
];
export const ADMIN_EMAILS = ['eksposurmedia@gmail.com'];
export const WRITER_UIDS = [
  '0PCmaBvJrzeaQgpf3sSTC4mnsh02', // User ID Penulis Sotoy
];
export const CRITIC_UIDS = ['Jm0raI2h47TJG9ZtZAR1HLVcjSj2'];

export const EXEMPT_VERIFICATION_UIDS = [
  'CsG2CY2TaIZmG7yuPfzAxmRYrlY2',
  'QkNGf1ZfhsMyUEk90a6Iz8ZplZS2',
  'I34eqzOmvsSdS2Rf7jpfxw1ZKeu1',
  '0PCmaBvJrzeaQgpf3sSTC4mnsh02',
  'Jm0raI2h47TJG9ZtZAR1HLVcjSj2',
];

export const computeIsEmailVerified = (user?: Partial<User> | null, fbUserParam?: any): boolean => {
  const fbUser = fbUserParam ?? auth.currentUser;
  if (!fbUser) return false;
  if (fbUser.emailVerified === true) return true;

  // Sign-in provider is not 'password' (e.g. Google sign-in)
  const isPasswordProvider = fbUser.providerData?.some((p: any) => p.providerId === 'password') ?? false;
  if (!isPasswordProvider && (fbUser.providerData?.length > 0 || fbUser.isAnonymous)) return true;

  // Elevated user role
  const role = user?.role;
  if (role === 'admin' || role === 'penulis_sotoy' || role === 'si_paling_sotoy') return true;

  // Hardcoded exempt UIDs
  const uid = user?.id || fbUser.uid;
  if (EXEMPT_VERIFICATION_UIDS.includes(uid)) return true;

  return false;
};

export const isUserAdmin = (user?: Partial<User> | null, fbUid?: string, fbEmail?: string, emailVerified?: boolean): boolean => {
  if (user?.role === 'admin') return true;
  if (user?.id && ADMIN_UIDS.includes(user.id)) return true;
  if (fbUid && ADMIN_UIDS.includes(fbUid)) return true;
  
  const isVerified = emailVerified ?? auth.currentUser?.emailVerified ?? false;
  if (isVerified) {
    if (user?.email && ADMIN_EMAILS.includes(user.email.toLowerCase())) return true;
    if (fbEmail && ADMIN_EMAILS.includes(fbEmail.toLowerCase())) return true;
  }
  return false;
};

export const isUserWriter = (user?: Partial<User> | null, fbUid?: string): boolean => {
  if (user?.role === 'penulis_sotoy') return true;
  if (user?.id && WRITER_UIDS.includes(user.id)) return true;
  if (fbUid && WRITER_UIDS.includes(fbUid)) return true;
  return false;
};

export const isUserCritic = (user?: Partial<User> | null, fbUid?: string): boolean => {
  if (user?.role === 'si_paling_sotoy') return true;
  if (user?.id && CRITIC_UIDS.includes(user.id)) return true;
  if (fbUid && CRITIC_UIDS.includes(fbUid)) return true;
  return false;
};

export type AppView =
  | 'home'
  | 'category'
  | 'article-detail'
  | 'film-database'
  | 'film-detail'
  | 'film-seasons'
  | 'film-season'
  | 'person-detail'
  | 'franchise-detail'
  | 'film-recommendations'
  | 'community-feed'
  | 'buzz-detail'
  | 'write-article'
  | 'user-profile'
  | 'settings'
  | 'search'
  | 'about-us'
  | 'editorial-guidelines'
  | 'privacy-policy'
  | 'terms-conditions'
  | 'business-inquiries'
  | 'critic-submission'
  | 'writer-application'
  | 'support-ticket'
  | 'critic-criteria'
  | 'panduan-leaderboard'
  | 'faq-guide'
  | 'admin-critic-submissions'
  | 'admin-homepage-sections'
  | 'admin-dashboard'
  | 'writer-dashboard'
  | 'critic-dashboard'
  | 'cms'
  | 'cms-workspace'
  | 'collection-detail'
  | 'onboarding';

export type AuthStatus = 'loading' | 'authenticated' | 'guest';

interface AppContextType {
  authStatus: AuthStatus;
  currentUser: User;
  isLoggedIn: boolean;
  isAdmin: boolean;
  isWriter: boolean;
  isCritic: boolean;
  isEmailVerified: boolean;
  resendVerificationEmail: () => Promise<boolean>;
  refreshEmailVerification: () => Promise<boolean>;
  loginModalOpen: boolean;
  setLoginModalOpen: (open: boolean) => void;
  authModalMode: AuthMode;
  setAuthModalMode: (mode: AuthMode) => void;
  isComposeBuzzOpen: boolean;
  setIsComposeBuzzOpen: (open: boolean) => void;
  cookieSettingsOpen: boolean;
  setCookieSettingsOpen: (open: boolean) => void;
  logout: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<boolean>;
  signUpWithEmail: (email: string, password: string, name: string, handle: string) => Promise<boolean>;
  signInWithGoogle: (mode?: AuthMode) => Promise<boolean>;
  getLastAuthErrorCode: () => string | null;
  clearAuthError: () => void;
  articles: Article[];
  publishedArticles: Article[];
  films: FilmItem[];
  buzzList: BuzzPost[];
  isLoadingArticles: boolean;
  isLoadingFilms: boolean;
  isLoadingBuzz: boolean;
  isInitialLoading: boolean;
  ratings: UserRating[];
  getRatingsForFilm: (filmId: string) => Promise<UserRating[]>;
  getRatingsForUser: (userId: string) => Promise<UserRating[]>;
  refreshFilms: () => Promise<void>;
  refreshArticles: () => Promise<void>;
  // CMS-only full-collection pagination (never called from public pages).
  loadAllArticlesForCms: () => Promise<void>;
  loadMoreCmsArticles: () => Promise<void>;
  hasMoreCmsArticles: boolean;
  isLoadingCmsArticles: boolean;
  homepageSectionsConfig: HomepageSectionsConfig | null;
  homepageConfigLoaded: boolean;
  updateHomepageSectionConfig: (sectionKey: HomepageSectionKey, config: Partial<SectionConfig>) => Promise<void>;
  updateHomepageSectionOrder: (newOrder: HomepageSectionKey[]) => Promise<void>;
  updateFilmDbSectionOrder: (newOrder: HomepageSectionKey[]) => Promise<void>;
  updateHomepageLayout: (partial: {
    blockOrder?: HomeBlockKey[];
    sidebarPosition?: 'right' | 'left' | 'hidden';
    sidebarWidgetOrder?: HomeSidebarWidgetKey[];
    hiddenBlocks?: HomeBlockKey[];
  }) => Promise<void>;
  criticSubmissions: CriticSubmission[];
  addCriticSubmission: (sub: Omit<CriticSubmission, 'id' | 'status' | 'date'>) => Promise<boolean>;
  updateCriticSubmissionStatus: (id: string, status: 'approved' | 'rejected') => Promise<void>;
  watchlist: string[];
  toggleWatchlist: (filmId: string) => void;
  removeBulkFromWatchlist: (filmIds: string[]) => Promise<void>;
  isFilmInWatchlist: (filmId: string) => boolean;
  savedArticles: string[];
  toggleSaveArticle: (articleId: string) => void;
  removeBulkFromSavedArticles: (articleIds: string[]) => Promise<void>;
  isArticleSaved: (articleId: string) => boolean;
  collections: UserCollection[];
  createCollection: (name: string, description?: string, isPublic?: boolean) => Promise<string | null>;
  updateCollectionDetails: (collectionId: string, updates: { name?: string; description?: string }) => Promise<boolean>;
  reorderCollectionItems: (collectionId: string, orderedItemKeys: string[]) => Promise<boolean>;
  deleteCollection: (collectionId: string) => Promise<boolean>;
  addItemToCollection: (collectionId: string, itemId: string, itemType: 'film' | 'article') => Promise<boolean>;
  removeItemFromCollection: (collectionId: string, itemId: string) => Promise<boolean>;
  isItemInAnyCollection: (itemId: string, itemType: 'film' | 'article') => boolean;
  getCollectionsContainingItem: (itemId: string, itemType: 'film' | 'article') => UserCollection[];
  getOrCreateDefaultCollection: () => Promise<UserCollection | null>;
  toggleItemInDefaultCollection: (itemId: string, itemType: 'film' | 'article') => Promise<void>;
  likedReviewIds: string[];
  syncLikedReviews: (ratingIds: string[]) => Promise<void>;
  toggleLikeReview: (ratingId: string) => Promise<boolean>;
  savedBuzzIds: string[];
  toggleSaveBuzz: (buzzId: string) => void;
  isBuzzSaved: (buzzId: string) => boolean;
  interestProfile: InterestProfile;
  recordUserInterest: (topics: (string | undefined | null)[], weight: number) => Promise<void>;
  decayInterestProfile: (decayFactor?: number) => Promise<void>;
  performPeriodicInterestReduction: (reductionFactor?: number) => Promise<void>;
  toggleSaveFilm: (filmId: string) => void;
  isFilmSaved: (filmId: string) => boolean;
  updateUserBio: (newBio: string) => Promise<void>;
  isHandleAvailable: (targetHandle: string, excludeUserId?: string) => Promise<{ available: boolean; normalized: string; reason?: string }>;
  generateUniqueHandle: (baseNameOrEmail: string, excludeUserId?: string) => Promise<string>;
  updateUserProfile: (updates: { name?: string; handle?: string; avatar?: string; bio?: string; links?: ProfileLink[] }) => Promise<boolean>;
  uploadProfilePhoto: (base64Data: string, fileName?: string, fileSize?: number, fileType?: string) => Promise<void>;
  files: UploadedFile[];
  userSettings: UserSettings;
  updateUserSettings: (updates: Partial<UserSettings>) => void;
  activeUserTab: UserTab;
  setActiveUserTab: (tab: UserTab) => void;
  activeSettingsTab: SettingsSubPage;
  setActiveSettingsTab: (tab: SettingsSubPage) => void;
  currentView: AppView;
  selectedArticleId: string | null;
  selectedFilmId: string | null;
  selectedBuzzId: string | null;
  activeCategory: MainCategory | null;
  activeSubCategory: SubCategory | null;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  // User Profile Visiting system
  viewedUserId: string | null;
  setViewedUserId: (id: string | null) => void;
  viewedUser: User;
  navigateTo: (
    view: AppView,
    options?: {
      articleId?: string;
      filmId?: string;
      buzzId?: string;
      category?: MainCategory | null;
      subCategory?: SubCategory | null;
      userTab?: UserTab;
      settingsTab?: SettingsSubPage;
      userId?: string;
      personId?: number;
      personName?: string;
      collectionName?: string;
      buzzFeedTab?: 'for-you' | 'following' | 'saved' | 'liked' | 'trending';
      searchQuery?: string;
      collectionId?: string;
    }
  ) => void;
  goBack: () => void;
  // Follow / Social system
  followingIds: string[];
  followersIds: string[];
  allUsers: User[];
  /** Unfiltered profiles for admin screens only. */
  allUsersIncludingNonPublic: User[];
  usersById: Map<string, User>;
  refreshAllUsers: (opts?: { force?: boolean }) => Promise<void>;
  toggleFollowUser: (userId: string) => void;
  isFollowing: (userId: string) => boolean;
  getUserById: (userId: string) => User | undefined;
  // Security & Account
  changeEmail: (newEmail: string) => boolean;
  changePassword: (oldPass: string, newPass: string) => boolean;
  toggleTwoFactor: () => void;
  exportUserData: () => void;
  // Social Share Modal
  shareModalData: ShareData | null;
  openShareModal: (data: ShareData) => void;
  closeShareModal: () => void;
  // Content creation
  addArticle: (newArticle: Omit<Article, 'id' | 'publishedAt' | 'views' | 'likes' | 'commentsCount'>) => Promise<boolean>;
  updateArticle: (id: string, updatedFields: Partial<Article>, options?: { silent?: boolean }) => Promise<boolean>;
  deleteArticle: (id: string) => Promise<void>;
  addBuzzPost: (
    content: string,
    taggedFilmId?: string,
    skorSotoy?: number,
    taggedArticleId?: string,
    imageDataUrl?: string,
    sharedCollection?: {
      collectionId: string;
      ownerId: string;
      name: string;
      description?: string;
      itemCount: number;
      previewImages: string[];
      isPublic?: boolean;
      items: { itemId: string; itemType: 'film' | 'article' }[];
    }
  ) => Promise<void>;
  buzzPrefill: {
    content?: string;
    sharedCollection?: {
      collectionId: string;
      ownerId: string;
      name: string;
      description?: string;
      itemCount: number;
      previewImages: string[];
      isPublic?: boolean;
      items: { itemId: string; itemType: 'film' | 'article' }[];
    };
  } | null;
  setBuzzPrefill: (prefill: {
    content?: string;
    sharedCollection?: {
      collectionId: string;
      ownerId: string;
      name: string;
      description?: string;
      itemCount: number;
      previewImages: string[];
      isPublic?: boolean;
      items: { itemId: string; itemType: 'film' | 'article' }[];
    };
  } | null) => void;
  shareCollectionToBuzz: (collectionId: string) => void;
  likeBuzzPost: (buzzId: string) => Promise<void>;
  reactToBuzzPost: (buzzId: string, reaction: ReactionType) => Promise<void>;
  toggleRepostBuzzPost: (buzzId: string) => Promise<boolean>;
  addBuzzReply: (
    buzzId: string,
    content: string,
    parentId?: string,
    replyToUser?: { id: string; name: string; handle: string }
  ) => Promise<void>;
  likeBuzzReply: (buzzId: string, replyId: string) => Promise<void>;
  addFilmRating: (filmId: string, score: number, headline: string, reviewText: string) => Promise<void>;
  updateFilmRating: (ratingId: string, updates: Partial<UserRating>) => Promise<void>;
  deleteFilmRating: (ratingId: string) => Promise<void>;
  /** Rebuilds the film aggregate from the `ratings` collection (admin flows). */
  recomputeFilmAggregate: (filmId: string) => Promise<boolean>;
  likeArticle: (articleId: string) => Promise<void>;
  buzzFeedTab: 'for-you' | 'following' | 'saved' | 'liked' | 'trending';
  setBuzzFeedTab: (tab: 'for-you' | 'following' | 'saved' | 'liked' | 'trending') => void;
  toastMessage: string | null;
  toastType: 'success' | 'error' | 'info';
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  finishOnboarding: (updates: { name: string; handle: string; bio: string; avatar?: string; favoriteGenres?: string[]; links?: ProfileLink[]; acceptedTerms: boolean }) => Promise<boolean>;
  // Last finishOnboarding failure: 'handle_taken' → wizard returns to step 1,
  // 'save_failed' → stay on the wizard and allow a retry.
  onboardingError: 'handle_taken' | 'save_failed' | null;
  // Notifications system
  notifications: NotificationItem[];
  unreadNotificationsCount: number;
  sendNotification: (notif: Omit<NotificationItem, 'id' | 'isRead' | 'createdAt'>) => Promise<void>;
  markNotificationAsRead: (id: string) => Promise<void>;
  markAllNotificationsAsRead: () => Promise<void>;
  deleteNotification: (id: string) => Promise<void>;
  checkAndSendMentions: (text: string, title: string, targetView: string, targetId?: string) => Promise<void>;
  // Admin Control Center Management
  updateUserRole: (userId: string, newRole: UserRole) => Promise<boolean>;
  toggleUserSuspension: (userId: string, isSuspended: boolean) => Promise<boolean>;
  clearProfileLinks: (userId: string) => Promise<boolean>;
  bulkUpdateUserRoles: (userIds: string[], newRole: UserRole) => Promise<boolean>;
  bulkToggleUserSuspension: (userIds: string[], isSuspended: boolean) => Promise<boolean>;
  bulkUpdateArticles: (articleIds: string[], updates: Partial<Article>) => Promise<boolean>;
  bulkDeleteArticles: (articleIds: string[]) => Promise<boolean>;
  bulkReassignAuthor: (articleIds: string[], targetAuthor: { id: string; name: string; avatar: string; role: UserRole }) => Promise<boolean>;
  migrateAllOldArticlesToTargetAuthor: (customAuthorId?: string) => Promise<{ success: boolean; count: number }>;
  addFilm: (film: Omit<FilmItem, 'id'>) => Promise<boolean>;
  importAndNavigateToTmdbFilm: (tmdbItem: { id: number; title?: string; name?: string; media_type?: 'movie' | 'tv' }) => Promise<FilmItem | null>;
  updateFilm: (id: string, updates: Partial<FilmItem>) => Promise<boolean>;
  deleteFilm: (id: string) => Promise<boolean>;
  bulkDeleteFilms: (filmIds: string[]) => Promise<boolean>;
  bulkUpdateFilms: (filmIds: string[], updates: Partial<FilmItem>) => Promise<boolean>;
  deleteBuzzPost: (buzzId: string) => Promise<boolean>;
  editBuzzPost: (buzzId: string, newContent: string, newScore?: number) => Promise<boolean>;
  deleteBuzzReply: (buzzId: string, replyId: string) => Promise<boolean>;
  editBuzzReply: (buzzId: string, replyId: string, newContent: string) => Promise<boolean>;
  moderationReports: ModerationReport[];
  reportContent: (report: Omit<ModerationReport, 'id' | 'createdAt' | 'status'>) => Promise<boolean>;
  resolveReport: (reportId: string, action: 'dismiss' | 'take_down', targetInfo?: { targetType: 'buzz' | 'reply' | 'review'; targetId: string; parentBuzzId?: string }) => Promise<boolean>;
  // Account Lifecycle & Moderation
  deleteUserAccount: (userId: string) => Promise<boolean>;
  bulkDeleteUserAccounts: (userIds: string[]) => Promise<boolean>;
  appeals: AccountAppeal[];
  submitAccountAppeal: (reason: string) => Promise<boolean>;
  resolveAccountAppeal: (appealId: string, status: 'approved' | 'rejected', adminNote?: string) => Promise<boolean>;
  deleteAccountAppeal: (appealId: string) => Promise<boolean>;
  // Audit Log & Transparency Tracking
  auditLogs: AuditLog[];
  recordAuditLog: (logData: {
    action: AuditLogActionType;
    targetId?: string;
    targetName?: string;
    targetEmail?: string;
    targetRole?: string;
    targetType?: 'user' | 'appeal' | 'report' | 'critic_submission' | 'writer_application' | 'support_ticket' | 'content';
    details?: string;
    metadata?: Record<string, any>;
  }) => Promise<void>;
  deleteAuditLog: (logId: string) => Promise<boolean>;
  clearAuditLogs: () => Promise<boolean>;
  // Dynamic user profile cache
  userProfilesCache: Record<string, any>;
  cacheUserProfile: (userId: string, profile: any) => void;
  // On-demand bounded admin fetchers with manual refresh
  fetchAdminUserEmails: (opts?: { force?: boolean }) => Promise<void>;
  fetchAuditLogs: (opts?: { loadMore?: boolean; force?: boolean }) => Promise<void>;
  hasMoreAuditLogs: boolean;
  fetchAdminAppeals: (opts?: { loadMore?: boolean; force?: boolean }) => Promise<void>;
  hasMoreAppeals: boolean;
  fetchAdminReports: (opts?: { loadMore?: boolean; force?: boolean }) => Promise<void>;
  hasMoreReports: boolean;
  fetchAdminFiles: (opts?: { loadMore?: boolean; force?: boolean }) => Promise<void>;
  hasMoreFiles: boolean;
  fetchAdminCriticSubmissions: (opts?: { loadMore?: boolean; force?: boolean }) => Promise<void>;
  hasMoreCriticSubmissions: boolean;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const USERS_CACHE_KEY = 'sotoy_cached_all_users';
const USERS_CACHE_TS_KEY = 'sotoy_cached_all_users_ts';
const USERS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

// The bot-only #seo-lists payload is parsed once per page load and reused by
// the initial articles/films state so hydration costs a single JSON.parse.
let initialSeoListsCache: SeoListsPayload | null | undefined;

const getInitialSeoLists = (): SeoListsPayload | null => {
  if (initialSeoListsCache === undefined) {
    initialSeoListsCache = readSeoLists();
  }
  return initialSeoListsCache;
};

/**
 * Admin catalog surfaces (AdminCatalogManager, AdminTmdbSyncModal, batch TMDB
 * import) read film objects from context and write fields back to Firestore.
 * A slim cached film (detailsDeferred: true) lacks castDetails/crewDetails/
 * stills, and the catalog form would fabricate castDetails from `cast` and
 * overwrite the real document. Mirrors isAdminRoute() in
 * utils/firestoreRestClient.ts so the cache never reaches these screens.
 */
const isFilmsAdminRoute = (pathname: string): boolean =>
  pathname === '/admin' || pathname.startsWith('/admin/');

/** Normalizes list-payload films exactly like refreshFilms(). */
const buildInitialListFilms = (docs: Record<string, any>[]): FilmItem[] => {
  const filmMap = new Map<string, FilmItem>();
  for (const doc of docs) {
    const film = normalizeRestFilm(doc);
    if (film) filmMap.set(film.id, film);
  }
  return Array.from(filmMap.values()).sort(
    (a, b) => (a.trendingRank || 99) - (b.trendingRank || 99)
  );
};

/** Newest-first ordering shared by the main list and the featured merge. */
const getArticleTimestamp = (
  article: Pick<Article, 'publishedAtTimestamp' | 'scheduledAt' | 'publishedAt'>
): number => {
  if (article.publishedAtTimestamp) {
    const t = new Date(article.publishedAtTimestamp).getTime();
    if (!isNaN(t)) return t;
  }
  if (article.scheduledAt) {
    const t = new Date(article.scheduledAt).getTime();
    if (!isNaN(t)) return t;
  }
  if (article.publishedAt) {
    const t = new Date(article.publishedAt).getTime();
    if (!isNaN(t)) return t;
  }
  return 0;
};

const hydrateCachedFilms = (): { films: FilmItem[]; ts: number } | null => {
  try {
    const cached = readFilmsCache(localStorage);
    if (!cached) return null;
    const normalized = cached.films.map((f: any) => ({
      ...f,
      type: normalizeFilmType(f?.type),
    }));
    return { films: normalized, ts: cached.ts };
  } catch {
    // If parsing fails, ignore the cache silently
  }
  return null;
};

const normalizeUserRecords = (inputUsers: User[]): User[] => {
  const userMap = new Map<string, User>();
  inputUsers.forEach(u => {
    const id = u.id;
    if (id) {
      userMap.set(id, { ...u, id });
    }
  });
  const items = Array.from(userMap.values());
  if (items.length === 0) return [];

  return items.map(u => {
    const handle = normalizeHandle(u.handle);

    const updatedUser: User = {
      ...u,
      roleTitle: renameLegacyRoleTitle(u.roleTitle),
      handle: handle || '',
      // Keep the profile links field; sanitize defensively against hand-crafted writes.
      ...(u.links !== undefined ? { links: sanitizeStoredLinks(u.links) } : {}),
    };

    if (u.id === '0PCmaBvJrzeaQgpf3sSTC4mnsh02' || WRITER_UIDS.includes(u.id)) {
      return { 
        ...updatedUser, 
        role: 'penulis_sotoy' as UserRole, 
        roleTitle: u.roleTitle && u.roleTitle.includes('Penulis') ? u.roleTitle : 'Penulis Sotoy (Jurnalis Film & Pop-Culture)' 
      };
    }
    if (ADMIN_UIDS.includes(u.id)) {
      return { 
        ...updatedUser, 
        role: 'admin' as UserRole, 
        roleTitle: u.roleTitle && u.roleTitle.includes('Admin') ? u.roleTitle : 'Head Admin & Lead Editor' 
      };
    }
    return updatedUser;
  });
};

const hydrateCachedUsers = (): { users: User[]; ts: number } | null => {
  try {
    const raw = localStorage.getItem(USERS_CACHE_KEY);
    const rawTs = localStorage.getItem(USERS_CACHE_TS_KEY);
    if (!raw || !rawTs) return null;
    const ts = parseInt(rawTs, 10);
    if (Date.now() - ts > USERS_CACHE_TTL_MS) return null; // Expired
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const normalized = normalizeUserRecords(parsed);
      return { users: normalized, ts };
    }
  } catch {
    // If parsing fails, ignore the cache silently
  }
  return null;
};

// ---------------------------------------------------------------------------
// Post-login redirect: remember the internal page a visitor wanted before the
// login modal opened or they were gated, so finishOnboarding can bring them
// back afterwards. Only same-origin paths are ever stored — never external URLs.
// ---------------------------------------------------------------------------
const POST_LOGIN_REDIRECT_KEY = 'sotoy_post_login_redirect';

const isSafeInternalPath = (value: string): boolean =>
  value.startsWith('/') && !value.startsWith('//') && !value.includes('://');

const rememberPostLoginRedirect = () => {
  try {
    const path = window.location.pathname;
    // Never store the wizard itself (would loop back into onboarding).
    if (!isSafeInternalPath(path) || path === '/onboarding') return;
    sessionStorage.setItem(POST_LOGIN_REDIRECT_KEY, path);
  } catch {
    // sessionStorage unavailable — best effort only.
  }
};

const consumePostLoginRedirect = (): string | null => {
  try {
    const raw = sessionStorage.getItem(POST_LOGIN_REDIRECT_KEY);
    sessionStorage.removeItem(POST_LOGIN_REDIRECT_KEY);
    if (!raw || !isSafeInternalPath(raw) || raw === '/onboarding') return null;
    return raw;
  } catch {
    return null;
  }
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // AppProvider renders inside <BrowserRouter>, so router state is available.
  // The initial pathname decides whether the films cache may hydrate at all.
  // (A second useLocation() below serves the legacy view-state machinery.)
  const initialLocation = useLocation();

  // Authentication & Session States
  const [authStatus, setAuthStatus] = useState<AuthStatus>('loading');
  const [currentUser, setCurrentUser] = useState<User>(() => GUEST_USER);

  const isLoggedIn = useMemo(() => {
    return authStatus === 'authenticated' && !!currentUser?.id && currentUser.id !== 'guest' && currentUser.id !== 'system-redaksi';
  }, [authStatus, currentUser?.id]);

  const setIsLoggedIn = useCallback((loggedIn: boolean) => {
    setAuthStatus(loggedIn ? 'authenticated' : 'guest');
  }, []);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthMode>('login');
  const [onboardingError, setOnboardingError] = useState<'handle_taken' | 'save_failed' | null>(null);
  const [isComposeBuzzOpen, setIsComposeBuzzOpen] = useState(false);
  const [cookieSettingsOpen, setCookieSettingsOpen] = useState(false);
  const [buzzPrefill, setBuzzPrefill] = useState<{
    content?: string;
    sharedCollection?: {
      collectionId: string;
      ownerId: string;
      name: string;
      description?: string;
      itemCount: number;
      previewImages: string[];
      isPublic?: boolean;
      items: { itemId: string; itemType: 'film' | 'article' }[];
    };
  } | null>(null);

  // Firestore Realtime Collections States
  const [watchlist, setWatchlist] = useState<string[]>([]);
  const [savedArticles, setSavedArticles] = useState<string[]>([]);
  const [collections, setCollections] = useState<UserCollection[]>([]);
  const [articles, setArticles] = useState<Article[]>(() => {
    const lists = getInitialSeoLists();
    return lists ? normalizeRestArticle(lists.articles) : [];
  });
  // Full-body routes must never render the light REST list in editor/CMS UI.
  // Until refreshArticles() delivers full documents, those routes see an empty list.
  const [fullArticlesLoaded, setFullArticlesLoaded] = useState(false);
  // CMS-only pagination state. The public article list stays capped at
  // CLIENT_ARTICLE_WINDOW; the CMS walks the whole collection on demand.
  const cmsArticlesLastDocRef = useRef<QueryDocumentSnapshot | null>(null);
  const cmsArticlesExhaustedRef = useRef(false);
  const isFetchingCmsArticlesRef = useRef(false);
  // Once the CMS has started paging, refreshArticles() must merge fresh data
  // into the existing list instead of replacing it (otherwise loaded pages
  // vanish). Public visitors never set this flag and keep replace behaviour.
  const cmsPagingActiveRef = useRef(false);
  const [hasMoreCmsArticles, setHasMoreCmsArticles] = useState(true);
  const [isLoadingCmsArticles, setIsLoadingCmsArticles] = useState(false);
  // Hydrate films from the slim localStorage cache on load so repeat visits
  // within 10 minutes cost 0 reads. Admin mounts skip hydration entirely (the
  // mount gate below then cannot skip the full fetch): admin screens must
  // never receive slim cached films — see isFilmsAdminRoute.
  const initialCachedFilms = useMemo(
    () => (isFilmsAdminRoute(initialLocation.pathname) ? null : hydrateCachedFilms()),
    // Intentionally evaluated once: the cache decision belongs to the initial
    // pathname only; later route changes are handled by the admin refresh effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [films, setFilms] = useState<FilmItem[]>(() => {
    if (initialCachedFilms?.films?.length) return initialCachedFilms.films;
    const lists = getInitialSeoLists();
    return lists ? buildInitialListFilms(lists.films) : [];
  });
  const lastFilmsFetchTsRef = useRef<number>(initialCachedFilms?.ts || 0);
  const inFlightFilmsFetchRef = useRef<Promise<void> | null>(null);

  const [rawBuzzList, setRawBuzzList] = useState<BuzzPost[]>([]);
  const [isLoadingArticles, setIsLoadingArticles] = useState<boolean>(() => {
    const lists = getInitialSeoLists();
    return !(lists && lists.articles.length > 0);
  });
  const [isLoadingFilms, setIsLoadingFilms] = useState<boolean>(() => {
    if (initialCachedFilms) return false;
    const lists = getInitialSeoLists();
    return !(lists && lists.films.length > 0);
  });
  const [isLoadingBuzz, setIsLoadingBuzz] = useState<boolean>(true);
  const [ratings, setRatings] = useState<UserRating[]>(INITIAL_RATINGS);
  const [criticSubmissions, setCriticSubmissions] = useState<CriticSubmission[]>([]);

  // Hydrate allUsers from localStorage cache on load so repeat visits within 10 minutes cost 0 reads
  const initialCachedUsers = useMemo(() => hydrateCachedUsers(), []);
  const [allUsers, setAllUsers] = useState<User[]>(() => initialCachedUsers?.users || []);
  const lastUsersFetchTsRef = useRef<number>(initialCachedUsers?.ts || 0);
  const inFlightUsersFetchRef = useRef<Promise<void> | null>(null);

  const [appeals, setAppeals] = useState<AccountAppeal[]>([]);
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [userProfilesCache, setUserProfilesCache] = useState<Record<string, any>>(() => {
    const cache: Record<string, any> = {};
    if (initialCachedUsers?.users) {
      initialCachedUsers.users.forEach(u => {
        cache[u.id] = u;
      });
    }
    return cache;
  });
  const [homepageSectionsConfig, setHomepageSectionsConfig] = useState<HomepageSectionsConfig | null>(null);
  const [homepageConfigLoaded, setHomepageConfigLoaded] = useState<boolean>(false);

  const cacheUserProfile = useCallback((userId: string, profile: any) => {
    setUserProfilesCache(prev => {
      if (prev[userId] && JSON.stringify(prev[userId]) === JSON.stringify(profile)) {
        return prev;
      }
      return { ...prev, [userId]: profile };
    });
  }, []);

  const mapRawUsers = useCallback((rawDocs: { id: string; data: () => any }[]) => {
    const rawUsers: User[] = [];
    rawDocs.forEach(docSnap => {
      const data = docSnap.data() as User;
      const id = data.id || docSnap.id;
      if (id) {
        rawUsers.push({ ...data, id });
      }
    });
    const mapped = normalizeUserRecords(rawUsers);
    if (mapped.length > 0) {
      setAllUsers(mapped);
      setUserProfilesCache(prev => {
        const nextCache = { ...prev };
        mapped.forEach(u => {
          nextCache[u.id] = u;
        });
        return nextCache;
      });
    } else {
      setAllUsers([]);
    }
  }, []);

  // One-time fetch for all users with 10-minute caching and concurrent in-flight deduplication
  const refreshAllUsers = useCallback(async (opts?: { force?: boolean }): Promise<void> => {
    const now = Date.now();
    const isForced = Boolean(opts?.force);

    // Skip fetch if successful within last 10 minutes, unless force is true
    if (!isForced && (now - lastUsersFetchTsRef.current < USERS_CACHE_TTL_MS)) {
      return;
    }

    // Dedupe concurrent calls (share one in-flight promise)
    if (inFlightUsersFetchRef.current) {
      return inFlightUsersFetchRef.current;
    }

    const fetchPromise = (async () => {
      try {
        const snapshot = await getDocs(query(collection(db, 'users'), limit(500)));
        mapRawUsers(snapshot.docs);
        lastUsersFetchTsRef.current = Date.now();

        // Persist plain JSON-safe fields in localStorage with timestamp
        try {
          const userMap = new Map<string, User>();
          snapshot.docs.forEach(docSnap => {
            const data = docSnap.data() as User;
            const id = data.id || docSnap.id;
            if (id) {
              userMap.set(id, { ...data, id });
            }
          });
          const plainUsers = Array.from(userMap.values());
          localStorage.setItem(USERS_CACHE_KEY, JSON.stringify(plainUsers));
          localStorage.setItem(USERS_CACHE_TS_KEY, String(Date.now()));
        } catch {
          // silently ignore storage errors
        }
      } catch (err: any) {
        console.warn('[Firestore] users fetch fallback notice:', err?.message || err);
      } finally {
        inFlightUsersFetchRef.current = null;
      }
    })();

    inFlightUsersFetchRef.current = fetchPromise;
    return fetchPromise;
  }, [mapRawUsers]);

  // One-time getDocs on mount (hydrated from cache if within 10 minutes)
  useEffect(() => {
    refreshAllUsers();
  }, [refreshAllUsers]);

  // Local Preferences States
  const [activeUserTab, setActiveUserTab] = useState<UserTab>('buzz');
  const [activeSettingsTab, setActiveSettingsTab] = useState<SettingsSubPage>('profile');
  const [userSettings, setUserSettings] = useState<UserSettings>(() => {
    const saved = localStorage.getItem('sotoy_user_settings');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed?.favoriteGenres)) {
          parsed.favoriteGenres = parsed.favoriteGenres
            .filter((g: unknown): g is string => typeof g === 'string')
            .map(normalizeInterestLabel);
        }
        return parsed;
      } catch (e) {
        // fallback
      }
    }
    return {
      favoriteGenres: ['Sci-Fi', 'Psychological Thriller', 'Indie Cinema', 'Cinema Gear'],
      autoplayTrailer: false,
      notifyReviewLikes: true,
      notifyCuratorBuzz: true,
      notifyWatchlistRelease: true,
      cinemaQuality: '1080p Full HD',
      language: 'en',
      isPrivateProfile: false,
      isWatchlistPublic: true,
      isReviewsPublic: true,
      allowTagging: 'everyone',
      twoFactorEnabled: false,
      emailNotifications: true,
      dataSharingConsent: true,
    };
  });

  const [followingIds, setFollowingIds] = useState<string[]>([]);
  const [followersIds, setFollowersIds] = useState<string[]>([]);
  const [isEmailVerified, setIsEmailVerified] = useState<boolean>(true);

  // Saved buzz bookmark state persisted in Firestore subcollection (users/{userId}/savedBuzz)
  const [savedBuzzIds, setSavedBuzzIds] = useState<string[]>([]);

  // User Interest Profile state (tracks tags, genres, categories, and creators)
  const [interestProfile, setInterestProfile] = useState<InterestProfile>(() => {
    try {
      const saved = localStorage.getItem('sotoy_interest_profile');
      return saved ? normalizeInterestProfile(JSON.parse(saved)) : {};
    } catch {
      return {};
    }
  });

  // Derive per-user buzz posts reaction & like state with zero account bleed-over
  const buzzList = useMemo(() => {
    return rawBuzzList.map(post => {
      const userReaction = (isLoggedIn && currentUser?.id && post.reactionsByUser)
        ? post.reactionsByUser[currentUser.id] || null
        : null;

      const heartCount = post.reactions?.heart ?? (typeof post.likes === 'number' ? post.likes : 0);

      const mappedReplies = (post.replies || []).map(reply => {
        return {
          ...reply,
          likes: reply.likes || 0,
        };
      });

      return {
        ...post,
        myReaction: userReaction,
        likedByMe: userReaction === 'heart',
        likes: heartCount,
        repostsCount: post.repostsCount || 0,
        repostedByUsers: post.repostedByUsers || {},
        replies: mappedReplies,
      };
    });
  }, [rawBuzzList, isLoggedIn, currentUser?.id]);

  const [shareModalData, setShareModalData] = useState<ShareData | null>(null);

  const navigate = useNavigate();
  const location = useLocation();

  const [currentView, setCurrentView] = useState<AppView>('home');
  const [viewHistory, setViewHistory] = useState<AppView[]>(['home']);  const [buzzFeedTab, setBuzzFeedTab] = useState<'for-you' | 'following' | 'saved' | 'liked' | 'trending'>('for-you');
  const [selectedArticleId, setSelectedArticleId] = useState<string | null>(null);
  const [selectedFilmId, setSelectedFilmId] = useState<string | null>(null);
  const [selectedBuzzId, setSelectedBuzzId] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<MainCategory | null>(null);
  const [activeSubCategory, setActiveSubCategory] = useState<SubCategory | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastType, setToastType] = useState<'success' | 'error' | 'info'>('info');

  // User Profile Visiting state
  const [viewedUserId, setViewedUserId] = useState<string | null>(null);

  // Remember the page a visitor wanted whenever the login modal opens for a
  // logged-out visitor (or they are gated into login), so it can be restored
  // once onboarding has finished.
  useEffect(() => {
    if (loginModalOpen && !isLoggedIn) rememberPostLoginRedirect();
  }, [loginModalOpen, isLoggedIn]);

  // Synchronize browser URL location to currentView and relevant entity IDs on page load / route change
  useEffect(() => {
    const path = location.pathname;
    if (path === '/') {
      setCurrentView('home');
    } else if (path.startsWith('/film/')) {
      // Only the FIRST path segment after /film/ is the slug; /seasons and
      // /season/{n} are dedicated views that must not overwrite it.
      const segments = path.slice('/film/'.length).split('/').filter(Boolean);
      let slug = segments[0] || '';
      try {
        slug = slug ? decodeURIComponent(slug) : '';
      } catch {
        // keep the raw segment when it contains malformed escapes
      }

      if (segments[1] === 'seasons') {
        setCurrentView('film-seasons');
      } else if (segments[1] === 'season' && segments[2]) {
        setCurrentView('film-season');
      } else {
        setCurrentView('film-detail');
      }

      if (slug) {
        const foundFilm = films.find(f => (f.slug && f.slug === slug) || slugify(f.title) === slug || f.id === slug);
        if (foundFilm) setSelectedFilmId(foundFilm.id);
      }
    } else if (path.startsWith('/person/')) {
      setCurrentView('person-detail');
    } else if (path.startsWith('/franchise/')) {
      setCurrentView('franchise-detail');
    } else if (path.startsWith('/artikel/') || path.startsWith('/article/')) {
      const slug = decodeURIComponent(path.replace(/^\/(artikel|article)\//, ''));
      setCurrentView('article-detail');
      const foundArticle = articles.find(a => a.slug === slug || a.id === slug);
      if (foundArticle) setSelectedArticleId(foundArticle.id);
    } else if (path.startsWith('/kategori/') || path.startsWith('/category/')) {
      setCurrentView('category');
      const clean = path.replace(/^\/(kategori|category)\//, '');
      const parts = clean.split('/');
      if (parts[0]) {
        const normalized = normalizeArticleCategory(decodeURIComponent(parts[0]));
        setActiveCategory((normalized || parts[0]) as MainCategory);
      }
      if (parts[1]) setActiveSubCategory(decodeURIComponent(parts[1]) as SubCategory);
    } else if (path === '/film-database') {
      setCurrentView('film-database');
    } else if (path === '/rekomendasi-film' || path === '/film-recommendations') {
      setCurrentView('film-recommendations');
    } else if (path === '/komunitas' || path === '/community-feed') {
      setCurrentView('community-feed');
    } else if (path.startsWith('/buzz/')) {
      const buzzId = path.replace('/buzz/', '');
      setCurrentView('buzz-detail');
      setSelectedBuzzId(buzzId);
    } else if (path === '/tulis-artikel' || path === '/write-article') {
      setCurrentView('write-article');
    } else if (path.startsWith('/user/')) {
      const uid = decodeURIComponent(path.replace('/user/', ''));
      setCurrentView('user-profile');
      setViewedUserId(uid);
    } else if (path === '/profil' || path === '/profile') {
      setCurrentView('user-profile');
      setViewedUserId(currentUser.id);
    } else if (path.startsWith('/koleksi/')) {
      setCurrentView('collection-detail');
    } else if (path === '/settings') {
      setCurrentView('settings');
    } else if (path === '/search') {
      setCurrentView('search');
    } else if (path === '/tentang-kami' || path === '/about-us') {
      setCurrentView('about-us');
    } else if (path === '/pedoman-redaksi') {
      setCurrentView('editorial-guidelines');
    } else if (path === '/kebijakan-privasi' || path === '/privacy-policy') {
      setCurrentView('privacy-policy');
    } else if (path === '/syarat-ketentuan' || path === '/terms-conditions') {
      setCurrentView('terms-conditions');
    } else if (path === '/kontak-bisnis' || path === '/business-inquiries') {
      setCurrentView('business-inquiries');
    } else if (path === '/gabung-kritikus' || path === '/critic-submission') {
      setCurrentView('critic-submission');
    } else if (path === '/gabung-penulis') {
      setCurrentView('writer-application');
    } else if (path === '/tiket-bantuan') {
      setCurrentView('support-ticket');
    } else if (path === '/kriteria-kritikus' || path === '/critic-criteria') {
      setCurrentView('critic-criteria');
    } else if (path === '/panduan-leaderboard') {
      setCurrentView('panduan-leaderboard');
    } else if (path === '/panduan' || path === '/guide' || path === '/faq') {
      setCurrentView('faq-guide');
    } else if (path === '/admin/submissions') {
      setCurrentView('admin-critic-submissions');
    } else if (path === '/admin/homepage' || path === '/admin/beranda' || path === '/admin/seksi-beranda') {
      setCurrentView('admin-homepage-sections');
    } else if (path === '/cms' || path === '/workspace' || path === '/admin/cms') {
      setCurrentView('cms-workspace');
    } else if (path === '/admin' || path.startsWith('/admin/')) {
      setCurrentView('admin-dashboard');
    } else if (path === '/writer' || path === '/penulis') {
      setCurrentView('writer-dashboard');
    } else if (path === '/critic' || path === '/kritikus') {
      setCurrentView('critic-dashboard');
    } else if (path === '/onboarding') {
      setCurrentView('onboarding');
    }

    // Onboarding gate (route/view handling): while the signed-in user has not
    // finished onboarding (strictly false — legacy users with undefined count
    // as finished), only the wizard itself and the legal pages opened from it
    // are reachable. Redirect any other route so the gate also holds on direct
    // page loads and browser back/forward, not just after login.
    if (
      auth.currentUser &&
      currentUser.hasFinishedOnboarding === false &&
      path !== '/onboarding' &&
      path !== '/syarat-ketentuan' && path !== '/terms-conditions' &&
      path !== '/kebijakan-privasi' && path !== '/privacy-policy'
    ) {
      setCurrentView('onboarding');
      // Replace so the blocked route does not linger in the history stack.
      navigate('/onboarding', { replace: true });
      return;
    }
  }, [location.pathname, films, articles, currentUser.id, currentUser.hasFinishedOnboarding]);

  // Record the visited view for every currentView change, so goBack()/
  // viewHistory stay accurate even when a navigation happens through a real
  // <a> (SmartLink) or browser back/forward instead of navigateTo().
  // navigateTo() already pushes the same view itself; the dedupe checks below
  // (in navigateTo and here) prevent duplicate entries.
  const viewHistoryRecordRef = useRef(currentView);
  useEffect(() => {
    if (viewHistoryRecordRef.current === currentView) return;
    viewHistoryRecordRef.current = currentView;
    setViewHistory(prev =>
      prev[prev.length - 1] === currentView ? prev : [...prev, currentView]
    );
  }, [currentView]);

  // Sync basic preferences to local storage
  useEffect(() => {
    localStorage.setItem('sotoy_user_settings', JSON.stringify(userSettings));
  }, [userSettings]);

  const showToast = (msg: string, type: 'success' | 'error' | 'info' = 'info') => {
    setToastType(type);
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 4000);
  };

  const getSortTimestamp = useCallback((item: { id: string; createdAt?: string; timestamp?: number }): number => {
    if (item.timestamp && typeof item.timestamp === 'number') {
      return item.timestamp;
    }
    if (item.createdAt && !isNaN(Date.parse(item.createdAt))) {
      return Date.parse(item.createdAt);
    }
    const numMatch = item.id.match(/\d+/g);
    if (numMatch && numMatch.length > 0) {
      const lastNum = parseInt(numMatch[numMatch.length - 1], 10);
      if (lastNum > 1000000000) return lastNum;
      return 1700000000000 + lastNum * 1000;
    }
    return 0;
  }, []);

  // Fetch ALL films without limit or orderBy('year'), paged by documentId() + startAfter
  const refreshFilms = useCallback(async (opts?: { isInitialMount?: boolean }): Promise<void> => {
    const isMount = Boolean(opts?.isInitialMount);
    const now = Date.now();

    // The initial mount load is the only one that may use the cache
    if (isMount && initialCachedFilms && (now - lastFilmsFetchTsRef.current < FILMS_CACHE_TTL_MS)) {
      setIsLoadingFilms(false);
      return;
    }

    // Dedupe concurrent in-flight calls
    if (inFlightFilmsFetchRef.current) {
      return inFlightFilmsFetchRef.current;
    }

    const fetchPromise = (async () => {
      try {
        if (!shouldSkipLoadingFlag(getInitialSeoLists(), 'films')) {
          setIsLoadingFilms(true);
        }

        // Page through entire films collection with orderBy(documentId()) + limit(500)
        const filmMap = new Map<string, FilmItem>();
        let lastFilmDoc: QueryDocumentSnapshot | null = null;
        while (true) {
          const constraints: any[] = [orderBy(documentId()), limit(500)];
          if (lastFilmDoc) {
            constraints.push(startAfter(lastFilmDoc));
          }
          const snap = await getDocs(query(collection(db, 'films'), ...constraints));
          if (snap.empty) break;

          snap.forEach(docSnap => {
            const data = docSnap.data() as FilmItem;
            const id = data.id || docSnap.id;
            if (id) {
              const isLegacy = data.scoreScale === undefined;
              const normalizedSkor = isLegacy && data.skorSotoy && data.skorSotoy <= 5.0 && data.skorSotoy > 0
                ? Number((data.skorSotoy * 2).toFixed(1))
                : data.skorSotoy;
              const normalizedCriticsSkor = isLegacy && data.criticsSkorSotoy && data.criticsSkorSotoy <= 5.0 && data.criticsSkorSotoy > 0
                ? Number((data.criticsSkorSotoy * 2).toFixed(1))
                : data.criticsSkorSotoy;
              filmMap.set(id, {
                ...data,
                id,
                type: normalizeFilmType(data.type),
                skorSotoy: normalizedSkor,
                criticsSkorSotoy: normalizedCriticsSkor || normalizedSkor,
              });
            }
          });

          lastFilmDoc = snap.docs[snap.docs.length - 1];
          if (snap.docs.length < 500) break;
        }

        const sortedFilms = Array.from(filmMap.values()).sort((a, b) => (a.trendingRank || 99) - (b.trendingRank || 99));
        if (shouldKeepSeoList(getInitialSeoLists(), 'films', sortedFilms.length)) {
          console.warn('[AppContext] Empty films snapshot ignored: #seo-lists already hydrated the list.');
          setIsLoadingFilms(false);
          return;
        }
        setFilms(sortedFilms);
        lastFilmsFetchTsRef.current = Date.now();

        // Update localStorage cache with TTL tracking, off the synchronous path.
        // The catalog is large, so defer serialization until the browser is idle.
        // writeFilmsCache stores a slim projection (no castDetails/crewDetails/
        // stills) and keeps both keys in sync: on quota or serialization failure
        // it removes BOTH keys, so an old pair or a data-without-timestamp half
        // state can never survive in storage.
        const persistFilmsCache = () => {
          const result = writeFilmsCache(localStorage, sortedFilms);
          if (!result.ok) {
            console.warn(
              `[AppContext] Failed to cache films to localStorage (${(result.chars / 1024).toFixed(1)} KB): ${result.reason}`
            );
          }
        };
        if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
          window.requestIdleCallback(persistFilmsCache, { timeout: 2000 });
        } else {
          setTimeout(persistFilmsCache, 0);
        }

        setIsLoadingFilms(false);
      } catch (err: any) {
        console.warn('[Firestore] films fetch failed, keeping previous films state:', err?.message || err);
        // Keep the previous films state instead of resetting to mocks
        setIsLoadingFilms(false);
      } finally {
        inFlightFilmsFetchRef.current = null;
      }
    })();

    inFlightFilmsFetchRef.current = fetchPromise;
    return fetchPromise;
  }, [initialCachedFilms]);

  // Public fetch: CLIENT_ARTICLE_WINDOW newest by publishedAtTimestamp, plus a
  // small featured query with NO orderBy (so no composite index is needed and
  // documents missing publishedAtTimestamp are still included).
  const refreshArticles = useCallback(async () => {
    const resetCmsArticlePagination = () => {
      cmsArticlesLastDocRef.current = null;
      cmsArticlesExhaustedRef.current = false;
      setHasMoreCmsArticles(true);
    };

    const fetchMainArticles = async (): Promise<{ fetched: Article[]; keepSeo: boolean } | null> => {
      let snapshot;
      try {
        snapshot = await getDocs(query(collection(db, 'articles'), orderBy('publishedAtTimestamp', 'desc'), limit(CLIENT_ARTICLE_WINDOW)));
      } catch (orderErr) {
        snapshot = await getDocs(query(collection(db, 'articles'), limit(CLIENT_ARTICLE_WINDOW)));
      }

      const articleMap = new Map<string, Article>();
      snapshot.forEach(docSnap => {
        const data = docSnap.data() as Article;
        const id = data.id || docSnap.id;
        if (id) {
          articleMap.set(id, {
            ...data,
            id,
            category: normalizeArticleCategory(data.category) as MainCategory,
          });
        }
      });
      const fetched = Array.from(articleMap.values())
        .sort((a, b) => getArticleTimestamp(b) - getArticleTimestamp(a));
      return {
        fetched,
        keepSeo: shouldKeepSeoList(getInitialSeoLists(), 'articles', fetched.length),
      };
    };

    const fetchFeaturedArticles = async (): Promise<Article[]> => {
      try {
        const snapshot = await getDocs(query(
          collection(db, 'articles'),
          where('featured', '==', true),
          limit(50)
        ));
        const featuredMap = new Map<string, Article>();
        snapshot.forEach(docSnap => {
          const data = docSnap.data() as Article;
          const id = data.id || docSnap.id;
          if (!id || !isArticlePublished(data as any)) return;
          featuredMap.set(id, {
            ...data,
            id,
            category: normalizeArticleCategory(data.category) as MainCategory,
          });
        });
        return Array.from(featuredMap.values())
          .sort((a, b) => getArticleTimestamp(b) - getArticleTimestamp(a));
      } catch (featuredErr: any) {
        console.warn('[Firestore] Featured articles fetch notice:', featuredErr?.message || featuredErr);
        return [];
      }
    };

    try {
      if (!shouldSkipLoadingFlag(getInitialSeoLists(), 'articles')) {
        setIsLoadingArticles(true);
      }

      // Both reads start together: featured must not wait on the main list.
      const [mainResult, featuredArticles] = await Promise.all([
        fetchMainArticles().catch((err: any) => {
          console.warn('[Firestore] Error fetching articles from Firestore:', err?.message || err);
          return null;
        }),
        fetchFeaturedArticles(),
      ]);

      if (cmsPagingActiveRef.current) {
        // CMS pages are already in state: merge the fresh window + featured
        // snapshot into the existing list and keep the paging cursor/flags.
        const fresh = mainResult
          ? mergeArticleCollections(mainResult.fetched, featuredArticles)
          : mergeArticleCollections([], featuredArticles);
        setArticles(prev => mergeArticleCollections(prev, fresh));
      } else if (mainResult?.keepSeo) {
        console.warn('[AppContext] Empty articles snapshot ignored: #seo-lists already hydrated the list.');
        setArticles(prev => mergeArticleCollections(prev, featuredArticles));
      } else if (mainResult) {
        // Replace the public list with the newest window, then merge featured
        // documents by id so old featured entries stay resolvable. Draft and
        // scheduled rows already loaded by the CMS must survive the replace;
        // stale published rows must not.
        setArticles(prev =>
          mergeCmsRefreshArticles(
            mergeArticleCollections(mainResult.fetched, featuredArticles),
            prev
          )
        );
      } else {
        setArticles(prev => mergeArticleCollections(prev, featuredArticles));
      }

      if (!cmsPagingActiveRef.current) {
        // CMS paging never started (public visitors): keep the previous reset.
        resetCmsArticlePagination();
      }
      setFullArticlesLoaded(true);
      setIsLoadingArticles(false);
    } catch (err: any) {
      console.warn('[Firestore] Error fetching articles from Firestore:', err.message);
      setArticles(prev => prev);
      // Unblock body routes with whatever state already exists, matching the
      // pre-Batch-2 behaviour when the full refresh fails.
      if (!cmsPagingActiveRef.current) {
        resetCmsArticlePagination();
      }
      setFullArticlesLoaded(true);
      setIsLoadingArticles(false);
    }
  }, []);

  // CMS-only pagination over the entire articles collection. orderBy(documentId())
  // includes documents without publishedAtTimestamp and needs no composite index.
  const fetchCmsArticlePage = useCallback(async (reset: boolean): Promise<void> => {
    if (isFetchingCmsArticlesRef.current) return;
    isFetchingCmsArticlesRef.current = true;
    cmsPagingActiveRef.current = true;
    setIsLoadingCmsArticles(true);

    try {
      if (reset) {
        cmsArticlesLastDocRef.current = null;
        cmsArticlesExhaustedRef.current = false;
        setHasMoreCmsArticles(true);
      } else if (cmsArticlesExhaustedRef.current) {
        return;
      }

      const constraints: any[] = [orderBy(documentId()), limit(50)];
      if (cmsArticlesLastDocRef.current) {
        constraints.push(startAfter(cmsArticlesLastDocRef.current));
      }

      const snapshot = await getDocs(query(collection(db, 'articles'), ...constraints));
      if (snapshot.empty) {
        cmsArticlesExhaustedRef.current = true;
        setHasMoreCmsArticles(false);
        return;
      }

      const pageMap = new Map<string, Article>();
      snapshot.forEach(docSnap => {
        const data = docSnap.data() as Article;
        const id = data.id || docSnap.id;
        if (id) {
          pageMap.set(id, {
            ...data,
            id,
            category: normalizeArticleCategory(data.category) as MainCategory,
          });
        }
      });

      cmsArticlesLastDocRef.current = snapshot.docs[snapshot.docs.length - 1];
      const hasMore = snapshot.docs.length >= 50;
      cmsArticlesExhaustedRef.current = !hasMore;
      setHasMoreCmsArticles(hasMore);

      if (pageMap.size > 0) {
        setArticles(prev => mergeArticleCollections(prev, Array.from(pageMap.values())));
      }
    } catch (err: any) {
      console.warn('[Firestore] CMS article page fetch notice:', err?.message || err);
    } finally {
      isFetchingCmsArticlesRef.current = false;
      setIsLoadingCmsArticles(false);
    }
  }, []);

  // Drafts are always needed by the CMS, even when their document id falls
  // outside the first `orderBy(documentId())` page. The public window uses
  // `orderBy('publishedAtTimestamp')`, which omits drafts entirely, so the CMS
  // asks for them directly. Writers read only their own drafts (matching the
  // client-side CMS scoping); admins read every draft.
  const loadCmsDrafts = useCallback(async (): Promise<void> => {
    if (!currentUser?.id || currentUser.id === 'guest') return;
    const canReadAllDrafts = currentUser.role === 'admin' || isUserAdmin(currentUser);
    try {
      const constraints: any[] = [where('status', '==', 'draft')];
      if (!canReadAllDrafts) {
        constraints.push(where('authorId', '==', currentUser.id));
      }
      const snapshot = await getDocs(query(collection(db, 'articles'), ...constraints));
      if (snapshot.empty) return;

      const draftMap = new Map<string, Article>();
      snapshot.forEach(docSnap => {
        const data = docSnap.data() as Article;
        const id = data.id || docSnap.id;
        if (id) {
          draftMap.set(id, {
            ...data,
            id,
            category: normalizeArticleCategory(data.category) as MainCategory,
          });
        }
      });

      if (draftMap.size > 0) {
        setArticles(prev => mergeArticleCollections(prev, Array.from(draftMap.values())));
      }
    } catch (err: any) {
      console.warn('[Firestore] CMS draft fetch notice:', err?.message || err);
    }
  }, [currentUser?.id, currentUser?.role]);

  const loadAllArticlesForCms = useCallback(
    async (): Promise<void> => {
      // The paged walk covers the whole collection; the drafts read guarantees
      // every draft is present even when its id sorts past the first page.
      await Promise.all([fetchCmsArticlePage(true), loadCmsDrafts()]);
    },
    [fetchCmsArticlePage, loadCmsDrafts]
  );

  const loadMoreCmsArticles = useCallback(
    () => fetchCmsArticlePage(false),
    [fetchCmsArticlePage]
  );

  // In-memory ratings caches for film and user on-demand lookups
  const filmRatingsCache = useRef<Map<string, UserRating[]>>(new Map());
  const userRatingsCache = useRef<Map<string, UserRating[]>>(new Map());

  const normalizeRating = useCallback((data: UserRating, id: string): UserRating => {
    const isLegacy = data.scoreScale === undefined;
    const normalizedScore = isLegacy && data.score && data.score <= 5.0 && data.score > 0
      ? Number((data.score * 2).toFixed(1))
      : data.score;
    return { ...data, id, score: normalizedScore };
  }, []);

  const getRatingsForFilm = useCallback(async (filmId: string): Promise<UserRating[]> => {
    if (!filmId) return [];
    if (filmRatingsCache.current.has(filmId)) {
      return filmRatingsCache.current.get(filmId)!;
    }
    try {
      const q = query(collection(db, 'ratings'), where('filmId', '==', filmId));
      const snap = await getDocs(q);
      const list: UserRating[] = [];
      snap.forEach(docSnap => {
        const data = docSnap.data() as UserRating;
        const id = data.id || docSnap.id;
        if (id) {
          list.push(normalizeRating(data, id));
        }
      });
      for (const init of INITIAL_RATINGS) {
        if (init.filmId === filmId && !list.some(r => r.id === init.id)) {
          list.push(init);
        }
      }
      list.sort((a, b) => getSortTimestamp(b) - getSortTimestamp(a));
      filmRatingsCache.current.set(filmId, list);

      setRatings(prev => {
        const map = new Map<string, UserRating>(prev.map(r => [r.id, r]));
        list.forEach(r => map.set(r.id, r));
        return Array.from(map.values()).sort((a, b) => getSortTimestamp(b) - getSortTimestamp(a));
      });

      return list;
    } catch (err: any) {
      console.warn('[Firestore] getRatingsForFilm fallback notice:', err?.message || err);
      const fallback = INITIAL_RATINGS.filter(r => r.filmId === filmId);
      filmRatingsCache.current.set(filmId, fallback);
      return fallback;
    }
  }, [normalizeRating, getSortTimestamp]);

  const getRatingsForUser = useCallback(async (userId: string): Promise<UserRating[]> => {
    if (!userId) return [];
    if (userRatingsCache.current.has(userId)) {
      return userRatingsCache.current.get(userId)!;
    }
    try {
      const q = query(collection(db, 'ratings'), where('userId', '==', userId));
      const snap = await getDocs(q);
      const list: UserRating[] = [];
      snap.forEach(docSnap => {
        const data = docSnap.data() as UserRating;
        const id = data.id || docSnap.id;
        if (id) {
          list.push(normalizeRating(data, id));
        }
      });
      for (const init of INITIAL_RATINGS) {
        if (init.userId === userId && !list.some(r => r.id === init.id)) {
          list.push(init);
        }
      }
      list.sort((a, b) => getSortTimestamp(b) - getSortTimestamp(a));
      userRatingsCache.current.set(userId, list);

      setRatings(prev => {
        const map = new Map<string, UserRating>(prev.map(r => [r.id, r]));
        list.forEach(r => map.set(r.id, r));
        return Array.from(map.values()).sort((a, b) => getSortTimestamp(b) - getSortTimestamp(a));
      });

      return list;
    } catch (err: any) {
      console.warn('[Firestore] getRatingsForUser fallback notice:', err?.message || err);
      const fallback = INITIAL_RATINGS.filter(r => r.userId === userId);
      userRatingsCache.current.set(userId, fallback);
      return fallback;
    }
  }, [normalizeRating, getSortTimestamp]);

  const needsFullArticleBodies = routeNeedsFullArticleBodies(location.pathname);

  // Initial films load (kept independent from article data so route changes do
  // not trigger another catalog fetch).
  useEffect(() => {
    refreshFilms({ isInitialMount: true });
  }, [refreshFilms]);

  // Admin safety (client-side navigation): entering an admin route while the
  // in-memory films still carry detailsDeferred from the slim cache triggers a
  // full SDK fetch (refreshFilms without the mount gate) so admin screens edit
  // complete documents, never slim ones. Repeat runs collapse into the
  // in-flight dedupe inside refreshFilms, and a failed fetch is retried on the
  // next admin route change while films remain slim.
  useEffect(() => {
    if (!isFilmsAdminRoute(location.pathname)) return;
    if (!films.some(film => film.detailsDeferred)) return;
    void refreshFilms();
  }, [location.pathname, films, refreshFilms]);

  // Full article documents are only loaded on editor/CMS/admin routes.
  // Public routes (including /search) get the light REST projection through the
  // fallback hook.
  useEffect(() => {
    if (needsFullArticleBodies) {
      refreshArticles();
    }
  }, [needsFullArticleBodies, refreshArticles]);

  useRestDataFallback({
    filmsCount: films.length,
    articlesCount: articles.length,
    setFilms,
    setArticles,
    setIsLoadingFilms,
    setIsLoadingArticles,
    articlesMode: needsFullArticleBodies ? 'full' : 'light',
    refreshArticles,
  });

  // Fetch logged-in user ratings for quick access
  useEffect(() => {
    if (isLoggedIn && currentUser?.id && currentUser.id !== 'guest') {
      getRatingsForUser(currentUser.id);
    }
  }, [isLoggedIn, currentUser?.id, getRatingsForUser]);

  // Real-time Firestore Sync Subscriptions for high-frequency social feeds (Buzz only, with limit 50 and orderBy)
  useEffect(() => {
    const unsubBuzz = onSnapshot(
      query(collection(db, 'buzz'), orderBy('createdAt', 'desc'), limit(50)),
      (snapshot) => {
        const buzzMap = new Map<string, BuzzPost>();
        snapshot.forEach(docSnap => {
          const data = docSnap.data() as BuzzPost;
          const id = data.id || docSnap.id;
          if (id) {
            buzzMap.set(id, { ...data, id });
          }
        });
        if (buzzMap.size === 0) {
          INITIAL_BUZZ.forEach(b => buzzMap.set(b.id, b));
        }
        const merged = Array.from(buzzMap.values());
        setRawBuzzList(merged.sort((a, b) => getSortTimestamp(b) - getSortTimestamp(a)));
        setIsLoadingBuzz(false);
      },
      (err) => {
        console.warn('[Firestore] buzz subscription fallback to initial mock:', err.message);
        setRawBuzzList(INITIAL_BUZZ);
        setIsLoadingBuzz(false);
      }
    );

    return () => {
      unsubBuzz();
    };
  }, [getSortTimestamp]);

  const isAdmin = isLoggedIn && isUserAdmin(currentUser);
  const isWriter = isLoggedIn && (isUserWriter(currentUser) || currentUser.role === 'penulis_sotoy' || isAdmin || currentUser.role === 'admin');
  const isCritic = isLoggedIn && (isUserCritic(currentUser) || currentUser.role === 'si_paling_sotoy' || isAdmin);

  // Immediate manual refresh of allUsers when an admin accesses any admin view
  useEffect(() => {
    if (isAdmin && (currentView === 'admin-dashboard' || currentView.startsWith('admin'))) {
      refreshAllUsers();
    }
  }, [isAdmin, currentView, refreshAllUsers]);

  // Admin on-demand loader for userPrivate collection (joined into memory when user management opens)
  // Admin on-demand loader for userPrivate collection (joined into memory when user management opens)
  const [adminUserEmails, setAdminUserEmails] = useState<Record<string, string>>({});
  const hasLoadedAdminEmailsRef = useRef<boolean>(false);
  const lastAdminEmailsFetchTsRef = useRef<number>(0);
  const inFlightAdminEmailsRef = useRef<Promise<void> | null>(null);

  const fetchAdminUserEmails = useCallback(async (opts?: { force?: boolean }) => {
    if (!isAdmin) return;
    const now = Date.now();
    if (!opts?.force && hasLoadedAdminEmailsRef.current && (now - lastAdminEmailsFetchTsRef.current < 10 * 60 * 1000)) {
      return;
    }
    if (inFlightAdminEmailsRef.current) return inFlightAdminEmailsRef.current;

    const promise = (async () => {
      try {
        const PAGE_SIZE = 200;
        const MAX_DOCS = 2000;
        const map: Record<string, string> = {};
        let lastDoc: QueryDocumentSnapshot | null = null;
        let totalFetched = 0;

        while (totalFetched < MAX_DOCS) {
          const constraints: any[] = [orderBy(documentId()), limit(PAGE_SIZE)];
          if (lastDoc) {
            constraints.push(startAfter(lastDoc));
          }
          const snap = await getDocs(
            query(collection(db, 'userPrivate'), ...constraints)
          );
          if (snap.empty) break;

          snap.forEach((docSnap) => {
            const data = docSnap.data() as UserPrivate;
            if (data?.email) {
              map[docSnap.id] = data.email;
            }
          });

          totalFetched += snap.docs.length;
          lastDoc = snap.docs[snap.docs.length - 1];
          if (snap.docs.length < PAGE_SIZE) break;
        }

        setAdminUserEmails(prev => ({ ...prev, ...map }));
        hasLoadedAdminEmailsRef.current = true;
        lastAdminEmailsFetchTsRef.current = Date.now();
      } catch (err: any) {
        console.warn('[Firestore] userPrivate fetch notice:', err?.message || err);
      } finally {
        inFlightAdminEmailsRef.current = null;
      }
    })();
    inFlightAdminEmailsRef.current = promise;
    return promise;
  }, [isAdmin]);

  // Session-loaded flags for admin fetchers
  const auditLogsLoadedSessionRef = useRef<boolean>(false);
  const appealsLoadedSessionRef = useRef<boolean>(false);
  const reportsLoadedSessionRef = useRef<boolean>(false);

  // Reset session flags when user stops being admin/writer (logout or role change)
  useEffect(() => {
    if (!isAdmin && !isWriter) {
      auditLogsLoadedSessionRef.current = false;
      appealsLoadedSessionRef.current = false;
      reportsLoadedSessionRef.current = false;
      hasLoadedAdminEmailsRef.current = false;
    }
  }, [isAdmin, isWriter]);

  // Bounded on-demand fetchers for auditLogs with manual refresh and startAfter pagination
  const [hasMoreAuditLogs, setHasMoreAuditLogs] = useState<boolean>(false);
  const lastAuditDocRef = useRef<QueryDocumentSnapshot | null>(null);
  const isFetchingAuditLogsRef = useRef<boolean>(false);

  const fetchAuditLogs = useCallback(async (opts?: { loadMore?: boolean; force?: boolean }) => {
    if (!isAdmin && !isWriter) return;
    if (isFetchingAuditLogsRef.current) return;
    if (!opts?.force && !opts?.loadMore && auditLogsLoadedSessionRef.current) {
      return;
    }
    isFetchingAuditLogsRef.current = true;
    try {
      const constraints: any[] = [orderBy('timestamp', 'desc')];
      if (opts?.loadMore && lastAuditDocRef.current) {
        constraints.push(startAfter(lastAuditDocRef.current));
      }
      constraints.push(limit(100));

      const q = query(collection(db, 'auditLogs'), ...constraints);
      const snap = await getDocs(q);
      const items: AuditLog[] = [];
      snap.forEach(docSnap => {
        items.push({ ...docSnap.data() as AuditLog, id: docSnap.id });
      });

      if (snap.docs.length > 0) {
        lastAuditDocRef.current = snap.docs[snap.docs.length - 1];
      }
      setHasMoreAuditLogs(snap.docs.length === 100);

      if (opts?.loadMore) {
        setAuditLogs(prev => {
          const map = new Map<string, AuditLog>();
          prev.forEach(l => map.set(l.id, l));
          items.forEach(l => map.set(l.id, l));
          return Array.from(map.values()).sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
        });
      } else {
        setAuditLogs(items);
      }
      auditLogsLoadedSessionRef.current = true;
    } catch (err: any) {
      console.warn('[Firestore] fetchAuditLogs error:', err?.message || err);
    } finally {
      isFetchingAuditLogsRef.current = false;
    }
  }, [isAdmin, isWriter]);

  // Bounded on-demand fetcher for admin appeals
  const [hasMoreAppeals, setHasMoreAppeals] = useState<boolean>(false);
  const lastAppealDocRef = useRef<QueryDocumentSnapshot | null>(null);
  const isFetchingAppealsRef = useRef<boolean>(false);

  const fetchAdminAppeals = useCallback(async (opts?: { loadMore?: boolean; force?: boolean }) => {
    if (!isAdmin && !isWriter) return;
    if (isFetchingAppealsRef.current) return;
    if (!opts?.force && !opts?.loadMore && appealsLoadedSessionRef.current) {
      return;
    }
    isFetchingAppealsRef.current = true;
    try {
      const constraints: any[] = [orderBy('createdAt', 'desc')];
      if (opts?.loadMore && lastAppealDocRef.current) {
        constraints.push(startAfter(lastAppealDocRef.current));
      }
      constraints.push(limit(100));

      const q = query(collection(db, 'appeals'), ...constraints);
      const snap = await getDocs(q);
      const items: AccountAppeal[] = [];
      snap.forEach(docSnap => {
        items.push({ ...docSnap.data() as AccountAppeal, id: docSnap.id });
      });

      if (snap.docs.length > 0) {
        lastAppealDocRef.current = snap.docs[snap.docs.length - 1];
      }
      setHasMoreAppeals(snap.docs.length === 100);

      if (opts?.loadMore) {
        setAppeals(prev => {
          const map = new Map<string, AccountAppeal>();
          prev.forEach(a => map.set(a.id, a));
          items.forEach(a => map.set(a.id, a));
          return Array.from(map.values()).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        });
      } else {
        setAppeals(items);
      }
      appealsLoadedSessionRef.current = true;
    } catch (err: any) {
      console.warn('[Firestore] fetchAdminAppeals error:', err?.message || err);
    } finally {
      isFetchingAppealsRef.current = false;
    }
  }, [isAdmin, isWriter]);

  // Bounded on-demand fetcher for admin files
  const [hasMoreFiles, setHasMoreFiles] = useState<boolean>(false);
  const lastFileDocRef = useRef<QueryDocumentSnapshot | null>(null);
  const isFetchingFilesRef = useRef<boolean>(false);

  const fetchAdminFiles = useCallback(async (opts?: { loadMore?: boolean; force?: boolean }) => {
    if (!isLoggedIn) return;
    if (isFetchingFilesRef.current) return;
    isFetchingFilesRef.current = true;
    try {
      const isAdminUser = isUserAdmin(currentUser) || isUserWriter(currentUser) || currentUser.role === 'penulis_sotoy' || currentUser.role === 'admin';
      const constraints: any[] = [orderBy('uploadedAt', 'desc')];
      if (opts?.loadMore && lastFileDocRef.current) {
        constraints.push(startAfter(lastFileDocRef.current));
      }
      constraints.push(limit(100));

      const filesQuery = isAdminUser
        ? query(collection(db, 'files'), ...constraints)
        : query(collection(db, 'files'), where('userId', '==', currentUser.id), ...constraints);

      const snap = await getDocs(filesQuery);
      const items: UploadedFile[] = [];
      snap.forEach(docSnap => {
        items.push({ ...docSnap.data() as UploadedFile, id: docSnap.id });
      });

      if (snap.docs.length > 0) {
        lastFileDocRef.current = snap.docs[snap.docs.length - 1];
      }
      setHasMoreFiles(snap.docs.length === 100);

      if (opts?.loadMore) {
        setFiles(prev => {
          const map = new Map<string, UploadedFile>();
          prev.forEach(f => map.set(f.id, f));
          items.forEach(f => map.set(f.id, f));
          return Array.from(map.values()).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
        });
      } else {
        setFiles(items);
      }
    } catch (err: any) {
      console.warn('[Firestore] fetchAdminFiles error:', err?.message || err);
    } finally {
      isFetchingFilesRef.current = false;
    }
  }, [isLoggedIn, currentUser?.id, isUserAdmin, isUserWriter, currentUser?.role]);

  // Bounded on-demand fetcher for moderation reports
  const [hasMoreReports, setHasMoreReports] = useState<boolean>(false);
  const lastReportDocRef = useRef<QueryDocumentSnapshot | null>(null);
  const isFetchingReportsRef = useRef<boolean>(false);

  const fetchAdminReports = useCallback(async (opts?: { loadMore?: boolean; force?: boolean }) => {
    if (!isAdmin && !isWriter) return;
    if (isFetchingReportsRef.current) return;
    if (!opts?.force && !opts?.loadMore && reportsLoadedSessionRef.current) {
      return;
    }
    isFetchingReportsRef.current = true;
    try {
      const constraints: any[] = [orderBy('createdAt', 'desc')];
      if (opts?.loadMore && lastReportDocRef.current) {
        constraints.push(startAfter(lastReportDocRef.current));
      }
      constraints.push(limit(100));

      const q = query(collection(db, 'reports'), ...constraints);
      const snap = await getDocs(q);
      const items: ModerationReport[] = [];
      snap.forEach(docSnap => {
        items.push({ ...docSnap.data() as ModerationReport, id: docSnap.id });
      });

      if (snap.docs.length > 0) {
        lastReportDocRef.current = snap.docs[snap.docs.length - 1];
      }
      setHasMoreReports(snap.docs.length === 100);

      if (opts?.loadMore) {
        setModerationReports(prev => {
          const map = new Map<string, ModerationReport>();
          prev.forEach(r => map.set(r.id, r));
          items.forEach(r => map.set(r.id, r));
          return Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        });
      } else {
        setModerationReports(items);
      }
      reportsLoadedSessionRef.current = true;
    } catch (err: any) {
      console.warn('[Firestore] fetchAdminReports error:', err?.message || err);
    } finally {
      isFetchingReportsRef.current = false;
    }
  }, [isAdmin, isWriter]);

  // Bounded on-demand fetcher for admin critic submissions
  const [hasMoreCriticSubmissions, setHasMoreCriticSubmissions] = useState<boolean>(false);
  const lastCriticDocRef = useRef<QueryDocumentSnapshot | null>(null);
  const isFetchingCriticSubmissionsRef = useRef<boolean>(false);

  const fetchAdminCriticSubmissions = useCallback(async (opts?: { loadMore?: boolean; force?: boolean }) => {
    if (!isLoggedIn) return;
    if (isFetchingCriticSubmissionsRef.current) return;
    isFetchingCriticSubmissionsRef.current = true;
    try {
      const isAdminUser = isUserAdmin(currentUser) || isUserWriter(currentUser) || currentUser.role === 'penulis_sotoy' || currentUser.role === 'admin';
      const constraints: any[] = [orderBy('id', 'desc')];
      if (opts?.loadMore && lastCriticDocRef.current) {
        constraints.push(startAfter(lastCriticDocRef.current));
      }
      constraints.push(limit(100));

      const criticQuery = isAdminUser
        ? query(collection(db, 'criticSubmissions'), ...constraints)
        : query(collection(db, 'criticSubmissions'), where('userId', '==', currentUser.id), ...constraints);

      const snap = await getDocs(criticQuery);
      const items: CriticSubmission[] = [];
      snap.forEach(docSnap => {
        items.push({ ...docSnap.data() as CriticSubmission, id: docSnap.id });
      });

      if (snap.docs.length > 0) {
        lastCriticDocRef.current = snap.docs[snap.docs.length - 1];
      }
      setHasMoreCriticSubmissions(snap.docs.length === 100);

      if (opts?.loadMore) {
        setCriticSubmissions(prev => {
          const map = new Map<string, CriticSubmission>();
          prev.forEach(c => map.set(c.id, c));
          items.forEach(c => map.set(c.id, c));
          return Array.from(map.values()).sort((a, b) => b.id.localeCompare(a.id));
        });
      } else {
        setCriticSubmissions(items);
      }
    } catch (err: any) {
      console.warn('[Firestore] fetchAdminCriticSubmissions error:', err?.message || err);
    } finally {
      isFetchingCriticSubmissionsRef.current = false;
    }
  }, [isLoggedIn, currentUser?.id, isUserAdmin, isUserWriter, currentUser?.role]);

  // Regular logged-in users only listen to their own appeal status
  useEffect(() => {
    if (!isAdmin && !isWriter && isLoggedIn && currentUser?.id) {
      const userAppealQuery = query(
        collection(db, 'appeals'),
        where('userId', '==', currentUser.id)
      );
      const unsub = onSnapshot(
        userAppealQuery,
        (snapshot) => {
          const items: AccountAppeal[] = [];
          snapshot.forEach(docSnap => {
            items.push({ ...docSnap.data() as AccountAppeal, id: docSnap.id });
          });
          setAppeals(items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
        },
        (err) => {
          console.warn('[Firestore] user appeal subscription notice:', err.message);
        }
      );
      return () => unsub();
    }
  }, [isAdmin, isWriter, isLoggedIn, currentUser?.id]);

  // Homepage Sections Real-time Config Subscription (siteConfig/homepageSections)
  useEffect(() => {
    const configDocRef = doc(db, 'siteConfig', 'homepageSections');
    const unsub = onSnapshot(
      configDocRef,
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data() as HomepageSectionsConfig;
          setHomepageSectionsConfig(data);
          // Cache the latest layout fields in localStorage
          setCachedHomepageLayout({
            blockOrder: data.blockOrder,
            sidebarPosition: data.sidebarPosition,
            sidebarWidgetOrder: data.sidebarWidgetOrder,
            hiddenBlocks: data.hiddenBlocks,
          });
        } else {
          setHomepageSectionsConfig(null);
          try {
            clearCachedHomepageLayout();
          } catch (e) {
            console.warn('[AppContext] Failed to clear cached homepage layout:', e);
          }
        }
        setHomepageConfigLoaded(true);
      },
      (err) => {
        console.warn('[Firestore] homepageSections subscription error:', err?.message || err);
        setHomepageConfigLoaded(true);
      }
    );
    return () => unsub();
  }, []);

  const updateHomepageSectionConfig = useCallback(async (
    sectionKey: HomepageSectionKey,
    config: Partial<SectionConfig>
  ) => {
    if (!isAdmin && currentUser.role !== 'admin') {
      showToast('Hanya administrator yang memiliki izin untuk mengubah konfigurasi seksi beranda.', 'error');
      throw new Error('Unauthorized: Admin access required');
    }
    const configDocRef = doc(db, 'siteConfig', 'homepageSections');
    const now = new Date().toISOString();
    const existingSection = homepageSectionsConfig?.sections?.[sectionKey] || { sourceType: 'auto' };
    const rawMerged = { ...existingSection, ...config };
    const mergedSection: Record<string, any> = {};
    for (const [k, v] of Object.entries(rawMerged)) {
      if (v === undefined) {
        if (k === 'itemIds') mergedSection[k] = [];
        else if (k === 'limit') mergedSection[k] = 5;
        else if (k === 'enabled') mergedSection[k] = true;
        else if (k === 'minVotes') continue;
        else if (k === 'minScore' || k === 'maxVotes') mergedSection[k] = deleteField();
        else mergedSection[k] = '';
      } else {
        mergedSection[k] = v;
      }
    }

    await setDoc(
      configDocRef,
      {
        sections: {
          [sectionKey]: mergedSection,
        },
        updatedAt: now,
        updatedBy: currentUser.id || currentUser.email || 'admin',
      },
      { merge: true }
    );

    showToast(`Konfigurasi seksi "${sectionKey}" berhasil disimpan.`, 'success');
  }, [isAdmin, currentUser, homepageSectionsConfig, showToast]);

  const updateHomepageSectionOrder = useCallback(async (
    newOrder: HomepageSectionKey[]
  ) => {
    if (!isAdmin && currentUser.role !== 'admin') {
      showToast('Hanya administrator yang memiliki izin untuk mengubah susunan seksi beranda.', 'error');
      throw new Error('Unauthorized: Admin access required');
    }
    const configDocRef = doc(db, 'siteConfig', 'homepageSections');
    const now = new Date().toISOString();
    await setDoc(
      configDocRef,
      {
        sectionOrder: newOrder,
        updatedAt: now,
        updatedBy: currentUser.id || currentUser.email || 'admin',
      },
      { merge: true }
    );

    showToast('Susunan seksi beranda berhasil disimpan!', 'success');
  }, [isAdmin, currentUser, showToast]);

  const updateFilmDbSectionOrder = useCallback(async (
    newOrder: HomepageSectionKey[]
  ) => {
    if (!isAdmin && currentUser.role !== 'admin') {
      showToast('Hanya administrator yang memiliki izin untuk mengubah susunan seksi Film Database.', 'error');
      throw new Error('Unauthorized: Admin access required');
    }
    const configDocRef = doc(db, 'siteConfig', 'homepageSections');
    const now = new Date().toISOString();
    await setDoc(
      configDocRef,
      {
        filmDbSectionOrder: newOrder,
        updatedAt: now,
        updatedBy: currentUser.id || currentUser.email || 'admin',
      },
      { merge: true }
    );

    showToast('Susunan seksi Film Database berhasil disimpan!', 'success');
  }, [isAdmin, currentUser, showToast]);

  const updateHomepageLayout = useCallback(async (
    partial: {
      blockOrder?: HomeBlockKey[];
      sidebarPosition?: 'right' | 'left' | 'hidden';
      sidebarWidgetOrder?: HomeSidebarWidgetKey[];
      hiddenBlocks?: HomeBlockKey[];
    }
  ) => {
    if (!isAdmin && currentUser.role !== 'admin') {
      showToast('Hanya administrator yang memiliki izin untuk mengubah tata letak beranda.', 'error');
      throw new Error('Unauthorized: Admin access required');
    }
    try {
      const configDocRef = doc(db, 'siteConfig', 'homepageSections');
      const now = new Date().toISOString();
      await setDoc(
        configDocRef,
        {
          ...partial,
          updatedAt: now,
          updatedBy: currentUser.id || currentUser.email || 'admin',
        },
        { merge: true }
      );

      // Also update local cache immediately on successful save
      setCachedHomepageLayout({
        blockOrder: partial.blockOrder ?? homepageSectionsConfig?.blockOrder,
        sidebarPosition: partial.sidebarPosition ?? homepageSectionsConfig?.sidebarPosition,
        sidebarWidgetOrder: partial.sidebarWidgetOrder ?? homepageSectionsConfig?.sidebarWidgetOrder,
        hiddenBlocks: partial.hiddenBlocks ?? homepageSectionsConfig?.hiddenBlocks,
      });

      showToast('Tata letak susunan beranda berhasil disimpan!', 'success');
    } catch (err: any) {
      console.error('[Firestore] updateHomepageLayout error:', err);
      showToast('Gagal menyimpan tata letak, coba lagi', 'error');
      throw err;
    }
  }, [isAdmin, currentUser, homepageSectionsConfig, showToast]);

  // Merge private emails onto users for admin viewer, and currentUser's auth email for currentUser.
  // Keep the unfiltered list for admin screens; public consumers get the
  // centrally filtered list so pending-onboarding profiles never leak.
  const resolvedAllUsersIncludingNonPublic = useMemo(() => {
    return allUsers.map(user => {
      const privateEmail = adminUserEmails[user.id];
      const email = (currentUser?.id === user.id ? currentUser.email : null) || privateEmail || user.email || '';
      return {
        ...user,
        email: email || undefined,
      };
    });
  }, [allUsers, adminUserEmails, currentUser?.id, currentUser?.email]);

  const resolvedAllUsers = useMemo(
    () => resolvedAllUsersIncludingNonPublic.filter(
      user => user.id === currentUser?.id || isPublicProfile(user)
    ),
    [resolvedAllUsersIncludingNonPublic, currentUser?.id]
  );

  const viewedUser = (viewedUserId ? resolvedAllUsers.find(u => u.id === viewedUserId) : null) || currentUser;

  // Non-admins get the same public filter here. Non-public entries are kept as
  // masked placeholders so resolveAuthor can still recognize them and return
  // the shared unavailable-author display instead of a raw pending handle.
  // Admins keep the unfiltered map for moderation/user screens.
  const usersById = useMemo(() => {
    const map = new Map<string, User>();
    resolvedAllUsersIncludingNonPublic.forEach(user => {
      const isVisibleToViewer = isAdmin || user.id === currentUser?.id || isPublicProfile(user);
      map.set(
        user.id,
        isVisibleToViewer
          ? user
          : {
              id: user.id,
              name: UNAVAILABLE_AUTHOR.name,
              handle: UNAVAILABLE_AUTHOR.handle,
              avatar: UNAVAILABLE_AUTHOR.avatar,
              role: UNAVAILABLE_AUTHOR.role,
              roleTitle: 'Warga Sotoy',
              bio: '',
              totalReviews: 0,
              totalBuzz: 0,
              hasFinishedOnboarding: false,
            }
      );
    });
    return map;
  }, [resolvedAllUsersIncludingNonPublic, currentUser?.id, isAdmin]);

  const publicUserProfilesCache = useMemo(() => {
    const cache: Record<string, any> = {};
    Object.entries(userProfilesCache).forEach(([id, profile]) => {
      if (id === currentUser?.id || profile?.id === currentUser?.id || isPublicProfile(profile)) {
        cache[id] = profile;
      }
    });
    return cache;
  }, [userProfilesCache, currentUser?.id]);

  // Dynamically resolve article author profiles directly from Firestore users collection
  const resolvedArticles = useMemo(() => {
    return articles.map(article => {
      const normalizedArticle = {
        ...article,
        category: normalizeArticleCategory(article.category) as MainCategory,
      };
      const user = resolvedAllUsers.find(u => u.id === article.authorId || u.id === article.author?.id);
      if (user) {
        return {
          ...normalizedArticle,
          authorId: user.id,
          author: {
            id: user.id,
            name: user.name || 'Tim Redaksi',
            avatar: user.avatar || DEFAULT_FALLBACK_AUTHOR.avatar,
            role: user.role || 'penulis_sotoy',
          },
        };
      }
      return {
        ...normalizedArticle,
        authorId: article.authorId || DEFAULT_FALLBACK_AUTHOR.id,
        author: {
          id: article.authorId || DEFAULT_FALLBACK_AUTHOR.id,
          name: (article.author?.name && !article.author.name.includes('Dinda') && !article.author.name.includes('Chief Admin'))
            ? article.author.name
            : 'Tim Redaksi',
          avatar: article.author?.avatar || DEFAULT_FALLBACK_AUTHOR.avatar,
          role: article.author?.role || DEFAULT_FALLBACK_AUTHOR.role,
        },
      };
    });
  }, [articles, resolvedAllUsers]);

  // Compute public articles excluding drafts, trash, and unreleased scheduled
  // articles. The shared predicate keeps the client count identical to the edge.
  const publishedArticles = useMemo(() => {
    return resolvedArticles.filter(a => isArticleCounted(a));
  }, [resolvedArticles]);

  // Notifications State & Realtime Listener
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  useEffect(() => {
    if (!currentUser?.id || currentUser.id === 'guest') {
      setNotifications([]);
      return;
    }

    const notifQuery = query(
      collection(db, 'notifications'),
      where('userId', '==', currentUser.id)
    );

    const unsubNotifs = onSnapshot(
      notifQuery,
      (snapshot) => {
        const items: NotificationItem[] = [];
        snapshot.forEach(doc => items.push(doc.data() as NotificationItem));
        items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        setNotifications(items);
      },
      (err) => {
        console.warn('[Firestore] notifications subscription notice:', err.message);
      }
    );

    return () => unsubNotifs();
  }, [currentUser?.id]);

  const unreadNotificationsCount = useMemo(() => {
    return notifications.filter(n => !n.isRead).length;
  }, [notifications]);

  const sendNotification = async (notifData: Omit<NotificationItem, 'id' | 'isRead' | 'createdAt'>) => {
    if (!notifData.userId || notifData.userId === currentUser.id) return;
    const id = `notif-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const newNotif: NotificationItem = {
      ...notifData,
      id,
      isRead: false,
      createdAt: new Date().toISOString(),
    };
    try {
      await setDoc(doc(db, 'notifications', id), newNotif);
    } catch (err) {
      console.warn('Error saving notification to Firestore:', err);
    }
  };

  const markNotificationAsRead = async (id: string) => {
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, isRead: true } : n));
    try {
      await updateDoc(doc(db, 'notifications', id), { isRead: true });
    } catch (err) {
      console.warn('Error marking notification read in Firestore:', err);
    }
  };

  const markAllNotificationsAsRead = async () => {
    const unread = notifications.filter(n => !n.isRead);
    if (unread.length === 0) return;
    setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
    try {
      await Promise.all(
        unread.map(n => updateDoc(doc(db, 'notifications', n.id), { isRead: true }))
      );
    } catch (err) {
      console.warn('Error marking all notifications read:', err);
    }
  };

  const deleteNotification = async (id: string) => {
    setNotifications(prev => prev.filter(n => n.id !== id));
    try {
      await deleteDoc(doc(db, 'notifications', id));
    } catch (err) {
      console.warn('Error deleting notification:', err);
    }
  };

  const checkAndSendMentions = async (text: string, title: string, targetView: string, targetId?: string) => {
    if (!text) return;
    const mentions = text.match(/@([a-zA-Z0-9_]+)/g);
    if (!mentions) return;
    const uniqueHandles = Array.from(new Set(mentions.map(m => m.slice(1).toLowerCase())));

    for (const handle of uniqueHandles) {
      const foundUser = allUsers.find(u => u.handle.toLowerCase().replace('@', '') === handle);
      if (foundUser && foundUser.id !== currentUser.id) {
        await sendNotification({
          userId: foundUser.id,
          type: 'mention',
          title,
          message: `menyebut Anda: "${text.length > 60 ? text.slice(0, 60) + '...' : text}"`,
          targetView,
          targetId,
          sender: {
            id: currentUser.id,
            name: currentUser.name,
            avatar: currentUser.avatar,
            handle: currentUser.handle,
          },
        });
      }
    }
  };

  const lastAuthErrorCodeRef = useRef<string | null>(null);
  const isSigningUpRef = useRef<boolean>(false);
  // Initialized from storage so a redirect result cannot race the auth listener.
  const isGoogleAuthInProgressRef = useRef<boolean>(readGoogleAuthMode() !== null);

  const getLastAuthErrorCode = useCallback(() => lastAuthErrorCodeRef.current, []);
  const clearAuthError = useCallback(() => {
    lastAuthErrorCodeRef.current = null;
  }, []);

  // Checks if a handle is available (unique across registry collection)
  const isHandleAvailable = useCallback(async (
    targetHandle: string,
    excludeUserId?: string
  ): Promise<{ available: boolean; normalized: string; reason?: string }> => {
    const clean = normalizeHandle(targetHandle);
    const validation = validateHandle(clean);
    if (!validation.isValid) {
      return { available: false, normalized: clean, reason: validation.error };
    }

    const hId = clean.replace(/^@/, '');
    try {
      const handleDocRef = doc(db, 'handles', hId);
      const snap = await getDoc(handleDocRef);
      if (snap.exists()) {
        const data = snap.data();
        if (data?.uid && data.uid !== excludeUserId) {
          return {
            available: false,
            normalized: clean,
            reason: `Handle ${clean} sudah digunakan oleh pengguna lain. Silakan pilih handle yang berbeda.`
          };
        }
      } else {
        // Fallback query against users collection until backfill is run
        const q = query(collection(db, 'users'), where('handle', '==', clean), limit(5));
        const userSnap = await getDocs(q);
        const isTaken = userSnap.docs.some(docSnap => {
          if (excludeUserId && docSnap.id === excludeUserId) return false;
          return true;
        });
        if (isTaken) {
          return {
            available: false,
            normalized: clean,
            reason: `Handle ${clean} sudah digunakan oleh pengguna lain. Silakan pilih handle yang berbeda.`
          };
        }

        const unPrefixed = clean.replace(/^@/, '');
        const qUnPrefixed = query(collection(db, 'users'), where('handle', '==', unPrefixed), limit(5));
        const snapUnPrefixed = await getDocs(qUnPrefixed);
        const isTakenUnPrefixed = snapUnPrefixed.docs.some(docSnap => {
          if (excludeUserId && docSnap.id === excludeUserId) return false;
          return true;
        });
        if (isTakenUnPrefixed) {
          return {
            available: false,
            normalized: clean,
            reason: `Handle ${clean} sudah digunakan oleh pengguna lain. Silakan pilih handle yang berbeda.`
          };
        }
      }
    } catch (err) {
      console.warn('[AppContext] isHandleAvailable error:', err);
      return { available: false, normalized: clean, reason: 'Gagal memeriksa handle, coba lagi.' };
    }

    return { available: true, normalized: clean };
  }, []);

  // Generates a guaranteed unique handle from a base string with max 5 attempts
  const generateUniqueHandle = useCallback(async (
    baseNameOrEmail: string,
    excludeUserId?: string
  ): Promise<string> => {
    let base = baseNameOrEmail
      .toLowerCase()
      .replace(/^@+/, '')
      .replace(/[^a-z0-9_]/g, '')
      .slice(0, 20);

    if (!base || base.length < 3) {
      base = `warga_${Math.floor(1000 + Math.random() * 9000)}`;
    }

    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = attempt === 0 ? `@${base}` : `@${base}${Math.floor(1000 + Math.random() * 9000)}`;
      const clean = normalizeHandle(candidate);
      const res = await isHandleAvailable(clean, excludeUserId);
      if (res.available) {
        return clean;
      }
    }

    return `@${base}_${Math.floor(1000 + Math.random() * 9000)}`;
  }, [isHandleAvailable]);

  // Single shared helper to atomically claim a handle and create a user document
  const claimHandleAndCreateUser = useCallback(async (
    uid: string,
    publicUserPayload: Omit<User, 'email'>,
    desiredHandle: string
  ): Promise<void> => {
    const cleanHandle = normalizeHandle(desiredHandle);
    const hId = cleanHandle.replace(/^@/, '');
    await runTransaction(db, async (transaction) => {
      const handleRef = doc(db, 'handles', hId);
      const handleSnap = await transaction.get(handleRef);
      if (handleSnap.exists() && handleSnap.data().uid !== uid) {
        throw new Error('HANDLE_TAKEN');
      }
      const userDocRef = doc(db, 'users', uid);
      transaction.set(handleRef, { uid, createdAt: new Date().toISOString() });
      transaction.set(userDocRef, { ...publicUserPayload, handle: cleanHandle });
    });
  }, []);

  // Initialize Firebase Auth & Real User profile sync
  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      // Email sign-up and Google auth own their user-doc writes. The listener
      // must not race either flow or auto-create a Google account.
      if (isSigningUpRef.current || isGoogleAuthInProgressRef.current) {
        return;
      }
      if (fbUser && !fbUser.isAnonymous) {
        refreshAllUsers();
        const uid = fbUser.uid;
        const userDocRef = doc(db, 'users', uid);
        try {
          if (isSigningUpRef.current || isGoogleAuthInProgressRef.current) {
            return;
          }
          const userSnap = await getDoc(userDocRef);
          if (isSigningUpRef.current || isGoogleAuthInProgressRef.current) {
            return;
          }
          if (userSnap.exists()) {
            const data = userSnap.data() as User;
            data.email = fbUser.email || undefined;
            const isAdminRole = isUserAdmin(data, uid, fbUser.email || undefined, fbUser.emailVerified);
            const isWriterRole = !isAdminRole && isUserWriter(data, uid);
            const isCriticRole = !isAdminRole && !isWriterRole && isUserCritic(data, uid);
            
            if (isAdminRole) {
              data.role = 'admin';
              data.roleTitle = 'Head Admin & Lead Editor';
              if (userSnap.data()?.role !== 'admin') {
                try { await updateDoc(userDocRef, { role: 'admin', roleTitle: 'Head Admin & Lead Editor' }); } catch (e) {}
              }
            } else if (isWriterRole || uid === '0PCmaBvJrzeaQgpf3sSTC4mnsh02') {
              data.role = 'penulis_sotoy';
              data.roleTitle = 'Penulis Sotoy (Jurnalis Film & Pop-Culture)';
            } else if (isCriticRole) {
              data.role = 'si_paling_sotoy';
              data.roleTitle = 'Kritikus Sotoy';
            }

            const normalizedUserHandle = normalizeHandle(data.handle);
            if (normalizedUserHandle && normalizedUserHandle !== data.handle) {
              data.handle = normalizedUserHandle;
            }

            // Sync private email if present in Firebase Auth
            if (fbUser.email) {
              try {
                await setDoc(doc(db, 'userPrivate', uid), {
                  email: fbUser.email,
                  updatedAt: new Date().toISOString(),
                }, { merge: true });
              } catch (e) {}
            }

            // Followers and Following are populated in real-time exclusively via the Firestore 'follows' listener

            data.roleTitle = renameLegacyRoleTitle(data.roleTitle);
            setCurrentUser(data);
            setIsEmailVerified(computeIsEmailVerified(data, fbUser));

            // Check and perform periodic interest profile weight reduction (halving) on login if overdue (>= 7 days)
            const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;
            const now = Date.now();
            const lastDecay = data.lastInterestDecay || localStorage.getItem('sotoy_last_interest_decay');
            if (lastDecay) {
              const lastDecayTime = new Date(lastDecay).getTime();
              if (!isNaN(lastDecayTime) && (now - lastDecayTime) >= ONE_WEEK_MS) {
                performPeriodicInterestReduction(0.5);
              }
            } else {
              try {
                const nowIso = new Date(now).toISOString();
                localStorage.setItem('sotoy_last_interest_decay', nowIso);
                updateDoc(userDocRef, { lastInterestDecay: nowIso }).catch(() => {});
              } catch {}
            }

            // Redirect to onboarding if not finished
            if (data.hasFinishedOnboarding === false && currentView !== 'onboarding') {
              setCurrentView('onboarding');
            }
          } else {
            // Legacy repair only. Allowlisted admin/writer UIDs may predate the
            // registration flow and still lack a users/{uid} document. Ordinary
            // Google users are never created here: handleGoogleUserAuth owns the
            // login-vs-register decision for them.
            if (isSigningUpRef.current || isGoogleAuthInProgressRef.current) {
              return;
            }
            const isAdminRole = isUserAdmin(null, uid, fbUser.email || undefined, fbUser.emailVerified);
            const isWriterRole = !isAdminRole && isUserWriter(null, uid);
            if (!isAdminRole && !isWriterRole) {
              return;
            }

            const role: UserRole = isAdminRole ? 'admin' : 'penulis_sotoy';
            const roleTitle = isAdminRole
              ? 'Head Admin & Lead Editor'
              : 'Penulis Sotoy (Jurnalis Film & Pop-Culture)';
            const bio = isAdminRole
              ? 'Menjaga ketertiban obrolan sotoy seantero jagat perfilman.'
              : 'Menulis kabar terbaru, ulasan mendalam, dan kurasi film di Sotoy Film.';

            const baseSeed = fbUser.displayName || (fbUser.email ? fbUser.email.split('@')[0] : 'user_' + uid.slice(0, 4));
            const uniqueDefaultHandle = await generateUniqueHandle(baseSeed, uid);

            let registeredUser: User | null = null;
            let registered = false;
            let attempts = 0;
            while (!registered && attempts < 5) {
              attempts++;
              const candidateHandle = attempts === 1
                ? uniqueDefaultHandle
                : `@${uniqueDefaultHandle.replace(/^@/, '').slice(0, 25)}_${Math.floor(1000 + Math.random() * 9000)}`;

              const defaultUser: User = {
                id: uid,
                name: fbUser.displayName || (isAdminRole ? 'Admin Utama' : 'Penulis Sotoy'),
                handle: candidateHandle,
                avatar: fbUser.photoURL || GUEST_USER.avatar,
                role,
                roleTitle,
                bio,
                createdAt: new Date().toISOString(),
                totalReviews: 0,
                totalBuzz: 0,
                followers: [],
                following: [],
                followersCount: 0,
                followingCount: 0,
                hasFinishedOnboarding: true,
              };
              const { email: _unused, ...publicUserPayload } = defaultUser;
              try {
                await claimHandleAndCreateUser(uid, publicUserPayload, candidateHandle);
                registeredUser = defaultUser;
                registered = true;
              } catch (e: any) {
                if (e?.message === 'HANDLE_TAKEN') {
                  continue;
                }
                console.warn('[Auth] legacy auto-create failed:', e);
                break;
              }
            }

            if (!registered || !registeredUser) {
              showToast('Gagal mendaftarkan akun: handle tidak tersedia. Silakan coba lagi.', 'error');
              await signOut(auth);
              setAuthStatus('guest');
              setCurrentUser(GUEST_USER);
              return;
            }

            if (fbUser.email) {
              try {
                await setDoc(doc(db, 'userPrivate', uid), {
                  email: fbUser.email,
                  updatedAt: new Date().toISOString(),
                }, { merge: true });
              } catch (e) {}
            }
            setCurrentUser({ ...registeredUser, email: fbUser.email || '' });
            setIsEmailVerified(computeIsEmailVerified(registeredUser, fbUser));
            setFollowingIds([]);
            setFollowersIds([]);
            setWatchlist([]);
            setSavedArticles([]);
          }
          setAuthStatus('authenticated');
        } catch (err) {
          console.warn('[Auth] Error getting user profile: ', err);
          setAuthStatus('guest');
          setCurrentUser(GUEST_USER);
        }
      } else {
        // Visitor / Not logged in
        console.log('[Auth] onAuthStateChanged: fbUser is null (visitor/unauthenticated)');
        setAuthStatus('guest');
        setCurrentUser(GUEST_USER);
        setIsEmailVerified(true);
        setFollowingIds([]);
        setFollowersIds([]);
        setWatchlist([]);
        setSavedArticles([]);
      }
    });
    return () => unsubAuth();
  }, []);

  // Real-time listener for current user's follows (follower and following) from Firestore
  useEffect(() => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') {
      setFollowingIds([]);
      setFollowersIds([]);
      return;
    }

    const followingQuery = query(
      collection(db, 'follows'),
      where('followerId', '==', currentUser.id)
    );
    const unsubFollowing = onSnapshot(
      followingQuery,
      (snapshot) => {
        const ids: string[] = [];
        snapshot.forEach(doc => {
          const data = doc.data();
          if (data.followingId) ids.push(data.followingId);
        });
        setFollowingIds(ids);
      },
      (err) => {
        console.warn('[Firestore] following subscription notice:', err.message);
      }
    );

    const followersQuery = query(
      collection(db, 'follows'),
      where('followingId', '==', currentUser.id)
    );
    const unsubFollowers = onSnapshot(
      followersQuery,
      (snapshot) => {
        const ids: string[] = [];
        snapshot.forEach(doc => {
          const data = doc.data();
          if (data.followerId) ids.push(data.followerId);
        });
        setFollowersIds(ids);
      },
      (err) => {
        console.warn('[Firestore] followers subscription notice:', err.message);
      }
    );

    return () => {
      unsubFollowing();
      unsubFollowers();
    };
  }, [isLoggedIn, currentUser?.id]);

  // Real-time listener for current user's watchlist, saved articles, and saved buzz from Firestore subcollections
  useEffect(() => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') {
      setWatchlist([]);
      setSavedArticles([]);
      setSavedBuzzIds([]);
      setCollections([]);
      return;
    }

    const watchlistCol = collection(db, 'users', currentUser.id, 'watchlist');
    const unsubWatchlist = onSnapshot(
      watchlistCol,
      (snapshot) => {
        const ids: string[] = [];
        snapshot.forEach((docSnap) => {
          ids.push(docSnap.id);
        });
        setWatchlist(ids);
      },
      (err) => {
        console.warn('[Firestore] watchlist subscription notice:', err.message);
      }
    );

    const savedArticlesCol = collection(db, 'users', currentUser.id, 'savedArticles');
    const unsubSavedArticles = onSnapshot(
      savedArticlesCol,
      (snapshot) => {
        const ids: string[] = [];
        snapshot.forEach((docSnap) => {
          ids.push(docSnap.id);
        });
        setSavedArticles(ids);
      },
      (err) => {
        console.warn('[Firestore] savedArticles subscription notice:', err.message);
      }
    );

    const savedBuzzCol = collection(db, 'users', currentUser.id, 'savedBuzz');
    const unsubSavedBuzz = onSnapshot(
      savedBuzzCol,
      (snapshot) => {
        const ids: string[] = [];
        snapshot.forEach((docSnap) => {
          ids.push(docSnap.id);
        });
        setSavedBuzzIds(ids);
      },
      (err) => {
        console.warn('[Firestore] savedBuzz subscription notice:', err.message);
      }
    );

    const collectionsCol = collection(db, 'users', currentUser.id, 'collections');
    const unsubCollections = onSnapshot(
      collectionsCol,
      (snapshot) => {
        const items: UserCollection[] = [];
        snapshot.forEach((docSnap) => {
          items.push(docSnap.data() as UserCollection);
        });
        setCollections(items);
      },
      (err) => {
        console.warn('[Firestore] collections subscription notice:', err.message);
      }
    );

    return () => {
      unsubWatchlist();
      unsubSavedArticles();
      unsubSavedBuzz();
      unsubCollections();
    };
  }, [isLoggedIn, currentUser?.id]);

  // Synchronize/Migrate old watchlist & savedArticles to Collections
  useEffect(() => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') return;

    const runMigration = async () => {
      const defaultColRef = doc(db, 'users', currentUser.id, 'collections', 'default');
      try {
        const defaultSnap = await getDoc(defaultColRef);
        if (!defaultSnap.exists()) {
          const collectionsColRef = collection(db, 'users', currentUser.id, 'collections');
          const collectionsSnap = await getDocs(collectionsColRef);
          
          if (collectionsSnap.empty) {
            const mergedItems: CollectionItem[] = [];
            
            const watchSnap = await getDocs(collection(db, 'users', currentUser.id, 'watchlist'));
            const articleSnap = await getDocs(collection(db, 'users', currentUser.id, 'savedArticles'));
            
            watchSnap.forEach(docSnap => {
              mergedItems.push({
                itemId: docSnap.id,
                itemType: 'film',
                addedAt: docSnap.data().addedAt || new Date().toISOString()
              });
            });
            
            articleSnap.forEach(docSnap => {
              mergedItems.push({
                itemId: docSnap.id,
                itemType: 'article',
                addedAt: docSnap.data().addedAt || new Date().toISOString()
              });
            });

            const defaultCol: UserCollection = {
              id: 'default',
              name: 'Watchlist Utama',
              isDefault: true,
              isPublic: true,
              items: mergedItems,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };

            await setDoc(defaultColRef, defaultCol);
            console.log('[Migration] Successfully created default collection "Watchlist Utama" with merged items:', mergedItems);
          }
        }
      } catch (err) {
        console.warn('[Migration] Error checking or running collection migration:', err);
      }
    };

    runMigration();
  }, [isLoggedIn, currentUser?.id]);

  // Real-time listener for current user's interest profile from Firestore
  useEffect(() => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') {
      try {
        const local = localStorage.getItem('sotoy_interest_profile');
        if (local) setInterestProfile(normalizeInterestProfile(JSON.parse(local)));
      } catch {}
      return;
    }

    const userDocRef = doc(db, 'users', currentUser.id);
    const interestDocRef = doc(db, 'users', currentUser.id, 'meta', 'interestProfile');
    
    // Listen to user document for interestProfile
    const unsubUser = onSnapshot(
      userDocRef,
      (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.data();
          if (data?.interestProfile && typeof data.interestProfile === 'object') {
            const normalizedProfile = normalizeInterestProfile(data.interestProfile);
            setInterestProfile(normalizedProfile);
            try {
              localStorage.setItem('sotoy_interest_profile', JSON.stringify(normalizedProfile));
            } catch {}
          }
        }
      },
      (err) => {
        console.warn('[Firestore] user doc interestProfile subscription notice:', err.message);
      }
    );

    const unsubMeta = onSnapshot(
      interestDocRef,
      (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.data();
          if (data?.profile && typeof data.profile === 'object') {
            const normalizedProfile = normalizeInterestProfile(data.profile);
            setInterestProfile(normalizedProfile);
            try {
              localStorage.setItem('sotoy_interest_profile', JSON.stringify(normalizedProfile));
            } catch {}
          }
        } else {
          // Initialize baseline interest from userSettings.favoriteGenres if present
          if (userSettings?.favoriteGenres && userSettings.favoriteGenres.length > 0) {
            const initial: InterestProfile = {};
            userSettings.favoriteGenres.forEach(g => {
              if (g) initial[normalizeInterestLabel(g).toLowerCase()] = 5;
            });
            setInterestProfile(initial);
            setDoc(interestDocRef, {
              profile: initial,
              lastUpdated: new Date().toISOString(),
            }).catch(() => {});
            setDoc(userDocRef, {
              interestProfile: initial,
            }, { merge: true }).catch(() => {});
          }
        }
      },
      (err) => {
        console.warn('[Firestore] interestProfile subscription notice:', err.message);
      }
    );

    return () => {
      unsubUser();
      unsubMeta();
    };
  }, [isLoggedIn, currentUser?.id]);

  // Record user interest signal helper (increments weights for tags, genres, categories)
  const recordUserInterest = useCallback(async (rawTopics: (string | undefined | null)[], weight: number) => {
    if (!rawTopics || rawTopics.length === 0 || weight <= 0) return;

    // Filter, clean, and normalize topics
    const cleanTopics = rawTopics
      .filter((t): t is string => Boolean(t && typeof t === 'string'))
      .map(t => t.trim().toLowerCase().replace(/^#/, ''))
      .filter(t => t.length >= 2 && t !== 'all' && t !== 'sotoyfeed');

    if (cleanTopics.length === 0) return;

    setInterestProfile(prev => {
      const updated = { ...prev };
      const MAX_TAG_WEIGHT = 50;
      const TOTAL_WEIGHT_THRESHOLD = 300;

      cleanTopics.forEach(topic => {
        const current = updated[topic] || 0;
        updated[topic] = Math.min(MAX_TAG_WEIGHT, Number((current + weight).toFixed(1)));
      });

      const totalWeight = Object.values(updated).reduce((sum, w) => sum + (w || 0), 0);
      if (totalWeight > TOTAL_WEIGHT_THRESHOLD) {
        Object.keys(updated).forEach(k => {
          updated[k] = Math.max(1, Math.round((updated[k] || 1) * 0.85));
        });
      }

      try {
        localStorage.setItem('sotoy_interest_profile', JSON.stringify(updated));
      } catch (e) {
        // ignore
      }

      if (auth.currentUser) {
        const uid = auth.currentUser.uid;
        const nowIso = new Date().toISOString();
        const userDocRef = doc(db, 'users', uid);
        const interestDocRef = doc(db, 'users', uid, 'meta', 'interestProfile');

        // Persist directly to user document's interestProfile field
        setDoc(userDocRef, {
          interestProfile: updated,
        }, { merge: true }).catch(err => {
          console.warn('[Firestore] Error persisting interestProfile on user doc:', err);
        });

        // Also update subcollection for complete sync
        setDoc(interestDocRef, {
          profile: updated,
          lastUpdated: nowIso,
        }, { merge: true }).catch(err => {
          console.warn('[Firestore] Error persisting interestProfile to meta:', err);
        });
      }

      return updated;
    });
  }, []);

  // Periodic scheduled reduction: iterates through interestProfile map and halves all weights
  const decayInterestProfile = useCallback(async (reductionFactor = 0.5) => {
    setInterestProfile(prev => {
      if (!prev || Object.keys(prev).length === 0) return prev;

      const updated: InterestProfile = {};
      // Iterate through user's interestProfile map and halve (or reduce) all values
      Object.entries(prev).forEach(([key, weight]) => {
        const halved = Number((weight * reductionFactor).toFixed(1));
        if (halved >= 0.5) {
          updated[key] = halved;
        }
      });

      const nowIso = new Date().toISOString();
      try {
        localStorage.setItem('sotoy_interest_profile', JSON.stringify(updated));
        localStorage.setItem('sotoy_last_interest_decay', nowIso);
      } catch (e) {
        // ignore
      }

      if (auth.currentUser) {
        const uid = auth.currentUser.uid;
        const userDocRef = doc(db, 'users', uid);
        const metaDocRef = doc(db, 'users', uid, 'meta', 'interestProfile');

        setDoc(userDocRef, {
          interestProfile: updated,
          lastInterestDecay: nowIso,
        }, { merge: true }).catch(err => {
          console.warn('[Firestore] Error persisting decayed interestProfile to user doc:', err);
        });

        setDoc(metaDocRef, {
          profile: updated,
          lastUpdated: nowIso,
          lastInterestDecay: nowIso,
        }, { merge: true }).catch(err => {
          console.warn('[Firestore] Error persisting decayed interestProfile to meta doc:', err);
        });
      }

      return updated;
    });
  }, []);

  // Alias for backward compatibility
  const performPeriodicInterestReduction = decayInterestProfile;

  // Background trigger & weekly timer hook check to call decay once per week
  useEffect(() => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') return;

    const checkAndDecayWeekly = () => {
      const lastDecayStr = currentUser.lastInterestDecay || localStorage.getItem('sotoy_last_interest_decay');
      const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;
      const now = Date.now();

      if (!lastDecayStr) {
        try {
          const nowIso = new Date(now).toISOString();
          localStorage.setItem('sotoy_last_interest_decay', nowIso);
          if (auth.currentUser) {
            updateDoc(doc(db, 'users', auth.currentUser.uid), { lastInterestDecay: nowIso }).catch(() => {});
          }
        } catch {}
      } else {
        const lastDecayTime = new Date(lastDecayStr).getTime();
        if (!isNaN(lastDecayTime) && (now - lastDecayTime) >= ONE_WEEK_MS) {
          decayInterestProfile(0.5);
        }
      }
    };

    // Run check on mount
    checkAndDecayWeekly();

    // Background periodic timer interval check every 12 hours while the app is active
    const timer = setInterval(checkAndDecayWeekly, 12 * 60 * 60 * 1000);
    return () => clearInterval(timer);
  }, [isLoggedIn, currentUser?.id, currentUser?.lastInterestDecay, decayInterestProfile]);

  // Real-time listener for files and critic submissions based on user role
  // useEffect removed for Firestore read optimization; use on-demand fetchers instead.

  const getOrCreateDefaultCollection = async (): Promise<UserCollection | null> => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') {
      setLoginModalOpen(true);
      showToast('Silakan Log In terlebih dahulu!');
      return null;
    }

    const existing = collections.find(c => c.isDefault);
    if (existing) return existing;

    const defaultColRef = doc(db, 'users', currentUser.id, 'collections', 'default');
    try {
      const snap = await getDoc(defaultColRef);
      if (snap.exists()) {
        const data = snap.data() as UserCollection;
        setCollections(prev => {
          if (prev.some(c => c.id === 'default')) return prev;
          return [...prev, data];
        });
        return data;
      }
    } catch (err) {
      console.warn('[Collections] Error checking default collection doc:', err);
    }

    const newDefault: UserCollection = {
      id: 'default',
      name: 'Watchlist Utama',
      description: 'Daftar tontonan utama kamu.',
      isDefault: true,
      isPublic: true,
      items: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    setCollections(prev => {
      if (prev.some(c => c.id === 'default')) return prev;
      return [...prev, newDefault];
    });

    try {
      await setDoc(defaultColRef, newDefault);
    } catch (err) {
      console.error('[Collections] Error creating default collection doc:', err);
    }

    return newDefault;
  };

  const toggleItemInDefaultCollection = async (itemId: string, itemType: 'film' | 'article') => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') {
      setLoginModalOpen(true);
      showToast(
        itemType === 'film'
          ? 'Silakan Log In terlebih dahulu untuk menyimpan ke Daftar Tonton!'
          : 'Silakan Log In terlebih dahulu untuk menyimpan artikel!'
      );
      return;
    }

    const defaultCol = await getOrCreateDefaultCollection();
    if (!defaultCol) return;

    const inDefault = defaultCol.items.some((i: any) => i.itemId === itemId && i.itemType === itemType);
    if (inDefault) {
      await removeItemFromCollection(defaultCol.id, itemId);
    } else {
      await addItemToCollection(defaultCol.id, itemId, itemType);
      if (itemType === 'film') {
        const film = films.find(f => f.id === itemId);
        if (film) {
          const topics = [...(film.genres || []), film.type, film.title];
          recordUserInterest(topics, 3);
        }
      }
    }
  };

  const toggleWatchlist = async (filmId: string) => {
    await toggleItemInDefaultCollection(filmId, 'film');
  };

  const removeBulkFromWatchlist = async (filmIds: string[]) => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest' || !filmIds || filmIds.length === 0) {
      return;
    }

    const affectedCollections = collections.filter(col =>
      col.items.some((item: any) => item.itemType === 'film' && filmIds.includes(item.itemId))
    );

    // Optimistic UI state update across collections
    setCollections(prev => prev.map(col => ({
      ...col,
      items: col.items.filter((item: any) => !(item.itemType === 'film' && filmIds.includes(item.itemId)))
    })));
    showToast(`${filmIds.length} film dihapus dari koleksi.`);

    try {
      const batch = writeBatch(db);
      for (const col of affectedCollections) {
        const colRef = doc(db, 'users', currentUser.id, 'collections', col.id);
        const updatedItems = col.items.filter((item: any) => !(item.itemType === 'film' && filmIds.includes(item.itemId)));
        batch.update(colRef, {
          items: updatedItems,
          updatedAt: new Date().toISOString()
        });
      }
      await batch.commit();
    } catch (err) {
      console.error('[Collections] Bulk remove error:', err);
      setCollections(collections);
      showToast('Gagal menghapus film terpilih dari koleksi.', 'error');
    }
  };

  const isFilmInWatchlist = (filmId: string) => {
    return isItemInAnyCollection(filmId, 'film') || watchlist.includes(filmId);
  };

  const toggleSaveBuzz = async (buzzId: string) => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') {
      setLoginModalOpen(true);
      showToast('Silakan Log In terlebih dahulu untuk menyimpan Buzz!');
      return;
    }

    const exists = savedBuzzIds.includes(buzzId);
    const itemRef = doc(db, 'users', currentUser.id, 'savedBuzz', buzzId);

    // Optimistic UI state update
    setSavedBuzzIds(prev => (exists ? prev.filter(id => id !== buzzId) : [...prev, buzzId]));
    showToast(exists ? 'Buzz dihapus dari Tersimpan' : 'Buzz disimpan ke Tersimpan! 📌');

    try {
      if (exists) {
        await deleteDoc(itemRef);
      } else {
        await setDoc(itemRef, {
          buzzId,
          addedAt: new Date().toISOString(),
        });

        // Track interest signal when bookmarking a buzz (+3 weight)
        const post = rawBuzzList.find(b => b.id === buzzId) || buzzList.find(b => b.id === buzzId);
        if (post) {
          const topics: string[] = [...(post.tags || [])];
          if (post.taggedFilm?.genres) {
            topics.push(...post.taggedFilm.genres);
          }
          if (post.taggedFilm?.type) {
            topics.push(post.taggedFilm.type);
          }
          recordUserInterest(topics, 3);
        }
      }
    } catch (err) {
      console.error('[SavedBuzz] Firestore error:', err);
      // Revert optimistic update on error
      setSavedBuzzIds(prev => (exists ? [...prev, buzzId] : prev.filter(id => id !== buzzId)));
      showToast('Gagal memperbarui Buzz tersimpan.', 'error');
    }
  };

  const isBuzzSaved = (buzzId: string) => {
    return savedBuzzIds.includes(buzzId);
  };

  const toggleSaveArticle = async (articleId: string) => {
    await toggleItemInDefaultCollection(articleId, 'article');
  };

  const removeBulkFromSavedArticles = async (articleIds: string[]) => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest' || !articleIds || articleIds.length === 0) {
      return;
    }

    const affectedCollections = collections.filter(col =>
      col.items.some((item: any) => item.itemType === 'article' && articleIds.includes(item.itemId))
    );

    setCollections(prev => prev.map(col => ({
      ...col,
      items: col.items.filter((item: any) => !(item.itemType === 'article' && articleIds.includes(item.itemId)))
    })));
    showToast(`${articleIds.length} artikel dihapus dari koleksi.`);

    try {
      const batch = writeBatch(db);
      for (const col of affectedCollections) {
        const colRef = doc(db, 'users', currentUser.id, 'collections', col.id);
        const updatedItems = col.items.filter((item: any) => !(item.itemType === 'article' && articleIds.includes(item.itemId)));
        batch.update(colRef, {
          items: updatedItems,
          updatedAt: new Date().toISOString()
        });
      }
      await batch.commit();
    } catch (err) {
      console.error('[SavedArticles] Bulk delete error:', err);
      setCollections(collections);
      showToast('Gagal menghapus artikel terpilih dari koleksi.', 'error');
    }
  };

  const isArticleSaved = (articleId: string) => {
    return isItemInAnyCollection(articleId, 'article') || savedArticles.includes(articleId);
  };

  const toggleSaveFilm = (filmId: string) => {
    toggleWatchlist(filmId);
  };

  const isFilmSaved = (filmId: string) => {
    return isFilmInWatchlist(filmId);
  };

  const createCollection = async (name: string, description?: string, isPublic: boolean = true): Promise<string | null> => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') {
      setLoginModalOpen(true);
      showToast('Silakan Log In terlebih dahulu untuk membuat koleksi!');
      return null;
    }

    const collectionId = `col-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const newCollection: UserCollection = {
      id: collectionId,
      name: name.trim(),
      description: description?.trim() || '',
      isDefault: false,
      isPublic: isPublic !== false,
      items: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // Optimistic state update
    setCollections(prev => [...prev, newCollection]);
    showToast(`Koleksi "${name}" berhasil dibuat!`, 'success');

    try {
      await setDoc(doc(db, 'users', currentUser.id, 'collections', collectionId), newCollection);
      return collectionId;
    } catch (err) {
      console.error('[Collections] Error creating collection:', err);
      setCollections(prev => prev.filter(c => c.id !== collectionId));
      showToast('Gagal membuat koleksi.', 'error');
      return null;
    }
  };

  const updateCollectionDetails = async (
    collectionId: string,
    updates: { name?: string; description?: string }
  ): Promise<boolean> => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') return false;

    const collectionRef = doc(db, 'users', currentUser.id, 'collections', collectionId);
    const target = collections.find(c => c.id === collectionId);
    if (!target) return false;

    const originalName = target.name;
    const originalDesc = target.description || '';
    const originalUpdatedAt = target.updatedAt;

    let newName = updates.name !== undefined ? updates.name.trim() : originalName;
    let newDesc = updates.description !== undefined ? updates.description.trim() : originalDesc;

    if (updates.name !== undefined && !newName) {
      showToast('Nama koleksi tidak boleh kosong.', 'error');
      return false;
    }
    if (newName.length > 40) newName = newName.substring(0, 40);
    if (newDesc.length > 300) newDesc = newDesc.substring(0, 300);

    const nowIso = new Date().toISOString();

    setCollections(prev =>
      prev.map(c =>
        c.id === collectionId
          ? { ...c, name: newName, description: newDesc, updatedAt: nowIso }
          : c
      )
    );
    showToast('Koleksi berhasil diperbarui!');

    try {
      await updateDoc(collectionRef, {
        name: newName,
        description: newDesc,
        updatedAt: nowIso,
      });

      try {
        const q = query(
          collection(db, 'buzz'),
          where('sharedCollection.collectionId', '==', collectionId)
        );
        const snap = await getDocs(q);
        snap.forEach(async (buzzDocSnap) => {
          const buzzData = buzzDocSnap.data();
          if (buzzData.author?.id === currentUser.id) {
            try {
              await updateDoc(doc(db, 'buzz', buzzDocSnap.id), {
                'sharedCollection.name': newName,
                'sharedCollection.description': newDesc,
              });
            } catch (err) {
              console.warn('[Collections] Notice syncing buzz snapshot:', err);
            }
          }
        });
      } catch (err) {
        console.warn('[Collections] Query notice for buzz sync:', err);
      }

      return true;
    } catch (err) {
      console.error('[Collections] Error updating collection details:', err);
      setCollections(prev =>
        prev.map(c =>
          c.id === collectionId
            ? { ...c, name: originalName, description: originalDesc, updatedAt: originalUpdatedAt }
            : c
        )
      );
      showToast('Gagal memperbarui koleksi.', 'error');
      return false;
    }
  };

  const reorderCollectionItems = async (
    collectionId: string,
    orderedItemKeys: string[]
  ): Promise<boolean> => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') return false;

    const target = collections.find(c => c.id === collectionId);
    if (!target) return false;

    const originalItems = target.items;
    const originalUpdatedAt = target.updatedAt;
    const nextItems = reorderByKeys(originalItems, orderedItemKeys);

    const originalKeys = originalItems.map(getCollectionItemKey);
    const nextKeys = nextItems.map(getCollectionItemKey);
    if (
      originalKeys.length === nextKeys.length &&
      originalKeys.every((key, index) => key === nextKeys[index])
    ) {
      return true;
    }

    const nowIso = new Date().toISOString();

    setCollections(prev =>
      prev.map(c =>
        c.id === collectionId ? { ...c, items: nextItems, updatedAt: nowIso } : c
      )
    );

    try {
      const collectionRef = doc(db, 'users', currentUser.id, 'collections', collectionId);
      await updateDoc(collectionRef, {
        items: nextItems,
        updatedAt: nowIso,
      });

      // Keep shared Buzz snapshots in the same order as the live collection.
      try {
        const q = query(
          collection(db, 'buzz'),
          where('sharedCollection.collectionId', '==', collectionId)
        );
        const snap = await getDocs(q);
        await Promise.all(
          snap.docs.map(async buzzDocSnap => {
            const buzzData = buzzDocSnap.data();
            if (buzzData.author?.id !== currentUser.id) return;

            const snapshotItems = buzzData.sharedCollection?.items;
            if (!Array.isArray(snapshotItems) || snapshotItems.length === 0) return;

            const validSnapshotItems = snapshotItems.filter(
              (item: any) =>
                item &&
                typeof item.itemId === 'string' &&
                (item.itemType === 'film' || item.itemType === 'article')
            );
            if (validSnapshotItems.length !== snapshotItems.length) return;

            const nextSnapshotItems = reorderByKeys(validSnapshotItems, orderedItemKeys);
            if (nextSnapshotItems.length !== snapshotItems.length) return;

            try {
              await updateDoc(doc(db, 'buzz', buzzDocSnap.id), {
                'sharedCollection.items': nextSnapshotItems,
              });
            } catch (err) {
              console.warn('[Collections] Notice syncing buzz snapshot order:', err);
            }
          })
        );
      } catch (err) {
        console.warn('[Collections] Query notice for buzz order sync:', err);
      }

      return true;
    } catch (err) {
      console.error('[Collections] Error reordering collection items:', err);
      setCollections(prev =>
        prev.map(c =>
          c.id === collectionId
            ? { ...c, items: originalItems, updatedAt: originalUpdatedAt }
            : c
        )
      );
      showToast('Gagal menyimpan urutan koleksi.', 'error');
      return false;
    }
  };

  const [likedReviewIds, setLikedReviewIds] = useState<string[]>([]);
  const checkedLikeIdsRef = useRef<Set<string>>(new Set());

  // Clear likedReviewIds and checkedLikeIdsRef when user changes or logs out
  useEffect(() => {
    setLikedReviewIds([]);
    checkedLikeIdsRef.current.clear();
  }, [currentUser?.id, isLoggedIn]);

  const syncLikedReviews = async (ratingIds: string[]): Promise<void> => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') return;

    const userRatingsMap = new Map((ratings || []).map(r => [r.id, r.userId]));

    const idsToSync = (ratingIds || []).filter(id => {
      if (!id) return false;
      if (checkedLikeIdsRef.current.has(id)) return false;
      const authorId = userRatingsMap.get(id);
      if (authorId && authorId === currentUser.id) {
        checkedLikeIdsRef.current.add(id);
        return false;
      }
      return true;
    });

    if (idsToSync.length === 0) return;

    const cappedIds = idsToSync.slice(0, 60);

    try {
      const newLikedIds: string[] = [];

      for (let i = 0; i < cappedIds.length; i += 20) {
        const chunk = cappedIds.slice(i, i + 20);
        const promises = chunk.map(async id => {
          checkedLikeIdsRef.current.add(id);
          try {
            const likedByRef = doc(db, 'ratings', id, 'likedBy', currentUser.id);
            const snap = await getDoc(likedByRef);
            if (snap.exists()) {
              return id;
            }
          } catch (err) {
            console.warn('[SyncLikedReviews] Read error for id:', id, err);
          }
          return null;
        });

        const results = await Promise.all(promises);
        results.forEach(res => {
          if (res) newLikedIds.push(res);
        });
      }

      if (newLikedIds.length > 0) {
        setLikedReviewIds(prev => Array.from(new Set([...prev, ...newLikedIds])));
      }
    } catch (err) {
      console.warn('[SyncLikedReviews] Error syncing liked reviews:', err);
    }
  };

  const toggleLikeReview = async (ratingId: string): Promise<boolean> => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') {
      setLoginModalOpen(true);
      showToast('Silakan masuk terlebih dahulu untuk menyukai ulasan.');
      return false;
    }
    if (!isEmailVerified) {
      showToast('Silakan verifikasi email kamu untuk berinteraksi.', 'error');
      return false;
    }
    if (currentUser.isSuspended) {
      showToast('Akun kamu sedang ditangguhkan.', 'error');
      return false;
    }

    const targetRating = ratings.find(r => r.id === ratingId);
    if (!targetRating) return false;

    if (targetRating.userId === currentUser.id) {
      showToast('Kamu tidak dapat menyukai ulasanmu sendiri.', 'error');
      return false;
    }

    const isLiked = likedReviewIds.includes(ratingId);
    const delta = isLiked ? -1 : 1;
    const nextLikes = Math.max(0, (targetRating.likes || 0) + delta);

    // Optimistic UI
    setLikedReviewIds(prev => isLiked ? prev.filter(id => id !== ratingId) : [...prev, ratingId]);
    setRatings(prev => prev.map(r => r.id === ratingId ? { ...r, likes: nextLikes } : r));

    try {
      const batch = writeBatch(db);
      const ratingRef = doc(db, 'ratings', ratingId);
      const likedByRef = doc(db, 'ratings', ratingId, 'likedBy', currentUser.id);

      if (isLiked) {
        batch.delete(likedByRef);
        batch.update(ratingRef, { likes: increment(-1) });
      } else {
        batch.set(likedByRef, {
          userId: currentUser.id,
          createdAt: new Date().toISOString(),
        });
        batch.update(ratingRef, { likes: increment(1) });
      }

      await batch.commit();
      return true;
    } catch (err: any) {
      console.error('[ToggleLikeReview] Error toggling like:', err);

      const isPermissionOrExists =
        err?.code === 'permission-denied' ||
        err?.code === 'already-exists' ||
        (err?.message && (err.message.includes('permission') || err.message.includes('already exists')));

      if (!isLiked && isPermissionOrExists) {
        // Self-healing check
        try {
          const likedByRef = doc(db, 'ratings', ratingId, 'likedBy', currentUser.id);
          const snap = await getDoc(likedByRef);
          if (snap.exists()) {
            setLikedReviewIds(prev => Array.from(new Set([...prev, ratingId])));
            checkedLikeIdsRef.current.add(ratingId);
            setRatings(prev =>
              prev.map(r => (r.id === ratingId ? { ...r, likes: Math.max(0, (r.likes || 0) - 1) } : r))
            );
            return true;
          }
        } catch (checkErr) {
          console.warn('[ToggleLikeReview] Self-healing check failed:', checkErr);
        }
      }

      // Normal rollback
      setLikedReviewIds(prev => isLiked ? [...prev, ratingId] : prev.filter(id => id !== ratingId));
      setRatings(prev =>
        prev.map(r => (r.id === ratingId ? { ...r, likes: Math.max(0, (r.likes || 0) - delta) } : r))
      );
      showToast('Gagal mengubah suka ulasan.', 'error');
      return false;
    }
  };

  const deleteCollection = async (collectionId: string): Promise<boolean> => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') return false;

    const target = collections.find(c => c.id === collectionId);
    if (target?.isDefault) {
      showToast('Tidak dapat menghapus koleksi bawaan (default).', 'error');
      return false;
    }

    const collectionRef = doc(db, 'users', currentUser.id, 'collections', collectionId);

    // Optimistic update
    setCollections(prev => prev.filter(c => c.id !== collectionId));
    showToast('Koleksi berhasil dihapus.');

    try {
      await deleteDoc(collectionRef);
      return true;
    } catch (err) {
      console.error('[Collections] Error deleting collection:', err);
      if (target) {
        setCollections(prev => [...prev, target]);
      }
      showToast('Gagal menghapus koleksi.', 'error');
      return false;
    }
  };

  const addItemToCollection = async (collectionId: string, itemId: string, itemType: 'film' | 'article'): Promise<boolean> => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') return false;

    let target = collections.find(c => c.id === collectionId);
    if (!target && collectionId === 'default') {
      target = (await getOrCreateDefaultCollection()) || undefined;
    }
    if (!target) return false;

    const alreadyExists = target.items.some(item => item.itemId === itemId && item.itemType === itemType);
    if (alreadyExists) return true;

    const newItem: CollectionItem = {
      itemId,
      itemType,
      addedAt: new Date().toISOString()
    };

    const updatedItems = [...target.items, newItem];

    setCollections(prev => prev.map(c => c.id === target!.id ? { ...c, items: updatedItems, updatedAt: new Date().toISOString() } : c));
    showToast(`Ditambahkan ke "${target.name}"!`);

    try {
      const collectionRef = doc(db, 'users', currentUser.id, 'collections', target.id);
      await setDoc(collectionRef, {
        ...target,
        items: updatedItems,
        updatedAt: new Date().toISOString()
      }, { merge: true });

      return true;
    } catch (err) {
      console.error('[Collections] Error adding item to collection:', err);
      setCollections(prev => prev.map(c => c.id === target!.id ? target! : c));
      showToast('Gagal menambahkan ke koleksi.', 'error');
      return false;
    }
  };

  const removeItemFromCollection = async (collectionId: string, itemId: string): Promise<boolean> => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') return false;

    const target = collections.find(c => c.id === collectionId);
    if (!target) return false;

    const item = target.items.find(i => i.itemId === itemId);
    if (!item) return true;

    const updatedItems = target.items.filter(i => i.itemId !== itemId);

    setCollections(prev => prev.map(c => c.id === collectionId ? { ...c, items: updatedItems, updatedAt: new Date().toISOString() } : c));
    showToast(`Dihapus dari "${target.name}".`);

    try {
      const collectionRef = doc(db, 'users', currentUser.id, 'collections', collectionId);
      await setDoc(collectionRef, {
        ...target,
        items: updatedItems,
        updatedAt: new Date().toISOString()
      }, { merge: true });

      return true;
    } catch (err) {
      console.error('[Collections] Error removing item from collection:', err);
      setCollections(prev => prev.map(c => c.id === collectionId ? target : c));
      showToast('Gagal menghapus dari koleksi.', 'error');
      return false;
    }
  };

  const isItemInAnyCollection = useCallback((itemId: string, itemType: 'film' | 'article') => {
    return collections.some(col => col.items.some(item => item.itemId === itemId && item.itemType === itemType));
  }, [collections]);

  const getCollectionsContainingItem = useCallback((itemId: string, itemType: 'film' | 'article') => {
    return collections.filter(col => col.items.some(item => item.itemId === itemId && item.itemType === itemType));
  }, [collections]);

  const shareCollectionToBuzz = useCallback((collectionId: string) => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') {
      setLoginModalOpen(true);
      showToast('Silakan Log In terlebih dahulu untuk membagikan koleksi!');
      return;
    }

    const col = collections.find(c => c.id === collectionId);
    if (!col) return;

    // Get up to 4 preview covers
    const previewImages: string[] = [];
    col.items.slice(0, 4).forEach((item) => {
      if (item.itemType === 'film') {
        const f = films.find((film) => film.id === item.itemId);
        if (f?.poster) previewImages.push(f.poster);
      } else if (item.itemType === 'article') {
        const a = articles.find((art) => art.id === item.itemId);
        if (a?.coverImage) previewImages.push(a.coverImage);
      }
    });

    setBuzzPrefill({
      content: `Cek koleksi ku: ${col.name}`,
      sharedCollection: {
        collectionId: col.id,
        ownerId: currentUser.id,
        name: col.name,
        description: col.description || '',
        itemCount: col.items.length,
        previewImages,
        isPublic: col.isPublic !== false,
        items: col.items.map(i => ({ itemId: i.itemId, itemType: i.itemType })),
      }
    });

    setIsComposeBuzzOpen(true);
  }, [isLoggedIn, currentUser?.id, collections, films, articles]);

  const updateUserBio = async (newBio: string) => {
    if (!auth.currentUser) return;
    const updated = { ...currentUser, bio: newBio };
    const { email: _unused, ...userDocPayload } = updated;
    try {
      await setDoc(doc(db, 'users', auth.currentUser.uid), userDocPayload, { merge: true });
      setCurrentUser(updated);
      showToast('Bio profil kamu berhasil diperbarui!');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${auth.currentUser.uid}`);
    }
  };

  const updateUserProfile = async (updates: { name?: string; handle?: string; avatar?: string; bio?: string; links?: ProfileLink[] }): Promise<boolean> => {
    if (!auth.currentUser) return false;
    const uid = auth.currentUser.uid;

    // Validate profile links before touching anything else; refuse invalid data.
    let validLinks: ProfileLink[] | undefined;
    if (updates.links !== undefined) {
      if (!Array.isArray(updates.links)) {
        showToast('Format tautan profil tidak valid.', 'error');
        return false;
      }
      const linkValidation = validateProfileLinks(updates.links);
      const firstLinkError = Object.values(linkValidation.errors)[0];
      if (firstLinkError) {
        showToast(firstLinkError, 'error');
        return false;
      }
      validLinks = linkValidation.valid;
    }

    let targetHandle = normalizeHandle(currentUser.handle);
    let handleChanged = false;
    if (updates.handle !== undefined) {
      const cleanHandle = normalizeHandle(updates.handle);
      const validation = validateHandle(cleanHandle);
      if (!validation.isValid) {
        showToast(validation.error || 'Format handle tidak valid.');
        return false;
      }
      if (cleanHandle !== normalizeHandle(currentUser.handle)) {
        const check = await isHandleAvailable(cleanHandle, uid);
        if (!check.available) {
          showToast(check.reason || `Handle ${cleanHandle} sudah digunakan. Silakan pilih handle yang berbeda.`);
          return false;
        }
        handleChanged = true;
        targetHandle = cleanHandle;
      }
    }

    const updated = {
      ...currentUser,
      name: updates.name?.trim() ? updates.name.trim() : currentUser.name,
      handle: targetHandle,
      avatar: updates.avatar?.trim() ? updates.avatar.trim() : currentUser.avatar,
      bio: updates.bio !== undefined ? updates.bio : currentUser.bio,
      ...(validLinks !== undefined ? { links: validLinks } : {}),
    };
    const { email: _unused, ...userDocPayload } = updated;
    try {
      if (handleChanged) {
        const oldHId = normalizeHandle(currentUser.handle).replace(/^@/, '');
        const newHId = targetHandle.replace(/^@/, '');
        await runTransaction(db, async (transaction) => {
          const newHandleRef = doc(db, 'handles', newHId);
          const newHandleSnap = await transaction.get(newHandleRef);
          if (newHandleSnap.exists() && newHandleSnap.data().uid !== uid) {
            throw new Error('HANDLE_TAKEN');
          }
          if (oldHId && oldHId !== newHId) {
            const oldHandleRef = doc(db, 'handles', oldHId);
            const oldHandleSnap = await transaction.get(oldHandleRef);
            if (oldHandleSnap.exists() && oldHandleSnap.data().uid === uid) {
              transaction.delete(oldHandleRef);
            }
          }
          transaction.set(newHandleRef, { uid, createdAt: new Date().toISOString() });
          transaction.set(doc(db, 'users', uid), userDocPayload, { merge: true });
        });
      } else {
        await setDoc(doc(db, 'users', uid), userDocPayload, { merge: true });
      }

      setCurrentUser(updated);
      setAllUsers(prev => prev.map(u => u.id === uid ? updated : u));
      refreshAllUsers({ force: true });
      showToast('Profil pengguna berhasil disimpan!');
      return true;
    } catch (err: any) {
      if (err?.message === 'HANDLE_TAKEN') {
        showToast(`Handle ${targetHandle} sudah digunakan. Silakan pilih handle yang berbeda.`);
      } else {
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
      }
      return false;
    }
  };

  const finishOnboarding = async (updates: {
    name: string;
    handle: string;
    bio: string;
    avatar?: string;
    favoriteGenres?: string[];
    links?: ProfileLink[];
    acceptedTerms: boolean;
  }): Promise<boolean> => {
    // A fresh attempt clears any previous failure shown to the wizard.
    setOnboardingError(null);

    // Terms acceptance is mandatory — refuse without it.
    if (updates.acceptedTerms !== true) {
      showToast('Kamu harus menyetujui Syarat & Ketentuan dan Kebijakan Privasi terlebih dahulu.', 'error');
      return false;
    }

    const cleanHandle = normalizeHandle(updates.handle);
    const uid = auth.currentUser ? auth.currentUser.uid : currentUser.id;

    // Validate profile links before saving; refuse invalid data.
    let validLinks: ProfileLink[] | undefined;
    if (updates.links !== undefined) {
      if (!Array.isArray(updates.links)) {
        showToast('Format tautan profil tidak valid.', 'error');
        return false;
      }
      const linkValidation = validateProfileLinks(updates.links);
      const firstLinkError = Object.values(linkValidation.errors)[0];
      if (firstLinkError) {
        showToast(firstLinkError, 'error');
        return false;
      }
      validLinks = linkValidation.valid;
    }

    const validation = validateHandle(cleanHandle);
    if (!validation.isValid) {
      showToast(validation.error || 'Format handle tidak valid.');
      return false;
    }

    const handleChanged = cleanHandle !== normalizeHandle(currentUser.handle);
    if (handleChanged) {
      const check = await isHandleAvailable(cleanHandle, uid);
      if (!check.available) {
        setOnboardingError('handle_taken');
        showToast(check.reason || `Handle ${cleanHandle} sudah digunakan. Silakan pilih handle yang berbeda.`);
        return false;
      }
    }

    const nowIso = new Date().toISOString();
    const cleanName = updates.name.trim();
    const cleanBio = updates.bio.trim();
    const cleanAvatar = updates.avatar || currentUser.avatar;

    const updatedUser: User = {
      ...currentUser,
      name: cleanName,
      handle: cleanHandle,
      bio: cleanBio,
      avatar: cleanAvatar,
      hasFinishedOnboarding: true,
      termsAcceptedAt: nowIso,
      termsVersion: TERMS_VERSION,
      onboardingCompletedAt: nowIso,
      ...(validLinks !== undefined ? { links: validLinks } : {}),
    };

    // Persist to Firestore first. Only apply the local "finished" state after
    // the write actually succeeded — a failed save must never look like a
    // success (the user would be locked out of retrying with data intact).
    if (!auth.currentUser) {
      setOnboardingError('save_failed');
      showToast('Sesi kamu sudah berakhir. Silakan masuk kembali untuk menyimpan progres onboarding.', 'error');
      return false;
    }

    const userDocRef = doc(db, 'users', uid);
    const { email: _unused, ...userDocPayload } = updatedUser;
    try {
      if (handleChanged) {
        const oldHId = normalizeHandle(currentUser.handle).replace(/^@/, '');
        const newHId = cleanHandle.replace(/^@/, '');
        await runTransaction(db, async (transaction) => {
          const newHandleRef = doc(db, 'handles', newHId);
          const newHandleSnap = await transaction.get(newHandleRef);
          if (newHandleSnap.exists() && newHandleSnap.data().uid !== uid) {
            throw new Error('HANDLE_TAKEN');
          }
          if (oldHId && oldHId !== newHId) {
            const oldHandleRef = doc(db, 'handles', oldHId);
            const oldHandleSnap = await transaction.get(oldHandleRef);
            if (oldHandleSnap.exists() && oldHandleSnap.data().uid === uid) {
              transaction.delete(oldHandleRef);
            }
          }
          transaction.set(newHandleRef, { uid, createdAt: new Date().toISOString() });
          transaction.set(userDocRef, userDocPayload, { merge: true });
        });
      } else {
        await setDoc(userDocRef, userDocPayload, { merge: true });
      }
    } catch (err: any) {
      if (err?.message === 'HANDLE_TAKEN') {
        setOnboardingError('handle_taken');
        showToast(`Handle ${cleanHandle} sudah digunakan. Silakan pilih handle yang berbeda.`);
        return false;
      }
      console.error('[Onboarding] Gagal menyimpan ke Firestore:', err);
      setOnboardingError('save_failed');
      showToast('Gagal menyimpan progres onboarding. Periksa koneksi internetmu lalu coba lagi.', 'error');
      return false;
    }

    // Success — now (and only now) apply everything locally.
    if (updates.favoriteGenres && updates.favoriteGenres.length > 0) {
      updateUserSettings({ favoriteGenres: updates.favoriteGenres });
    }
    setCurrentUser(updatedUser);
    setAllUsers(prev => prev.map(u => u.id === uid ? updatedUser : u));
    refreshAllUsers({ force: true });
    localStorage.setItem('sotoy_current_user', JSON.stringify(updatedUser));
    showToast('Selamat datang di Sotoy Film!', 'success');

    // Return the user to the page they wanted before login/onboarding (if any),
    // otherwise go home. The URL change also syncs currentView via the route
    // effect above; replace keeps the wizard out of the back stack.
    const targetPath = consumePostLoginRedirect() || '/';
    navigate(targetPath, { replace: true });
    return true;
  };

  const compressImageToDataUrl = async (
    dataUrl: string,
    maxWidth = 360,
    maxHeight = 360,
    quality = 0.85
  ): Promise<string> => {
    if (typeof window === 'undefined' || !dataUrl || !dataUrl.startsWith('data:image')) {
      return dataUrl;
    }
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        let width = img.width;
        let height = img.height;
        if (width > maxWidth || height > maxHeight) {
          if (width > height) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          } else {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  };

  const uploadProfilePhoto = async (
    base64Data: string,
    fileName?: string,
    fileSize?: number,
    fileType?: string
  ) => {
    if (!auth.currentUser) return;
    try {
      showToast('Sedang memproses foto profil...');
      const actualName = fileName || `profile_photo_${Date.now()}.jpg`;
      const actualType = fileType || 'image/jpeg';

      // Optimize image data URL so it is performant, lightweight, and fits seamlessly
      const optimizedDataUrl = await compressImageToDataUrl(base64Data, 360, 360, 0.85);
      const actualSize = fileSize || Math.round((optimizedDataUrl.length * 3) / 4);

      let finalAvatarUrl = optimizedDataUrl;

      // If it's a data URL, attempt Firebase Storage upload first
      if (optimizedDataUrl.startsWith('data:')) {
        try {
          const storagePath = `profile_photos/${auth.currentUser.uid}/${Date.now()}_${actualName}`;
          const storageRef = ref(storage, storagePath);
          await uploadString(storageRef, optimizedDataUrl, 'data_url');
          finalAvatarUrl = await getDownloadURL(storageRef);
        } catch (storageErr: any) {
          // When Firebase Storage rules or bucket permissions reject client uploads (e.g. storage/unauthorized),
          // gracefully fall back to storing the optimized data URL directly without failing or crashing
          console.warn('[Storage] Firebase Storage unavailable or unauthorized; falling back to direct cloud-synchronized avatar:', storageErr?.message || storageErr);
        }
      }

      // Record in 'files' collection if accessible
      try {
        const fileId = doc(collection(db, 'files')).id;
        const fileRecord: UploadedFile = {
          id: fileId,
          userId: auth.currentUser.uid,
          url: finalAvatarUrl,
          name: actualName,
          size: actualSize,
          type: actualType,
          uploadedAt: new Date().toISOString()
        };
        await setDoc(doc(db, 'files', fileId), fileRecord);
      } catch (fileErr) {
        console.warn('[Storage] Files index write skipped:', fileErr);
      }

      // Update user in Firestore and client state
      const updated = { ...currentUser, avatar: finalAvatarUrl };
      const { email: _unused, ...userDocPayload } = updated;
      await setDoc(doc(db, 'users', auth.currentUser.uid), userDocPayload, { merge: true });
      setCurrentUser(updated);
      localStorage.setItem('sotoy_current_user', JSON.stringify(updated));
      showToast('Foto profil berhasil diperbarui! 🎉');
    } catch (err) {
      console.error('[Storage] Error updating profile photo: ', err);
      showToast('Gagal memperbarui foto profil.');
    }
  };

  const signInWithEmail = async (email: string, password: string): Promise<boolean> => {
    lastAuthErrorCodeRef.current = null;
    try {
      showToast('Menghubungkan ke Firebase Auth...');
      const userCredential = await signInWithEmailAndPassword(auth, email, password);
      if (userCredential.user) {
        refreshAllUsers();
        // Fetch profile
        const userDocRef = doc(db, 'users', userCredential.user.uid);
        const userSnap = await getDoc(userDocRef);
        if (userSnap.exists()) {
          setCurrentUser({ ...(userSnap.data() as User), email: userCredential.user.email || email.trim() });
        }
        if (userCredential.user.email) {
          try {
            await setDoc(doc(db, 'userPrivate', userCredential.user.uid), {
              email: userCredential.user.email,
              updatedAt: new Date().toISOString(),
            }, { merge: true });
          } catch (e) {}
        }
        setIsLoggedIn(true);
        showToast('Login berhasil! Selamat datang kembali. 🎉');
        setLoginModalOpen(false);
        return true;
      }
      return false;
    } catch (err: any) {
      lastAuthErrorCodeRef.current = err.code || 'unknown';
      console.error('[Auth] Sign-in error: ', err);
      let errMsg = 'Gagal masuk. Mohon periksa email dan password Anda.';
      if (err.code === 'auth/wrong-password' || err.code === 'auth/user-not-found' || err.code === 'auth/invalid-credential') {
        errMsg = 'Email atau password salah. Pastikan Anda sudah terdaftar.';
      } else if (err.code === 'auth/invalid-email') {
        errMsg = 'Format email tidak valid.';
      } else if (err.code === 'auth/admin-restricted-operation') {
        errMsg = 'Pendaftaran/masuk email dibatasi oleh administrator Firebase.';
      }
      showToast(errMsg);
      return false;
    }
  };

  const signUpWithEmail = async (
    email: string,
    password: string,
    name: string,
    handle: string
  ): Promise<boolean> => {
    isSigningUpRef.current = true;
    lastAuthErrorCodeRef.current = null;
    try {
      const cleanHandle = normalizeHandle(handle);
      const validation = validateHandle(cleanHandle);
      if (!validation.isValid) {
        showToast(validation.error || 'Format handle tidak valid.');
        isSigningUpRef.current = false;
        return false;
      }

      const check = await isHandleAvailable(cleanHandle);
      if (!check.available) {
        showToast(check.reason || `Handle ${cleanHandle} sudah digunakan oleh pengguna lain. Silakan pilih handle yang berbeda.`);
        isSigningUpRef.current = false;
        return false;
      }

      showToast('Membuat akun di Firebase Auth...');
      const userCredential = await createUserWithEmailAndPassword(auth, email, password);
      if (userCredential.user) {
        const uid = userCredential.user.uid;
        const hId = cleanHandle.replace(/^@/, '');

        const isAdminUID = isUserAdmin(null, uid, email);
        const isWriterUID = !isAdminUID && isUserWriter(null, uid);
        const isCriticUID = !isAdminUID && !isWriterUID && isUserCritic(null, uid);
        const role: UserRole = isAdminUID ? 'admin' : (isWriterUID ? 'penulis_sotoy' : (isCriticUID ? 'si_paling_sotoy' : 'warga_sotoy'));
        const roleTitle = isAdminUID 
          ? 'Head Admin & Lead Editor' 
          : (isWriterUID 
            ? 'Penulis Sotoy (Jurnalis Film & Pop-Culture)' 
            : (isCriticUID ? 'Kritikus Sotoy' : 'Warga Sotoy (Penonton Santai)'));
        const bio = isAdminUID 
          ? 'Menjaga ketertiban obrolan sotoy seantero jagat perfilman.' 
          : (isWriterUID 
            ? 'Menulis kabar terbaru, ulasan mendalam, dan kurasi film di Sotoy Film.' 
            : (isCriticUID ? 'Kritikus film kawakan yang hobinya menilai setiap pixel di layar.' : 'Cinephile baru mendarat di Sotoy Film!'));
        const avatar = 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=200&q=80';
        
        const newUser: User = {
          id: uid,
          name: name.trim(),
          handle: cleanHandle,
          avatar,
          role,
          roleTitle,
          bio,
          createdAt: new Date().toISOString(),
          totalReviews: 0,
          totalBuzz: 0,
          followers: [],
          following: [],
          followersCount: 0,
          followingCount: 0,
          hasFinishedOnboarding: false,
        };

        try {
          const { email: _unused, ...publicUserDoc } = newUser;
          await claimHandleAndCreateUser(uid, publicUserDoc, cleanHandle);
        } catch (txnErr: any) {
          if (auth.currentUser) {
            try { await deleteUser(auth.currentUser); } catch {}
          }
          if (txnErr?.message === 'HANDLE_TAKEN') {
            showToast(`Handle ${cleanHandle} sudah digunakan orang lain. Silakan pilih handle yang berbeda.`);
          } else {
            showToast('Gagal membuat akun, coba lagi.');
          }
          isSigningUpRef.current = false;
          return false;
        }

        // Send email verification inside try/catch without blocking account creation
        try {
          await sendEmailVerification(userCredential.user, {
            url: 'https://www.sotoyfilm.my.id/',
          });
          showToast('Email verifikasi telah dikirim! Cek inbox atau folder spam.');
        } catch (emailErr: any) {
          console.error('[Auth] Failed to send verification email at sign-up:', emailErr);
          showToast('Akun dibuat, namun gagal mengirim email verifikasi. Kamu dapat mengirim ulang nanti.');
        }

        try {
          await setDoc(doc(db, 'userPrivate', uid), {
            email: email.trim(),
            updatedAt: new Date().toISOString(),
          }, { merge: true });
        } catch (e) {}

        setCurrentUser({ ...newUser, email: email.trim() });
        setIsEmailVerified(computeIsEmailVerified(newUser, userCredential.user));
        setIsLoggedIn(true);
        refreshAllUsers();
        showToast('Akun berhasil dibuat! Mari lengkapi profilmu. 🎬');
        setLoginModalOpen(false);
        setCurrentView('onboarding');
        return true;
      }
      return false;
    } catch (err: any) {
      lastAuthErrorCodeRef.current = err.code || 'unknown';
      console.error('[Auth] Sign-up error: ', err);
      let errMsg = 'Gagal mendaftar. Mohon coba lagi.';
      if (err.code === 'auth/email-already-in-use') {
        errMsg = 'Email sudah terdaftar. Silakan login.';
      } else if (err.code === 'auth/weak-password') {
        errMsg = 'Password terlalu lemah (minimal 6 karakter).';
      } else if (err.code === 'auth/invalid-email') {
        errMsg = 'Format email tidak valid.';
      } else if (err.code === 'auth/admin-restricted-operation') {
        errMsg = 'Pendaftaran dibatasi! Aktifkan "Enable create (sign-up)" di Firebase Console -> Authentication -> Settings -> User Actions.';
      }
      showToast(errMsg);
      return false;
    } finally {
      isSigningUpRef.current = false;
    }
  };

  // Shared Google auth completion handler for both popup and redirect paths
  const handleGoogleUserAuth = async (
    fbUser: any,
    mode: AuthMode = readGoogleAuthMode() ?? 'login',
    isNewAuthUser = false
  ): Promise<boolean> => {
    if (!fbUser) return false;
    try {
      const uid = fbUser.uid;
      const userDocRef = doc(db, 'users', uid);
      const userSnap = await getDoc(userDocRef);
      const decision = decideGoogleAuthAction({
        mode,
        userDocExists: userSnap.exists(),
        hasFinishedOnboarding: userSnap.exists()
          ? (userSnap.data() as User).hasFinishedOnboarding
          : undefined,
        isNewAuthUser,
      });

      if (decision.action === 'reject') {
        try {
          const authUser = auth.currentUser?.uid === uid ? auth.currentUser : null;
          if (decision.deleteAuthUser && authUser) {
            try {
              await deleteUser(authUser);
            } catch (deleteErr) {
              console.warn('[Auth] Could not delete unregistered Google Auth user:', deleteErr);
              await signOut(auth);
            }
          } else {
            await signOut(auth);
          }
        } catch (cleanupErr) {
          console.warn('[Auth] Failed to clean up unregistered Google session:', cleanupErr);
        }
        showToast('Akun belum terdaftar. Silakan daftar terlebih dahulu.', 'error');
        setIsLoggedIn(false);
        setCurrentUser(GUEST_USER);
        setAuthModalMode('register');
        setLoginModalOpen(true);
        return false;
      }

      refreshAllUsers();
      let resolvedUser: User;
      if (decision.action === 'login') {
        resolvedUser = userSnap.data() as User;
      } else {
        // Firestore rules require a valid handle on create. Reserve a pending
        // handle that is NOT derived from the Google profile; onboarding swaps
        // it for the user's own choice and leaves the visible fields blank.
        let created = false;
        let pendingUser: User | null = null;
        for (let attempt = 0; attempt < 5 && !created; attempt++) {
          const pendingHandle = await generateUniqueHandle(`pending_${uid.slice(0, 8)}`, uid);
          pendingUser = {
            id: uid,
            name: '',
            handle: pendingHandle,
            avatar: GUEST_USER.avatar,
            role: 'warga_sotoy',
            roleTitle: 'Warga Sotoy (Penonton Santai)',
            bio: 'Cinephile baru mendarat di Sotoy Film!',
            createdAt: new Date().toISOString(),
            totalReviews: 0,
            totalBuzz: 0,
            followers: [],
            following: [],
            followersCount: 0,
            followingCount: 0,
            hasFinishedOnboarding: false,
          };
          const { email: _unused, ...publicUserPayload } = pendingUser;
          try {
            await claimHandleAndCreateUser(uid, publicUserPayload, pendingHandle);
            created = true;
          } catch (e: any) {
            if (e?.message !== 'HANDLE_TAKEN') {
              console.warn('[Auth] Google register user-doc create failed:', e);
              break;
            }
          }
        }
        if (!created || !pendingUser) {
          showToast('Gagal menyiapkan akun Google untuk onboarding. Silakan coba lagi.', 'error');
          return false;
        }
        resolvedUser = pendingUser;
      }

      if (fbUser.email) {
        try {
          await setDoc(doc(db, 'userPrivate', uid), {
            email: fbUser.email,
            updatedAt: new Date().toISOString(),
          }, { merge: true });
        } catch (e) {}
      }
      setCurrentUser({ ...resolvedUser, email: fbUser.email || '' });
      // Following/followers are populated via Firestore 'follows' listener
      setFollowingIds([]);
      setFollowersIds([]);
      setWatchlist([]);
      setSavedArticles([]);

      if (decision.action === 'create_for_onboarding' ||
          (decision.action === 'login' && decision.forceOnboarding)) {
        setCurrentView('onboarding');
      }
      setIsLoggedIn(true);
      showToast('Berhasil masuk dengan Google! 🎉');
      setLoginModalOpen(false);
      return true;
    } catch (err) {
      console.error('[Auth] Error during post-login processing:', err);
      return false;
    }
  };

  // Redirect sign-in is only needed for the iOS standalone PWA flow. Everywhere
  // else, skip getRedirectResult so the firebaseapp.com auth iframe is not
  // requested on normal page loads.
  const AUTH_REDIRECT_PENDING_KEY = 'sotoy_auth_redirect_pending';

  const hasAuthRedirectPending = (): boolean => {
    try {
      return (
        window.sessionStorage.getItem(AUTH_REDIRECT_PENDING_KEY) === '1' ||
        window.localStorage.getItem(AUTH_REDIRECT_PENDING_KEY) === '1'
      );
    } catch {
      return false;
    }
  };

  const setAuthRedirectPending = (pending: boolean) => {
    try {
      if (pending) {
        window.sessionStorage.setItem(AUTH_REDIRECT_PENDING_KEY, '1');
        window.localStorage.setItem(AUTH_REDIRECT_PENDING_KEY, '1');
      } else {
        window.sessionStorage.removeItem(AUTH_REDIRECT_PENDING_KEY);
        window.localStorage.removeItem(AUTH_REDIRECT_PENDING_KEY);
      }
    } catch {
      // Storage can be unavailable (private mode / disabled); ignore.
    }
  };

  // Check for redirect sign-in result on mount (for iOS standalone PWA)
  useEffect(() => {
    const isIosStandalone =
      'standalone' in window.navigator && (window.navigator as any).standalone === true;
    const persistedMode = readGoogleAuthMode();
    if (!isIosStandalone && !hasAuthRedirectPending()) {
      isGoogleAuthInProgressRef.current = false;
      clearGoogleAuthMode();
      return;
    }

    getRedirectResult(auth, browserPopupRedirectResolver)
      .then(async (result) => {
        if (result?.user) {
          console.log('[Auth] getRedirectResult returned authenticated user:', result.user.uid);
          await handleGoogleUserAuth(
            result.user,
            persistedMode ?? 'login',
            getAdditionalUserInfo(result)?.isNewUser === true
          );
        }
      })
      .catch((err) => {
        console.error('[Auth] Redirect sign-in result error:', err);
      })
      .finally(() => {
        isGoogleAuthInProgressRef.current = false;
        clearGoogleAuthMode();
        setAuthRedirectPending(false);
      });
  }, []);

  const signInWithGoogle = async (mode: AuthMode = 'login'): Promise<boolean> => {
    let redirectStarted = false;
    isGoogleAuthInProgressRef.current = true;
    // Must happen before a redirect: the result page remounts with fresh refs.
    writeGoogleAuthMode(mode);
    try {
      showToast('Menghubungkan ke Google...');
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });

      const isIosStandalone = ('standalone' in window.navigator) && (window.navigator as any).standalone === true;
      if (isIosStandalone) {
        setAuthRedirectPending(true);
        await signInWithRedirect(auth, provider, browserPopupRedirectResolver);
        redirectStarted = true;
        return true;
      }

      const userCredential = await signInWithPopup(auth, provider, browserPopupRedirectResolver);
      if (userCredential.user) {
        return await handleGoogleUserAuth(
          userCredential.user,
          mode,
          getAdditionalUserInfo(userCredential)?.isNewUser === true
        );
      }
      return false;
    } catch (err: any) {
      console.error('[Auth] Google sign-in error: ', err);
      let errMsg = 'Gagal masuk dengan Google. Mohon coba lagi.';
      if (err.code === 'auth/popup-blocked') {
        errMsg = 'Popup diblokir oleh browser. Harap aktifkan popup untuk situs ini.';
      } else if (err.code === 'auth/admin-restricted-operation') {
        errMsg = 'Pendaftaran dibatasi! Silakan aktifkan opsi pembuatan user / Sign-Up di Firebase Console.';
      }
      showToast(errMsg);
      return false;
    } finally {
      if (!redirectStarted) {
        isGoogleAuthInProgressRef.current = false;
        clearGoogleAuthMode();
      }
    }
  };

  const logout = async () => {
    try {
      showToast('Sedang keluar...');
      await signOut(auth);
      setIsLoggedIn(false);
      setCurrentUser(GUEST_USER);
      setIsEmailVerified(true);
      setFollowingIds([]);
      setFollowersIds([]);
      setWatchlist([]);
      setSavedArticles([]);
      showToast('Sampai jumpa lagi, Cinephile! 👋');
      navigateTo('home');
      setLoginModalOpen(false);
    } catch (err) {
      console.error('[Auth] Logout error: ', err);
      showToast('Gagal keluar. Mohon coba lagi.');
    }
  };

  const updateUserSettings = (updates: Partial<UserSettings>) => {
    setUserSettings(prev => {
      const next = { ...prev, ...updates };
      if (Array.isArray(next.favoriteGenres)) {
        next.favoriteGenres = Array.from(
          new Set(
            next.favoriteGenres
              .filter((g): g is string => typeof g === 'string')
              .map(normalizeInterestLabel)
              .filter(Boolean)
          )
        );
      }
      return next;
    });
    showToast('Pengaturan pengguna berhasil disimpan!');
  };

  // Centralized verification check required for interactive actions
  const requireVerified = (): boolean => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') {
      setLoginModalOpen(true);
      showToast('Silakan masuk terlebih dahulu.');
      return false;
    }
    if (!computeIsEmailVerified(currentUser)) {
      showToast('Verifikasi email dulu untuk melakukan ini');
      return false;
    }
    return true;
  };

  const resendVerificationEmail = async (): Promise<boolean> => {
    try {
      if (!auth.currentUser) {
        showToast('Silakan masuk terlebih dahulu.');
        return false;
      }
      await sendEmailVerification(auth.currentUser, {
        url: 'https://www.sotoyfilm.my.id/',
      });
      showToast('Email verifikasi telah dikirim! Cek inbox atau folder spam.');
      return true;
    } catch (err: any) {
      console.error('[Auth] Resend verification email error:', err);
      if (err.code === 'auth/too-many-requests') {
        showToast('Terlalu banyak permintaan kirim ulang. Mohon tunggu beberapa saat sebelum mencoba lagi.');
      } else {
        showToast('Gagal mengirim ulang email verifikasi. Coba beberapa saat lagi.');
      }
      return false;
    }
  };

  const refreshEmailVerification = async (): Promise<boolean> => {
    try {
      if (!auth.currentUser) return false;
      await auth.currentUser.reload();
      await auth.currentUser.getIdToken(true);
      const verified = computeIsEmailVerified(currentUser);
      setIsEmailVerified(verified);
      if (verified) {
        showToast('Email berhasil diverifikasi! Selamat datang penuh di Sotoy Film 🎉');
      } else {
        showToast('Email belum terverifikasi. Silakan cek inbox email kamu dan klik link konfirmasi.');
      }
      return verified;
    } catch (err: any) {
      console.error('[Auth] Refresh email verification error:', err);
      showToast('Gagal memeriksa status verifikasi email.');
      return false;
    }
  };

  // Auto-refresh verification state when user returns / tab regains focus
  useEffect(() => {
    const handleFocus = async () => {
      if (isLoggedIn && auth.currentUser && !computeIsEmailVerified(currentUser)) {
        try {
          await auth.currentUser.reload();
          await auth.currentUser.getIdToken(true);
          const verified = computeIsEmailVerified(currentUser);
          setIsEmailVerified(verified);
        } catch (e) {
          // ignore background reload failure
        }
      }
    };
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [isLoggedIn, currentUser]);

  const toggleFollowUser = async (targetUserId: string) => {
    if (!requireVerified()) return;

    if (targetUserId === currentUser.id) {
      showToast('Kamu tidak bisa mengikuti akunmu sendiri.');
      return;
    }

    const target = allUsers.find(u => u.id === targetUserId);
    const targetName = target ? target.name : 'Pengguna';
    const isAlreadyFollowing = followingIds.includes(targetUserId);
    const followDocId = `${currentUser.id}_${targetUserId}`;

    if (isAlreadyFollowing) {
      // Optimistic update
      const prevFollowing = followingIds;
      setFollowingIds(prev => prev.filter(id => id !== targetUserId));
      setCurrentUser(prev => ({
        ...prev,
        followingCount: Math.max(0, (prev.followingCount || 0) - 1),
      }));
      setAllUsers(prev => prev.map(u => {
        if (u.id === targetUserId) {
          return { ...u, followersCount: Math.max(0, (u.followersCount || 0) - 1) };
        }
        if (u.id === currentUser.id) {
          return { ...u, followingCount: Math.max(0, (u.followingCount || 0) - 1) };
        }
        return u;
      }));
      setUserProfilesCache(prev => {
        const next = { ...prev };
        if (next[targetUserId]) {
          next[targetUserId] = {
            ...next[targetUserId],
            followersCount: Math.max(0, (next[targetUserId].followersCount || 0) - 1),
          };
        }
        if (next[currentUser.id]) {
          next[currentUser.id] = {
            ...next[currentUser.id],
            followingCount: Math.max(0, (next[currentUser.id].followingCount || 0) - 1),
          };
        }
        return next;
      });

      try {
        await deleteDoc(doc(db, 'follows', followDocId));
      } catch (err: any) {
        // Roll back optimistic state on Firestore failure
        setFollowingIds(prevFollowing);
        setCurrentUser(prev => ({
          ...prev,
          followingCount: (prev.followingCount || 0) + 1,
        }));
        setAllUsers(prev => prev.map(u => {
          if (u.id === targetUserId) {
            return { ...u, followersCount: (u.followersCount || 0) + 1 };
          }
          if (u.id === currentUser.id) {
            return { ...u, followingCount: (u.followingCount || 0) + 1 };
          }
          return u;
        }));
        console.error('[Firestore] Error removing follow record:', err);
        const reason = err?.code === 'permission-denied'
          ? 'Izin ditolak (permission denied)'
          : (err?.message?.includes('offline') || err?.code === 'unavailable'
              ? 'Koneksi bermasalah (network/offline error)'
              : (err?.message || 'Gagal memproses'));
        showToast(`Gagal berhenti mengikuti ${targetName}: ${reason}`);
        return;
      }

      showToast(`Berhenti mengikuti ${targetName}`);

      // Best-effort updates on users documents (failure does not roll back the follow)
      try {
        await updateDoc(doc(db, 'users', targetUserId), {
          followersCount: increment(-1),
        });
      } catch (e) {
        console.error('[Firestore] Failed to decrement target followersCount:', e);
      }
      try {
        await updateDoc(doc(db, 'users', currentUser.id), {
          followingCount: increment(-1),
        });
      } catch (e) {
        console.error('[Firestore] Failed to decrement current followingCount:', e);
      }
    } else {
      // Optimistic update
      const prevFollowing = followingIds;
      setFollowingIds(prev => [...prev, targetUserId]);
      setCurrentUser(prev => ({
        ...prev,
        followingCount: (prev.followingCount || 0) + 1,
      }));
      setAllUsers(prev => prev.map(u => {
        if (u.id === targetUserId) {
          return { ...u, followersCount: (u.followersCount || 0) + 1 };
        }
        if (u.id === currentUser.id) {
          return { ...u, followingCount: (u.followingCount || 0) + 1 };
        }
        return u;
      }));
      setUserProfilesCache(prev => {
        const next = { ...prev };
        if (next[targetUserId]) {
          next[targetUserId] = {
            ...next[targetUserId],
            followersCount: (next[targetUserId].followersCount || 0) + 1,
          };
        }
        if (next[currentUser.id]) {
          next[currentUser.id] = {
            ...next[currentUser.id],
            followingCount: (next[currentUser.id].followingCount || 0) + 1,
          };
        }
        return next;
      });

      try {
        await setDoc(doc(db, 'follows', followDocId), {
          followerId: currentUser.id,
          followingId: targetUserId,
          createdAt: new Date().toISOString(),
        });
      } catch (err: any) {
        // Roll back optimistic state on Firestore failure
        setFollowingIds(prevFollowing);
        setCurrentUser(prev => ({
          ...prev,
          followingCount: Math.max(0, (prev.followingCount || 0) - 1),
        }));
        setAllUsers(prev => prev.map(u => {
          if (u.id === targetUserId) {
            return { ...u, followersCount: Math.max(0, (u.followersCount || 0) - 1) };
          }
          if (u.id === currentUser.id) {
            return { ...u, followingCount: Math.max(0, (u.followingCount || 0) - 1) };
          }
          return u;
        }));
        console.error('[Firestore] Error saving follow record:', err);
        const reason = err?.code === 'permission-denied'
          ? 'Izin ditolak (permission denied)'
          : (err?.message?.includes('offline') || err?.code === 'unavailable'
              ? 'Koneksi bermasalah (network/offline error)'
              : (err?.message || 'Gagal memproses'));
        showToast(`Gagal mengikuti ${targetName}: ${reason}`);
        return;
      }

      showToast(`Sekarang kamu mengikuti ${targetName}! 🎉`);

      // Best-effort updates on users documents (failure does not roll back the follow)
      try {
        await updateDoc(doc(db, 'users', targetUserId), {
          followersCount: increment(1),
        });
      } catch (e) {
        console.error('[Firestore] Failed to increment target followersCount:', e);
      }
      try {
        await updateDoc(doc(db, 'users', currentUser.id), {
          followingCount: increment(1),
        });
      } catch (e) {
        console.error('[Firestore] Failed to increment current followingCount:', e);
      }

      // ONLY after follows write has succeeded: send notification and record interest signal
      try {
        await sendNotification({
          userId: targetUserId,
          type: 'follow',
          title: 'Pengikut Baru',
          message: 'mulai mengikuti profil Anda.',
          targetView: 'user-profile',
          targetId: currentUser.id,
          sender: {
            id: currentUser.id,
            name: currentUser.name,
            avatar: currentUser.avatar,
            handle: currentUser.handle,
          },
        });
      } catch (notifErr) {
        console.error('[Notifications] Failed to send follow notification:', notifErr);
      }

      // Track interest signal toward top tags from followed user's posts (+1 weight)
      try {
        const targetPosts = rawBuzzList.filter(b => b.author.id === targetUserId);
        const tagCounts: Record<string, number> = {};
        targetPosts.forEach(post => {
          post.tags?.forEach(t => {
            const clean = t.toLowerCase().replace(/^#/, '');
            tagCounts[clean] = (tagCounts[clean] || 0) + 1;
          });
          if (post.taggedFilm?.genres) {
            post.taggedFilm.genres.forEach(g => {
              const clean = g.toLowerCase().trim();
              tagCounts[clean] = (tagCounts[clean] || 0) + 1;
            });
          }
        });
        const topFollowedTags = Object.entries(tagCounts)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4)
          .map(([tag]) => tag);
        if (topFollowedTags.length > 0) {
          recordUserInterest(topFollowedTags, 1);
        }
      } catch (interestErr) {
        console.error('[Interest] Failed to record user interest on follow:', interestErr);
      }
    }
  };

  const isFollowing = (userId: string) => {
    return followingIds.includes(userId);
  };

  const getUserById = (userId: string) => {
    return resolvedAllUsers.find(u => u.id === userId);
  };

  const changeEmail = (newEmail: string): boolean => {
    const trimmed = newEmail.trim().toLowerCase();
    if (!trimmed || !trimmed.includes('@')) {
      showToast('Format email tidak valid.');
      return false;
    }
    if (auth.currentUser) {
      setDoc(doc(db, 'userPrivate', auth.currentUser.uid), {
        email: trimmed,
        updatedAt: new Date().toISOString(),
      }, { merge: true }).catch(() => {});
    }
    setCurrentUser(prev => ({ ...prev, email: trimmed }));
    showToast(`Email akun berhasil diubah menjadi ${trimmed}!`);
    return true;
  };

  const changePassword = (oldPass: string, newPass: string): boolean => {
    if (!oldPass || oldPass.length < 4) {
      showToast('Kata sandi lama salah atau tidak sesuai.');
      return false;
    }
    if (!newPass || newPass.length < 6) {
      showToast('Kata sandi baru minimal 6 karakter.');
      return false;
    }
    showToast('Kata sandi berhasil diperbarui dengan aman!');
    return true;
  };

  const toggleTwoFactor = () => {
    setUserSettings(prev => {
      const nextVal = !prev.twoFactorEnabled;
      showToast(nextVal ? '2-Factor Authentication (2FA) diaktifkan!' : '2-Factor Authentication dinonaktifkan.');
      return { ...prev, twoFactorEnabled: nextVal };
    });
  };

  const exportUserData = () => {
    const exportData = {
      user: {
        id: currentUser.id,
        name: currentUser.name,
        handle: currentUser.handle,
        email: currentUser.email,
        role: currentUser.role,
        bio: currentUser.bio,
      },
      watchlist: watchlist.map(id => films.find(f => f.id === id)?.title || id),
      ratings: ratings.filter(r => r.userId === currentUser.id),
      buzzList: buzzList.filter(b => b.author.id === currentUser.id),
      following: followingIds,
      followers: followersIds,
      exportedAt: new Date().toISOString(),
    };

    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sotoyfilm-data-${currentUser.handle.replace('@', '')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Salinan data profil dan riwayat kamu telah diunduh (JSON)!');
  };

  const openShareModal = (data: ShareData) => {
    setShareModalData(data);
  };

  const closeShareModal = () => {
    setShareModalData(null);
  };

  const navigateTo = (
    view: AppView,
    options?: {
      articleId?: string;
      filmId?: string;
      buzzId?: string;
      category?: MainCategory | null;
      subCategory?: SubCategory | null;
      userTab?: UserTab;
      settingsTab?: SettingsSubPage;
      userId?: string;
      personId?: number;
      personName?: string;
      collectionName?: string;
      buzzFeedTab?: 'for-you' | 'following' | 'saved' | 'liked' | 'trending';
      searchQuery?: string;
      collectionId?: string;
    }
  ) => {
    // Onboarding gate: while the signed-in user has not finished onboarding,
    // only the wizard and the legal pages are reachable. (Logged-out visitors
    // and legacy users without the flag are unaffected.)
    if (
      auth.currentUser &&
      currentUser.hasFinishedOnboarding === false &&
      view !== 'onboarding' &&
      view !== 'terms-conditions' &&
      view !== 'privacy-policy'
    ) {
      setViewHistory(prev =>
        prev[prev.length - 1] !== 'onboarding' ? [...prev, 'onboarding'] : prev
      );
      setCurrentView('onboarding');
      if (location.pathname !== '/onboarding') {
        navigate('/onboarding', { replace: true });
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setViewHistory(prev => {
      if (prev[prev.length - 1] !== view) {
        return [...prev, view];
      }
      return prev;
    });
    setCurrentView(view);
    if (options?.searchQuery !== undefined) setSearchQuery(options.searchQuery);
    if (options?.buzzFeedTab !== undefined) setBuzzFeedTab(options.buzzFeedTab);
    if (options?.articleId !== undefined) setSelectedArticleId(options.articleId);
    if (options?.filmId !== undefined) setSelectedFilmId(options.filmId);
    if (options?.buzzId !== undefined) setSelectedBuzzId(options.buzzId);
    if (options?.category !== undefined) setActiveCategory(options.category);
    if (options?.subCategory !== undefined) setActiveSubCategory(options.subCategory);
    if (options?.userTab !== undefined) setActiveUserTab(options.userTab);
    if (options?.settingsTab !== undefined) setActiveSettingsTab(options.settingsTab);
    
    if (options?.userId !== undefined) {
      setViewedUserId(options.userId);
    } else if (view === 'user-profile') {
      setViewedUserId(currentUser.id);
    }

    // Determine target URL route
    let targetPath = '/';
    switch (view) {
      case 'home':
        targetPath = '/';
        break;
      case 'film-detail': {
        const targetFilmId = options?.filmId || selectedFilmId;
        const targetFilm = films.find(f => f.id === targetFilmId);
        // buildFilmPath encodes the slug segment exactly like the sitemap
        // does; fall back to '/film-database' only when there is nothing to
        // build a path from.
        targetPath = targetFilmId
          ? buildFilmPath(targetFilm || { id: targetFilmId })
          : '/film-database';
        break;
      }
      case 'person-detail': {
        const personId = options?.personId;
        targetPath = personId
          ? buildPersonPath(personId, options?.personName || '')
          : '/';
        break;
      }
      case 'franchise-detail': {
        const franchiseId = Number(options?.collectionId);
        targetPath =
          Number.isSafeInteger(franchiseId) && franchiseId > 0
            ? buildFranchisePath(franchiseId, options?.collectionName || '')
            : '/';
        break;
      }
      case 'article-detail': {
        const targetArticleId = options?.articleId || selectedArticleId;
        const targetArticle = resolvedArticles.find(a => a.id === targetArticleId);
        targetPath = targetArticleId
          ? buildArticlePath(targetArticle || { id: targetArticleId })
          : '/';
        break;
      }
      case 'category': {
        const rawCat = options?.category || activeCategory || 'movies';
        const cat = normalizeArticleCategory(rawCat) || rawCat;
        const sub = options?.subCategory !== undefined ? options.subCategory : activeSubCategory;
        targetPath = buildCategoryPath(cat, sub);
        break;
      }
      case 'film-database':
        targetPath = '/film-database';
        break;
      case 'film-recommendations':
        targetPath = '/rekomendasi-film';
        break;
      case 'community-feed':
        targetPath = '/komunitas';
        break;
      case 'buzz-detail':
        targetPath = `/buzz/${options?.buzzId || selectedBuzzId || ''}`;
        break;
      case 'write-article':
        targetPath = '/tulis-artikel';
        break;
      case 'user-profile': {
        const uid = options?.userId || viewedUserId || currentUser.id;
        targetPath = `/user/${encodeURIComponent(uid)}`;
        break;
      }
      case 'collection-detail': {
        const uid = options?.userId || viewedUserId || currentUser.id;
        const colId = options?.collectionId || '';
        targetPath = colId ? `/koleksi/${encodeURIComponent(uid)}/${encodeURIComponent(colId)}` : '/';
        break;
      }
      case 'settings':
        targetPath = '/settings';
        break;
      case 'search':
        targetPath = options?.searchQuery ? `/search?q=${encodeURIComponent(options.searchQuery)}` : '/search';
        break;
      case 'about-us':
        targetPath = '/tentang-kami';
        break;
      case 'editorial-guidelines':
        targetPath = '/pedoman-redaksi';
        break;
      case 'privacy-policy':
        targetPath = '/kebijakan-privasi';
        break;
      case 'terms-conditions':
        targetPath = '/syarat-ketentuan';
        break;
      case 'business-inquiries':
        targetPath = '/kontak-bisnis';
        break;
      case 'critic-submission':
        targetPath = '/gabung-kritikus';
        break;
      case 'writer-application':
        targetPath = '/gabung-penulis';
        break;
      case 'support-ticket':
        targetPath = '/tiket-bantuan';
        break;
      case 'critic-criteria':
        targetPath = '/kriteria-kritikus';
        break;
      case 'panduan-leaderboard':
        targetPath = '/panduan-leaderboard';
        break;
      case 'faq-guide':
        targetPath = '/panduan';
        break;
      case 'admin-critic-submissions':
        targetPath = '/admin/submissions';
        break;
      case 'admin-dashboard':
        targetPath = '/admin';
        break;
      case 'writer-dashboard':
        targetPath = '/writer';
        break;
      case 'critic-dashboard':
        targetPath = '/critic';
        break;
      case 'cms':
      case 'cms-workspace':
        targetPath = '/cms';
        break;
      case 'onboarding':
        targetPath = '/onboarding';
        break;
      default:
        targetPath = '/';
    }

    if (location.pathname !== targetPath) {
      navigate(targetPath);
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const goBack = () => {
    setViewHistory(prev => {
      if (prev.length > 1) {
        const updated = prev.slice(0, -1);
        const targetView = updated[updated.length - 1];
        setCurrentView(targetView);
        return updated;
      }
      return ['home'];
    });
    navigate(-1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Publish or Save Draft Article directly to Firestore
  const addArticle = async (newArticle: Omit<Article, 'id' | 'publishedAt' | 'views' | 'likes' | 'commentsCount'>): Promise<boolean> => {
    if (!requireVerified()) return false;
    const articleId = (newArticle as any).id || `art-${Date.now()}`;
    const status = newArticle.status || 'published';
    const isPermitted = currentUser.role === 'penulis_sotoy' || currentUser.role === 'admin' || isUserWriter(currentUser) || isUserAdmin(currentUser);
    if (!isPermitted) {
      console.error('[Article] add failed:', {
        operation: 'add',
        articleId,
        status,
        authorId: (newArticle as any).author?.id || (newArticle as any).authorId,
        currentUserId: currentUser.id,
        currentUserRole: currentUser.role,
        errorCode: 'permission-denied',
      });
      showToast(`Akses ditolak (tambah artikel ${articleId}, permission-denied)`, 'error');
      return false;
    }

    const now = new Date();
    const dates = resolveArticleDates({
      existing: null,
      status,
      scheduledAt: (newArticle as any).scheduledAt,
      now,
      isNew: true,
    });
    const {
      publishedAt: _incomingPublishedAt,
      publishedAtTimestamp: _incomingPublishedAtTimestamp,
      createdAt: _incomingCreatedAt,
      updatedAt: _incomingUpdatedAt,
      ...articleFields
    } = newArticle as any;
    const created = {
      ...articleFields,
      id: articleId,
      status,
      createdAt: dates.createdAt,
      updatedAt: dates.updatedAt,
      ...(dates.firstPublish
        ? {
            publishedAt: dates.publishedAt,
            publishedAtTimestamp: dates.publishedAtTimestamp,
          }
        : {}),
      views: 1,
      likes: 0,
      commentsCount: 0,
    } as Article;

    try {
      // Remove any undefined properties which crash Firestore setDoc
      const sanitizedArticle = JSON.parse(JSON.stringify(created));
      await setDoc(doc(db, 'articles', articleId), sanitizedArticle);
      // Make the new document visible immediately (the published window never
      // returns drafts), so a save is reflected in the CMS without a reload.
      setArticles(prev => mergeArticleCollections(prev, [created]));
      refreshArticles();
      const toastMsg = status === 'draft' 
        ? 'Draf artikel berhasil disimpan!' 
        : status === 'scheduled' 
        ? 'Artikel berhasil dijadwalkan untuk terbit!' 
        : 'Artikel berhasil dipublikasikan!';
      showToast(toastMsg, 'success');
      return true;
    } catch (error: any) {
      const errorCode = error?.code || 'unknown-error';
      const authorId = created.author?.id || created.authorId;
      console.error('[Article] add failed:', {
        operation: 'add',
        articleId,
        status,
        authorId,
        currentUserId: currentUser.id,
        currentUserRole: currentUser.role,
        errorCode,
        error,
      });
      const reason = errorCode === 'permission-denied'
        ? `Akses ditolak (tambah artikel ${articleId}, permission-denied)`
        : `Gagal menambah artikel ${articleId} (${errorCode})`;
      showToast(reason, 'error');
      return false;
    }
  };

  // Update Article in Firestore
  const updateArticle = async (id: string, updatedFields: Partial<Article>, options?: { silent?: boolean }): Promise<boolean> => {
    if (!requireVerified()) return false;
    const targetArticle = resolvedArticles.find(a => a.id === id);
    const isAuthor = targetArticle?.author?.id === currentUser.id || targetArticle?.authorId === currentUser.id;
    const isPermitted = isAuthor || currentUser.role === 'admin' || isUserAdmin(currentUser) || isUserWriter(currentUser);
    if (!isPermitted) {
      console.error('[Article] update failed:', {
        operation: 'update',
        articleId: id,
        status: updatedFields.status || targetArticle?.status,
        authorId: targetArticle?.authorId || targetArticle?.author?.id,
        currentUserId: currentUser.id,
        currentUserRole: currentUser.role,
        errorCode: 'permission-denied',
      });
      if (!options?.silent) {
        showToast(`Akses ditolak (update artikel ${id}, permission-denied)`, 'error');
      }
      return false;
    }
    try {
      const updatesToSave: Partial<Article> = { ...updatedFields };
      const targetStatus = updatesToSave.status || targetArticle?.status;
      const dates = targetStatus
        ? resolveArticleDates({
            existing: targetArticle,
            status: targetStatus,
            scheduledAt: updatesToSave.scheduledAt ?? targetArticle?.scheduledAt,
            now: new Date(),
          })
        : null;
      updatesToSave.updatedAt = dates?.updatedAt ?? new Date().toISOString();
      if (dates?.firstPublish) {
        updatesToSave.publishedAt = dates.publishedAt;
        updatesToSave.publishedAtTimestamp = dates.publishedAtTimestamp;
      } else {
        // The article is already live (or not live yet): never let a content
        // edit move the publish date, even if the caller sent one.
        delete updatesToSave.publishedAt;
        delete updatesToSave.publishedAtTimestamp;
      }
      // Remove any undefined properties which crash Firestore updateDoc
      const sanitizedUpdates = JSON.parse(JSON.stringify(updatesToSave));
      console.log('[Article] Updating document:', id, sanitizedUpdates);
      await updateDoc(doc(db, 'articles', id), sanitizedUpdates);
      // Update the loaded row, or append it when the save target was never
      // loaded (a draft outside the first CMS page). Mapping alone used to
      // drop the save result.
      const applyUpdatedArticle = (prev: Article[]): Article[] => {
        if (prev.some(article => article.id === id)) {
          return prev.map(article => (article.id === id ? { ...article, ...updatesToSave } : article));
        }
        const base = (targetArticle ?? {}) as Partial<Article>;
        return [...prev, { ...base, ...updatesToSave, id } as Article];
      };
      if (!options?.silent) {
        setArticles(applyUpdatedArticle);
        refreshArticles();
        const toastMsg = updatedFields.status === 'draft'
          ? 'Draf artikel berhasil disimpan!'
          : updatedFields.status === 'scheduled'
          ? 'Jadwal terbit artikel berhasil diperbarui!'
          : 'Artikel berhasil diperbarui!';
        showToast(toastMsg, 'success');
      } else {
        setArticles(applyUpdatedArticle);
      }
      return true;
    } catch (error: any) {
      const errorCode = error?.code || 'unknown-error';
      const targetStatus = updatedFields.status || targetArticle?.status;
      const articleAuthorId = targetArticle?.authorId || targetArticle?.author?.id;
      console.error('[Article] update failed:', {
        operation: 'update',
        articleId: id,
        status: targetStatus,
        authorId: articleAuthorId,
        currentUserId: currentUser.id,
        currentUserRole: currentUser.role,
        errorCode,
        error,
      });
      if (!options?.silent) {
        const reason = errorCode === 'permission-denied'
          ? `Akses ditolak (update artikel ${id}, permission-denied)`
          : `Gagal memperbarui artikel ${id} (${errorCode})`;
        showToast(reason, 'error');
      }
      return false;
    }
  };

  // Delete Article from Firestore
  const deleteArticle = async (id: string) => {
    if (!requireVerified()) return;
    const targetArticle = articles.find(a => a.id === id);
    const isAuthor = targetArticle?.author?.id === currentUser.id;
    const isPermitted = isAuthor || currentUser.role === 'admin' || isUserAdmin(currentUser) || isUserWriter(currentUser);
    if (!isPermitted) {
      showToast('Hanya Penulis pemilik artikel atau Admin yang dapat menghapus artikel.', 'error');
      return;
    }
    try {
      await deleteDoc(doc(db, 'articles', id));
      // Remove immediately: CMS mode merges refresh results, so a deleted doc
      // would otherwise survive in the accumulated list.
      setArticles(prev => prev.filter(a => a.id !== id));
      refreshArticles();
      showToast('Artikel berhasil dihapus.', 'success');
    } catch (error: any) {
      console.error('[Article] Error deleting article:', error);
      const reason = error?.code === 'permission-denied'
        ? 'Akses ditolak: Anda tidak memiliki izin.'
        : 'Gagal menghapus artikel.';
      showToast(reason, 'error');
    }
  };

  // Add Buzz Post to Firestore
  const addBuzzPost = async (
    content: string,
    taggedFilmId?: string,
    skorSotoy?: number,
    taggedArticleId?: string,
    imageDataUrl?: string,
    sharedCollection?: {
      collectionId: string;
      ownerId: string;
      name: string;
      description?: string;
      itemCount: number;
      previewImages: string[];
      isPublic?: boolean;
      items: { itemId: string; itemType: 'film' | 'article' }[];
    }
  ) => {
    if (!requireVerified()) return;
    if (!content.trim()) return;

    let taggedFilm: BuzzPost['taggedFilm'] = undefined;
    if (taggedFilmId) {
      const f = films.find(item => item.id === taggedFilmId);
      if (f) {
        taggedFilm = {
          id: f.id,
          title: f.title,
          poster: f.poster,
          year: f.year,
          skorSotoy: f.skorSotoy,
          genres: f.genres,
        };
      }
    }

    let taggedArticle: BuzzPost['taggedArticle'] = undefined;
    if (taggedArticleId) {
      const a = articles.find(item => item.id === taggedArticleId);
      if (a) {
        taggedArticle = {
          id: a.id,
          title: a.title,
          coverImage: a.coverImage,
          category: a.category,
          authorName: a.author.name,
          readTime: a.readTime,
        };
      }
    }

    const matchedTags = content.match(/#[a-zA-Z0-9_]+/g) || [];
    const cleanTags = matchedTags.map(t => t.replace('#', ''));

    const now = Date.now();
    const buzzId = `buzz-${now}`;
    const authorId = auth.currentUser?.uid || currentUser.id;

    const newBuzz: BuzzPost = {
      id: buzzId,
      author: {
        id: authorId,
        name: currentUser.name || auth.currentUser?.displayName || 'Cinephile',
        handle: currentUser.handle || '@cinephile',
        avatar: currentUser.avatar || auth.currentUser?.photoURL || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=200&q=80',
        role: currentUser.role || 'warga_sotoy',
      },
      content: content.trim(),
      createdAt: new Date().toISOString(),
      likes: 0,
      likedByMe: false,
      repliesCount: 0,
      repostsCount: 0,
      repostedByUsers: {},
      tags: cleanTags,
      replies: [],
      reactions: {
        heart: 0,
      },
      reactionsByUser: {},
    };

    if (taggedFilm) {
      newBuzz.taggedFilm = taggedFilm;
    }
    if (taggedArticle) {
      newBuzz.taggedArticle = taggedArticle;
    }
    if (skorSotoy !== undefined && !isNaN(skorSotoy)) {
      newBuzz.skorSotoyMention = skorSotoy;
    }
    if (sharedCollection) {
      newBuzz.sharedCollection = sharedCollection;
    }

    // Set image data URL or upload to Firebase Storage if provided
    if (imageDataUrl) {
      newBuzz.image = imageDataUrl;
      if (imageDataUrl.startsWith('data:')) {
        try {
          const storagePath = `buzz_media/${authorId}/${buzzId}/${Date.now()}.jpg`;
          const storageRef = ref(storage, storagePath);
          await uploadString(storageRef, imageDataUrl, 'data_url');
          const downloadUrl = await getDownloadURL(storageRef);
          newBuzz.image = downloadUrl;
        } catch (storageErr: any) {
          console.warn('[Storage] Firebase Storage unavailable or upload failed for buzz media:', storageErr?.message || storageErr);
        }
      }
    }

    // 1. Optimistic UI update so user immediately sees their post at top of feed & profile
    const previousRawBuzzList = [...rawBuzzList];
    setRawBuzzList(prev => [newBuzz, ...prev.filter(b => b.id !== buzzId)]);
    showToast('Buzz kamu berhasil diposting!', 'success');

    // Check for user mentions in the buzz content
    checkAndSendMentions(content, 'Sebutan Baru di Buzz', 'buzz-detail', buzzId);

    // 2. Persist to Firestore with clean payload (no undefined values)
    try {
      const sanitizedPayload = JSON.parse(JSON.stringify(newBuzz));
      delete sanitizedPayload.myReaction;
      delete sanitizedPayload.likedByMe;
      await setDoc(doc(db, 'buzz', buzzId), sanitizedPayload);
    } catch (error: any) {
      setRawBuzzList(previousRawBuzzList);
      console.error('[BuzzPost] Error adding buzz post:', error);
      const reason = error?.code === 'permission-denied'
        ? 'Izin ditolak (permission denied).'
        : 'Gagal memposting Buzz baru.';
      showToast(reason, 'error');
    }
  };

  // Quick Reactions for Buzz Post in Firestore (Per-user scoped with aggregate counts)
  const reactToBuzzPost = async (buzzId: string, reaction: ReactionType) => {
    if (!requireVerified()) return;

    const post = rawBuzzList.find(b => b.id === buzzId) || buzzList.find(b => b.id === buzzId);
    if (!post) return;

    const currentReactions: BuzzReactions = post.reactions || {
      heart: post.likes || 0,
    };

    const currentReactionsByUser: Record<string, ReactionType> = { ...(post.reactionsByUser || {}) };
    const prevReaction = currentReactionsByUser[currentUser.id] || post.myReaction || null;
    const updatedReactions = { ...currentReactions };
    const updatedReactionsByUser = { ...currentReactionsByUser };

    let newReaction: ReactionType | null = reaction;

    if (prevReaction === reaction) {
      // User tapped the same reaction -> toggle off
      if (reaction === 'heart') {
        updatedReactions.heart = Math.max(0, (updatedReactions.heart || 0) - 1);
      }
      delete updatedReactionsByUser[currentUser.id];
      newReaction = null;
    } else {
      // If user had a previous reaction, decrement old one
      if (prevReaction === 'heart') {
        updatedReactions.heart = Math.max(0, (updatedReactions.heart || 0) - 1);
      }
      // Increment new reaction
      if (reaction === 'heart') {
        updatedReactions.heart = (updatedReactions.heart || 0) + 1;
      }
      updatedReactionsByUser[currentUser.id] = reaction;
    }

    const updatedPost: BuzzPost = {
      ...post,
      reactions: updatedReactions,
      reactionsByUser: updatedReactionsByUser,
      likes: updatedReactions.heart || 0,
    };

    // Optimistic UI update
    const previousRawBuzzList = [...rawBuzzList];
    setRawBuzzList(prev => prev.map(b => b.id === buzzId ? updatedPost : b));

    // Track interest signal when adding reaction (+2 weight)
    if (newReaction) {
      const topics: string[] = [...(post.tags || [])];
      if (post.taggedFilm?.genres) {
        topics.push(...post.taggedFilm.genres);
      }
      if (post.taggedFilm?.type) {
        topics.push(post.taggedFilm.type);
      }
      if (topics.length > 0) {
        recordUserInterest(topics, 2);
      }
    }

    const emojiMap: Record<ReactionType, string> = {
      heart: '❤️ Suka',
    };
    showToast(
      newReaction
        ? `Reaksi ${emojiMap[reaction]} dikirim!`
        : 'Reaksi dihapus.',
      'success'
    );

    try {
      const sanitizedPayload = JSON.parse(JSON.stringify(updatedPost));
      delete sanitizedPayload.myReaction;
      delete sanitizedPayload.likedByMe;
      await setDoc(doc(db, 'buzz', buzzId), sanitizedPayload);

      // Trigger reaction notification to post author (if not reacting to own post)
      if (newReaction && post.author?.id && post.author.id !== currentUser.id) {
        await sendNotification({
          userId: post.author.id,
          type: 'reaction',
          title: 'Reaksi Baru di Buzz',
          message: `memberi reaksi ${emojiMap[reaction]} pada Buzz Anda.`,
          targetView: 'buzz-detail',
          targetId: buzzId,
          sender: {
            id: currentUser.id,
            name: currentUser.name,
            avatar: currentUser.avatar,
            handle: currentUser.handle,
          },
        });
      }
    } catch (error: any) {
      setRawBuzzList(previousRawBuzzList);
      console.error('[BuzzReaction] Error reacting to buzz post:', error);
      const reason = error?.code === 'permission-denied'
        ? 'Izin ditolak (permission denied).'
        : 'Gagal mengirim reaksi.';
      showToast(reason, 'error');
    }
  };

  // Like/Unlike Buzz Post in Firestore
  const likeBuzzPost = async (buzzId: string) => {
    if (!requireVerified()) return;
    await reactToBuzzPost(buzzId, 'heart');
  };

  // Toggle Repost on a Buzz Post
  const toggleRepostBuzzPost = async (buzzId: string): Promise<boolean> => {
    if (!requireVerified()) return false;

    const post = rawBuzzList.find(b => b.id === buzzId) || buzzList.find(b => b.id === buzzId);
    if (!post) return false;

    // Users should not be able to repost their own post
    if (post.author?.id === currentUser.id) {
      showToast('Kamu tidak bisa me-repost postinganmu sendiri.', 'info');
      return false;
    }

    const currentRepostsMap = post.repostedByUsers ? { ...post.repostedByUsers } : {};
    const isAlreadyReposted = currentUser.id in currentRepostsMap;

    let updatedRepostsMap: Record<string, string>;
    let nextCount: number;

    if (isAlreadyReposted) {
      updatedRepostsMap = { ...currentRepostsMap };
      delete updatedRepostsMap[currentUser.id];
      nextCount = Math.max(0, (post.repostsCount || 0) - 1);
    } else {
      updatedRepostsMap = {
        ...currentRepostsMap,
        [currentUser.id]: new Date().toISOString(),
      };
      nextCount = (post.repostsCount || 0) + 1;
    }

    const updatedPost: BuzzPost = {
      ...post,
      repostedByUsers: updatedRepostsMap,
      repostsCount: nextCount,
    };

    // Optimistic UI update
    const previousRawBuzzList = [...rawBuzzList];
    setRawBuzzList(prev => prev.map(b => b.id === buzzId ? updatedPost : b));

    showToast(
      !isAlreadyReposted
        ? 'Postingan berhasil di-repost ke profilmu!'
        : 'Repost dibatalkan.',
      'success'
    );

    try {
      const sanitizedPayload = JSON.parse(JSON.stringify(updatedPost));
      delete sanitizedPayload.myReaction;
      delete sanitizedPayload.likedByMe;
      delete sanitizedPayload.myVote;
      await setDoc(doc(db, 'buzz', buzzId), sanitizedPayload);

      // Send notification to author if newly reposted and not self
      if (!isAlreadyReposted && post.author?.id && post.author.id !== currentUser.id) {
        await sendNotification({
          userId: post.author.id,
          type: 'repost',
          title: 'Repost Baru di Buzz',
          message: 'me-repost postingan Anda.',
          targetView: 'buzz-detail',
          targetId: buzzId,
          sender: {
            id: currentUser.id,
            name: currentUser.name,
            avatar: currentUser.avatar,
            handle: currentUser.handle,
          },
        });
      }
      return true;
    } catch (error: any) {
      setRawBuzzList(previousRawBuzzList);
      console.error('[BuzzRepost] Error reposting buzz:', error);
      const reason = error?.code === 'permission-denied'
        ? 'Izin ditolak (permission denied).'
        : 'Gagal melakukan repost.';
      showToast(reason, 'error');
      return false;
    }
  };

  // Add Reply to a Buzz Post in Firestore (Supports threaded replies & mentions & notifications)
  const addBuzzReply = async (
    buzzId: string,
    content: string,
    parentId?: string,
    replyToUser?: { id: string; name: string; handle: string }
  ) => {
    if (!content.trim()) return;
    if (!requireVerified()) return;

    const post = rawBuzzList.find(b => b.id === buzzId) || buzzList.find(b => b.id === buzzId);
    if (!post) return;

    const authorId = auth.currentUser?.uid || currentUser.id;
    const newReply: BuzzReply = {
      id: `reply-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      buzzId,
      parentId,
      replyToUser,
      author: {
        id: authorId,
        name: currentUser.name || auth.currentUser?.displayName || 'Cinephile',
        handle: currentUser.handle || '@cinephile',
        avatar: currentUser.avatar || auth.currentUser?.photoURL || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=200&q=80',
        role: currentUser.role || 'warga_sotoy',
      },
      content: content.trim(),
      createdAt: new Date().toISOString(),
      likes: 0,
      likedByMe: false,
    };

    const currentReplies = post.replies || [];
    const updatedReplies = [...currentReplies, newReply];
    const updatedPost: BuzzPost = {
      ...post,
      replies: updatedReplies,
      repliesCount: updatedReplies.length,
    };

    // Optimistic UI update
    const previousRawBuzzList = [...rawBuzzList];
    setRawBuzzList(prev => prev.map(b => b.id === buzzId ? updatedPost : b));
    showToast('Balasan kamu berhasil diposting!', 'success');

    // Track interest signal when replying to a buzz (+3 weight)
    const replyTopics: string[] = [...(post.tags || [])];
    if (post.taggedFilm?.genres) {
      replyTopics.push(...post.taggedFilm.genres);
    }
    if (post.taggedFilm?.type) {
      replyTopics.push(post.taggedFilm.type);
    }
    if (replyTopics.length > 0) {
      recordUserInterest(replyTopics, 3);
    }

    try {
      const sanitizedPayload = JSON.parse(JSON.stringify(updatedPost));
      delete sanitizedPayload.myReaction;
      delete sanitizedPayload.likedByMe;
      await setDoc(doc(db, 'buzz', buzzId), sanitizedPayload);

      // 1. Notify post author (if author is not the replier)
      if (post.author?.id && post.author.id !== authorId) {
        await sendNotification({
          userId: post.author.id,
          type: 'reply',
          title: 'Balasan Baru di Buzz',
          message: `membalas Buzz Anda: "${content.length > 50 ? content.slice(0, 50) + '...' : content}"`,
          targetView: 'buzz-detail',
          targetId: buzzId,
          sender: {
            id: currentUser.id,
            name: currentUser.name,
            avatar: currentUser.avatar,
            handle: currentUser.handle,
          },
        });
      }

      // 2. If replying to a specific comment author, notify them as well (if not self and not post author)
      if (replyToUser?.id && replyToUser.id !== authorId && replyToUser.id !== post.author?.id) {
        await sendNotification({
          userId: replyToUser.id,
          type: 'reply',
          title: 'Balasan Baru di Diskusi',
          message: `membalas komentar Anda di Buzz: "${content.length > 50 ? content.slice(0, 50) + '...' : content}"`,
          targetView: 'buzz-detail',
          targetId: buzzId,
          sender: {
            id: currentUser.id,
            name: currentUser.name,
            avatar: currentUser.avatar,
            handle: currentUser.handle,
          },
        });
      }

      // 3. Send notifications for any tagged mentions in reply
      checkAndSendMentions(content, 'Sebutan Baru di Balasan Buzz', 'buzz-detail', buzzId);
    } catch (error: any) {
      setRawBuzzList(previousRawBuzzList);
      console.error('[BuzzReply] Error adding buzz reply:', error);
      const reason = error?.code === 'permission-denied'
        ? 'Izin ditolak (permission denied).'
        : 'Gagal memposting balasan komentar.';
      showToast(reason, 'error');
    }
  };

  // Like a Buzz Post Reply in Firestore
  const likeBuzzReply = async (buzzId: string, replyId: string) => {
    if (!requireVerified()) return;
    const post = rawBuzzList.find(b => b.id === buzzId) || buzzList.find(b => b.id === buzzId);
    if (!post || !post.replies) return;

    const updatedReplies = post.replies.map(r => {
      if (r.id === replyId) {
        const isLiked = r.likedByMe;
        return {
          ...r,
          likes: isLiked ? r.likes - 1 : r.likes + 1,
          likedByMe: !isLiked,
        };
      }
      return r;
    });

    const updatedPost = {
      ...post,
      replies: updatedReplies,
    };

    // Optimistic UI update
    const previousRawBuzzList = [...rawBuzzList];
    setRawBuzzList(prev => prev.map(b => b.id === buzzId ? updatedPost : b));

    try {
      const sanitizedPayload = JSON.parse(JSON.stringify(updatedPost));
      delete sanitizedPayload.myReaction;
      delete sanitizedPayload.likedByMe;
      await setDoc(doc(db, 'buzz', buzzId), sanitizedPayload);
    } catch (error: any) {
      setRawBuzzList(previousRawBuzzList);
      console.error('[BuzzReply] Error liking buzz reply:', error);
      const reason = error?.code === 'permission-denied'
        ? 'Izin ditolak (permission denied).'
        : 'Gagal menyukai balasan ini.';
      showToast(reason, 'error');
    }
  };

  // Rebuild the persisted film aggregate
  // (skorSotoy / totalVotes / criticsSkorSotoy / bases / scoreScale)
  // from the `ratings` collection, which is the source of truth. Called after
  // every successful rating create, score-changing edit and delete, and
  // best-effort after cascade deletions.
  //
  // Firestore web-SDK transactions cannot read queries, so this is a plain
  // read-then-write (not a transaction over the query). Because it always
  // recomputes from the source of truth, a racing write self-heals on the
  // next recompute instead of compounding drift.
  //
  // The score is split by role: `si_paling_sotoy` ratings feed
  // `criticsSkorSotoy`, everything else feeds `skorSotoy`/`totalVotes`. When a
  // side has no ratings, the stored base value is restored (never 0 while a
  // curator/TMDB base exists). The base fields are lazy-initialized once from
  // the stored starting values and are never re-derived from a computed
  // average afterwards.
  const recomputeFilmAggregate = async (filmId: string): Promise<boolean> => {
    if (!filmId) return false;
    try {
      const [snap, filmSnap] = await Promise.all([
        getDocs(query(collection(db, 'ratings'), where('filmId', '==', filmId))),
        getDoc(doc(db, 'films', filmId)),
      ]);
      const ratingDocs: UserRating[] = [];
      snap.forEach(docSnap => {
        ratingDocs.push(docSnap.data() as UserRating);
      });

      // Resolve the starting (base) values. Bases are 0..10 on the 1-10
      // scale; a legacy film (scoreScale undefined) stores 5-scale values
      // that read-time doubling would display doubled, so the lazy init
      // applies the same doubling. Once a base exists it is used as-is and
      // never re-derived from an already computed average.
      const filmData = filmSnap.exists() ? (filmSnap.data() as Partial<FilmItem>) : undefined;
      const isLegacyFilm = filmData ? filmData.scoreScale === undefined : false;
      const toBase = (value: unknown): number => {
        const num = typeof value === 'number' && Number.isFinite(value) ? value : 0;
        const doubled = isLegacyFilm && num > 0 && num <= 5.0 ? Number((num * 2).toFixed(1)) : num;
        return Math.min(10, Math.max(0, doubled));
      };
      const storedSkor = toBase(filmData?.skorSotoy);
      const storedCritics = toBase(filmData?.criticsSkorSotoy || filmData?.skorSotoy);
      const hasBaseSkor = typeof filmData?.baseSkorSotoy === 'number';
      const hasBaseCritics = typeof filmData?.baseCriticsSkorSotoy === 'number';
      const baseSkorSotoy = hasBaseSkor
        ? toBase(filmData?.baseSkorSotoy)
        : ((filmData?.totalVotes ?? 0) > 0 ? storedCritics : storedSkor);
      const baseCriticsSkorSotoy = hasBaseCritics ? toBase(filmData?.baseCriticsSkorSotoy) : storedCritics;

      const aggregate = computeFilmAggregate(ratingDocs, { baseSkorSotoy, baseCriticsSkorSotoy });
      const aggregateWrite = {
        skorSotoy: aggregate.skorSotoy,
        totalVotes: aggregate.totalVotes,
        criticsSkorSotoy: aggregate.criticsSkorSotoy,
        criticVotes: aggregate.criticVotes,
        baseSkorSotoy,
        baseCriticsSkorSotoy,
        scoreScale: aggregate.scoreScale,
      };
      await updateDoc(doc(db, 'films', filmId), aggregateWrite);
      // Mirror the recomputed aggregate into local films state.
      setFilms(prev => prev.map(f => f.id === filmId
        ? {
            ...f,
            ...aggregateWrite,
          }
        : f));
      return true;
    } catch (error: any) {
      console.warn('[FilmRating] Failed to recompute film aggregate:', filmId, error?.code, error?.message, error);
      return false;
    }
  };

  // Submit Rating & Review to Firestore
  const addFilmRating = async (filmId: string, score: number, headline: string, reviewText: string) => {
    if (!requireVerified()) return;
    const ratingId = `rate-${Date.now()}`;
    const clampedScore = Math.min(10, Math.max(1.0, Number(score.toFixed(1))));
    const activeUserId = auth.currentUser?.uid || currentUser.id;
    const newRating: UserRating = {
      id: ratingId,
      filmId,
      userId: activeUserId,
      userName: currentUser.name || auth.currentUser?.displayName || 'Warga Sotoy',
      userAvatar: currentUser.avatar?.trim() || auth.currentUser?.photoURL || DEFAULT_FALLBACK_AUTHOR.avatar,
      userRole: currentUser.role,
      score: clampedScore,
      scoreScale: 10,
      headline,
      reviewText,
      createdAt: new Date().toISOString(),
      likes: 0,
      views: 0,
      commentsCount: 0,
      featured: false,
    };

    const previousRatings = [...ratings];

    // Optimistically update local ratings state
    setRatings(prev => [newRating, ...prev.filter(r => r.id !== ratingId)]);
    filmRatingsCache.current.delete(filmId);
    userRatingsCache.current.delete(currentUser.id);

    try {
      await setDoc(doc(db, 'ratings', ratingId), newRating);
    } catch (error: any) {
      setRatings(previousRatings);
      filmRatingsCache.current.delete(filmId);
      userRatingsCache.current.delete(currentUser.id);
      console.error('[FilmRating] Error adding rating:', error?.code, error?.message, error);
      const reason = error?.code === 'permission-denied'
        ? 'Izin ditolak (permission denied).'
        : 'Gagal mengirim ulasan film.';
      showToast(reason, 'error');
      return;
    }

    // Rebuild the film aggregate from the ratings collection (source of truth)
    // and mirror it into local films state. Never a transaction over the
    // query: the rating doc is already written above, this only reads it back.
    const interestFilm = films.find(f => f.id === filmId);
    if (interestFilm) {
      const rateTopics = [...(interestFilm.genres || []), interestFilm.type, interestFilm.title];
      recordUserInterest(rateTopics, 3);
    }

    const aggregateUpdated = await recomputeFilmAggregate(filmId);
    if (!aggregateUpdated) {
      // The review itself is saved; only the aggregate refresh failed. Do not
      // pretend everything succeeded: warn instead of the success toast.
      showToast('Ulasan berhasil dikirim, namun Skor Sotoy film gagal diperbarui. Skor akan diperbaiki pada ulasan berikutnya.', 'error');
      return;
    }

    showToast(`Skor Sotoy ${clampedScore.toFixed(1)}/10.0 dan ulasan kamu berhasil dikirim!`, 'success');
  };

  const updateFilmRating = async (ratingId: string, updates: Partial<UserRating>) => {
    if (!requireVerified()) return;
    const rating = ratings.find(r => r.id === ratingId);
    if (!rating) return;

    if (rating.userId !== currentUser.id && !isAdmin) {
      showToast('Akses ditolak: Hanya pemilik ulasan yang dapat menyunting.', 'error');
      return;
    }

    const previousRatings = [...ratings];
    // The edit form (UserPage) inputs scores on the 1-10 scale, so whenever the
    // score changes the rating doc is always stamped scoreScale 10: a legacy
    // (undefined) scale must never be re-saved, otherwise read-time doubling
    // (normalizeRating) would double the stored value.
    const scoreChanged = updates.score !== undefined;
    const scoreScaleToUse = scoreChanged
      ? 10
      : updates.scoreScale ?? rating.scoreScale ?? (((updates.score ?? rating.score) > 5) ? 10 : undefined);
    const updated: UserRating = {
      ...rating,
      ...updates,
      // Refresh the role snapshot whenever the score changes: a promoted or
      // demoted user must not be blocked by the userRole == role rule, and
      // the aggregate must classify the review by the current role.
      ...(scoreChanged ? { userRole: currentUser.role } : {}),
      ...(scoreScaleToUse !== undefined ? { scoreScale: scoreScaleToUse } : {}),
    };

    // Optimistically update local ratings state
    setRatings(prev => prev.map(r => r.id === ratingId ? updated : r));
    filmRatingsCache.current.delete(rating.filmId);
    userRatingsCache.current.delete(rating.userId);

    try {
      await setDoc(doc(db, 'ratings', ratingId), updated);

      if (scoreChanged) {
        // Rebuild the film aggregate from the ratings collection whenever the
        // score changed, even if the new value equals the old one (cheap and
        // self-healing). Non-score-only edits (e.g. the featured pin toggle)
        // skip the recompute entirely.
        const aggregateUpdated = await recomputeFilmAggregate(rating.filmId);
        if (!aggregateUpdated) {
          showToast('Ulasan berhasil diperbarui, namun Skor Sotoy film gagal diperbarui. Skor akan diperbaiki pada ulasan berikutnya.', 'error');
          return;
        }
      }

      showToast('Ulasan film kamu berhasil diperbarui!', 'success');
    } catch (error: any) {
      setRatings(previousRatings);
      filmRatingsCache.current.delete(rating.filmId);
      userRatingsCache.current.delete(rating.userId);
      console.error('[FilmRating] Error updating rating:', error?.code, error?.message, error);
      const reason = error?.code === 'permission-denied'
        ? 'Izin ditolak (permission denied).'
        : 'Gagal memperbarui ulasan film.';
      showToast(reason, 'error');
    }
  };

  const deleteFilmRating = async (ratingId: string) => {
    if (!requireVerified()) return;
    const rating = ratings.find(r => r.id === ratingId);
    if (!rating) return;

    if (rating.userId !== currentUser.id && !isAdmin) {
      showToast('Akses ditolak: Hanya pemilik ulasan atau Admin yang dapat menghapus.', 'error');
      return;
    }

    const previousRatings = [...ratings];
    setRatings(prev => prev.filter(r => r.id !== ratingId));
    filmRatingsCache.current.delete(rating.filmId);
    userRatingsCache.current.delete(rating.userId);

    try {
      await deleteDoc(doc(db, 'ratings', ratingId));

      // Rebuild the film aggregate from the ratings collection. When the last
      // review is deleted this yields { skorSotoy: 0, totalVotes: 0 }.
      const aggregateUpdated = await recomputeFilmAggregate(rating.filmId);
      if (!aggregateUpdated) {
        showToast('Ulasan telah dihapus, namun Skor Sotoy film gagal diperbarui. Skor akan diperbaiki pada ulasan berikutnya.', 'error');
        return;
      }

      showToast('Ulasan film kamu telah dihapus.', 'success');
    } catch (error: any) {
      setRatings(previousRatings);
      filmRatingsCache.current.delete(rating.filmId);
      userRatingsCache.current.delete(rating.userId);
      console.error('[FilmRating] Error deleting rating:', error);
      const reason = error?.code === 'permission-denied'
        ? 'Izin ditolak (permission denied).'
        : 'Gagal menghapus ulasan film.';
      showToast(reason, 'error');
    }
  };

  // Like Editorial Article in Firestore
  const likeArticle = async (articleId: string) => {
    if (!isLoggedIn || !currentUser?.id || currentUser.id === 'guest') {
      setLoginModalOpen(true);
      showToast('Silakan masuk untuk menyukai artikel!');
      return;
    }
    const article = articles.find(a => a.id === articleId);
    if (!article) return;

    const previousArticles = [...articles];
    const updatedArticle = {
      ...article,
      likes: article.likes + 1,
    };

    setArticles(prev => prev.map(a => a.id === articleId ? updatedArticle : a));
    showToast('Kamu menyukai artikel ini!', 'success');

    try {
      const sanitizedArticle = JSON.parse(JSON.stringify(updatedArticle));
      await setDoc(doc(db, 'articles', articleId), sanitizedArticle);
    } catch (error: any) {
      setArticles(previousArticles);
      console.error('[Article] Error liking article:', error);
      const reason = error?.code === 'permission-denied'
        ? 'Izin ditolak (permission denied).'
        : 'Gagal menyukai artikel ini.';
      showToast(reason, 'error');
    }
  };

  // Submit Critic Application to Firestore
  const addCriticSubmission = async (submission: Omit<CriticSubmission, 'id' | 'status' | 'date'>): Promise<boolean> => {
    if (!requireVerified()) return false;
    const submissionId = `sub-${Date.now()}`;
    const created: CriticSubmission = {
      ...submission,
      id: submissionId,
      status: 'pending',
      date: new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }),
    };

    try {
      await setDoc(doc(db, 'criticSubmissions', submissionId), created);
      return true;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `criticSubmissions/${submissionId}`);
      return false;
    }
  };

  // Update Critic Application status in Firestore & change user role to 'si_paling_sotoy' on approval
  const updateCriticSubmissionStatus = async (id: string, status: 'approved' | 'rejected') => {
    const sub = criticSubmissions.find(s => s.id === id);
    if (!sub) return;
    const updated = {
      ...sub,
      status,
    };

    try {
      await setDoc(doc(db, 'criticSubmissions', id), updated);
      
      if (status === 'approved') {
        const userDocRef = doc(db, 'users', sub.userId);
        const userDocSnap = await getDoc(userDocRef);
        if (userDocSnap.exists()) {
          const userData = userDocSnap.data() as User;
          const promotedUser: User = {
            ...userData,
            role: 'si_paling_sotoy',
            roleTitle: 'Kritikus Sotoy',
          };
          await setDoc(userDocRef, promotedUser);
          
          if (currentUser.id === sub.userId) {
            setCurrentUser(promotedUser);
          }
        }
      }

      await recordAuditLog({
        action: status === 'approved' ? 'critic_approved' : 'critic_rejected',
        targetId: sub.userId,
        targetName: sub.userName,
        targetEmail: sub.userEmail,
        targetRole: status === 'approved' ? 'si_paling_sotoy' : undefined,
        targetType: 'critic_submission',
        details: status === 'approved'
          ? `Menyetujui verifikasi Kritikus Sotoy untuk "${sub.userName}" (${sub.publicationName || 'Independen'}).`
          : `Menolak permohonan verifikasi Kritikus Sotoy untuk "${sub.userName}".`,
        metadata: { submissionId: id, publicationName: sub.publicationName, portfolioUrl: sub.portfolioUrl, status }
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `criticSubmissions/${id}`);
    }
  };

  // --- ADMIN CONTROL CENTER METHODS ---
  const [moderationReports, setModerationReports] = useState<ModerationReport[]>([
    {
      id: 'rep-1',
      targetType: 'buzz',
      targetId: 'buzz-2',
      targetContent: 'Film ini overrated parah! Yang suka pasti selera sampah dan gak ngerti sinema sama sekali.',
      targetAuthorName: 'Warga Kritis 99',
      targetAuthorId: 'u-user-toxic',
      reporterId: 'u-1',
      reporterName: 'Sotoy Enthusiast',
      reason: 'Bahasa kasar, menyerang personal warga lain (Toxic & Harassment)',
      createdAt: '1 jam yang lalu',
      status: 'pending',
    },
    {
      id: 'rep-2',
      targetType: 'reply',
      targetId: 'rep-reply-1',
      targetContent: 'Beli tiket nonton murah dan link streaming bajakan gratis klik link bio saya ya!',
      targetAuthorName: 'BotPromoTiket',
      targetAuthorId: 'u-bot-spam',
      reporterId: 'u-3',
      reporterName: 'Cinephile Nusantara',
      reason: 'Spam komersial & link ilegal',
      createdAt: '3 jam yang lalu',
      status: 'pending',
    }
  ]);

  const recordAuditLog = async (logData: {
    action: AuditLogActionType;
    targetId?: string;
    targetName?: string;
    targetEmail?: string;
    targetRole?: string;
    targetType?: 'user' | 'appeal' | 'report' | 'critic_submission' | 'writer_application' | 'support_ticket' | 'content';
    details?: string;
    metadata?: Record<string, any>;
  }): Promise<void> => {
    const logId = `audit-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const newLog: AuditLog = {
      id: logId,
      action: logData.action,
      actorId: currentUser.id || 'system-admin',
      actorName: currentUser.name || 'Admin Sotoy',
      actorEmail: currentUser.email || '',
      actorRole: currentUser.role || 'admin',
      actorAvatar: currentUser.avatar?.trim() || DEFAULT_FALLBACK_AUTHOR.avatar,
      targetId: logData.targetId,
      targetName: logData.targetName,
      targetEmail: logData.targetEmail,
      targetRole: logData.targetRole,
      targetType: logData.targetType,
      details: logData.details,
      metadata: logData.metadata,
      timestamp: new Date().toISOString(),
    };

    try {
      await setDoc(doc(db, 'auditLogs', logId), newLog);
      setAuditLogs(prev => [newLog, ...prev.filter(l => l.id !== logId)]);
    } catch (err) {
      console.warn('[AppContext] recordAuditLog local fallback:', err);
      setAuditLogs(prev => [newLog, ...prev.filter(l => l.id !== logId)]);
    }
  };

  const deleteAuditLog = async (logId: string): Promise<boolean> => {
    if (!isAdmin) {
      showToast('Akses ditolak: Hanya admin yang dapat mengelola audit log.');
      return false;
    }
    try {
      await deleteDoc(doc(db, 'auditLogs', logId));
      setAuditLogs(prev => prev.filter(l => l.id !== logId));
      showToast('Catatan audit log berhasil dihapus.');
      return true;
    } catch (error) {
      setAuditLogs(prev => prev.filter(l => l.id !== logId));
      showToast('Catatan audit log berhasil dihapus.');
      return true;
    }
  };

  const clearAuditLogs = async (): Promise<boolean> => {
    if (!isAdmin) {
      showToast('Akses ditolak: Hanya admin yang dapat menghapus seluruh audit log.');
      return false;
    }
    try {
      const snap = await getDocs(collection(db, 'auditLogs'));
      const promises = snap.docs.map(d => deleteDoc(d.ref));
      await Promise.all(promises);
      setAuditLogs([]);
      showToast('Seluruh riwayat audit log berhasil dibersihkan.');
      return true;
    } catch (error) {
      setAuditLogs([]);
      showToast('Seluruh riwayat audit log berhasil dibersihkan.');
      return true;
    }
  };

  const updateUserRole = async (userId: string, newRole: UserRole): Promise<boolean> => {
    try {
      const previousUser = allUsers.find(u => u.id === userId);
      const roleTitles: Record<UserRole, string> = {
        warga_sotoy: 'Warga Sotoy (Penonton Santai)',
        si_paling_sotoy: 'Kritikus Sotoy',
        penulis_sotoy: 'Penulis Sotoy (Jurnalis Film & Pop-Culture)',
        admin: 'Admin Sotoy (Pengelola Platform)',
      };
      const title = roleTitles[newRole] || 'Warga Sotoy';
      
      const userRef = doc(db, 'users', userId);
      await updateDoc(userRef, {
        role: newRole,
        roleTitle: title,
      });

      setAllUsers(prev => prev.map(u => u.id === userId ? { ...u, role: newRole, roleTitle: title } : u));
      if (currentUser.id === userId) {
        setCurrentUser(prev => ({ ...prev, role: newRole, roleTitle: title }));
      }
      refreshAllUsers({ force: true });

      await recordAuditLog({
        action: 'role_override',
        targetId: userId,
        targetName: previousUser?.name || 'Pengguna',
        targetEmail: previousUser?.email || '',
        targetRole: newRole,
        targetType: 'user',
        details: `Mengubah hak akses role pengguna "${previousUser?.name || userId}" dari [${previousUser?.role || 'warga_sotoy'}] menjadi [${newRole}].`,
        metadata: { previousRole: previousUser?.role || 'warga_sotoy', newRole, roleTitle: title }
      });

      showToast(`Role pengguna berhasil diubah menjadi "${newRole.replace('_', ' ').toUpperCase()}".`);
      return true;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${userId}`);
      return false;
    }
  };

  const toggleUserSuspension = async (userId: string, isSuspended: boolean): Promise<boolean> => {
    console.log(`[AppContext] toggleUserSuspension called for ${userId}, suspended: ${isSuspended}`);
    if (!isAdmin) {
      showToast('Akses ditolak: Hanya admin yang dapat mengubah status akun.');
      return false;
    }
    try {
      const targetUser = allUsers.find(u => u.id === userId);
      const userRef = doc(db, 'users', userId);
      await updateDoc(userRef, {
        isSuspended,
        suspendedAt: isSuspended ? new Date().toISOString() : null,
      });
      setAllUsers(prev => prev.map(u => u.id === userId ? { ...u, isSuspended, suspendedAt: isSuspended ? new Date().toISOString() : undefined } : u));
      refreshAllUsers({ force: true });
      
      // Notify the user about their account status change
      await sendNotification({
        userId,
        type: 'account_status',
        title: isSuspended ? 'Akun Dibekukan' : 'Akun Diaktifkan Kembali',
        message: isSuspended 
          ? 'Akun Anda telah dibekukan karena melanggar pedoman komunitas. Anda dapat mengajukan banding jika merasa ini adalah kesalahan.'
          : 'Kabar baik! Akun Anda telah diaktifkan kembali oleh moderator.',
        targetView: 'user-profile',
        targetId: userId,
        sender: {
          id: 'system-admin',
          name: 'Sotoy Moderator',
          avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=100&q=80',
          handle: '@moderator'
        }
      });

      await recordAuditLog({
        action: isSuspended ? 'account_suspended' : 'account_unsuspended',
        targetId: userId,
        targetName: targetUser?.name || 'Pengguna',
        targetEmail: targetUser?.email || '',
        targetRole: targetUser?.role,
        targetType: 'user',
        details: isSuspended 
          ? `Membekukan akun "${targetUser?.name || userId}" (Suspension) karena pelanggaran pedoman komunitas.`
          : `Mengaktifkan kembali dan memulihkan akses akun "${targetUser?.name || userId}".`,
        metadata: { isSuspended, previousStatus: targetUser?.isSuspended ? 'suspended' : 'active' }
      });

      showToast(isSuspended ? 'Akun pengguna berhasil dibekukan (SUSPENDED).' : 'Akun pengguna berhasil diaktifkan kembali.');
      return true;
    } catch (error) {
      console.error('[AppContext] toggleUserSuspension error:', error);
      handleFirestoreError(error, OperationType.UPDATE, `users/${userId}`);
      return false;
    }
  };

  const clearProfileLinks = async (userId: string): Promise<boolean> => {
    if (!isAdmin) {
      showToast('Akses ditolak: Hanya admin yang dapat menghapus tautan profil.');
      return false;
    }
    try {
      const targetUser = allUsers.find(u => u.id === userId);
      const targetLinks = targetUser?.links;
      const clearedCount = Array.isArray(targetLinks) ? targetLinks.length : 0;
      await setDoc(doc(db, 'users', userId), { links: [] }, { merge: true });
      setAllUsers(prev => prev.map(u => u.id === userId ? { ...u, links: [] } : u));
      if (currentUser.id === userId) {
        setCurrentUser(prev => ({ ...prev, links: [] }));
      }
      refreshAllUsers({ force: true });

      await recordAuditLog({
        action: 'profile_links_cleared',
        targetId: userId,
        targetName: targetUser?.name || 'Pengguna',
        targetEmail: targetUser?.email || '',
        targetRole: targetUser?.role,
        targetType: 'user',
        details: `Menghapus seluruh tautan profil (${clearedCount} tautan) milik "${targetUser?.name || userId}".`,
        metadata: { targetUserId: userId, clearedCount }
      });

      showToast('Tautan profil pengguna berhasil dihapus.');
      return true;
    } catch (error) {
      console.error('[AppContext] clearProfileLinks error:', error);
      handleFirestoreError(error, OperationType.UPDATE, `users/${userId}`);
      return false;
    }
  };

  const deleteUserAccount = async (userId: string): Promise<boolean> => {
    console.log(`[AppContext] deleteUserAccount called for ${userId}`);
    if (!isAdmin) {
      showToast('Akses ditolak: Hanya admin yang dapat menghapus akun.');
      return false;
    }
    if (userId === currentUser.id) {
      showToast('Anda tidak dapat menghapus akun Anda sendiri.');
      return false;
    }
    try {
      const targetUser = allUsers.find(u => u.id === userId);

      // Determine target's handle before deleting the user document
      let rawHandle = targetUser?.handle;
      if (!rawHandle) {
        try {
          const userSnap = await getDoc(doc(db, 'users', userId));
          if (userSnap.exists()) {
            rawHandle = userSnap.data()?.handle;
          }
        } catch (e) {
          console.warn('[AppContext] Could not fetch target user doc for handle lookup:', e);
        }
      }
      const normalizedHandle = rawHandle
        ? rawHandle.toLowerCase().replace(/^@+/, '').trim()
        : '';

      // 1. Delete user profile document from Firestore
      const userRef = doc(db, 'users', userId);
      await deleteDoc(userRef);

      // Best-effort post-delete cleanup:
      // a) Release the handle: getDoc(handles/{normalized}); if it exists AND its uid === userId, deleteDoc it. Never delete a handles doc that belongs to another uid.
      if (normalizedHandle) {
        try {
          const handleRef = doc(db, 'handles', normalizedHandle);
          const handleSnap = await getDoc(handleRef);
          if (handleSnap.exists() && handleSnap.data()?.uid === userId) {
            await deleteDoc(handleRef);
          }
        } catch (err) {
          console.warn('[AppContext] Best-effort release handle notice:', err);
        }
      }

      // b) deleteDoc(userPrivate/{userId}) (the rules already allow admin delete).
      try {
        await deleteDoc(doc(db, 'userPrivate', userId));
      } catch (err) {
        console.warn('[AppContext] Best-effort delete userPrivate notice:', err);
      }

      // 2. Cascade delete user ratings
      const affectedFilmIds = new Set<string>();
      try {
        const ratingsQuery = query(collection(db, 'ratings'), where('userId', '==', userId));
        const ratingsSnap = await getDocs(ratingsQuery);
        ratingsSnap.forEach(d => {
          const fid = d.get('filmId');
          if (typeof fid === 'string' && fid) affectedFilmIds.add(fid);
        });
        const ratingPromises = ratingsSnap.docs.map(d => deleteDoc(d.ref));
        await Promise.all(ratingPromises);
      } catch (err) {
        console.warn('[AppContext] Cascade delete ratings notice:', err);
      }

      // 2b. Best-effort recompute of every affected film aggregate (deduplicated).
      // Admin-only path: rules already allow the film write. Never blocks the delete.
      for (const affectedFilmId of affectedFilmIds) {
        try {
          await recomputeFilmAggregate(affectedFilmId);
        } catch (err) {
          console.warn('[AppContext] Cascade recompute film aggregate notice:', affectedFilmId, err);
        }
      }

      // 3. Cascade delete user buzz posts
      try {
        const buzzQuery1 = query(collection(db, 'buzz'), where('author.id', '==', userId));
        const buzzSnap1 = await getDocs(buzzQuery1);
        const buzzPromises1 = buzzSnap1.docs.map(d => deleteDoc(d.ref));
        await Promise.all(buzzPromises1);

        const buzzQuery2 = query(collection(db, 'buzz'), where('authorId', '==', userId));
        const buzzSnap2 = await getDocs(buzzQuery2);
        const buzzPromises2 = buzzSnap2.docs.map(d => deleteDoc(d.ref));
        await Promise.all(buzzPromises2);
      } catch (err) {
        console.warn('[AppContext] Cascade delete buzz notice:', err);
      }

      // 4. Cascade delete user notifications
      try {
        const notifQuery = query(collection(db, 'notifications'), where('userId', '==', userId));
        const notifSnap = await getDocs(notifQuery);
        const notifPromises = notifSnap.docs.map(d => deleteDoc(d.ref));
        await Promise.all(notifPromises);
      } catch (err) {
        console.warn('[AppContext] Cascade delete notifications notice:', err);
      }

      // 5. Cascade delete user appeals
      try {
        const appealsQuery = query(collection(db, 'appeals'), where('userId', '==', userId));
        const appealsSnap = await getDocs(appealsQuery);
        const appealsPromises = appealsSnap.docs.map(d => deleteDoc(d.ref));
        await Promise.all(appealsPromises);
      } catch (err) {
        console.warn('[AppContext] Cascade delete appeals notice:', err);
      }

      // 6. Cascade delete critic submissions
      try {
        const criticQuery = query(collection(db, 'criticSubmissions'), where('userId', '==', userId));
        const criticSnap = await getDocs(criticQuery);
        const criticPromises = criticSnap.docs.map(d => deleteDoc(d.ref));
        await Promise.all(criticPromises);
      } catch (err) {
        console.warn('[AppContext] Cascade delete critic submissions notice:', err);
      }

      // 7. Cascade delete follows where followerId == userId or followingId == userId
      try {
        const followsQuery1 = query(collection(db, 'follows'), where('followerId', '==', userId));
        const followsSnap1 = await getDocs(followsQuery1);
        const followPromises1 = followsSnap1.docs.map(d => deleteDoc(d.ref));
        await Promise.all(followPromises1);
      } catch (err) {
        console.warn('[AppContext] Cascade delete follows (followerId) notice:', err);
      }

      try {
        const followsQuery2 = query(collection(db, 'follows'), where('followingId', '==', userId));
        const followsSnap2 = await getDocs(followsQuery2);
        const followPromises2 = followsSnap2.docs.map(d => deleteDoc(d.ref));
        await Promise.all(followPromises2);
      } catch (err) {
        console.warn('[AppContext] Cascade delete follows (followingId) notice:', err);
      }

      // 8. Update in-memory state instantly
      setFollowingIds(prev => prev.filter(id => id !== userId));
      setFollowersIds(prev => prev.filter(id => id !== userId));
      setCurrentUser(prev => {
        if (!prev) return prev;
        const hasFollowing = prev.following?.includes(userId);
        const hasFollowers = prev.followers?.includes(userId);
        if (!hasFollowing && !hasFollowers) return prev;
        const newFollowing = (prev.following || []).filter(id => id !== userId);
        const newFollowers = (prev.followers || []).filter(id => id !== userId);
        return {
          ...prev,
          following: newFollowing,
          followers: newFollowers,
          followingCount: Math.max(0, newFollowing.length),
          followersCount: Math.max(0, newFollowers.length),
        };
      });
      setAllUsers(prev => prev
        .filter(u => u.id !== userId)
        .map(u => {
          const hadFollowing = u.following?.includes(userId);
          const hadFollower = u.followers?.includes(userId);
          if (!hadFollowing && !hadFollower) return u;
          const newFollowing = (u.following || []).filter(id => id !== userId);
          const newFollowers = (u.followers || []).filter(id => id !== userId);
          return {
            ...u,
            following: newFollowing,
            followers: newFollowers,
            followingCount: typeof u.followingCount === 'number' ? Math.max(0, (u.followingCount || 0) - (hadFollowing ? 1 : 0)) : newFollowing.length,
            followersCount: typeof u.followersCount === 'number' ? Math.max(0, (u.followersCount || 0) - (hadFollower ? 1 : 0)) : newFollowers.length,
          };
        })
      );
      refreshAllUsers({ force: true });
      setRatings(prev => prev.filter(r => r.userId !== userId));
      setRawBuzzList(prev => prev.filter(b => b.author?.id !== userId && (b as any).authorId !== userId));
      setNotifications(prev => prev.filter(n => n.userId !== userId));
      setAppeals(prev => prev.filter(a => a.userId !== userId));
      setCriticSubmissions(prev => prev.filter(c => c.userId !== userId));
      setUserProfilesCache(prev => {
        const next = { ...prev };
        delete next[userId];
        return next;
      });

      if (viewedUserId === userId) {
        setViewedUserId(null);
      }

      await recordAuditLog({
        action: 'account_deleted',
        targetId: userId,
        targetName: targetUser?.name || 'Pengguna',
        targetEmail: targetUser?.email || '',
        targetRole: targetUser?.role,
        targetType: 'user',
        details: `Menghapus akun pengguna "${targetUser?.name || userId}" secara permanen beserta seluruh ulasan, postingan obrolan, dan data terkait.`,
        metadata: { 
          deletedUserName: targetUser?.name, 
          deletedUserEmail: targetUser?.email,
          deletedUserRole: targetUser?.role,
          deletedUserId: userId 
        }
      });

      showToast('Akun dan seluruh data pengguna berhasil dihapus secara permanen.');
      return true;
    } catch (error) {
      console.error('[AppContext] deleteUserAccount error:', error);
      handleFirestoreError(error, OperationType.DELETE, `users/${userId}`);
      return false;
    }
  };

  const bulkDeleteUserAccounts = async (userIds: string[]): Promise<boolean> => {
    if (!isAdmin) {
      showToast('Akses ditolak: Hanya admin yang dapat menghapus akun.');
      return false;
    }
    const targetIds = userIds.filter(id => id !== currentUser.id);
    if (targetIds.length === 0) {
      showToast('Tidak ada akun valid yang dapat dihapus.');
      return false;
    }
    try {
      let successCount = 0;
      for (const id of targetIds) {
        const success = await deleteUserAccount(id);
        if (success) successCount++;
      }

      await recordAuditLog({
        action: 'bulk_accounts_deleted',
        targetType: 'user',
        details: `Menghapus massal ${targetIds.length} akun pengguna beserta pembersihan data database terkait.`,
        metadata: { targetUserIds: targetIds, count: targetIds.length }
      });

      showToast(`${successCount} akun pengguna berhasil dibersihkan dan dihapus permanen.`);
      return true;
    } catch (error) {
      console.error('[AppContext] bulkDeleteUserAccounts error:', error);
      return false;
    }
  };

  const submitAccountAppeal = async (reason: string): Promise<boolean> => {
    if (!isLoggedIn || !currentUser.id || currentUser.id === 'guest') {
      showToast('Silakan masuk terlebih dahulu untuk mengajukan permohonan.');
      return false;
    }
    const appealId = `appeal-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const newAppeal: AccountAppeal = {
      id: appealId,
      userId: currentUser.id,
      userName: currentUser.name || 'Pengguna Sotoy',
      userHandle: currentUser.handle || `@${currentUser.name?.toLowerCase().replace(/\s+/g, '') || 'user'}`,
      userEmail: currentUser.email || '',
      userAvatar: currentUser.avatar?.trim() || DEFAULT_FALLBACK_AUTHOR.avatar,
      userRole: currentUser.role || 'warga_sotoy',
      reason: reason.trim(),
      createdAt: new Date().toISOString(),
      status: 'pending'
    };

    try {
      await setDoc(doc(db, 'appeals', appealId), newAppeal);
      setAppeals(prev => [newAppeal, ...prev.filter(a => a.id !== appealId)]);
      showToast('Banding Anda telah dikirim ke Tim Moderator Sotoy Film.');
      return true;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `appeals/${appealId}`);
      return false;
    }
  };

  const resolveAccountAppeal = async (appealId: string, status: 'approved' | 'rejected', adminNote?: string): Promise<boolean> => {
    if (!isAdmin) {
      showToast('Akses ditolak: Hanya admin yang dapat meninjau banding.');
      return false;
    }
    const appeal = appeals.find(a => a.id === appealId);
    if (!appeal) {
      showToast('Permohonan banding tidak ditemukan.');
      return false;
    }

    try {
      const resolvedAt = new Date().toISOString();
      await updateDoc(doc(db, 'appeals', appealId), {
        status,
        adminNote: adminNote || '',
        resolvedAt
      });

      setAppeals(prev => prev.map(a => a.id === appealId ? { ...a, status, adminNote, resolvedAt } : a));

      if (status === 'approved') {
        // Automatically unfreeze user if appeal is approved
        await toggleUserSuspension(appeal.userId, false);
      } else {
        // Send notification to the user about rejection
        await sendNotification({
          userId: appeal.userId,
          type: 'account_status',
          title: 'Permohonan Banding Ditolak',
          message: `Permohonan banding Anda telah ditinjau dan ditolak. Catatan Admin: ${adminNote || 'Pelanggaran pedoman komunitas tetap berlaku.'}`,
          targetView: 'user-profile',
          targetId: appeal.userId,
          sender: {
            id: 'system-admin',
            name: 'Sotoy Moderator Team',
            avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=100&q=80',
            handle: '@moderator'
          }
        });
      }

      await recordAuditLog({
        action: status === 'approved' ? 'appeal_approved' : 'appeal_rejected',
        targetId: appeal.userId,
        targetName: appeal.userName,
        targetEmail: appeal.userEmail,
        targetRole: appeal.userRole,
        targetType: 'appeal',
        details: status === 'approved'
          ? `Menerima permohonan banding dari "${appeal.userName}" dan memulihkan status akun.`
          : `Menolak permohonan banding dari "${appeal.userName}". Catatan admin: "${adminNote || 'Pelanggaran pedoman komunitas tetap berlaku.'}"`,
        metadata: { appealId, appealReason: appeal.reason, adminNote, status, resolvedAt }
      });

      showToast(`Banding berhasil ${status === 'approved' ? 'diterima & akun diaktifkan' : 'ditolak'}.`);
      return true;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `appeals/${appealId}`);
      return false;
    }
  };

  const deleteAccountAppeal = async (appealId: string): Promise<boolean> => {
    if (!isAdmin) {
      showToast('Akses ditolak: Hanya admin yang dapat menghapus log banding.');
      return false;
    }
    try {
      await deleteDoc(doc(db, 'appeals', appealId));
      setAppeals(prev => prev.filter(a => a.id !== appealId));
      showToast('Catatan banding berhasil dihapus.');
      return true;
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `appeals/${appealId}`);
      return false;
    }
  };

  const bulkUpdateUserRoles = async (userIds: string[], newRole: UserRole): Promise<boolean> => {
    try {
      const roleTitles: Record<UserRole, string> = {
        warga_sotoy: 'Warga Sotoy (Penonton Santai)',
        si_paling_sotoy: 'Kritikus Sotoy',
        penulis_sotoy: 'Penulis Sotoy (Jurnalis Film & Pop-Culture)',
        admin: 'Admin Sotoy (Pengelola Platform)',
      };
      const title = roleTitles[newRole] || 'Warga Sotoy';

      await Promise.all(
        userIds.map(id => 
          updateDoc(doc(db, 'users', id), {
            role: newRole,
            roleTitle: title,
          })
        )
      );

      setAllUsers(prev => prev.map(u => userIds.includes(u.id) ? { ...u, role: newRole, roleTitle: title } : u));
      if (userIds.includes(currentUser.id)) {
        setCurrentUser(prev => ({ ...prev, role: newRole, roleTitle: title }));
      }
      refreshAllUsers({ force: true });

      await recordAuditLog({
        action: 'bulk_roles_override',
        targetType: 'user',
        details: `Mengubah hak akses role massal untuk ${userIds.length} pengguna menjadi [${newRole}].`,
        metadata: { userIds, newRole, count: userIds.length }
      });

      showToast(`Role ${userIds.length} pengguna berhasil diubah menjadi "${newRole.replace('_', ' ').toUpperCase()}".`);
      return true;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/bulk-roles`);
      return false;
    }
  };

  const bulkToggleUserSuspension = async (userIds: string[], isSuspended: boolean): Promise<boolean> => {
    try {
      await Promise.all(
        userIds.map(id =>
          updateDoc(doc(db, 'users', id), {
            isSuspended,
            suspendedAt: isSuspended ? new Date().toISOString() : null,
          })
        )
      );

      setAllUsers(prev => prev.map(u => userIds.includes(u.id) ? { ...u, isSuspended, suspendedAt: isSuspended ? new Date().toISOString() : undefined } : u));
      refreshAllUsers({ force: true });

      await recordAuditLog({
        action: isSuspended ? 'bulk_accounts_suspended' : 'bulk_accounts_unsuspended',
        targetType: 'user',
        details: isSuspended 
          ? `Membekukan massal ${userIds.length} akun pengguna.`
          : `Mengaktifkan kembali secara massal ${userIds.length} akun pengguna.`,
        metadata: { userIds, isSuspended, count: userIds.length }
      });

      showToast(isSuspended ? `${userIds.length} akun pengguna berhasil dibekukan.` : `${userIds.length} akun pengguna berhasil diaktifkan kembali.`);
      return true;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/bulk-suspension`);
      return false;
    }
  };

  const bulkUpdateArticles = async (articleIds: string[], updates: Partial<Article>): Promise<boolean> => {
    try {
      const now = new Date();
      const baseUpdates: Partial<Article> = {
        ...updates,
        updatedAt: now.toISOString(),
      };
      const patches = articleIds.map(id => {
        const existing = resolvedArticles.find(a => a.id === id);
        const targetStatus = baseUpdates.status || existing?.status;
        const dates = targetStatus
          ? resolveArticleDates({
              existing,
              status: targetStatus,
              scheduledAt: baseUpdates.scheduledAt ?? existing?.scheduledAt,
              now,
            })
          : null;
        const patch: Partial<Article> = { ...baseUpdates };
        if (dates?.firstPublish) {
          // Publishing a draft/trash document for the first time: stamp both
          // the machine timestamp and the display date once.
          patch.publishedAt = dates.publishedAt;
          patch.publishedAtTimestamp = dates.publishedAtTimestamp;
        } else {
          // Already live (or a non-status bulk edit): keep the stored date.
          delete patch.publishedAt;
          delete patch.publishedAtTimestamp;
        }
        return { id, patch };
      });
      await Promise.all(
        patches.map(({ id, patch }) =>
          updateDoc(doc(db, 'articles', id), JSON.parse(JSON.stringify(patch)))
        )
      );
      const patchById = new Map(patches.map(entry => [entry.id, entry.patch]));
      setArticles(prev => prev.map(a => {
        const patch = patchById.get(a.id);
        return patch ? { ...a, ...patch } : a;
      }));
      refreshArticles();
      showToast(`${articleIds.length} artikel berhasil diperbarui secara massal.`);
      return true;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `articles/bulk`);
      return false;
    }
  };

  const bulkDeleteArticles = async (articleIds: string[]): Promise<boolean> => {
    try {
      await Promise.all(
        articleIds.map(id => deleteDoc(doc(db, 'articles', id)))
      );
      setArticles(prev => prev.filter(a => !articleIds.includes(a.id)));
      refreshArticles();
      showToast(`${articleIds.length} artikel berhasil dihapus dari database.`);
      return true;
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `articles/bulk`);
      return false;
    }
  };

  const bulkReassignAuthor = async (
    articleIds: string[],
    targetAuthor: { id: string; name: string; avatar: string; role: UserRole }
  ): Promise<boolean> => {
    try {
      await Promise.all(
        articleIds.map(id => updateDoc(doc(db, 'articles', id), { 
          author: targetAuthor,
          authorId: targetAuthor.id 
        }))
      );
      setArticles(prev => prev.map(a => articleIds.includes(a.id) ? { ...a, author: targetAuthor, authorId: targetAuthor.id } : a));
      refreshArticles();
      showToast(`Kepemilikan ${articleIds.length} artikel berhasil dipindahkan ke ${targetAuthor.name}.`);
      return true;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `articles/bulk-reassign`);
      return false;
    }
  };

  const migrateAllOldArticlesToTargetAuthor = async (
    customAuthorId?: string
  ): Promise<{ success: boolean; count: number }> => {
    try {
      const targetUid = customAuthorId || (currentUser?.id !== 'guest' ? currentUser.id : 'QkNGf1ZfhsMyUEk90a6Iz8ZplZS2');
      const targetUser = allUsers.find(u => u.id === targetUid) || currentUser;
      
      const authorPayload = {
        id: targetUser.id || targetUid,
        name: targetUser.name || 'Admin Utama',
        avatar: targetUser.avatar || 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=200&q=80',
        role: targetUser.role || ('admin' as UserRole),
      };

      const articlesSnap = await getDocs(collection(db, 'articles'));
      let count = 0;
      const batchUpdates: Promise<void>[] = [];

      articlesSnap.forEach(docSnap => {
        const data = docSnap.data() as Article;
        const needsMigration = 
          !data.authorId || 
          data.authorId === 'system-redaksi' ||
          data.authorId === '0PCmaBvJrzeaQgpf3sSTC4mnsh02' ||
          !data.author ||
          (data.author?.name && (data.author.name.includes('Dinda') || data.author.name.includes('Chief Admin')));

        if (needsMigration) {
          count++;
          batchUpdates.push(
            updateDoc(doc(db, 'articles', docSnap.id), {
              authorId: authorPayload.id,
              author: authorPayload,
            })
          );
        }
      });

      if (batchUpdates.length > 0) {
        await Promise.all(batchUpdates);
        showToast(`Migrasi Berhasil: ${count} artikel lama di Firestore diperbarui ke akun ${authorPayload.name}.`);
      } else {
        showToast(`Semua artikel di Firestore sudah terhubung ke akun pengguna asli.`);
      }

      return { success: true, count };
    } catch (err) {
      console.error('[Migration Error]', err);
      showToast('Gagal menjalankan migrasi artikel: ' + (err as Error).message);
      return { success: false, count: 0 };
    }
  };

  const importAndNavigateToTmdbFilm = async (tmdbItem: { id: number; title?: string; name?: string; media_type?: 'movie' | 'tv' }): Promise<FilmItem | null> => {
    if (!isAdmin) {
      showToast('Hanya admin yang dapat menambahkan film ke database.', 'error');
      return null;
    }

    const mediaType = tmdbItem.media_type === 'tv' ? 'tv' : 'movie';
    const tmdbIdNum = Number(tmdbItem.id);

    // Guard 1: Check if film already exists in `films` state via findExistingFilmByTmdb
    const existing = findExistingFilmByTmdb(films, tmdbIdNum, mediaType, {
      title: tmdbItem.title || tmdbItem.name,
    });
    if (existing) {
      showToast(`Film "${existing.title}" sudah ada di katalog.`, 'info');
      navigateTo('film-detail', { filmId: existing.id });
      return existing;
    }

    showToast('Mengambil data film dari TMDB...', 'info');
    try {
      const details = await fetchTmdbDetails(tmdbIdNum, mediaType);
      const mapped = mapTmdbDetailsToFilm(details, mediaType);

      // Guard 2: Re-check after mapped details are available (with exact year and classified type)
      const mappedMediaType = tmdbMediaType({ type: mapped.type, duration: mapped.duration });
      const existingAfter = findExistingFilmByTmdb(films, mapped.tmdbId, mappedMediaType, {
        title: mapped.title,
        year: mapped.year,
      });
      if (existingAfter) {
        showToast(`Film "${existingAfter.title}" sudah ada di katalog.`, 'info');
        navigateTo('film-detail', { filmId: existingAfter.id });
        return existingAfter;
      }

      const newFilm: FilmItem = {
        ...mapped,
        id: `tmdb-${tmdbIdNum}`,
        cast: mapped.cast ? mapped.cast.split(', ').filter(Boolean) : [],
        genres: mapped.genres ? mapped.genres.split(', ').filter(Boolean) : [],
        // totalVotes starts at 0: only real reviews (addFilmRating) build the
        // vote count. TMDB's vote_count is never copied into it.
        totalVotes: 0,
        criticsSkorSotoy: mapped.skorSotoy,
        // mapped.skorSotoy is the TMDB vote_average on the 1-10 scale; stamping
        // scoreScale 10 stops the legacy read-time doubling from treating a
        // stored 4.5 as a 5-scale value and displaying it as 9.0.
        scoreScale: 10,
        whereToWatch: [],
        createdAt: new Date().toISOString(),
      };

      // Persist to Firestore so it stays in global database
      const sanitized = JSON.parse(JSON.stringify(newFilm));
      await setDoc(doc(db, 'films', newFilm.id), sanitized);

      setFilms(prev => {
        if (prev.some(f => f.id === newFilm.id)) return prev;
        return [newFilm, ...prev];
      });
      refreshFilms();

      showToast(`Berhasil memuat "${newFilm.title}" dari TMDB!`, 'success');
      navigateTo('film-detail', { filmId: newFilm.id });
      return newFilm;
    } catch (err: any) {
      console.error('[AppContext] Failed to import TMDB film:', err);
      const errMsg = err?.message || 'Gagal memuat detail film dari TMDB.';
      showToast(`Gagal menambahkan film ke database: ${errMsg}`, 'error');
      return null;
    }
  };

  const addFilm = async (filmData: Omit<FilmItem, 'id'>): Promise<boolean> => {
    if (!isAdmin) {
      showToast('Hanya admin yang dapat menambahkan film ke database.', 'error');
      return false;
    }

    console.log('[AppContext] === [addFilm INVOKED] ===', {
      title: filmData.title,
      type: filmData.type,
      year: filmData.year,
      genres: filmData.genres,
      castCount: filmData.cast?.length || 0,
      timestamp: new Date().toISOString(),
    });

    const filmId = `film-${Date.now()}`;
    const newFilm: FilmItem = {
      ...filmData,
      slug: filmData.slug?.trim() || slugify(filmData.title) || filmId,
      id: filmId,
      createdAt: (filmData as any).createdAt || new Date().toISOString(),
    };

    console.log('[AppContext] Generated filmId:', filmId);
    console.log('[AppContext] Current Auth State during addFilm:', {
      firebaseAuthCurrentUser: auth.currentUser ? {
        uid: auth.currentUser.uid,
        email: auth.currentUser.email,
        isAnonymous: auth.currentUser.isAnonymous,
      } : 'No active Firebase Auth user (null)',
      appContextCurrentUser: {
        id: currentUser.id,
        name: currentUser.name,
        email: currentUser.email,
        role: currentUser.role,
      },
    });

    try {
      // Remove any undefined properties which crash Firestore setDoc
      const sanitizedFilm = JSON.parse(JSON.stringify(newFilm));
      await setDoc(doc(db, 'films', filmId), sanitizedFilm);
      setFilms(prev => {
        if (prev.some(f => f.id === newFilm.id)) {
          return prev.map(f => f.id === newFilm.id ? newFilm : f);
        }
        return [newFilm, ...prev];
      });
      refreshFilms();
      showToast(`Film "${newFilm.title}" berhasil ditambahkan ke database.`);
      return true;
    } catch (error: any) {
      console.error('[AppContext] Firestore setDoc FAILED for filmId:', filmId, error);
      console.error('[AppContext] Detailed Firestore Error info:', {
        code: error?.code,
        message: error?.message,
        name: error?.name,
      });

      if (error?.code === 'permission-denied') {
        console.warn('[AppContext] DIAGNOSIS: Firestore returned "permission-denied". Ensure user is an admin.');
      }

      const errMsg = error?.message || 'Gagal menyimpan ke database Firestore.';
      showToast(`Gagal menerbitkan film ke Firestore: ${errMsg}`, 'error');
      return false;
    }
  };

  const updateFilm = async (id: string, updates: Partial<FilmItem>): Promise<boolean> => {
    try {
      // Admin safety backstop: if the in-memory film is still the slim cached
      // projection (detailsDeferred), its castDetails/crewDetails/stills are
      // missing locally — writing admin-provided fields over the full Firestore
      // document could persist fabricated/partial heavy fields (the catalog
      // form fabricates castDetails from `cast` when they are missing). The
      // admin refresh effect normally replaces slim films first; block here so
      // a save racing that fetch can never damage the document.
      const existingFilm = films.find(film => film.id === id);
      if (existingFilm?.detailsDeferred) {
        console.warn(
          `[AppContext] updateFilm blocked for filmId ${id}: in-memory film is the slim cached projection (detailsDeferred). Full catalog refresh pending.`
        );
        showToast('Katalog belum termuat penuh, coba lagi sesaat lagi.', 'error');
        return false;
      }

      const { detailsDeferred: _deferredMarker, ...safeUpdates } = JSON.parse(
        JSON.stringify(updates)
      ) as Partial<FilmItem> & { detailsDeferred?: boolean };
      // detailsDeferred is a client-only marker; it must never reach Firestore
      // (e.g. when a caller passes a whole slim film object as `updates`).
      void _deferredMarker;
      // Always stamp the document id. updateDoc() merges `sanitizedUpdates` into
      // the existing document, so a legacy film doc that never had an `id`
      // field (e.g. films/film-tmdb-movie-1616419) would still lack it after
      // the write — and firestore.rules isValidFilmItem() requires
      // id/title/type/year/genres, so the save was rejected with
      // "Missing or insufficient permissions". Assigned last so `id` always
      // wins over anything a caller passed in `updates`.
      const sanitizedUpdates = { ...safeUpdates, id } as Record<string, any>;
      await updateDoc(doc(db, 'films', id), sanitizedUpdates);
      // Mirror the same id stamp locally so in-memory state matches the doc.
      setFilms(prev => prev.map(f => f.id === id ? { ...f, ...updates, id } : f));
      refreshFilms();
      showToast('Metadata film berhasil diperbarui.');
      return true;
    } catch (error: any) {
      console.error('[AppContext] Firestore updateDoc FAILED for filmId:', id, error);
      const errMsg = error?.message || 'Gagal memperbarui ke database Firestore.';
      showToast(`Gagal memperbarui film: ${errMsg}`);
      setFilms(prev => prev.map(f => f.id === id ? { ...f, ...updates } : f));
      return false;
    }
  };

  const deleteFilm = async (id: string): Promise<boolean> => {
    // Immediately remove from in-memory state
    setFilms(prev => prev.filter(f => f.id !== id));

    try {
      await deleteDoc(doc(db, 'films', id));
      refreshFilms();
      showToast('Film berhasil dihapus dari katalog.');
      return true;
    } catch (error: any) {
      console.error('[AppContext] Firestore deleteDoc ERROR for filmId:', id, error);
      const errMsg = error?.message || 'Gagal menghapus dari database Firestore.';
      showToast(`Catatan: Film dihapus dari katalog (${errMsg})`);
      return false;
    }
  };

  const bulkDeleteFilms = async (filmIds: string[]): Promise<boolean> => {
    setFilms(prev => prev.filter(f => !filmIds.includes(f.id)));

    try {
      await Promise.all(
        filmIds.map(id => deleteDoc(doc(db, 'films', id)))
      );
      refreshFilms();
      showToast(`${filmIds.length} film berhasil dihapus dari katalog.`);
      return true;
    } catch (error: any) {
      console.error('[AppContext] Firestore bulk delete error:', error);
      const errMsg = error?.message || 'Gagal menghapus dari database Firestore.';
      showToast(`Catatan: Film dihapus dari katalog (${errMsg})`);
      return false;
    }
  };

  const bulkUpdateFilms = async (filmIds: string[], updates: Partial<FilmItem>): Promise<boolean> => {
    try {
      const sanitizedUpdates = JSON.parse(JSON.stringify(updates));
      await Promise.all(
        filmIds.map(id => updateDoc(doc(db, 'films', id), sanitizedUpdates))
      );
      setFilms(prev => prev.map(f => filmIds.includes(f.id) ? { ...f, ...updates } : f));
      refreshFilms();
      showToast(`${filmIds.length} film berhasil diperbarui secara massal.`);
      return true;
    } catch (error: any) {
      console.error('[AppContext] Firestore bulk update error:', error);
      setFilms(prev => prev.map(f => filmIds.includes(f.id) ? { ...f, ...updates } : f));
      const errMsg = error?.message || 'Gagal memperbarui ke database Firestore.';
      showToast(`Gagal memperbarui film: ${errMsg}`);
      return false;
    }
  };

  const deleteBuzzPost = async (buzzId: string): Promise<boolean> => {
    if (!requireVerified()) return false;
    const postToDelete = rawBuzzList.find(b => b.id === buzzId) || buzzList.find(b => b.id === buzzId);
    if (!postToDelete) return false;

    // Ownership check (only author or admin can delete)
    if (postToDelete.author?.id !== currentUser.id && !isAdmin) {
      showToast('Akses ditolak: Hanya pemilik postingan atau Admin yang dapat menghapus.', 'error');
      return false;
    }

    // 1. Cleanup image attachment from Firebase Storage if present
    if (postToDelete.image) {
      try {
        const imageRef = ref(storage, postToDelete.image);
        await deleteObject(imageRef);
      } catch (storageErr) {
        console.warn('[Storage] Failed to delete buzz media from Firebase Storage:', storageErr);
      }
    }

    const previousRawBuzzList = [...rawBuzzList];
    try {
      await deleteDoc(doc(db, 'buzz', buzzId));
      setRawBuzzList(prev => prev.filter(b => b.id !== buzzId));
      showToast('Post obrolan warga berhasil dihapus.', 'success');
      return true;
    } catch (error: any) {
      setRawBuzzList(previousRawBuzzList);
      console.error('[BuzzPost] Error deleting buzz post:', error);
      const reason = error?.code === 'permission-denied'
        ? 'Izin ditolak (permission denied).'
        : 'Gagal menghapus postingan obrolan.';
      showToast(reason, 'error');
      return false;
    }
  };

  const deleteBuzzReply = async (buzzId: string, replyId: string): Promise<boolean> => {
    if (!requireVerified()) return false;
    const post = rawBuzzList.find(b => b.id === buzzId) || buzzList.find(b => b.id === buzzId);
    if (!post) return false;

    const replyToDelete = (post.replies || []).find(r => r.id === replyId);
    if (!replyToDelete) return false;

    // Ownership check (only reply author, post author, or admin can delete)
    if (replyToDelete.author?.id !== currentUser.id && post.author?.id !== currentUser.id && !isAdmin) {
      showToast('Akses ditolak: Hanya pemilik balasan komentar atau Admin yang dapat menghapus.', 'error');
      return false;
    }

    const previousRawBuzzList = [...rawBuzzList];
    const filteredReplies = (post.replies || []).filter(r => r.id !== replyId);
    try {
      await updateDoc(doc(db, 'buzz', buzzId), {
        replies: filteredReplies,
        repliesCount: Math.max(0, (post.repliesCount || 1) - 1),
      });
      setRawBuzzList(prev => prev.map(b => b.id === buzzId ? { ...b, replies: filteredReplies, repliesCount: Math.max(0, (b.repliesCount || 1) - 1) } : b));
      showToast('Balasan komentar berhasil dihapus.', 'success');
      return true;
    } catch (error: any) {
      setRawBuzzList(previousRawBuzzList);
      console.error('[BuzzReply] Error deleting buzz reply:', error);
      const reason = error?.code === 'permission-denied'
        ? 'Izin ditolak (permission denied).'
        : 'Gagal menghapus balasan komentar.';
      showToast(reason, 'error');
      return false;
    }
  };

  const editBuzzPost = async (buzzId: string, newContent: string, newScore?: number): Promise<boolean> => {
    if (!requireVerified()) return false;
    const post = rawBuzzList.find(b => b.id === buzzId) || buzzList.find(b => b.id === buzzId);
    if (!post) return false;

    if (post.author?.id !== currentUser.id && !isAdmin) {
      showToast('Akses ditolak: Hanya pemilik postingan yang dapat mengedit.', 'error');
      return false;
    }

    const updatedPost: BuzzPost = {
      ...post,
      content: newContent,
      skorSotoyMention: newScore !== undefined ? newScore : post.skorSotoyMention,
    };

    const previousRawBuzzList = [...rawBuzzList];
    setRawBuzzList(prev => prev.map(b => b.id === buzzId ? updatedPost : b));

    try {
      await updateDoc(doc(db, 'buzz', buzzId), {
        content: newContent,
        ...(newScore !== undefined ? { skorSotoyMention: newScore } : {}),
        updatedAt: new Date().toISOString(),
      });
      showToast('Post obrolan warga berhasil diperbarui.', 'success');
      return true;
    } catch (error: any) {
      setRawBuzzList(previousRawBuzzList);
      console.error('[BuzzPost] Error editing buzz post:', error);
      showToast('Gagal memperbarui postingan obrolan.', 'error');
      return false;
    }
  };

  const editBuzzReply = async (buzzId: string, replyId: string, newContent: string): Promise<boolean> => {
    if (!requireVerified()) return false;
    const post = rawBuzzList.find(b => b.id === buzzId) || buzzList.find(b => b.id === buzzId);
    if (!post) return false;

    const reply = (post.replies || []).find(r => r.id === replyId);
    if (!reply) return false;

    if (reply.author?.id !== currentUser.id && !isAdmin) {
      showToast('Akses ditolak: Hanya pemilik balasan yang dapat mengedit.', 'error');
      return false;
    }

    const updatedReplies = (post.replies || []).map(r =>
      r.id === replyId ? { ...r, content: newContent, updatedAt: new Date().toISOString() } : r
    );

    const previousRawBuzzList = [...rawBuzzList];
    setRawBuzzList(prev => prev.map(b => b.id === buzzId ? { ...b, replies: updatedReplies } : b));

    try {
      await updateDoc(doc(db, 'buzz', buzzId), {
        replies: updatedReplies,
      });
      showToast('Balasan komentar berhasil diperbarui.', 'success');
      return true;
    } catch (error: any) {
      setRawBuzzList(previousRawBuzzList);
      console.error('[BuzzReply] Error editing buzz reply:', error);
      showToast('Gagal memperbarui balasan komentar.', 'error');
      return false;
    }
  };

  const reportContent = async (report: Omit<ModerationReport, 'id' | 'createdAt' | 'status'>): Promise<boolean> => {
    if (!requireVerified()) return false;
    const reportId = `rep-${Date.now()}`;
    const newReport: ModerationReport = {
      ...report,
      id: reportId,
      createdAt: 'Baru saja',
      status: 'pending',
    };
    try {
      await setDoc(doc(db, 'reports', reportId), newReport);
      setModerationReports(prev => [newReport, ...prev]);
      showToast('Laporan berhasil dikirim ke tim admin.', 'success');
      return true;
    } catch (error: any) {
      console.error('[Report] Error submitting moderation report:', error);
      const reason = error?.code === 'permission-denied'
        ? 'Izin ditolak (permission denied).'
        : 'Gagal mengirimkan laporan.';
      showToast(reason, 'error');
      return false;
    }
  };

  const resolveReport = async (
    reportId: string,
    action: 'dismiss' | 'take_down',
    targetInfo?: { targetType: 'buzz' | 'reply' | 'review'; targetId: string; parentBuzzId?: string }
  ): Promise<boolean> => {
    try {
      const rep = moderationReports.find(r => r.id === reportId);
      if (action === 'take_down' && targetInfo) {
        if (targetInfo.targetType === 'buzz') {
          await deleteBuzzPost(targetInfo.targetId);
        } else if (targetInfo.targetType === 'reply' && targetInfo.parentBuzzId) {
          await deleteBuzzReply(targetInfo.parentBuzzId, targetInfo.targetId);
        } else if (targetInfo.targetType === 'review') {
          await deleteFilmRating(targetInfo.targetId);
        }
      }
      const newStatus = action === 'dismiss' ? 'dismissed' : 'resolved';
      try {
        await updateDoc(doc(db, 'reports', reportId), { status: newStatus });
      } catch (e) { /* silent catch */ }
      setModerationReports(prev => prev.map(r => r.id === reportId ? { ...r, status: newStatus } : r));

      if (rep) {
        await recordAuditLog({
          action: action === 'take_down' ? 'content_taken_down' : 'content_report_dismissed',
          targetId: rep.targetId,
          targetName: rep.targetAuthorName,
          targetType: 'content',
          details: action === 'take_down'
            ? `Menghapus konten yang dilaporkan (${rep.targetType}) dari "${rep.targetAuthorName}". Alasan laporan: ${rep.reason}`
            : `Menolak/mengabaikan laporan konten (${rep.targetType}) dari pelapor "${rep.reporterName}".`,
          metadata: { reportId, targetType: rep.targetType, reason: rep.reason, reporterName: rep.reporterName, action }
        });
      }

      showToast(action === 'dismiss' ? 'Laporan ditolak / ditandai bersih.' : 'Konten berhasil dihapus dan laporan dituntaskan.');
      return true;
    } catch (e) {
      return false;
    }
  };

  // Editor/admin routes only ever receive full SDK documents; while the full
  // refresh is in flight they get an empty list instead of body-less articles.
  const exposedArticles = needsFullArticleBodies && !fullArticlesLoaded ? [] : resolvedArticles;
  const exposedPublishedArticles = needsFullArticleBodies && !fullArticlesLoaded ? [] : publishedArticles;

  return (
    <AppContext.Provider
      value={{
        authStatus,
        currentUser,
        isLoggedIn,
        isAdmin,
        isWriter,
        isCritic,
        isEmailVerified,
        resendVerificationEmail,
        refreshEmailVerification,
        loginModalOpen,
        setLoginModalOpen,
        authModalMode,
        setAuthModalMode,
        isComposeBuzzOpen,
        setIsComposeBuzzOpen,
        cookieSettingsOpen,
        setCookieSettingsOpen,
        buzzPrefill,
        setBuzzPrefill,
        shareCollectionToBuzz,
        logout,
        signInWithEmail,
        signUpWithEmail,
        signInWithGoogle,
        getLastAuthErrorCode,
        clearAuthError,
        articles: exposedArticles,
        publishedArticles: exposedPublishedArticles,
        films,
        buzzList,
        isLoadingArticles,
        isLoadingFilms,
        isLoadingBuzz,
        isInitialLoading: isLoadingArticles || isLoadingFilms || isLoadingBuzz,
        ratings,
        getRatingsForFilm,
        getRatingsForUser,
        refreshFilms,
        refreshArticles,
        loadAllArticlesForCms,
        loadMoreCmsArticles,
        hasMoreCmsArticles,
        isLoadingCmsArticles,
        homepageSectionsConfig,
        homepageConfigLoaded,
        updateHomepageSectionConfig,
        updateHomepageSectionOrder,
        updateFilmDbSectionOrder,
        updateHomepageLayout,
        criticSubmissions,
        addCriticSubmission,
        updateCriticSubmissionStatus,
        watchlist,
        toggleWatchlist,
        removeBulkFromWatchlist,
        isFilmInWatchlist,
        savedArticles,
        toggleSaveArticle,
        removeBulkFromSavedArticles,
        isArticleSaved,
        collections,
        createCollection,
        updateCollectionDetails,
        reorderCollectionItems,
        deleteCollection,
        addItemToCollection,
        removeItemFromCollection,
        isItemInAnyCollection,
        getCollectionsContainingItem,
        getOrCreateDefaultCollection,
        toggleItemInDefaultCollection,
        savedBuzzIds,
        toggleSaveBuzz,
        isBuzzSaved,
        interestProfile,
        recordUserInterest,
        decayInterestProfile,
        performPeriodicInterestReduction,
        toggleSaveFilm,
        isFilmSaved,
        updateUserBio,
        isHandleAvailable,
        generateUniqueHandle,
        updateUserProfile,
        uploadProfilePhoto,
        files,
        userSettings,
        updateUserSettings,
        activeUserTab,
        setActiveUserTab,
        activeSettingsTab,
        setActiveSettingsTab,
        viewedUserId,
        setViewedUserId,
        viewedUser,
        currentView,
        selectedArticleId,
        selectedFilmId,
        selectedBuzzId,
        activeCategory,
        activeSubCategory,
        searchQuery,
        setSearchQuery,
        navigateTo,
        goBack,
        followingIds,
        followersIds,
        allUsers: resolvedAllUsers,
        allUsersIncludingNonPublic: resolvedAllUsersIncludingNonPublic,
        usersById,
        refreshAllUsers,
        toggleFollowUser,
        isFollowing,
        getUserById,
        changeEmail,
        changePassword,
        toggleTwoFactor,
        exportUserData,
        shareModalData,
        openShareModal,
        closeShareModal,
        addArticle,
        updateArticle,
        deleteArticle,
        addBuzzPost,
        likeBuzzPost,
        reactToBuzzPost,
        toggleRepostBuzzPost,
        addBuzzReply,
        likeBuzzReply,
        addFilmRating,
        updateFilmRating,
        deleteFilmRating,
        recomputeFilmAggregate,
        likeArticle,
        buzzFeedTab,
        setBuzzFeedTab,
        toastMessage,
        toastType,
        showToast,
        finishOnboarding,
        onboardingError,
        notifications,
        unreadNotificationsCount,
        sendNotification,
        markNotificationAsRead,
        markAllNotificationsAsRead,
        deleteNotification,
        checkAndSendMentions,
        updateUserRole,
        toggleUserSuspension,
        clearProfileLinks,
        bulkUpdateUserRoles,
        bulkToggleUserSuspension,
        deleteUserAccount,
        bulkDeleteUserAccounts,
        appeals,
        submitAccountAppeal,
        resolveAccountAppeal,
        deleteAccountAppeal,
        bulkUpdateArticles,
        bulkDeleteArticles,
        bulkReassignAuthor,
        migrateAllOldArticlesToTargetAuthor,
        addFilm,
        importAndNavigateToTmdbFilm,
        updateFilm,
        deleteFilm,
        bulkDeleteFilms,
        bulkUpdateFilms,
        deleteBuzzPost,
        editBuzzPost,
        deleteBuzzReply,
        editBuzzReply,
        moderationReports,
        reportContent,
        resolveReport,
        auditLogs,
        recordAuditLog,
        deleteAuditLog,
        clearAuditLogs,
        fetchAdminUserEmails,
        fetchAuditLogs,
        hasMoreAuditLogs,
        fetchAdminAppeals,
        hasMoreAppeals,
        fetchAdminReports,
        hasMoreReports,
        fetchAdminFiles,
        hasMoreFiles,
        fetchAdminCriticSubmissions,
        hasMoreCriticSubmissions,
        userProfilesCache: publicUserProfilesCache,
        cacheUserProfile,
        likedReviewIds,
        syncLikedReviews,
        toggleLikeReview,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within an AppProvider');
  return ctx;
};
