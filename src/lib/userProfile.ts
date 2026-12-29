import { callApi, changedWithin, readList } from './api';
import { User } from '@/lib/types';
import { isOrganiserEmail } from './adminUtils';
import { matchesSlug } from './profileSlug';

export interface CreateUserProfileData {
  userId: string;
  email: string;
  name: string;
  avatar?: string;
  bio?: string;
  // Optional: a profile recovered at sign-in (see AuthContext) has no signup
  // answers yet. The edit-profile dialog infers it until the member picks one.
  userType?: 'student' | 'professional';
  meetupEmail?: string;
  collegeName?: string;
  collegeCity?: string;
  isCollegeChamp?: boolean;
  champCollegeId?: string;
  isCloudClub?: boolean;
  cloudClubId?: string;
  designation?: string;
  companyName?: string;
  companyCity?: string;
  country?: string;
  linkedIn?: string;
  github?: string;
  twitter?: string;
  meetupVerified?: boolean;
  meetupVerificationStatus?: string;
  hideFromLeaderboard?: boolean;
}

// User IDs whose profile row this browser tab has created or is creating.
// POST /users overwrites an existing row, so AuthContext checks this before
// recovering a "missing" profile: the 404 may only be a read lagging the signup
// write (DynamoDB reads are eventually consistent), and a second POST would
// replace the full signup profile with a bare one.
const profilesCreatedThisSession = new Set<string>();

export async function createUserProfile(
  data: CreateUserProfileData
): Promise<{ success: boolean; userId: string; user?: User }> {
  // Recorded before the request so a concurrent recovery in this tab backs off
  // while the write is in flight; cleared again if the write fails.
  profilesCreatedThisSession.add(data.userId);
  try {
    return await callApi('/users', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  } catch (error) {
    profilesCreatedThisSession.delete(data.userId);
    throw error;
  }
}

export function hasCreatedProfileThisSession(userId: string): boolean {
  return profilesCreatedThisSession.has(userId);
}

export async function getUserProfile(userId: string): Promise<User> {
  return callApi(`/users/${userId}`, {
    method: 'GET',
  });
}

export async function updateUserProfile(userId: string, data: Partial<CreateUserProfileData>): Promise<{ success: boolean; user: User }> {
  return callApi(`/users/${userId}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}

/** Verified, approved, or given the older signup or Meetup award. */
export function isMeetupVerified(user: Partial<User>): boolean {
  return !!user.meetupVerified
    || user.meetupVerificationStatus === 'approved'
    || !!user.pointActivities?.some((pa) =>
      ['signup', 'meetup_verification'].includes(pa.type) || pa.reason?.toLowerCase().includes('meetup'))
    || isOrganiserEmail(user.email ?? '');
}

type ApiUser = User & { userId?: string; profilePicture?: string };

async function listUsers(query: string, read: typeof readList = callApi): Promise<User[]> {
  const { users } = await read<{ users?: ApiUser[] }>(`/users?${query}`);
  return (users ?? []).map((user) => ({
    ...user,
    id: user.userId || user.id,
    avatar: user.avatar || user.profilePicture,
    meetupVerified: isMeetupVerified(user),
  }));
}

/**
 * Every member, without their point and activity history. For the admin pages;
 * anywhere else, ask for just the members needed with getMembers.
 */
export const getAllUsers = () => listUsers('view=summary', readList);

/** These members, in batches of the 100 the API allows. */
export async function getMembers(ids: string[]): Promise<User[]> {
  const wanted = [...new Set(ids.filter(Boolean))];
  const batches = Array.from({ length: Math.ceil(wanted.length / 100) }, (_, i) => wanted.slice(i * 100, (i + 1) * 100));
  const found = await Promise.all(batches.map((batch) => listUsers(`ids=${batch.map(encodeURIComponent).join(',')}`)));
  return found.flat().filter((user) => wanted.includes(user.id));
}

export const membersQuery = (ids: string[]) => {
  const wanted = [...new Set(ids.filter(Boolean))].sort();
  return { queryKey: ['members', wanted], queryFn: () => getMembers(wanted), staleTime: 60_000 };
};

/** The full profile behind a /u/ link, or null if there is none. */
export async function getUserBySlug(slug: string): Promise<User | null> {
  const users = await listUsers(`slug=${encodeURIComponent(slug)}`);
  const match = users.find((user) => matchesSlug(slug, user.name, user.id));
  return match ? { ...(await getUserProfile(match.id)), id: match.id } : null;
}

export interface LeaderboardEntry {
  id: string;
  name: string;
  avatar?: string;
  points: number;
  badgeCount: number;
  /** Position by points, from 1. */
  rank: number;
}

type LeaderboardResponse = { users?: (User & { userId?: string; badgeCount?: number })[] };

/**
 * The copy of the leaderboard kept near visitors (api/leaderboard.js), or null
 * to ask the API instead. The copy can be 11 minutes old, so someone who just
 * changed something, such as hiding themselves, isn't shown it.
 */
async function nearbyLeaderboard(limit?: number): Promise<LeaderboardResponse | null> {
  if (!import.meta.env.PROD || (limit && limit !== 10) || changedWithin(12 * 60_000)) return null;
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 4000);
  try {
    const response = await fetch(`/api/leaderboard${limit ? `?limit=${limit}` : ''}`, { signal: timeout.signal });
    const body = response.ok ? await response.json() : null;
    return Array.isArray(body?.users) ? body : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Members by points, highest first, without anyone hidden from the leaderboard. */
export async function getLeaderboard(limit?: number): Promise<LeaderboardEntry[]> {
  const response = await nearbyLeaderboard(limit)
    ?? await callApi<LeaderboardResponse>(`/users?view=leaderboard${limit ? `&limit=${limit}` : ''}`);
  // Sorted and ranked again here: an API without this view returns every
  // member, unsorted and with hidden members included.
  return (response.users ?? [])
    .filter((u) => !u.hideFromLeaderboard)
    .sort((a, b) => (b.points || 0) - (a.points || 0) || String(a.name).localeCompare(String(b.name)))
    .slice(0, limit)
    .map((u, index) => ({
      id: u.userId || u.id,
      name: u.name || 'Member',
      avatar: u.avatar,
      points: u.points || 0,
      badgeCount: u.badgeCount ?? u.badges?.length ?? 0,
      rank: index + 1,
    }));
}

export const leaderboardQuery = { queryKey: ['leaderboard'], queryFn: () => getLeaderboard() };

export async function deleteUserProfile(userId: string): Promise<{ success: boolean; message: string }> {
  return callApi(`/users/${userId}`, {
    method: 'DELETE',
  });
}
