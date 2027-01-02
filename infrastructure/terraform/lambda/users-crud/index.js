const crypto = require('crypto');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand, GetCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { withAccess } = require('./shared/access');
const { callerId, callerIsAdmin } = require('./shared/verify-auth');
const { scanAll, queryAll, batchGet } = require('./shared/db');
const { changePoints, withHistory, baseOf, redeemableOf } = require('./shared/points');
const { publicUser, isMeetupVerified, profileSlug, indexFields, isMembershipUrl } = require('./shared/people');
const stages = require('./shared/stages');
const { deleteAccount } = require('./delete-account');
const { safeMessage } = require('./shared/errors');

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({ region: process.env.AWS_REGION }));

const USERS_TABLE = process.env.USERS_TABLE_NAME || 'awsug-users';
const COLLEGES_TABLE = process.env.COLLEGES_TABLE_NAME || 'awsug-colleges';
const CLOUD_CLUBS_TABLE = process.env.CLOUD_CLUBS_TABLE_NAME || 'awsug-cloud_clubs';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
};

// What anyone may see of a member is the list in shared/people.js. The member
// and organisers get the whole profile.

// What a member may write on their own profile. Points, badges and roles are
// awarded by organisers or by the server.
const MEMBER_FIELDS = [
  'name', 'avatar', 'bio', 'designation', 'company', 'companyName', 'companyCity', 'country', 'collegeName', 'collegeCity',
  'linkedIn', 'github', 'twitter', 'meetupEmail', 'userType',
];
const AFFILIATION_FIELDS = ['isCollegeChamp', 'champCollegeId', 'isCloudClub', 'cloudClubId'];
const ORGANISER_FIELDS = [...MEMBER_FIELDS, ...AFFILIATION_FIELDS, 'rank', 'badges', 'role', 'meetupVerified', 'meetupVerificationStatus', 'hideFromLeaderboard'];

const VERIFICATION_BONUS = 100;

const respond = (statusCode, body) => ({ statusCode, headers: corsHeaders, body: JSON.stringify(body) });
const parseBody = (body) => (typeof body === 'string' ? JSON.parse(body) : body) || {};
const pick = (from, fields) => Object.fromEntries(fields.filter((f) => from[f] !== undefined).map((f) => [f, from[f]]));

async function readUser(userId) {
  return (await docClient.send(new GetCommand({ TableName: USERS_TABLE, Key: { userId }, ConsistentRead: true }))).Item || null;
}

const handleRequest = async (event) => {
  console.log('Request:', event.httpMethod, event.path || event.resource);
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers: corsHeaders, body: '' };

  // Who may call each route is in shared/access.js.
  try {
    const userId = event.pathParameters?.userId;
    switch (event.httpMethod) {
      case 'GET': return userId ? await getUser(userId, event) : await listUsers(event);
      case 'POST': return await createUser(event);
      case 'PUT': return await updateUser(userId, event);
      case 'DELETE': return await deleteUser(userId, event);
      default: return respond(405, { error: 'Method not allowed' });
    }
  } catch (error) {
    console.error('Error:', error);
    return respond(500, { error: safeMessage(error) });
  }
};

const maySeeAll = async (event, userId) => callerId(event) === userId || callerIsAdmin(event);

/** Anyone may see what a member did, but not who approved it or what they ordered. */
function publicHistory(user) {
  const shown = (list) => (list || []).map(({ awardedBy, reviewedBy, orderId, prizeCode, ...entry }) => entry);
  return {
    activities: shown((user.activities || []).filter((a) => a.type !== 'store_redeemed')),
    pointActivities: shown(user.pointActivities),
  };
}

async function getUser(userId, event) {
  const found = await readUser(userId);
  if (!found) return respond(404, { error: 'User not found' });
  const user = await withHistory(docClient, found);
  return respond(200, (await maySeeAll(event, userId)) ? user : { ...publicUser(user), ...publicHistory(user) });
}

/**
 * A member without their point and activity history. The history is most of the
 * table's size and no list shows it; one member's is in GET /users/{userId}.
 */
function toSummary(user) {
  const { pointActivities, activities, ...summary } = user;
  return { ...summary, meetupVerified: isMeetupVerified(user) };
}

/** Members by points, highest first, with only what the leaderboard shows. */
function toLeaderboard(users, limit) {
  const ranked = users
    .filter((u) => !u.hideFromLeaderboard)
    .sort((a, b) => (b.points || 0) - (a.points || 0) || String(a.name).localeCompare(String(b.name)))
    .map((u, index) => ({
      userId: u.userId,
      name: u.name,
      avatar: u.avatar,
      points: u.points || 0,
      badgeCount: Array.isArray(u.badges) ? u.badges.length : 0,
      rank: index + 1,
    }));
  return limit > 0 ? ranked.slice(0, limit) : ranked;
}

const usersBySlug = (slug) => (stages.userIndexes()
  ? queryAll(docClient, {
    TableName: USERS_TABLE,
    IndexName: 'slug-index',
    KeyConditionExpression: 'profileSlug = :slug',
    ExpressionAttributeValues: { ':slug': slug },
  }).then((found) => Promise.all(found.map((u) => readUser(u.userId)))).then((users) => users.filter(Boolean))
  : scanAll(docClient, { TableName: USERS_TABLE }).then((users) => users.filter((u) => profileSlug(u.name, u.userId) === slug)));

/**
 * The only fields toLeaderboard reads. The history left out is most of each
 * record, and receiving and unpacking it was most of the request's time.
 */
const LEADERBOARD_FIELDS = {
  ProjectionExpression: 'userId, #name, avatar, points, badges, hideFromLeaderboard',
  ExpressionAttributeNames: { '#name': 'name' }, // "name" is a DynamoDB reserved word
};

const leaderboardUsers = () => (stages.userIndexes()
  ? queryAll(docClient, {
    TableName: USERS_TABLE,
    IndexName: 'leaderboard-index',
    KeyConditionExpression: 'leaderboard = :all',
    ExpressionAttributeValues: { ':all': 'all' },
    ScanIndexForward: false,
    ...LEADERBOARD_FIELDS,
  })
  : scanAll(docClient, { TableName: USERS_TABLE, ...LEADERBOARD_FIELDS }));

/**
 * GET /users                             everyone, without point and activity history
 * GET /users?view=summary                the same
 * GET /users?ids=a,b,c                   those members (up to 100)
 * GET /users?slug=name-1a2b              the member with that profile link
 * GET /users?view=leaderboard[&limit=N]  ranked, leaderboard fields only
 */
async function listUsers(event) {
  const { view, limit, ids, slug } = event.queryStringParameters || {};
  if (view === 'leaderboard') {
    const users = toLeaderboard(await leaderboardUsers(), Number.parseInt(limit, 10));
    return respond(200, { users, count: users.length });
  }

  let found;
  if (slug) {
    found = await usersBySlug(slug);
  } else if (ids !== undefined) {
    const wanted = [...new Set(ids.split(',').map((id) => id.trim()).filter(Boolean))];
    if (wanted.length > 100) return respond(400, { error: 'Ask for at most 100 members at a time.' });
    found = await batchGet(docClient, USERS_TABLE, wanted.map((userId) => ({ userId })));
  } else {
    found = await scanAll(docClient, { TableName: USERS_TABLE });
  }
  // Organisers keep the full records: the admin members tab, Meetup
  // verification and hackathon judging all need contact details.
  const full = await callerIsAdmin(event);
  const users = found.map((u) => (full ? toSummary(u) : publicUser(u)));
  return respond(200, { users, count: users.length });
}

/** The update that writes these fields, keeping the indexes' fields in step. */
async function saveFields(user, fields) {
  const next = { ...fields, ...indexFields({ ...user, ...fields }), updatedAt: new Date().toISOString() };
  const set = Object.entries(next).filter(([, v]) => v !== undefined);
  const remove = Object.keys(next).filter((k) => next[k] === undefined);
  const result = await docClient.send(new UpdateCommand({
    TableName: USERS_TABLE,
    Key: { userId: user.userId },
    UpdateExpression: `SET ${set.map(([k]) => `#${k} = :${k}`).join(', ')}${remove.length ? ` REMOVE ${remove.map((k) => `#${k}`).join(', ')}` : ''}`,
    ConditionExpression: 'attribute_exists(userId)',
    ExpressionAttributeNames: Object.fromEntries(Object.keys(next).map((k) => [`#${k}`, k])),
    ExpressionAttributeValues: Object.fromEntries(set.map(([k, v]) => [`:${k}`, v])),
    ReturnValues: 'ALL_NEW',
  }));
  return result.Attributes;
}

async function createUser(event) {
  const body = parseBody(event.body);
  const organiser = await callerIsAdmin(event);
  if (!organiser && body.userId && body.userId !== callerId(event)) {
    return respond(403, { error: 'You can only create your own profile.' });
  }
  // A member only ever creates their own profile, with the email Cognito
  // holds for them, and without organiser-only fields.
  const userId = organiser ? body.userId : callerId(event);
  const email = organiser ? body.email : event.verifiedClaims.email || body.email;
  // Signup is where a member picks their own College Champ or Cloud Club.
  const fields = pick(body, organiser ? ORGANISER_FIELDS : [...MEMBER_FIELDS, ...AFFILIATION_FIELDS]);
  if (!userId || !email || !fields.name) return respond(400, { error: 'Missing required fields: userId, email, name' });

  const now = new Date().toISOString();
  let user = {
    role: 'member',
    rank: 0,
    badges: [],
    meetupVerified: false,
    meetupVerificationStatus: 'pending',
    ...fields,
    userId,
    email,
    points: 0,
    redeemablePoints: 0,
    pointActivities: [],
    activities: [],
    joinedDate: now,
    createdAt: now,
    updatedAt: now,
  };
  Object.assign(user, indexFields(user));
  if (user.leaderboard === undefined) delete user.leaderboard;
  try {
    await docClient.send(new PutCommand({ TableName: USERS_TABLE, Item: user, ConditionExpression: 'attribute_not_exists(userId)' }));
  } catch (error) {
    if (error.name !== 'ConditionalCheckFailedException') throw error;
    // A repeated POST (signup retried, or the sign-in recovery racing the
    // signup form) only updates the profile; everything earned stays.
    const existing = await readUser(userId);
    user = await saveFields(existing, { ...pick(fields, [...MEMBER_FIELDS, ...AFFILIATION_FIELDS]), email });
  }

  if (fields.isCollegeChamp && fields.champCollegeId) await addToGroup(COLLEGES_TABLE, fields.champCollegeId, userId);
  if (fields.isCloudClub && fields.cloudClubId) await addToGroup(CLOUD_CLUBS_TABLE, fields.cloudClubId, userId);
  return respond(201, { success: true, userId, user });
}

/** Put a new member on their college's or cloud club's list. */
async function addToGroup(table, id, userId) {
  try {
    await docClient.send(new UpdateCommand({
      TableName: table,
      Key: { id },
      UpdateExpression: 'SET members = list_append(if_not_exists(members, :empty), :user), updatedAt = :now',
      ConditionExpression: 'attribute_exists(id) AND (attribute_not_exists(members) OR NOT contains(members, :id))',
      ExpressionAttributeValues: { ':empty': [], ':user': [userId], ':id': userId, ':now': new Date().toISOString() },
    }));
  } catch (error) {
    // Already on it, or no such group. The profile was created either way.
    if (error.name !== 'ConditionalCheckFailedException') console.error(`Failed to add user to ${table}:`, error);
  }
}

async function updateUser(userId, event) {
  const body = parseBody(event.body);
  const organiser = await callerIsAdmin(event);
  const fields = pick(body, organiser ? ORGANISER_FIELDS : MEMBER_FIELDS);
  const user = await readUser(userId);
  if (!user) return respond(404, { error: 'User not found' });

  if (!organiser) {
    // Their own Meetup verification is the one organiser-only change a member
    // may make, and only on the same terms as the verification Lambda.
    if (body.meetupVerified === true && isMembershipUrl(body.meetupEmail)) {
      Object.assign(fields, { meetupVerified: true, meetupVerificationStatus: 'approved' });
    } else if (body.meetupVerificationStatus === 'pending' && !user.meetupVerified) {
      fields.meetupVerificationStatus = 'pending';
    }
  }
  const setsPoints = organiser && (body.points !== undefined || body.redeemablePoints !== undefined);
  if (Object.keys(fields).length === 0 && !setsPoints) return respond(400, { error: 'No valid fields to update' });

  if (setsPoints) {
    const points = body.points === undefined ? 0 : Number(body.points) - baseOf(user);
    const spendable = body.redeemablePoints === undefined ? points : Number(body.redeemablePoints) - redeemableOf(user);
    if (!Number.isInteger(points) || !Number.isInteger(spendable)) return respond(400, { error: 'Points must be whole numbers' });
    await changePoints(docClient, {
      userId, points, spendable, entryKey: `adjustment#${crypto.randomUUID()}`, type: 'adhoc', reason: 'Balance set by an organiser', awardedBy: callerId(event),
    });
  }
  if (fields.meetupVerified === true && user.meetupVerified !== true) await awardVerificationBonus(user);
  const saved = Object.keys(fields).length > 0 ? await saveFields(user, fields) : await readUser(userId);
  return respond(200, { success: true, user: await withHistory(docClient, saved) });
}

/** Once per member, and not for those given the older signup bonus instead. */
async function awardVerificationBonus(user) {
  if ((user.pointActivities || []).some((a) => a.type === 'signup' || a.type === 'meetup_verification')) return;
  const now = new Date().toISOString();
  const reason = 'Meetup verification bonus';
  await changePoints(docClient, {
    userId: user.userId, points: VERIFICATION_BONUS, reason, type: 'meetup_verification', entryKey: 'meetup-verification', now,
    activity: { type: 'points_awarded', points: VERIFICATION_BONUS, reason, pointType: 'meetup_verification', awardedBy: 'system', timestamp: now },
  });
}

async function deleteUser(userId, event) {
  const result = await deleteAccount(docClient, userId, callerId(event));
  if (result.failed.length > 0) {
    return respond(500, {
      success: false,
      error: 'Some of your data could not be deleted, so your account is still here. Please try again in a few minutes.',
      failed: result.failed,
    });
  }
  return respond(200, { success: true, message: 'Account and all associated data deleted successfully' });
}

exports.handler = withAccess('users', handleRequest);
