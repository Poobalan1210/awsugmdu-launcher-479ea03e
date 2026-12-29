import type { User } from '@/lib/types';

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
  // Volunteers run events and review submissions, but can't give roles or set
  // points, or see members' contact details. The API enforces the same.
  const isVolunteer = has('volunteer');

  return {
    isAdmin,
    isSpeaker,
    isJudge,
    isSocialTeam,
    isTeam: isAdmin || isVolunteer,
    canOpenAdmin: isAdmin || isVolunteer || isSpeaker || isJudge || isSocialTeam,
  };
}
