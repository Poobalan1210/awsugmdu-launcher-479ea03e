// What the public may see of a member, and the name on their posts.
//
// Master copy: lambda/shared/. Run `npm run sync` in lambda/ after editing.
const { GetCommand } = require('@aws-sdk/lib-dynamodb');

const USERS = () => process.env.USERS_TABLE_NAME || 'awsug-users';

// Only these leave the API for anyone but the member and organisers. A new
// field on a profile stays private until it is added here.
const PUBLIC_USER_FIELDS = [
  'userId', 'name', 'avatar', 'profilePicture', 'bio', 'designation', 'company', 'companyName', 'collegeName', 'userType',
  'linkedIn', 'github', 'twitter', 'points', 'rank', 'badges', 'joinedDate', 'hideFromLeaderboard', 'profileSlug',
  'isCollegeChamp', 'champCollegeId', 'isCloudClub', 'cloudClubId',
];

/** Same rule the site applies: verified, approved, or an older signup/Meetup award. */
function isMeetupVerified(user) {
  return !!user.meetupVerified
    || user.meetupVerificationStatus === 'approved'
    || (user.pointActivities || []).some((pa) =>
      pa.type === 'signup' || pa.type === 'meetup_verification' ||
      String(pa.reason || '').toLowerCase().includes('meetup'));
}

/** A link to someone's membership of this group on Meetup (group 36938462). */
const isMembershipUrl = (url) => /^https:\/\/(www\.)?meetup\.com\/(\S+\/)?members\/\d+\/group\/36938462(\/|\?|$)/i.test(String(url || ''));

function publicUser(user) {
  if (!user) return user;
  const out = { meetupVerified: isMeetupVerified(user) };
  for (const field of PUBLIC_USER_FIELDS) if (user[field] !== undefined) out[field] = user[field];
  return out;
}

/** The name and photo to put on something this member writes, from their profile. */
async function authorOf(docClient, userId) {
  const { Item } = await docClient.send(new GetCommand({ TableName: USERS(), Key: { userId } }));
  return Item ? { userId, userName: Item.name || 'Member', userAvatar: Item.avatar || Item.profilePicture || '' } : null;
}

/** The end of a member's profile link. The same rule as the site's src/lib/profileSlug.ts. */
function profileSlug(name, userId) {
  const nameSlug = String(name || '').toLowerCase().trim()
    .replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  let hash = 0;
  for (const char of Array.from({ length: userId.length }, (_, i) => userId.charCodeAt(i))) hash = ((hash << 5) - hash + char) | 0;
  return `${nameSlug}-${Math.abs(hash).toString(16).slice(0, 4).padStart(4, '0')}`;
}

/**
 * The profile fields the users table's indexes read: the member's link, and
 * a mark that puts them on the leaderboard unless they are hidden.
 */
function indexFields(user) {
  return { profileSlug: profileSlug(user.name, user.userId), leaderboard: user.hideFromLeaderboard ? undefined : 'all' };
}

module.exports = { PUBLIC_USER_FIELDS, publicUser, isMeetupVerified, isMembershipUrl, authorOf, profileSlug, indexFields };
