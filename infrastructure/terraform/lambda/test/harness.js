// Loads a Lambda's real source with the AWS SDK, the Cognito key download and
// email replaced by in-memory versions. Requests go through the same handler
// API Gateway calls, with properly signed tokens.
const Module = require('module');
const path = require('path');
const crypto = require('crypto');
const { FakeDynamo } = require('./fake-dynamo');

const POOL = 'us-east-1_test';
const CLIENT = 'test-client';
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const { privateKey: wrongKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };

function token(sub, { email = `${sub}@example.com`, verified = true, key = privateKey, ...claims } = {}) {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const body = `${enc({ alg: 'RS256', kid: 'k1' })}.${enc({
    sub, email, email_verified: verified, token_use: 'id', aud: CLIENT,
    iss: `https://cognito-idp.us-east-1.amazonaws.com/${POOL}`, exp: Math.floor(Date.now() / 1000) + 3600, ...claims,
  })}`;
  return `Bearer ${body}.${crypto.sign('RSA-SHA256', Buffer.from(body), key).toString('base64url')}`;
}

const T = {
  users: 'users', ledger: 'points-ledger', registrations: 'registrations', posts: 'community-posts', submissions: 'sprint-submissions',
  meetups: 'meetups', sprints: 'sprints', circles: 'circles', feedback: 'feedback', colleges: 'colleges', clubs: 'clubs',
  events: 'aws-events', eventSubs: 'aws-event-submissions', spotlight: 'spotlight', items: 'store-items', orders: 'orders',
  discussions: 'discussions', hackathons: 'hackathons', teams: 'hackathon-teams', hackSubs: 'hackathon-submissions', hackKeys: 'hackathon-keys',
  builder: 'builder-content', feed: 'builder-feed', kironomics: 'kironomics', participation: 'participation', codes: 'setup-codes',
  assertions: 'assertions', badges: 'badges', achievements: 'achievements', deletions: 'account-deletions', social: 'social-posts',
};
const id = (indexes) => ({ hash: 'id', indexes });
const SCHEMA = {
  [T.users]: { hash: 'userId', indexes: {
    'email-index': { hash: 'email' }, 'leaderboard-index': { hash: 'leaderboard', range: 'points' }, 'slug-index': { hash: 'profileSlug' } } },
  [T.ledger]: { hash: 'userId', range: 'entryKey', indexes: { 'recent-index': { hash: 'feed', range: 'createdAt' } } },
  [T.registrations]: { hash: 'eventKey', range: 'userId', indexes: { 'user-index': { hash: 'userId', range: 'registeredAt' } } },
  [T.posts]: { hash: 'threadKey', range: 'postKey', indexes: { 'author-index': { hash: 'userId', range: 'createdAt' }, 'pinned-index': { hash: 'pinnedIn', range: 'postKey' } } },
  [T.submissions]: { hash: 'sprintId', range: 'id', indexes: { 'user-index': { hash: 'userId', range: 'submittedAt' } } },
  [T.meetups]: id({ 'status-index': { hash: 'status' }, 'sprintId-index': { hash: 'sprintId' }, 'certificationGroupId-index': { hash: 'certificationGroupId' } }),
  [T.sprints]: id({ 'status-index': { hash: 'status' } }),
  [T.circles]: id({ 'level-index': { hash: 'level' } }),
  [T.feedback]: id({ 'meetupId-index': { hash: 'meetupId' }, 'userId-index': { hash: 'userId' } }),
  [T.colleges]: id(), [T.clubs]: id(), [T.events]: id(), [T.items]: id(), [T.badges]: id(), [T.achievements]: id(),
  [T.eventSubs]: id({ EventIdIndex: { hash: 'eventId' }, StatusIndex: { hash: 'status' }, UserIdIndex: { hash: 'userId' } }),
  [T.spotlight]: id({ 'status-index': { hash: 'status' }, 'userId-index': { hash: 'userId' } }),
  [T.orders]: id({ 'userId-index': { hash: 'userId' }, 'status-index': { hash: 'status' } }),
  [T.discussions]: id({ 'sprintId-index': { hash: 'sprintId', range: 'createdAt' } }),
  [T.hackathons]: id({ 'status-index': { hash: 'status' }, 'sprintId-index': { hash: 'sprintId' } }),
  [T.teams]: id({ 'hackathonId-index': { hash: 'hackathonId' }, 'joinCode-index': { hash: 'joinCode' } }),
  [T.hackSubs]: id({ 'hackathonId-index': { hash: 'hackathonId' }, 'teamId-index': { hash: 'teamId' } }),
  [T.hackKeys]: { hash: 'teamId' },
  [T.builder]: { hash: 'userId', range: 'itemKey' }, [T.feed]: { hash: 'alias', range: 'contentId' },
  [T.kironomics]: { hash: 'userId', indexes: { 'token-index': { hash: 'token' } } },
  [T.participation]: { hash: 'campaignId', range: 'userId', indexes: { 'repoFullName-index': { hash: 'repoFullName' } } },
  [T.codes]: { hash: 'code' }, [T.deletions]: { hash: 'userId' }, [T.social]: id(),
  [T.assertions]: { hash: 'assertionId', indexes: { 'userId-index': { hash: 'userId' } } },
};
const ENV = {
  AWS_REGION: 'us-east-1', COGNITO_USER_POOL_ID: POOL, COGNITO_CLIENT_ID: CLIENT, ADMIN_EMAILS: 'boss@example.com',
  USERS_TABLE_NAME: T.users, POINTS_LEDGER_TABLE_NAME: T.ledger, REGISTRATIONS_TABLE_NAME: T.registrations,
  COMMUNITY_POSTS_TABLE_NAME: T.posts, SPRINT_SUBMISSIONS_TABLE_NAME: T.submissions, ACCOUNT_DELETIONS_TABLE_NAME: T.deletions,
  MEETUPS_TABLE_NAME: T.meetups, SPRINTS_TABLE_NAME: T.sprints, CERTIFICATION_GROUPS_TABLE_NAME: T.circles, CIRCLES_TABLE_NAME: T.circles,
  MEETUP_FEEDBACK_TABLE_NAME: T.feedback, COLLEGES_TABLE_NAME: T.colleges, CLOUD_CLUBS_TABLE_NAME: T.clubs,
  AWS_EVENTS_TABLE_NAME: T.events, AWS_EVENT_SUBMISSIONS_TABLE_NAME: T.eventSubs, SPOTLIGHT_TABLE_NAME: T.spotlight,
  STORE_ITEMS_TABLE_NAME: T.items, ORDERS_TABLE_NAME: T.orders, DISCUSSIONS_TABLE_NAME: T.discussions,
  HACKATHONS_TABLE_NAME: T.hackathons, HACKATHON_TEAMS_TABLE_NAME: T.teams, HACKATHON_SUBMISSIONS_TABLE_NAME: T.hackSubs,
  HACKATHON_API_KEYS_TABLE_NAME: T.hackKeys, BUILDER_CONTENT_TABLE_NAME: T.builder, BUILDER_FEED_TABLE_NAME: T.feed,
  KIRONOMICS_TABLE_NAME: T.kironomics, PARTICIPATION_TABLE_NAME: T.participation, SETUP_CODES_TABLE_NAME: T.codes,
  ASSERTIONS_TABLE: T.assertions, BADGES_TABLE: T.badges, ACHIEVEMENTS_TABLE_NAME: T.achievements, SOCIAL_POSTS_TABLE_NAME: T.social,
  PROFILE_PHOTOS_BUCKET: 'profile-photos', MEETUP_POSTERS_BUCKET: 'meetup-posters', BADGE_IMAGES_BUCKET: 'badge-images',
  CLOUDFRONT_PROFILE_PHOTOS_DOMAIN: 'photos.cdn.test', CLOUDFRONT_MEETUP_POSTERS_DOMAIN: 'posters.cdn.test',
};

/** Everything a test needs: the tables, what was sent to other services, and `load`. */
function world(env = {}) {
  const db = new FakeDynamo(SCHEMA);
  const sent = []; // S3, Cognito, SES, Lambda... commands
  const w = { db, sent, T, failOther: null };
  const settings = { ...ENV, ...env };

  const commands = (extra) => new Proxy(extra, {
    has: () => true,
    get(target, name) {
      if (name in target || typeof name !== 'string') return target[name];
      if (name.endsWith('Client')) {
        target[name] = class { constructor(c) { this.config = c || {}; } async send(c) {
          sent.push({ client: name, kind: c.constructor.name.replace(/Command$/, ''), input: c.input });
          const failure = w.failOther?.(c.constructor.name, c.input);
          if (failure) throw failure;
          return {};
        } };
      } else target[name] = { [name]: class { constructor(input) { this.input = input; } } }[name];
      return target[name];
    },
  });
  const sdk = {
    '@aws-sdk/lib-dynamodb': commands({ DynamoDBDocumentClient: { from: () => db } }),
    '@aws-sdk/s3-request-presigner': { getSignedUrl: async (_c, cmd) => { sent.push({ kind: 'Presign', input: cmd.input }); return 'https://signed.test/put'; } },
    '@aws-sdk/s3-presigned-post': { createPresignedPost: async (_c, input) => { sent.push({ kind: 'PresignPost', input }); return { url: 'https://signed.test/', fields: { key: input.Key, ...input.Fields } }; } },
  };

  w.load = (lambda) => {
    for (const k of [...Object.keys(ENV), 'POINTS_STAGE', 'REGISTRATIONS_STAGE', 'POSTS_STAGE', 'USER_INDEXES_READY', ...Object.keys(env)]) delete process.env[k];
    Object.assign(process.env, settings);
    const root = path.join(__dirname, '..', lambda);
    for (const k of Object.keys(require.cache)) if (k.startsWith(path.join(__dirname, '..')) && !k.startsWith(__dirname)) delete require.cache[k];
    const original = Module._load;
    // Kept in place after loading: verify-auth requires the SDK on first use.
    Module._load = function (request, ...rest) {
      if (request.startsWith('@aws-sdk/')) return (sdk[request] ||= commands({}));
      return original.call(this, request, ...rest);
    };
    w.restore = () => { Module._load = original; };
    global.fetch = async (url) => (String(url).endsWith('/jwks.json')
      ? { ok: true, json: async () => ({ keys: [jwk] }) }
      : { ok: false, status: 404, json: async () => ({}), text: async () => '' });
    const mod = require(path.join(root, 'index.js'));
    const call = async (method, url, { as, body, raw, headers = {}, resource, params, event } = {}) => {
      const [p, q] = url.split('?');
      const res = await mod.handler({
        httpMethod: method, path: p, resource, pathParameters: params || null,
        headers: { ...headers, ...(as ? { Authorization: as.startsWith?.('Bearer') ? as : token(as) } : {}) },
        queryStringParameters: q ? Object.fromEntries(new URLSearchParams(q)) : null,
        body: raw !== undefined ? raw : body === undefined ? null : JSON.stringify(body), requestContext: {}, ...event,
      }, {});
      let json = null;
      try { json = JSON.parse(res.body); } catch { /* not JSON */ }
      return { status: res.statusCode, json, res };
    };
    return Object.assign(call, { module: mod });
  };
  return w;
}

const organiser = (userId = 'org') => ({ userId, name: 'Organiser', email: `${userId}@example.com`, points: 0, redeemablePoints: 0, roles: [{ id: `r-${userId}`, role: 'organiser' }] });
const volunteer = (userId = 'vol') => ({ userId, name: 'Volunteer', email: `${userId}@example.com`, points: 0, redeemablePoints: 0, roles: [{ id: `r-${userId}`, role: 'volunteer' }] });
const member = (userId, extra = {}) => ({ userId, name: `Name ${userId}`, email: `${userId}@example.com`, avatar: `https://img.test/${userId}`, points: 0, redeemablePoints: 0, ...extra });

// Lambdas log every request; keep the test output readable.
if (!process.env.TEST_LOGS) for (const k of ['log', 'warn', 'error']) console[k] = () => {};

module.exports = { world, token, wrongKey, T, organiser, volunteer, member };
