// Who may call each API route. Every route is listed here, and a route that is
// not listed is refused, so a new one cannot be opened to everyone by accident
// (test/access.test.js compares this list with the routes in Terraform).
//
//   PUBLIC     anyone
//   MEMBER     anyone signed in
//   SELF       the member in the path ({userId}), and organisers
//   TEAM       organisers and volunteers
//   ORGANISER  organisers and admins
//   EXTERNAL   checked by the handler, because the caller has no website
//              sign-in: a setup code, a Kironomics key, or a link from an email
//
// This decides who may call a route. What they may do with one particular
// record (their own order, a circle they own) is still checked in the handler.
//
// Master copy: lambda/shared/. Run `npm run sync` in lambda/ after editing.
const { withVerifiedAuth, callerId, callerIsAdmin, callerIsTeam } = require('./verify-auth');

const [PUBLIC, MEMBER, SELF, TEAM, ORGANISER, EXTERNAL] = ['PUBLIC', 'MEMBER', 'SELF', 'TEAM', 'ORGANISER', 'EXTERNAL'];

/** Colleges and cloud clubs have the same routes. */
const groupRoutes = (base) => ({
  [`GET ${base}`]: PUBLIC,
  [`GET ${base}/{id}`]: PUBLIC,
  [`GET ${base}/tasks`]: PUBLIC,
  [`GET ${base}/submissions`]: MEMBER,
  [`POST ${base}/submissions/{submissionId}/review`]: TEAM,
  [`POST ${base}/{id}/tasks/{taskId}/submit`]: MEMBER,
  [`POST ${base}`]: ORGANISER,
  [`PUT ${base}/{id}`]: ORGANISER,
  [`DELETE ${base}/{id}`]: ORGANISER,
  [`POST ${base}/tasks`]: ORGANISER,
  [`PUT ${base}/tasks/{taskId}`]: ORGANISER,
  [`DELETE ${base}/tasks/{taskId}`]: ORGANISER,
  [`POST ${base}/{id}/assign-tasks`]: ORGANISER,
  [`POST ${base}/{id}/events`]: ORGANISER,
  [`POST ${base}/{id}/members`]: ORGANISER,
  [`DELETE ${base}/{id}/members`]: ORGANISER,
  [`POST ${base}/{id}/tasks`]: ORGANISER,
  [`PUT ${base}/{id}/tasks/{taskId}`]: ORGANISER,
  [`DELETE ${base}/{id}/tasks/{taskId}`]: ORGANISER,
});

const POLICY = {
  achievements: {
    'GET /achievements': PUBLIC,
    'POST /achievements': ORGANISER,
    'PUT /achievements/{id}': ORGANISER,
    'DELETE /achievements/{id}': ORGANISER,
  },
  'aws-events': {
    'GET /aws-events': PUBLIC,
    'POST /aws-events': ORGANISER,
    'PUT /aws-events/{id}': ORGANISER,
    'DELETE /aws-events/{id}': ORGANISER,
    'GET /aws-events/submissions/pending': TEAM,
    'GET /aws-events/submissions/mine': MEMBER,
    'GET /aws-events/{id}/submissions': TEAM,
    'POST /aws-events/{id}/submissions': MEMBER,
    'POST /aws-events/submissions/{id}/review': TEAM,
  },
  badges: {
    'GET /badges': PUBLIC,
    'GET /badges/{id}': PUBLIC,
    'POST /badges': ORGANISER,
    'PUT /badges/{id}': ORGANISER,
    'DELETE /badges/{id}': ORGANISER,
    'POST /badges/{id}/award': ORGANISER,
    'DELETE /badges/{id}/award': ORGANISER,
    // Open Badges: read by verifiers and social networks.
    'GET /ob2/assertions': PUBLIC,
    'POST /ob2/assertions': ORGANISER,
    'GET /ob2/assertions/{assertionFile}': PUBLIC,
    'GET /ob2/badge-images/{badgeFile}': PUBLIC,
    'GET /ob2/badges/{badgeFile}': PUBLIC,
    'GET /ob2/issuer.json': PUBLIC,
    'GET /ob2/verify': PUBLIC,
    'GET /og/badge/{badgeId}/{userSlug}': PUBLIC,
  },
  'builder-center': {
    'GET /builder-center/me': MEMBER,
    'POST /builder-center/me/claim': MEMBER,
    'POST /builder-center/me/dismiss': MEMBER,
    'POST /builder-center/me/restore': MEMBER,
    'POST /builder-center/me/aliases/reject': MEMBER,
    'POST /builder-center/me/aliases/restore': MEMBER,
    'POST /builder-center/me/alias/check': MEMBER,
    'POST /builder-center/me/alias/save': MEMBER,
    'POST /builder-center/me/link/remove': MEMBER,
    'POST /builder-center/me/articles/add': MEMBER,
    'GET /builder-center/users/{memberId}/articles': PUBLIC,
    'GET /builder-center/admin/settings': ORGANISER,
    'PUT /builder-center/admin/settings': ORGANISER,
    'GET /builder-center/admin/summary': ORGANISER,
    'POST /builder-center/admin/import': ORGANISER,
    'POST /builder-center/admin/sync': ORGANISER,
    'POST /builder-center/admin/links/remove': ORGANISER,
  },
  campaign: {
    'GET /campaign/health': PUBLIC,
    'POST /campaign/setup/claim': EXTERNAL,
    'POST /campaign/repo': EXTERNAL,
    'POST /campaign/{campaignId}/join': MEMBER,
    'GET /campaign/{campaignId}/me': EXTERNAL,
    'GET /campaign/{campaignId}/leaderboard': PUBLIC,
    'GET /campaign/{campaignId}/stats': PUBLIC,
    'POST /campaign/{campaignId}/setup-code': MEMBER,
    'POST /campaign/{campaignId}/lessons': EXTERNAL,
    'POST /campaign/{campaignId}/confirm-entry': EXTERNAL,
    'POST /campaign/{campaignId}/validate': EXTERNAL,
    'POST /campaign/{campaignId}/prize/claim': MEMBER,
    'POST /campaign/{campaignId}/unsubscribe': EXTERNAL,
    'POST /campaign/{campaignId}/reminders': ORGANISER,
    'POST /campaign/{campaignId}/sweep': ORGANISER,
    'GET /campaign/{campaignId}/admin/participants': ORGANISER,
    'GET /campaign/{campaignId}/admin/prizes': ORGANISER,
    'POST /campaign/{campaignId}/admin/prizes/issue': ORGANISER,
    'POST /campaign/{campaignId}/admin/prizes/email': ORGANISER,
    'POST /campaign/{campaignId}/admin/prizes/test-email': ORGANISER,
    'POST /campaign/{campaignId}/admin/prizes/exclude': ORGANISER,
  },
  circles: {
    'GET /circles': PUBLIC,
    'GET /circles/{id}': PUBLIC, // messages only when signed in
    'POST /circles': ORGANISER,
    'PUT /circles/{id}': ORGANISER,
    'DELETE /circles/{id}': ORGANISER,
    'POST /circles/{id}/join': MEMBER,
    'POST /circles/{id}/leave': MEMBER,
    'POST /circles/{id}/messages': MEMBER,
    'PUT /circles/{id}/messages/{messageId}': MEMBER,
    'DELETE /circles/{id}/messages/{messageId}': MEMBER,
    'POST /circles/{id}/messages/{messageId}/like': MEMBER,
    'POST /circles/{id}/messages/{messageId}/replies': MEMBER,
    'PUT /circles/{id}/messages/{messageId}/replies/{replyId}': MEMBER,
    'DELETE /circles/{id}/messages/{messageId}/replies/{replyId}': MEMBER,
    'POST /circles/{id}/messages/{messageId}/replies/{replyId}/like': MEMBER,
    'POST /circles/{id}/sessions': MEMBER, // circle owners and organisers
    'PUT /circles/{id}/sessions/{sessionId}': MEMBER,
    'DELETE /circles/{id}/sessions/{sessionId}': MEMBER,
  },
  colleges: groupRoutes('/colleges'),
  'cloud-clubs': groupRoutes('/cloud-clubs'),
  discussions: {
    'GET /discussions': PUBLIC,
    'GET /discussions/{id}': PUBLIC,
    'POST /discussions': MEMBER,
    'PUT /discussions/{id}': MEMBER,
    'DELETE /discussions/{id}': MEMBER,
    'POST /discussions/{id}/like': MEMBER,
    'POST /discussions/{id}/replies': MEMBER,
    'POST /discussions/{id}/replies/like': MEMBER,
    'PUT /discussions/{id}/replies/{replyId}': MEMBER,
    'DELETE /discussions/{id}/replies/{replyId}': MEMBER,
  },
  hackathons: {
    'GET /hackathons': PUBLIC,
    'GET /hackathons/{id}': PUBLIC,
    'POST /hackathons': ORGANISER,
    'PUT /hackathons/{id}': ORGANISER,
    'DELETE /hackathons/{id}': ORGANISER,
    'POST /hackathons/{id}/register': MEMBER,
    'POST /hackathons/{id}/kit': MEMBER,
    'POST /hackathons/{id}/api-key': MEMBER,
    'POST /hackathons/{id}/resources': ORGANISER,
    'PUT /hackathons/{id}/resources/{resourceId}': ORGANISER,
    'DELETE /hackathons/{id}/resources/{resourceId}': ORGANISER,
    'POST /hackathons/{id}/mentors': ORGANISER,
    'DELETE /hackathons/{id}/mentors': ORGANISER,
    'GET /hackathons/{id}/teams': PUBLIC,
    'GET /hackathons/{id}/teams/{teamId}': PUBLIC,
    'POST /hackathons/{id}/teams': MEMBER,
    'POST /hackathons/{id}/teams/join': MEMBER,
    'PUT /hackathons/{id}/teams/{teamId}': MEMBER,
    'DELETE /hackathons/{id}/teams/{teamId}': MEMBER,
    'DELETE /hackathons/{id}/teams/{teamId}/members': MEMBER,
    'POST /hackathons/{id}/teams/{teamId}/invites': MEMBER,
    'DELETE /hackathons/{id}/teams/{teamId}/invites': MEMBER,
    'POST /hackathons/{id}/teams/{teamId}/invites/respond': MEMBER,
    'POST /hackathons/{id}/teams/{teamId}/requests': MEMBER,
    'POST /hackathons/{id}/teams/{teamId}/requests/{requestId}': MEMBER,
    'POST /hackathons/{id}/teams/{teamId}/mentors': MEMBER,
    'DELETE /hackathons/{id}/teams/{teamId}/mentors': MEMBER,
    'GET /hackathons/{id}/submissions': PUBLIC, // approved ones, once it is over
    'POST /hackathons/{id}/submissions': MEMBER,
    'PUT /hackathons/{id}/submissions/{submissionId}': MEMBER, // organisers and judges
    'DELETE /hackathons/{id}/submissions/{submissionId}': MEMBER,
  },
  // Called by the Kironomics extension with a member's Kironomics key.
  kironomics: {
    'GET /kironomics/health': PUBLIC,
    'GET /kironomics/leaderboard': PUBLIC,
    'POST /kironomics/users/profile': MEMBER,
    'GET /kironomics/users/{memberId}/metrics': PUBLIC,
    'GET /kironomics/users/{memberId}/sessions': PUBLIC,
    'GET /kironomics/users/{memberId}/badges': PUBLIC,
    'GET /kironomics/users/{memberId}/history': PUBLIC,
    'GET /kironomics/users/{memberId}/heatmap': PUBLIC,
    'POST /kironomics/prompt': EXTERNAL,
    'POST /kironomics/tool': EXTERNAL,
    'POST /kironomics/session': EXTERNAL,
    'POST /kironomics/verify-aws': EXTERNAL,
    'GET /kironomics/admin/flagged': EXTERNAL,
    'GET /kironomics/admin/outdated-reporters': EXTERNAL,
    'POST /kironomics/admin/reset-scores': EXTERNAL,
    'POST /kironomics/admin/recalc-all-scores': EXTERNAL,
    'POST /kironomics/admin/unflag/{memberId}': EXTERNAL,
  },
  'meetup-verification': { 'POST /meetup/verify': PUBLIC },
  meetups: {
    'GET /meetups': PUBLIC, // drafts and private fields for the team only
    'GET /meetups/{id}': PUBLIC,
    'POST /meetups': TEAM,
    'PUT /meetups/{id}': TEAM,
    'DELETE /meetups/{id}': ORGANISER,
    'POST /meetups/sync-meetup': ORGANISER,
    'PATCH /meetups/{id}/publish': TEAM,
    'PATCH /meetups/{id}/end': TEAM,
    'POST /meetups/{id}/register': MEMBER,
    'GET /meetups/{id}/participants': PUBLIC,
    'POST /meetups/{id}/mark-attendance': TEAM,
    'POST /meetups/{id}/photos': TEAM,
    'DELETE /meetups/{id}/photos': TEAM,
    'POST /meetups/{id}/report': TEAM,
    'POST /meetups/{id}/feedback': MEMBER,
    'GET /meetups/{id}/feedback/me': MEMBER,
    'GET /meetups/{id}/feedback': TEAM,
    'PATCH /meetups/{id}/feedback-settings': TEAM,
    'POST /meetups/{id}/invite-speaker': TEAM,
    'GET /meetups/{id}/speaker-invite/{token}': EXTERNAL,
    'POST /meetups/{id}/speaker-invite/{token}': EXTERNAL,
  },
  points: {
    'GET /users/points/activities': ORGANISER,
    'POST /users/points/award': ORGANISER,
    'GET /users/{userId}/points': PUBLIC,
    'GET /users/{userId}/points/activities': PUBLIC,
  },
  's3-upload': { 'POST /upload': MEMBER }, // each folder has its own rule
  social: {
    'GET /social/posts': MEMBER, // the social media team and organisers
    'POST /social/posts': MEMBER,
    'GET /social/posts/{id}': MEMBER,
    'PUT /social/posts/{id}': MEMBER,
    'DELETE /social/posts/{id}': MEMBER,
    'POST /social/posts/{id}/{action}': MEMBER,
  },
  spotlight: {
    'GET /spotlight': PUBLIC, // approved entries, and your own
    'GET /spotlight/{id}': PUBLIC,
    'POST /spotlight': MEMBER,
    'PUT /spotlight/{id}': MEMBER,
    'DELETE /spotlight/{id}': MEMBER,
    'POST /spotlight/{id}/review': TEAM,
  },
  sprints: {
    'GET /sprints': PUBLIC,
    'GET /sprints/{id}': PUBLIC,
    'POST /sprints': ORGANISER,
    'PUT /sprints/{id}': ORGANISER,
    'DELETE /sprints/{id}': ORGANISER,
    'POST /sprints/{id}/register': MEMBER,
    'POST /sprints/{id}/submit': MEMBER,
    'POST /sprints/{id}/submissions/{submissionId}/review': TEAM,
    'POST /sprints/{id}/forum': MEMBER,
    'POST /sprints/{id}/forum/{postId}/reply': MEMBER,
    'POST /sprints/{id}/sessions': TEAM,
    'PUT /sprints/{id}/sessions/{sessionId}': TEAM,
    'DELETE /sprints/{id}/sessions/{sessionId}': TEAM,
    'POST /sprints/{id}/sessions/{sessionId}/register': MEMBER,
  },
  stats: { 'GET /stats': PUBLIC },
  store: {
    'GET /store/items': PUBLIC, // unredeemed codes for organisers only
    'GET /store/items/{id}': PUBLIC,
    'POST /store/items': ORGANISER,
    'PUT /store/items/{id}': ORGANISER,
    'DELETE /store/items/{id}': ORGANISER,
    'POST /store/items/{id}/redeem': MEMBER,
    'GET /store/orders': MEMBER, // your own
    'GET /store/orders/{id}': MEMBER,
    'POST /store/orders': ORGANISER,
    'PATCH /store/orders/{id}/assign-code': ORGANISER,
    'PATCH /store/orders/{id}/status': ORGANISER,
  },
  'user-roles': {
    'GET /users/roles': ORGANISER,
    'POST /users/roles': ORGANISER,
    'DELETE /users/roles/{roleId}': ORGANISER,
    'GET /users/{userId}/roles': PUBLIC,
  },
  users: {
    'GET /users': PUBLIC,
    'GET /users/{userId}': PUBLIC, // private fields for the member and organisers
    'POST /users': MEMBER, // creates your own profile
    'PUT /users/{userId}': SELF,
    'DELETE /users/{userId}': SELF,
  },
};

const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Content-Type': 'application/json',
};
const refuse = (statusCode, error) => ({ statusCode, headers: HEADERS, body: JSON.stringify({ error, message: error }) });

const split = (path) => String(path || '').split('/').filter(Boolean);
const isParam = (part) => part.startsWith('{');

/** The request path without the stage API Gateway may put in front. */
function pathOf(event) {
  const parts = split(event.path || event.requestContext?.path);
  const stages = new Set(['dev', 'staging', 'prod', event.requestContext?.stage]);
  return stages.has(parts[0]) ? parts.slice(1) : parts;
}

/** The rule for a request, preferring fixed path parts over {parameters}. */
function findRule(lambda, method, parts) {
  let best = null;
  for (const [route, level] of Object.entries(POLICY[lambda])) {
    const [m, pattern] = route.split(' ');
    const want = split(pattern);
    if (m !== method || want.length !== parts.length) continue;
    if (!want.every((w, i) => isParam(w) || w === parts[i])) continue;
    const rank = want.map((w) => (isParam(w) ? '0' : '1')).join('');
    if (!best || rank > best.rank) {
      const params = Object.fromEntries(want.flatMap((w, i) => (isParam(w) ? [[w.slice(1, -1), safeDecode(parts[i])]] : [])));
      best = { rank, route, level, params };
    }
  }
  return best;
}
function safeDecode(part) {
  try { return decodeURIComponent(part); } catch { return part; }
}

/**
 * Has the caller's account been deleted, or is it being deleted? Their sign-in
 * stays valid for up to an hour, and could otherwise put them back on lists
 * they were just removed from. If the record can't be read the request goes
 * on: a problem with this one table should not stop everyone.
 */
async function accountDeleted(event) {
  const TableName = process.env.ACCOUNT_DELETIONS_TABLE_NAME;
  if (!TableName) return false;
  try {
    // Required lazily, as in verify-auth.js.
    const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
    const { DynamoDBDocumentClient, GetCommand } = require('@aws-sdk/lib-dynamodb');
    accountDeleted.docClient ||= DynamoDBDocumentClient.from(new DynamoDBClient({}));
    const { Item } = await accountDeleted.docClient.send(new GetCommand({
      TableName, Key: { userId: callerId(event) }, ConsistentRead: true,
    }));
    return ['running', 'done'].includes(Item?.status);
  } catch (error) {
    console.error('access: account deletion lookup failed', error);
    return false;
  }
}

/** null when the caller may continue, or the response refusing them. */
async function check(lambda, event) {
  const rule = findRule(lambda, event.httpMethod, pathOf(event));
  if (!rule) return refuse(404, 'Not found');
  event.route = rule.route;
  // Deleting again stays possible, to finish a deletion that was cut short.
  if (callerId(event) && event.httpMethod !== 'GET' && rule.route !== 'DELETE /users/{userId}' && await accountDeleted(event)) {
    return refuse(401, 'This account has been deleted.');
  }
  if (rule.level === PUBLIC || rule.level === EXTERNAL) return null;
  if (!callerId(event)) return refuse(401, 'Please sign in again.');
  if (rule.level === MEMBER) return null;
  if (rule.level === SELF && rule.params.userId === callerId(event)) return null;
  if (rule.level === TEAM ? await callerIsTeam(event) : await callerIsAdmin(event)) return null;
  return refuse(403, rule.level === TEAM ? 'Only organisers and volunteers can do that.' : 'Only organisers can do that.');
}

/**
 * Wrap a Lambda's handler: verify the sign-in, then check the route against
 * the list. Scheduled runs and direct invokes have no httpMethod and pass.
 */
function withAccess(lambda, handler) {
  if (!POLICY[lambda]) throw new Error(`No access policy for ${lambda}`);
  return withVerifiedAuth(async (event, context) => {
    if (event?.httpMethod && event.httpMethod !== 'OPTIONS') {
      const refused = await check(lambda, event);
      if (refused) return refused;
    }
    const response = await handler(event, context);
    // Lets the browser remember the answer instead of asking before each request.
    if (event?.httpMethod === 'OPTIONS' && response?.headers) response.headers = { ...response.headers, 'Access-Control-Max-Age': '7200' };
    return response;
  });
}

module.exports = { withAccess, POLICY, findRule, levels: { PUBLIC, MEMBER, SELF, TEAM, ORGANISER, EXTERNAL } };
