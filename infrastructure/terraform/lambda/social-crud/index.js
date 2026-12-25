/**
 * Social media calendar: posts the social media team writes, main leads review
 * and the team then publishes. See rules.js for who may do what.
 *
 * Routes, behind /social/{proxy+}. Every one needs a lead or the team role:
 *   GET    /social/posts?view=open        everything not published yet
 *   GET    /social/posts?month=YYYY-MM    everything dated in that month (IST)
 *   POST   /social/posts                  new draft
 *   GET    /social/posts/{id}
 *   PUT    /social/posts/{id}             edit; an approved post goes back to review
 *   DELETE /social/posts/{id}?version=N
 *   POST   /social/posts/{id}/submit            {version}
 *   POST   /social/posts/{id}/approve           {version}           leads only
 *   POST   /social/posts/{id}/request-changes   {version, comment}  leads only
 *   POST   /social/posts/{id}/publish           {version, links?}   approved only
 *   POST   /social/posts/{id}/unpublish         {version}
 *   POST   /social/posts/{id}/rewrite           {version, channel, note?}  agent posts only
 *   POST   /social/posts/{id}/comments          {text}
 *
 * Main lead: an organiser or admin, by the same rule as the rest of the site.
 * Team: the social_media community role.
 */
const { randomUUID } = require('crypto');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const {
  DynamoDBDocumentClient, GetCommand, PutCommand, DeleteCommand, QueryCommand, ScanCommand,
} = require('@aws-sdk/lib-dynamodb');
const { LambdaClient, InvokeCommand } = require('@aws-sdk/client-lambda');
const { withAccess } = require('./shared/access');
const { callerIsAdmin, hasAdminRole } = require('./shared/verify-auth');
const { sendEmail, renderEmail, APP_URL } = require('./shared/email');
const { ADMIN_EMAILS, leadEmails } = require('./leads');
const {
  STATUS, OPEN_STATUSES, HttpError, ACTIONS, createPost, checkDelete, finishRewrite, toItem, fromItem,
} = require('./rules');

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

const POSTS_TABLE = process.env.SOCIAL_POSTS_TABLE_NAME || 'awsug-social-posts';
const USERS_TABLE = process.env.USERS_TABLE_NAME || 'awsug-users';
const AGENT_FUNCTION = process.env.SOCIAL_AGENT_FUNCTION_NAME || 'awsug-social-agent';
const TEAM_ROLE = 'social_media';
const lambda = new LambdaClient({});

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
};
const respond = (statusCode, body) => ({ statusCode, headers: CORS, body: JSON.stringify(body) });

// ── People ────────────────────────────────────────────────────────

async function getUser(userId) {
  return (await docClient.send(new GetCommand({ TableName: USERS_TABLE, Key: { userId } }))).Item;
}

const hasTeamRole = (user) =>
  (Array.isArray(user?.roles) ? user.roles : []).some((r) => (typeof r === 'string' ? r : r?.role) === TEAM_ROLE);

async function getActor(event) {
  const claims = event.verifiedClaims;
  if (!claims) throw new HttpError(401, 'Please sign in.');
  const [isLead, user] = await Promise.all([callerIsAdmin(event), getUser(claims.sub)]);
  if (!isLead && !hasTeamRole(user)) {
    throw new HttpError(403, 'Only main leads and the social media team can open the social calendar.');
  }
  return { id: claims.sub, name: user?.name || claims.name || 'Organiser', isLead };
}

/** Emails of the whole social media team, except the person acting. */
async function teamEmails(exceptId) {
  const emails = [];
  let ExclusiveStartKey;
  do {
    const page = await docClient.send(new ScanCommand({
      TableName: USERS_TABLE,
      ProjectionExpression: 'userId, email, #roles',
      ExpressionAttributeNames: { '#roles': 'roles' },
      ExclusiveStartKey,
    }));
    emails.push(...(page.Items || []).filter((u) => u.email && u.userId !== exceptId && hasTeamRole(u)).map((u) => u.email));
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return emails;
}

/** Emails of the people already involved in a post, except the person acting. */
async function participantEmails(post, exceptId) {
  const ids = new Set([
    post.createdBy?.id, post.submittedBy?.id, post.approvedBy?.id,
    ...post.comments.map((c) => c.by?.id),
  ].filter((id) => id && id !== exceptId));
  const users = await Promise.all([...ids].map(getUser));
  // Nobody wrote an agent post, so the whole team hears about it.
  const team = post.agent ? await teamEmails(exceptId) : [];
  // Someone who has since left the team should stop hearing about its posts.
  return [...new Set([...team, ...users
    .filter((u) => u?.email && (hasTeamRole(u) || hasAdminRole(u) || ADMIN_EMAILS.includes(u.email.toLowerCase())))
    .map((u) => u.email)])];
}

// ── Emails ────────────────────────────────────────────────────────

const escapeHtml = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function whenIst(iso) {
  return `${new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short',
  }).format(new Date(iso))} IST`;
}

/** Tell the right people. An email problem never fails the action itself. */
async function notify(action, before, post, actor) {
  try {
    const title = post.title.replace(/\s+/g, ' ');
    const comment = post.comments[post.comments.length - 1]?.text;
    const backToReview = before?.status === STATUS.APPROVED && post.status === STATUS.IN_REVIEW;
    let to;
    let subject;
    let line;
    if (action === 'submit' || backToReview) {
      to = await leadEmails(docClient, USERS_TABLE, actor.id);
      subject = `Review needed: ${title}`;
      line = backToReview
        ? `${actor.name} changed this post after it was approved, so it needs another look.`
        : `${actor.name} sent this post for review.`;
    } else if (action === 'approve') {
      to = await participantEmails(post, actor.id);
      subject = `Good to go: ${title}`;
      line = `${actor.name} marked this post good to go.`;
    } else if (action === 'request-changes') {
      to = await participantEmails(post, actor.id);
      subject = `Changes requested: ${title}`;
      line = `${actor.name} asked for changes:`;
    } else if (action === 'comments') {
      to = await participantEmails(post, actor.id);
      subject = `New comment: ${title}`;
      line = `${actor.name} commented:`;
    } else {
      return;
    }

    const quoted = action === 'request-changes' || action === 'comments'
      ? `<p style="border-left:3px solid #ff9900; padding-left:12px;">${escapeHtml(comment).replace(/\n/g, '<br>')}</p>`
      : '';
    const html = renderEmail({
      heading: subject,
      bodyHtml: `<p>${escapeHtml(line)}</p>${quoted}${
        post.scheduledAt ? `<p>Planned for ${escapeHtml(whenIst(post.scheduledAt))}.</p>` : ''}`,
      cta: { label: 'Open the post', url: `${APP_URL}/admin?tab=social&post=${encodeURIComponent(post.id)}` },
    });
    // One email each, so nobody sees the others' addresses.
    await Promise.all(to.map((address) => sendEmail({ to: address, subject, html })));
  } catch (error) {
    console.error('social-crud: could not send notifications', error);
  }
}

// ── Posts ─────────────────────────────────────────────────────────

async function queryAll(params) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const page = await docClient.send(new QueryCommand({ TableName: POSTS_TABLE, ...params, ExclusiveStartKey }));
    items.push(...(page.Items || []));
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

async function listPosts(query) {
  if (query.view === 'open') {
    const lists = await Promise.all(OPEN_STATUSES.map((status) => queryAll({
      IndexName: 'status-index',
      KeyConditionExpression: '#s = :s',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':s': status },
    })));
    return lists.flat().map(fromItem);
  }
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(query.month || '')) {
    const items = await queryAll({
      IndexName: 'month-index',
      KeyConditionExpression: '#m = :m',
      ExpressionAttributeNames: { '#m': 'month' },
      ExpressionAttributeValues: { ':m': query.month },
    });
    return items.map(fromItem);
  }
  throw new HttpError(400, 'Ask for view=open or month=YYYY-MM.');
}

async function getItem(id) {
  const { Item } = await docClient.send(new GetCommand({
    TableName: POSTS_TABLE, Key: { id }, ConsistentRead: true,
  }));
  if (!Item) throw new HttpError(404, 'This post no longer exists.');
  return Item;
}

/**
 * Apply one action to the stored post. `rev` changes on every write, so two
 * people acting at once can never overwrite each other: the second is tried
 * again on the fresh post, where the rules decide whether it still applies.
 */
async function applyAction(id, action, body, actor) {
  return changePost(id, (post) => ACTIONS[action](post, body, actor, new Date().toISOString(), randomUUID()));
}

async function changePost(id, change) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const item = await getItem(id);
    const before = fromItem(item);
    const after = change(before);
    try {
      await docClient.send(new PutCommand({
        TableName: POSTS_TABLE,
        Item: { ...toItem(after), rev: item.rev + 1 },
        ConditionExpression: 'rev = :rev',
        ExpressionAttributeValues: { ':rev': item.rev },
      }));
      return { before, after };
    } catch (error) {
      if (error.name !== 'ConditionalCheckFailedException') throw error;
    }
  }
  throw new HttpError(409, 'Several people are changing this post. Please try again.');
}

/** Hand the rewrite to the agent. If it cannot be reached, the post is freed again. */
async function startRewrite(post) {
  try {
    await lambda.send(new InvokeCommand({
      FunctionName: AGENT_FUNCTION,
      InvocationType: 'Event',
      Payload: JSON.stringify({ task: 'rewrite', postId: post.id, rewriteId: post.agent.rewriting.id }),
    }));
  } catch (error) {
    console.error('social-crud: could not start a rewrite', error);
    await changePost(post.id, (latest) => finishRewrite(latest, null, new Date().toISOString()));
    throw new HttpError(502, 'The agent could not be reached. Please try again.');
  }
}

async function deletePost(id, version, actor) {
  const item = await getItem(id);
  checkDelete(fromItem(item), version, actor);
  try {
    await docClient.send(new DeleteCommand({
      TableName: POSTS_TABLE,
      Key: { id },
      ConditionExpression: 'rev = :rev',
      ExpressionAttributeValues: { ':rev': item.rev },
    }));
  } catch (error) {
    if (error.name !== 'ConditionalCheckFailedException') throw error;
    throw new HttpError(409, 'Someone just changed this post. Open it again before deleting it.');
  }
}

// ── Routing ───────────────────────────────────────────────────────

function parseBody(event) {
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body;
    const body = JSON.parse(raw || '{}');
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch { /* reported below */ }
  throw new HttpError(400, 'The request could not be read.');
}

async function route(event) {
  const actor = await getActor(event);
  const method = event.httpMethod;
  const parts = String(event.path || '').split('/').filter(Boolean);
  const [resource, id, action, extra] = parts.slice(parts.indexOf('social') + 1);
  if (resource !== 'posts' || extra) throw new HttpError(404, 'Not found.');

  if (!id) {
    if (method === 'GET') return respond(200, { posts: await listPosts(event.queryStringParameters || {}) });
    if (method === 'POST') {
      const post = createPost(parseBody(event), actor, new Date().toISOString(), randomUUID());
      await docClient.send(new PutCommand({ TableName: POSTS_TABLE, Item: { ...toItem(post), rev: 1 } }));
      return respond(201, { post });
    }
    throw new HttpError(405, 'Not allowed.');
  }

  if (!action && method === 'GET') return respond(200, { post: fromItem(await getItem(id)) });
  if (!action && method === 'DELETE') {
    await deletePost(id, Number(event.queryStringParameters?.version), actor);
    return respond(200, { deleted: true });
  }

  const name = !action && method === 'PUT' ? 'update' : method === 'POST' ? action : null;
  if (!name || (action === 'update') || !Object.hasOwn(ACTIONS, name)) throw new HttpError(404, 'Not found.');
  const { before, after } = await applyAction(id, name, parseBody(event), actor);
  if (name === 'rewrite') await startRewrite(after);
  await notify(name, before, after, actor);
  return respond(200, { post: after });
}

async function handleRequest(event) {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers: CORS, body: '' };
  try {
    return await route(event);
  } catch (error) {
    if (error instanceof HttpError) return respond(error.statusCode, { error: error.message });
    console.error('social-crud:', error);
    return respond(500, { error: 'Something went wrong. Please try again.' });
  }
}

exports.handler = withAccess('social', handleRequest);
exports.handleRequest = handleRequest; // for tests, which supply verifiedClaims themselves
