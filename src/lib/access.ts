import type { User } from '@/data/mockData';

/**
 * What a member may open in the admin console.
 *
 * `role` holds only one value, so a member with several community roles (a
 * speaker who also judges, say) is read from the full list as well.
 */
export function getAccess(user: User | null | undefined) {
  const has = (role: string) =>
    user?.role === role || !!user?.communityRoles?.some((r) => r === role);

  const isAdmin = has('organiser') || has('admin');
  const isSpeaker = has('speaker');
  const isJudge = has('judge');
  const isSocialTeam = has('social_media');

  return {
    isAdmin,
    isSpeaker,
    isJudge,
    isSocialTeam,
    canOpenAdmin: isAdmin || isSpeaker || isJudge || isSocialTeam,
  };
}
