// Deletes everything a member has here, in steps that can all be run again.
//
// A record in the account-deletions table says who asked, when, and which
// steps failed. The login and profile go last, and only once every other step
// has worked, so a member can always sign in and try again. The record keeps
// no personal details: only the id, and files we could not prove were theirs.
//
// The record is written first, as "running". From then on shared/access.js
// refuses changes from the member's open tabs, whose sign-in outlives the
// login by up to an hour. If a step fails, they can use their account again.
const { DeleteCommand, UpdateCommand, PutCommand, GetCommand } = require('@aws-sdk/lib-dynamodb');
const { CognitoIdentityProviderClient, AdminDeleteUserCommand } = require('@aws-sdk/client-cognito-identity-provider');
const { S3Client, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { scanAll, queryAll, mapLimit } = require('./shared/db');
const { eventsOf, unregister } = require('./shared/registrations');

const cognito = new CognitoIdentityProviderClient({ region: process.env.AWS_REGION });
const s3 = new S3Client({ region: process.env.AWS_REGION });
const env = process.env;

const BUCKETS = [
  { bucket: env.PROFILE_PHOTOS_BUCKET, cdn: env.CLOUDFRONT_PROFILE_PHOTOS_DOMAIN },
  { bucket: env.MEETUP_POSTERS_BUCKET, cdn: env.CLOUDFRONT_MEETUP_POSTERS_DOMAIN },
].filter((b) => b.bucket);

/** The bucket and key of a file in our own storage, or null for any other link. */
function ownFile(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname;
  const found = BUCKETS.find((b) => host === b.cdn || host === `${b.bucket}.s3.amazonaws.com` || host === `${b.bucket}.s3.${env.AWS_REGION}.amazonaws.com`);
  const key = decodeURIComponent(parsed.pathname.slice(1));
  return found && key ? { Bucket: found.bucket, Key: key } : null;
}

const byIndex = (docClient, table, index, userId) => queryAll(docClient, {
  TableName: table, IndexName: index, KeyConditionExpression: 'userId = :u', ExpressionAttributeValues: { ':u': userId },
});

/** Change an item only if it is still as it was read; otherwise read it again. */
async function rewrite(docClient, table, key, change) {
  for (let attempt = 1; ; attempt += 1) {
    const { Item } = await docClient.send(new GetCommand({ TableName: table, Key: key, ConsistentRead: true }));
    const changes = Item && change(Item);
    if (!changes) return;
    const names = {}; const values = {}; const sets = []; const conditions = [];
    Object.entries(changes).forEach(([field, value], i) => {
      names[`#f${i}`] = field; values[`:v${i}`] = value; sets.push(`#f${i} = :v${i}`);
      if (Item[field] === undefined) conditions.push(`attribute_not_exists(#f${i})`);
      else { values[`:was${i}`] = Item[field]; conditions.push(`#f${i} = :was${i}`); }
    });
    try {
      await docClient.send(new UpdateCommand({
        TableName: table, Key: key, UpdateExpression: `SET ${sets.join(', ')}`, ConditionExpression: conditions.join(' AND '),
        ExpressionAttributeNames: names, ExpressionAttributeValues: values,
      }));
      return;
    } catch (error) {
      if (error.name !== 'ConditionalCheckFailedException' || attempt >= 15) throw error;
    }
  }
}

const idOf = (entry) => (typeof entry === 'string' ? entry : entry?.userId);
/** The lists of an item that mention this member, without them. */
function without(item, fields, userId) {
  const changes = {};
  for (const field of fields) {
    const list = item[field];
    if (Array.isArray(list) && list.some((e) => idOf(e) === userId)) changes[field] = list.filter((e) => idOf(e) !== userId);
  }
  return Object.keys(changes).length > 0 ? changes : null;
}

/** Posts without this member's own, their replies and their likes. */
function cleanPosts(posts, userId) {
  const unlike = (p) => (p.likedBy?.includes(userId) ? { ...p, likedBy: p.likedBy.filter((u) => u !== userId), likes: p.likedBy.length - 1 } : p);
  return posts.filter((p) => p.userId !== userId)
    .map((p) => unlike({ ...p, ...(p.replies ? { replies: p.replies.filter((r) => r.userId !== userId).map(unlike) } : {}) }));
}
const postsMention = (posts, userId) => JSON.stringify(posts || []).includes(JSON.stringify(userId));

async function deleteAccount(docClient, userId, requestedBy) {
  const remove = (TableName, Key) => docClient.send(new DeleteCommand({ TableName, Key }));
  const user = (await docClient.send(new GetCommand({ TableName: env.USERS_TABLE_NAME, Key: { userId }, ConsistentRead: true }))).Item;
  const files = new Set();
  const addFiles = (value) => {
    for (const v of [value].flat()) {
      if (typeof v === 'string') files.add(v);
      else if (v && typeof v === 'object') addFiles(Object.values(v));
    }
  };
  if (user) addFiles([user.avatar, user.profilePicture]);

  // In a list item: scan for the items first, then rewrite each one safely.
  const eachMention = async (table, change) => {
    const items = await scanAll(docClient, { TableName: table });
    await mapLimit(items.filter((i) => change(i)), 5, (i) => rewrite(docClient, table, { id: i.id }, change));
    return items;
  };

  const steps = {
    async registrations() {
      for (const row of await eventsOf(docClient, userId)) {
        const [kind, id, sessionId] = row.eventKey.split('#');
        await unregister(docClient, { kind, id, sessionId, userId });
      }
    },
    async meetups() {
      await eachMention(env.MEETUPS_TABLE_NAME, (m) => {
        const changes = without(m, ['registeredUsers', 'attendedUsers', 'speakers', 'hosts', 'volunteers'], userId);
        if (changes?.registeredUsers) changes.attendees = changes.registeredUsers.length;
        return changes;
      });
    },
    async sprints() {
      await eachMention(env.SPRINTS_TABLE_NAME, (s) => {
        addFiles((s.submissions || []).filter((x) => x.userId === userId).map((x) => [x.supportingDocuments, x.customFields]));
        const changes = without(s, ['registeredUsers', 'submissions'], userId) || {};
        if (changes.registeredUsers) changes.participants = changes.registeredUsers.length;
        if (postsMention(s.forumPosts, userId)) changes.forumPosts = cleanPosts(s.forumPosts, userId);
        if ((s.sessions || []).some((x) => (x.registeredUsers || []).includes(userId))) {
          changes.sessions = s.sessions.map((x) => ({ ...x, registeredUsers: (x.registeredUsers || []).filter((u) => u !== userId) }));
        }
        return Object.keys(changes).length > 0 ? changes : null;
      });
    },
    async circles() {
      await eachMention(env.CERTIFICATION_GROUPS_TABLE_NAME, (c) => {
        const changes = without(c, ['members', 'owners'], userId) || {};
        if (postsMention(c.messages, userId)) changes.messages = cleanPosts(c.messages, userId);
        return Object.keys(changes).length > 0 ? changes : null;
      });
    },
    async posts() {
      const POSTS = env.COMMUNITY_POSTS_TABLE_NAME;
      for (const row of await byIndex(docClient, POSTS, 'author-index', userId)) {
        const { threadKey, postKey } = row;
        // A message goes with its replies.
        const rows = postKey.includes('#') ? [row] : await queryAll(docClient, {
          TableName: POSTS, KeyConditionExpression: 'threadKey = :t AND begins_with(postKey, :p)', ExpressionAttributeValues: { ':t': threadKey, ':p': postKey },
        });
        for (const r of rows) await remove(POSTS, { threadKey, postKey: r.postKey });
        if (!postKey.includes('#')) {
          const [kind, id] = threadKey.split('#');
          await docClient.send(new UpdateCommand({
            TableName: kind === 'circle' ? env.CERTIFICATION_GROUPS_TABLE_NAME : env.SPRINTS_TABLE_NAME, Key: { id },
            UpdateExpression: 'ADD #n :less', ConditionExpression: 'attribute_exists(id)',
            ExpressionAttributeNames: { '#n': kind === 'circle' ? 'messageCount' : 'forumPostCount' }, ExpressionAttributeValues: { ':less': -1 },
          })).catch((e) => { if (e.name !== 'ConditionalCheckFailedException') throw e; });
        }
      }
      const liked = await scanAll(docClient, {
        TableName: POSTS, FilterExpression: 'contains(likedBy, :u)', ExpressionAttributeValues: { ':u': userId }, ProjectionExpression: 'threadKey, postKey',
      });
      await mapLimit(liked, 10, (r) => docClient.send(new UpdateCommand({
        TableName: POSTS, Key: { threadKey: r.threadKey, postKey: r.postKey }, UpdateExpression: 'DELETE likedBy :me', ExpressionAttributeValues: { ':me': new Set([userId]) },
      })));
    },
    async sprintSubmissions() {
      const TABLE = env.SPRINT_SUBMISSIONS_TABLE_NAME;
      for (const row of await byIndex(docClient, TABLE, 'user-index', userId)) {
        const full = (await docClient.send(new GetCommand({ TableName: TABLE, Key: { sprintId: row.sprintId, id: row.id } }))).Item || row;
        addFiles([full.supportingDocuments, full.customFields]);
        await remove(TABLE, { sprintId: row.sprintId, id: row.id });
        await remove(TABLE, { sprintId: row.sprintId, id: `pending#${userId}` });
        await docClient.send(new UpdateCommand({
          TableName: env.SPRINTS_TABLE_NAME, Key: { id: row.sprintId }, UpdateExpression: 'ADD submissionCount :less',
          ConditionExpression: 'attribute_exists(id)', ExpressionAttributeValues: { ':less': -1 },
        })).catch((e) => { if (e.name !== 'ConditionalCheckFailedException') throw e; });
      }
    },
    async discussions() {
      const TABLE = env.DISCUSSIONS_TABLE_NAME;
      const posts = await eachMention(TABLE, (p) => {
        if (p.userId === userId || !postsMention([p], userId)) return null;
        const [clean] = cleanPosts([p], userId);
        return { replies: clean.replies || [], likedBy: clean.likedBy || [], likes: clean.likes || 0 };
      });
      for (const p of posts.filter((x) => x.userId === userId)) await remove(TABLE, { id: p.id });
    },
    async groups() {
      for (const table of [env.COLLEGES_TABLE_NAME, env.CLOUD_CLUBS_TABLE_NAME]) {
        await eachMention(table, (g) => without(g, ['members'], userId));
      }
    },
    async orders() {
      for (const o of await byIndex(docClient, env.ORDERS_TABLE_NAME, 'userId-index', userId)) await remove(env.ORDERS_TABLE_NAME, { id: o.id });
    },
    async spotlight() {
      for (const s of await byIndex(docClient, env.SPOTLIGHT_TABLE_NAME, 'userId-index', userId)) {
        addFiles(Object.values(s));
        await remove(env.SPOTLIGHT_TABLE_NAME, { id: s.id });
      }
    },
    async feedback() {
      for (const f of await byIndex(docClient, env.MEETUP_FEEDBACK_TABLE_NAME, 'userId-index', userId)) await remove(env.MEETUP_FEEDBACK_TABLE_NAME, { id: f.id });
    },
    async badges() {
      for (const a of await byIndex(docClient, env.ASSERTIONS_TABLE, 'userId-index', userId)) await remove(env.ASSERTIONS_TABLE, { assertionId: a.assertionId });
    },
    async awsEventSubmissions() {
      const mine = await scanAll(docClient, {
        TableName: env.AWS_EVENT_SUBMISSIONS_TABLE_NAME, FilterExpression: 'userId = :u', ExpressionAttributeValues: { ':u': userId },
      });
      for (const s of mine) { addFiles(Object.values(s)); await remove(env.AWS_EVENT_SUBMISSIONS_TABLE_NAME, { id: s.id }); }
    },
    async hackathons() {
      await eachMention(env.HACKATHONS_TABLE_NAME, (h) => without(h, ['registeredUsers', 'mentors'], userId));
      const teams = await scanAll(docClient, { TableName: env.HACKATHON_TEAMS_TABLE_NAME });
      for (const t of teams.filter((x) => postsMention([x], userId))) {
        const left = (t.members || []).filter((m) => m.userId !== userId);
        if (left.length === 0 && t.leadUserId === userId) {
          await remove(env.HACKATHON_TEAMS_TABLE_NAME, { id: t.id });
          continue;
        }
        await rewrite(docClient, env.HACKATHON_TEAMS_TABLE_NAME, { id: t.id }, (team) => {
          const changes = without(team, ['members', 'mentors', 'invites', 'joinRequests'], userId) || {};
          if (team.leadUserId === userId) {
            // The longest-standing member takes over the team.
            const [lead, ...rest] = (team.members || []).filter((m) => m.userId !== userId);
            if (lead) { changes.leadUserId = lead.userId; changes.members = [{ ...lead, role: 'lead' }, ...rest]; }
          }
          return Object.keys(changes).length > 0 ? changes : null;
        });
      }
      const TABLE = env.HACKATHON_SUBMISSIONS_TABLE_NAME;
      const mine = await scanAll(docClient, { TableName: TABLE, FilterExpression: 'userId = :u', ExpressionAttributeValues: { ':u': userId } });
      for (const s of mine) {
        // A team's submission belongs to the team, so only the name goes.
        if (s.kind === 'team') await rewrite(docClient, TABLE, { id: s.id }, () => ({ userId: 'deleted', userName: 'Former member', userAvatar: '' }));
        else { addFiles([s.supportingDocuments, s.customFields]); await remove(TABLE, { id: s.id }); }
      }
    },
    async campaign() {
      const mine = await scanAll(docClient, {
        TableName: env.PARTICIPATION_TABLE_NAME, FilterExpression: 'userId = :u', ExpressionAttributeValues: { ':u': userId }, ProjectionExpression: 'campaignId, userId',
      });
      for (const p of mine) await remove(env.PARTICIPATION_TABLE_NAME, { campaignId: p.campaignId, userId });
    },
    async kironomics() { await remove(env.KIRONOMICS_TABLE_NAME, { userId }); },
    async builderCenter() { await cleanupBuilderContent(docClient, userId); },
    async points() {
      const TABLE = env.POINTS_LEDGER_TABLE_NAME;
      const rows = await queryAll(docClient, { TableName: TABLE, KeyConditionExpression: 'userId = :u', ExpressionAttributeValues: { ':u': userId }, ProjectionExpression: 'userId, entryKey' });
      await mapLimit(rows, 10, (r) => remove(TABLE, { userId, entryKey: r.entryKey }));
    },
  };

  const record = (status, details) => docClient.send(new PutCommand({
    TableName: env.ACCOUNT_DELETIONS_TABLE_NAME,
    Item: {
      userId, status, ...details,
      requestedBy: requestedBy === userId ? 'member' : requestedBy, updatedAt: new Date().toISOString(),
    },
  }));
  await record('running', { failed: [], filesLeft: [] });

  const failed = [];
  const run = async (name, step) => {
    try { await step(); } catch (error) {
      console.error(`Account deletion: ${name} failed`, error);
      failed.push(name);
    }
  };
  for (const [name, step] of Object.entries(steps)) await run(name, step);

  // Files are stored under the member's id. Older ones are not: an old avatar
  // is deleted if nobody else uses it, and anything else is listed for an
  // organiser, because the link alone does not prove whose file it is.
  const filesLeft = [];
  await run('files', async () => {
    let avatars = null;
    for (const url of files) {
      const file = ownFile(url);
      if (!file) continue;
      let mine = file.Key.split('/')[1] === userId && file.Key.split('/').length > 2;
      if (!mine && file.Key.startsWith('profiles/') && file.Key.split('/').length === 2) {
        avatars ||= await scanAll(docClient, {
          TableName: env.USERS_TABLE_NAME, ProjectionExpression: 'userId, avatar, profilePicture',
        });
        mine = !avatars.some((u) => u.userId !== userId && [u.avatar, u.profilePicture].some((a) => a && ownFile(a)?.Key === file.Key));
      }
      if (mine) await s3.send(new DeleteObjectCommand(file));
      else if (file.Key.split('/').length === 2) filesLeft.push(`${file.Bucket}/${file.Key}`);
    }
  });

  if (failed.length === 0) {
    await run('login', async () => {
      if (!env.COGNITO_USER_POOL_ID) return;
      try {
        await cognito.send(new AdminDeleteUserCommand({ UserPoolId: env.COGNITO_USER_POOL_ID, Username: userId }));
      } catch (error) { if (error.name !== 'UserNotFoundException') throw error; }
    });
  }
  if (failed.length === 0) await run('profile', () => remove(env.USERS_TABLE_NAME, { userId }));

  await record(failed.length > 0 ? 'failed' : 'done', { failed, filesLeft });
  return { failed, filesLeft };
}

/**
 * Remove the member's Builder Center items, and the locks they hold: claim
 * locks, so another account matched to the same author can claim those
 * articles, and the lock on a Builder Center account they linked or typed in.
 */
async function cleanupBuilderContent(docClient, userId) {
  const TABLE = env.BUILDER_CONTENT_TABLE_NAME;
  // Partitions starting with "__" hold the table's settings, locks and sync state.
  if (!TABLE || String(userId).startsWith('__')) return;
  const release = async (partition, itemKey) => {
    try {
      await docClient.send(new DeleteCommand({
        TableName: TABLE, Key: { userId: partition, itemKey }, ConditionExpression: 'ownerUserId = :u', ExpressionAttributeValues: { ':u': userId },
      }));
    } catch (error) { if (error.name !== 'ConditionalCheckFailedException') throw error; }
  };
  const items = await queryAll(docClient, { TableName: TABLE, KeyConditionExpression: 'userId = :u', ExpressionAttributeValues: { ':u': userId } });
  for (const item of items) {
    const key = String(item.itemKey || '');
    if (key.startsWith('article#') && item.status === 'claimed') await release('__claimed__', key);
    if (key.startsWith('link#') && item.status === 'verified' && item.alias) await release('__aliases__', item.alias);
    if (key.startsWith('link#') && item.status === 'added' && item.alias) await release('__aliasentry__', item.alias);
    await docClient.send(new DeleteCommand({ TableName: TABLE, Key: { userId, itemKey: item.itemKey } }));
  }
}

module.exports = { deleteAccount, ownFile };
