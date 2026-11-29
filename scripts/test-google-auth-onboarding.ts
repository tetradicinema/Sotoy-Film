import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  decideGoogleAuthAction,
  isPublicProfile,
  normalizeAuthMode,
  shouldForceOnboarding,
  shouldPrefillExistingOnboardingProfile,
} from '../src/utils/authFlow.ts';
import { resolveAuthor, UNAVAILABLE_AUTHOR } from '../src/utils/resolveAuthor.ts';

let passed = 0;
let failed = 0;

const check = (name: string, condition: boolean) => {
  if (condition) {
    passed++;
    console.log(`✓ ${name}`);
  } else {
    failed++;
    console.error(`✗ ${name}`);
  }
};

const SRC = fileURLToPath(new URL('../src', import.meta.url));
const appContext = readFileSync(`${SRC}/context/AppContext.tsx`, 'utf8');
const loginModal = readFileSync(`${SRC}/components/Modals/LoginModal.tsx`, 'utf8');

console.log('Running Google Auth / Onboarding Decision Tests...\n');

// 1. Login + no doc -> reject; never create a user doc.
const missingLogin = decideGoogleAuthAction({
  mode: 'login',
  userDocExists: false,
  isNewAuthUser: true,
});
check('login + no users/{uid} doc rejects', missingLogin.action === 'reject');
check(
  'login + no doc deletes the just-created Auth user',
  missingLogin.action === 'reject' && missingLogin.deleteAuthUser === true
);
check(
  'login + no doc for an existing Auth user only signs out',
  (() => {
    const d = decideGoogleAuthAction({ mode: 'login', userDocExists: false, isNewAuthUser: false });
    return d.action === 'reject' && d.deleteAuthUser === false;
  })()
);

// 2. Login + doc -> ok.
check(
  'login + existing doc logs in without onboarding',
  (() => {
    const d = decideGoogleAuthAction({
      mode: 'login',
      userDocExists: true,
      hasFinishedOnboarding: true,
    });
    return d.action === 'login' && d.forceOnboarding === false;
  })()
);

// 3. Register + no doc -> create with onboarding false and no Google identity.
const registerNew = decideGoogleAuthAction({
  mode: 'register',
  userDocExists: false,
  isNewAuthUser: true,
});
check('register + no doc creates a profile for onboarding', registerNew.action === 'create_for_onboarding');
check(
  'new Google register starts with flag false, blank name and pending handle',
  /name:\s*''/.test(appContext) &&
    /hasFinishedOnboarding:\s*false/.test(appContext) &&
    /pending_\$\{uid\.slice\(0, 8\)\}/.test(appContext) &&
    !/name:\s*fbUser\.displayName/.test(appContext.slice(appContext.indexOf('create_for_onboarding')))
);

// 4. Register + doc -> ok (no duplicate, no forced onboarding unless flag false).
check(
  'register + existing doc logs in without duplicating',
  (() => {
    const d = decideGoogleAuthAction({
      mode: 'register',
      userDocExists: true,
      hasFinishedOnboarding: true,
    });
    return d.action === 'login' && d.forceOnboarding === false;
  })()
);
check(
  'register + existing unfinished doc resumes onboarding',
  (() => {
    const d = decideGoogleAuthAction({
      mode: 'register',
      userDocExists: true,
      hasFinishedOnboarding: false,
    });
    return d.action === 'login' && d.forceOnboarding === true;
  })()
);

// 5. Legacy flag undefined -> not forced into onboarding and keeps stored values.
check('legacy undefined flag is not forced into onboarding', shouldForceOnboarding(undefined) === false);
check(
  'legacy user may keep stored onboarding values',
  shouldPrefillExistingOnboardingProfile({ hasFinishedOnboarding: undefined }) === true
);
check(
  'new user with flag false gets blank onboarding fields',
  shouldPrefillExistingOnboardingProfile({ hasFinishedOnboarding: false }) === false
);

// 6. Public-profile visibility is strict-false only.
check('isPublicProfile(false) hides pending onboarding', isPublicProfile({ hasFinishedOnboarding: false }) === false);
check('isPublicProfile(true) stays public', isPublicProfile({ hasFinishedOnboarding: true }) === true);
check('isPublicProfile(undefined legacy flag) stays public', isPublicProfile({ hasFinishedOnboarding: undefined }) === true);
check('isPublicProfile(missing flag) stays public', isPublicProfile({}) === true);

const profileUsers = [
  { id: 'me', hasFinishedOnboarding: false },
  { id: 'other-pending', hasFinishedOnboarding: false },
  { id: 'finished', hasFinishedOnboarding: true },
  { id: 'legacy' },
];
const publicUsers = profileUsers.filter(user => user.id === 'me' || isPublicProfile(user));
check('users-list filter keeps the signed-in user even while pending', publicUsers.some(u => u.id === 'me'));
check('users-list filter drops other pending users', !publicUsers.some(u => u.id === 'other-pending'));
check('users-list filter keeps finished and legacy users', publicUsers.some(u => u.id === 'finished') && publicUsers.some(u => u.id === 'legacy'));

check(
  'embedded pending handle falls back to the unavailable-user display',
  resolveAuthor({ id: 'pending', name: '', handle: '@pending_abc12345' }, new Map<string, any>()) === UNAVAILABLE_AUTHOR
);
check(
  'live non-public user falls back to the unavailable-user display',
  resolveAuthor(
    { id: 'pending', name: 'Stored Name', handle: '@pending_abc12345' },
    new Map<string, any>([['pending', { id: 'pending', name: '', handle: '@pending_abc12345', hasFinishedOnboarding: false }]])
  ) === UNAVAILABLE_AUTHOR
);

const resolveAuthorSrc = readFileSync(`${SRC}/utils/resolveAuthor.ts`, 'utf8');
const userPageSrc = readFileSync(`${SRC}/components/Pages/UserPage.tsx`, 'utf8');
check('AppContext exposes the centrally filtered public list', appContext.includes('user.id === currentUser?.id || isPublicProfile(user)'));
check('admin screens keep an unfiltered list', appContext.includes('allUsersIncludingNonPublic: resolvedAllUsersIncludingNonPublic'));
check('usersById masks non-public users for non-admins', appContext.includes('isAdmin || user.id === currentUser?.id || isPublicProfile(user)'));
check('author resolver falls back for non-public live users', resolveAuthorSrc.includes('if (!allowNonPublic && !isPublicProfile(liveUser))'));
check('admins can bypass the author fallback in moderation', readFileSync(`${SRC}/components/Admin/AdminModeration.tsx`, 'utf8').includes('resolveAuthor(buzz.author, usersById, true)'));
check('notification sender fallback never exposes raw pending data', readFileSync(`${SRC}/components/Common/NotificationBell.tsx`, 'utf8').includes('const useUnavailable = !isSystemSender && !hasResolvedIdentity && !liveUser;'));
check('embedded article authors are checked before reuse', readFileSync(`${SRC}/hooks/useDynamicArticleAuthor.ts`, 'utf8').includes('const canUseEmbeddedAuthor'));
check('film SEO schema uses resolved reviewer names', readFileSync(`${SRC}/components/Pages/FilmDetailPage.tsx`, 'utf8').includes('reviews: resolvedFilmReviews.slice(0, 5).map'));
check('/user/:id hides non-public targets from non-owners/non-admins', userPageSrc.includes('!isPublicProfile(fetchedTarget)'));

// Modal mode wiring and persisted redirect mode.
check('both Google controls pass their mode', (loginModal.match(/signInWithGoogle\(isSignUp \? 'register' : 'login'\)/g) ?? []).length === 2);
check('the exact unregistered-account message is shown', appContext.includes("'Akun belum terdaftar. Silakan daftar terlebih dahulu.'"));
check('redirect mode is persisted before auth starts', appContext.includes('writeGoogleAuthMode(mode);'));
check('auth mode defaults to login for unknown values', normalizeAuthMode(undefined) === 'login' && normalizeAuthMode('register') === 'register');

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
