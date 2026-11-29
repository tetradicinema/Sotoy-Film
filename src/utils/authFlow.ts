export type AuthMode = 'login' | 'register';

export const GOOGLE_AUTH_MODE_KEY = 'sotoy_google_auth_mode';

/** A profile is public unless it explicitly still has the pending-onboarding flag. */
export function isPublicProfile(user?: { hasFinishedOnboarding?: unknown } | null): boolean {
  return user?.hasFinishedOnboarding !== false;
}

export interface GoogleAuthDecisionInput {
  mode: AuthMode;
  userDocExists: boolean;
  hasFinishedOnboarding?: unknown;
  /** Firebase Auth `additionalUserInfo.isNewUser`, not Firestore state. */
  isNewAuthUser?: boolean;
}

export type GoogleAuthDecision =
  | { action: 'login'; forceOnboarding: boolean }
  | { action: 'reject'; deleteAuthUser: boolean }
  | { action: 'create_for_onboarding' };

/** Only an explicit `false` forces onboarding; legacy undefined counts as finished. */
export function shouldForceOnboarding(flag: unknown): boolean {
  return flag === false;
}

/**
 * Google login/register decision. A missing users/{uid} document is never a
 * login; only the register flow may create one, and it starts un-onboarded.
 */
export function decideGoogleAuthAction(input: GoogleAuthDecisionInput): GoogleAuthDecision {
  if (!input.userDocExists) {
    if (input.mode === 'login') {
      return { action: 'reject', deleteAuthUser: input.isNewAuthUser === true };
    }
    return { action: 'create_for_onboarding' };
  }

  return {
    action: 'login',
    forceOnboarding: shouldForceOnboarding(input.hasFinishedOnboarding),
  };
}

export function normalizeAuthMode(value: unknown): AuthMode {
  return value === 'register' ? 'register' : 'login';
}

interface SimpleStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const sessionStore = (): SimpleStorage | null => {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
};

/** Persist the modal mode before a possible redirect so the result keeps it. */
export function writeGoogleAuthMode(mode: AuthMode): void {
  sessionStore()?.setItem(GOOGLE_AUTH_MODE_KEY, mode);
}

export function readGoogleAuthMode(): AuthMode | null {
  const raw = sessionStore()?.getItem(GOOGLE_AUTH_MODE_KEY);
  return raw === 'login' || raw === 'register' ? raw : null;
}

export function clearGoogleAuthMode(): void {
  sessionStore()?.removeItem(GOOGLE_AUTH_MODE_KEY);
}

/**
 * New accounts (strict `hasFinishedOnboarding === false`) start the wizard
 * with empty name/handle fields. Existing users reopening onboarding may keep
 * their real stored values; legacy users without the flag are existing users.
 */
export function shouldPrefillExistingOnboardingProfile(user?: {
  hasFinishedOnboarding?: unknown;
} | null): boolean {
  return !shouldForceOnboarding(user?.hasFinishedOnboarding);
}
