import { DEFAULT_AVATAR } from '../data/mockData';
import { User, UserRole } from '../types';
import { isPublicProfile } from './authFlow';

/**
 * Existing anonymous/deleted-user label reused when an embedded author cannot
 * be shown publicly. Never exposes a pending handle or empty name.
 */
export const UNAVAILABLE_AUTHOR = {
  id: 'unavailable-user',
  name: 'Pengguna Sotoy',
  handle: '@anonymous',
  avatar: DEFAULT_AVATAR,
  role: 'warga_sotoy' as const,
};

export interface EmbeddedAuthorLike {
  id?: string;
  name?: string;
  handle?: string;
  avatar?: string;
  role?: UserRole | string;
  hasFinishedOnboarding?: unknown;
}

/**
 * Resolves live user profile data for embedded author/user objects at render time.
 * If the user exists in `usersById`, returns the live name, handle, avatar, and role.
 * Pending-onboarding users resolve to the shared unavailable/deleted-user display.
 * Otherwise returns the original embedded values unchanged as fallback.
 *
 * Client-side only; performs zero Firestore writes.
 */
export function resolveAuthor<T extends EmbeddedAuthorLike>(
  embedded: T | undefined | null,
  usersById: Map<string, User> | Record<string, User>,
  allowNonPublic = false
): T | typeof UNAVAILABLE_AUTHOR | undefined | null {
  if (!embedded) {
    return embedded;
  }

  const embeddedHasPendingIdentity =
    (typeof embedded.handle === 'string' && embedded.handle.startsWith('@pending_')) ||
    !embedded.name?.trim();

  if (!allowNonPublic && (!isPublicProfile(embedded) || embeddedHasPendingIdentity)) {
    return UNAVAILABLE_AUTHOR;
  }

  const liveUser = embedded.id
    ? (usersById instanceof Map ? usersById.get(embedded.id) : usersById[embedded.id])
    : undefined;

  if (!liveUser) {
    return embedded;
  }

  if (!allowNonPublic && !isPublicProfile(liveUser)) {
    return UNAVAILABLE_AUTHOR;
  }

  return {
    ...embedded,
    name: liveUser.name || embedded.name,
    handle: liveUser.handle || embedded.handle,
    avatar: liveUser.avatar || embedded.avatar,
    role: (liveUser.role as any) || embedded.role,
  };
}
