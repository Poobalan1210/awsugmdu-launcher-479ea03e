const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand, GetCommand, UpdateCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { withAccess } = require('./shared/access');
const { callerId, callerIsAdmin } = require('./shared/verify-auth');
const { scanAll, queryAll } = require('./shared/db');
const { thread, countOf } = require('./shared/threads');
const { register, unregister, withPeople, withPeopleAll, removeEvent } = require('./shared/registrations');
const { authorOf } = require('./shared/people');
const { safeMessage } = require('./shared/errors');

const client = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(client);

const GROUPS_TABLE = process.env.CERTIFICATION_GROUPS_TABLE_NAME || 'awsug-circles';

// A circle's moderators are its own owners plus platform admins/organisers.
async function isModerator(circle, event) {
  return (circle.owners || []).includes(callerId(event)) || callerIsAdmin(event);
}

// Agent types an admin may attach to a circle. The UI only ever sends a `type`
// from this list; the real ARN + request/response handling live in the
// circle-digest Lambda's ./agents/<id>.js module. Keeping ARNs out of the
// DB/UI is intentional (security + single source of truth).
//
// This whitelist is GENERATED at deploy time from the circle-digest agent
// modules (see deploy.sh), so the agents/ folder is the single source of truth
// — adding a module there auto-updates this whitelist. The fallback below is
// only used if the generated file is missing (e.g. local dev).
let AGENT_TYPES;
try {
  AGENT_TYPES = require('./agent-types.generated.json');
  if (!Array.isArray(AGENT_TYPES) || AGENT_TYPES.length === 0) throw new Error('empty');
} catch (e) {
  AGENT_TYPES = ['aws-news-digest'];
}
const AGENT_FREQUENCIES = ['hourly', 'daily', 'weekly'];

// Whitelist + coerce the agentConfig coming from the client so callers can't
// inject arbitrary fields (e.g. ARNs) onto the circle record.
function sanitizeAgentConfig(input, previous) {
  const prev = previous || {};
  const type = AGENT_TYPES.includes(input.type) ? input.type : prev.type;
  if (!type) throw Object.assign(new Error('Invalid agentConfig: unknown agent type'), { expose: true });

  const frequency = AGENT_FREQUENCIES.includes(input.frequency)
    ? input.frequency
    : (prev.frequency || 'daily');

  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : (prev.enabled ?? false),
    type,
    frequency,
    // Bot identity shown on the posted message.
    botName: typeof input.botName === 'string' && input.botName.trim()
      ? input.botName.trim()
      : (prev.botName || 'AWS News Digest'),
    botAvatar: typeof input.botAvatar === 'string' ? input.botAvatar : (prev.botAvatar || ''),
    // 'append' posts a new message each run (digests group & collapse by date);
    // 'replace' keeps one pinned digest updated.
    mode: ['replace', 'append'].includes(input.mode) ? input.mode : (prev.mode || 'append'),
    // Preserve run bookkeeping written by the digest Lambda.
    lastRunAt: prev.lastRunAt || null,
    lastRunStatus: prev.lastRunStatus || null,
  };
}

function getCorsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  };
}

function createResponse(statusCode, body, headers = {}) {
  return {
    statusCode,
    headers: { ...getCorsHeaders(), ...headers },
    body: JSON.stringify(body),
  };
}

const handleRequest = async (event) => {
  console.log('Request:', event.httpMethod, event.path || event.resource);
  
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: getCorsHeaders(), body: '' };
  }
  
  try {
    const method = event.httpMethod;
    const path = event.path || event.requestContext?.path || '';
    const pathParts = path.split('/').filter(p => p);
    const stageIndex = pathParts.findIndex(p => ['dev', 'staging', 'prod'].includes(p));
    const startIndex = stageIndex >= 0 ? stageIndex + 1 : 0;
    const routeParts = pathParts.slice(startIndex);
    
    const resource = routeParts[0]; // circles
    const id = routeParts[1]; // group id
    const action = routeParts[2]; // join, leave, messages, sessions
    const subId = routeParts[3]; // messageId or sessionId
    const subAction = routeParts[4]; // like, replies
    const replyId = routeParts[5]; // reply id

    // Who may call each route is in shared/access.js.
    if (resource === 'circles') {
      if (method === 'GET' && !id) return await listGroups(event);
      if (method === 'GET' && id && !action) return await getGroup(id, event);
      if (method === 'POST' && !id) return await createGroup(event);
      if (method === 'PUT' && id && !action) return await updateGroup(id, event);
      if (method === 'DELETE' && id && !action) return await deleteGroup(id);
      if (method === 'POST' && id && action === 'join') return await joinGroup(id, event);
      if (method === 'POST' && id && action === 'leave') return await leaveGroup(id, event);
      if (method === 'POST' && id && action === 'messages' && !subId) return await postMessage(id, event);
      if (method === 'PUT' && id && action === 'messages' && subId && !subAction) return await updateMessage(id, subId, event);
      if (method === 'DELETE' && id && action === 'messages' && subId && !subAction) return await deleteMessage(id, subId, event);
      if (method === 'POST' && id && action === 'messages' && subId && subAction === 'like') return await toggleMessageLike(id, subId, event);
      if (method === 'POST' && id && action === 'messages' && subId && subAction === 'replies' && !replyId) return await addReply(id, subId, event);
      if (method === 'PUT' && id && action === 'messages' && subId && subAction === 'replies' && replyId && !routeParts[6]) return await updateReply(id, subId, replyId, event);
      if (method === 'DELETE' && id && action === 'messages' && subId && subAction === 'replies' && replyId && !routeParts[6]) return await deleteReply(id, subId, replyId, event);
      if (method === 'POST' && id && action === 'messages' && subId && subAction === 'replies' && replyId && routeParts[6] === 'like') return await toggleReplyLike(id, subId, replyId, event);
      if (method === 'POST' && id && action === 'sessions' && !subId) return await createSession(id, event);
      if (method === 'PUT' && id && action === 'sessions' && subId) return await updateSession(id, subId, event);
      if (method === 'DELETE' && id && action === 'sessions' && subId) return await deleteSession(id, subId, event);
    }
    
    return createResponse(404, { error: 'Not found' });
  } catch (error) {
    if (error.statusCode) return createResponse(error.statusCode, { error: error.message });
    console.error('Error:', error);
    return createResponse(500, { error: 'Internal server error', message: safeMessage(error) });
  }
};

const parseBody = (event) => (typeof event.body === 'string' ? JSON.parse(event.body) : event.body) || {};
const notFound = (what) => createResponse(404, { error: `${what} not found` });

async function readGroup(id) {
  return (await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }))).Item || null;
}

/** A circle without its messages, for lists. */
const summary = ({ messages, ...group }) => ({ ...group, messageCount: countOf('circle', { messages, ...group }) });

/**
 * A circle as this caller may see it. Messages are for signed-in members;
 * everyone else gets the count. ?limit=N returns the latest N messages and
 * `olderThan`, to pass back as ?before= for the ones before them.
 */
async function groupFor(event, group) {
  const full = await withPeople(docClient, 'circle', group);
  if (!callerId(event)) return { ...summary(full), messages: [], messagesHidden: true };
  const query = event.queryStringParameters || {};
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 0, 0), 200);
  const { messages, older } = await thread(docClient, 'circle', group.id).load({ parent: group, limit, before: query.before });
  return { ...summary(full), messages, olderThan: older };
}
const respondWithGroup = async (statusCode, id, event, extra = {}) =>
  createResponse(statusCode, { group: await groupFor(event, await readGroup(id)), ...extra });

async function listGroups(event) {
  const { level } = event.queryStringParameters || {};
  const groups = level
    ? await queryAll(docClient, {
      TableName: GROUPS_TABLE,
      IndexName: 'level-index',
      KeyConditionExpression: '#level = :level',
      ExpressionAttributeNames: { '#level': 'level' },
      ExpressionAttributeValues: { ':level': level },
    })
    : await scanAll(docClient, { TableName: GROUPS_TABLE });
  // Messages are left out: GET /circles/{id} has them.
  return createResponse(200, { groups: (await withPeopleAll(docClient, 'circle', groups)).map(summary) });
}

async function getGroup(id, event) {
  const group = await readGroup(id);
  if (!group) return notFound('Group');
  return createResponse(200, { group: await groupFor(event, group) });
}

async function createGroup(event) {
  const { name, level, description, ownerId, ownerIds, color } = parseBody(event);
  if (!name || !level || !description) {
    return createResponse(400, { error: 'Missing required fields: name, level, description' });
  }
  const owners = Array.isArray(ownerIds) && ownerIds.length > 0 ? ownerIds : [ownerId].filter(Boolean);
  if (owners.length === 0) return createResponse(400, { error: 'At least one owner is required' });

  const id = `group-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
  const now = new Date().toISOString();
  const group = {
    id, name, level, description, owners, members: [], messages: [], messageCount: 0,
    color: color || 'bg-blue-500', scheduledSessions: [], createdAt: now, updatedAt: now,
  };
  await docClient.send(new PutCommand({ TableName: GROUPS_TABLE, Item: group }));
  // Owners are automatically members.
  await register(docClient, { kind: 'circle', id, userIds: owners, source: 'owner' });
  return respondWithGroup(201, id, event);
}

async function updateGroup(id, event) {
  const body = parseBody(event);
  const group = await readGroup(id);
  if (!group) return notFound('Group');

  const fields = {};
  for (const key of ['name', 'description', 'color', 'level']) if (body[key]) fields[key] = body[key];
  // agentConfig is set/cleared by admins from the UI. Pass null to remove it.
  if (body.agentConfig !== undefined) {
    fields.agentConfig = body.agentConfig === null ? null : sanitizeAgentConfig(body.agentConfig, group.agentConfig);
  }
  await updateGroupFields(id, fields);
  return respondWithGroup(200, id, event);
}

/** Every name is aliased: several ("name", "level") are reserved words. */
async function updateGroupFields(id, fields, condition, conditionValues = {}) {
  const entries = Object.entries({ ...fields, updatedAt: new Date().toISOString() });
  await docClient.send(new UpdateCommand({
    TableName: GROUPS_TABLE, Key: { id },
    UpdateExpression: `SET ${entries.map(([k]) => `#${k} = :${k}`).join(', ')}`,
    ExpressionAttributeNames: { ...Object.fromEntries(entries.map(([k]) => [`#${k}`, k])), '#id': 'id' },
    ExpressionAttributeValues: { ...Object.fromEntries(entries.map(([k, v]) => [`:${k}`, v])), ...conditionValues },
    ConditionExpression: `attribute_exists(#id)${condition ? ` AND ${condition}` : ''}`,
  }));
}

async function deleteGroup(id) {
  if (!(await readGroup(id))) return notFound('Group');
  await docClient.send(new DeleteCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  await thread(docClient, 'circle', id).removeAll();
  await removeEvent(docClient, 'circle', id);
  return createResponse(200, { message: 'Group deleted successfully' });
}

async function joinGroup(id, event) {
  const result = await register(docClient, { kind: 'circle', id, userIds: [callerId(event)] });
  if (result.status === 'not_found') return notFound('Group');
  if (result.added.length === 0) return createResponse(400, { error: 'User already a member' });
  return respondWithGroup(200, id, event);
}

async function leaveGroup(id, event) {
  const group = await readGroup(id);
  if (!group) return notFound('Group');
  if ((group.owners || []).includes(callerId(event))) {
    return createResponse(400, { error: 'Owners cannot leave the group' });
  }
  await unregister(docClient, { kind: 'circle', id, userId: callerId(event) });
  return respondWithGroup(200, id, event);
}

const newId = (prefix) => `${prefix}-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

async function postMessage(id, event) {
  const { content, isPinned, isJobPost } = parseBody(event);
  if (!content) return createResponse(400, { error: 'Missing required field: content' });
  const [group, author] = await Promise.all([readGroup(id), authorOf(docClient, callerId(event))]);
  if (!group) return notFound('Group');
  if (!author) return createResponse(403, { error: 'Finish setting up your profile before posting.' });

  const isAgentCircle = Boolean(group.agentConfig && group.agentConfig.enabled);
  const moderator = isAgentCircle || isPinned ? await isModerator(group, event) : false;
  // Agent circles are broadcast channels: the agent posts through its own
  // Lambda, and a moderator may add an entry by hand (e.g. a job the scraper
  // missed). Members can still reply and like.
  if (isAgentCircle && !moderator) {
    return createResponse(403, { error: 'This is an agent circle. Top-level posting is disabled; you can reply to the agent\'s updates.' });
  }

  const message = {
    id: newId('msg'), groupId: id, ...author, content, createdAt: new Date().toISOString(),
    replies: [], likes: 0, likedBy: [],
    isPinned: Boolean(isPinned && moderator),
    // Marks a hand-added listing so the UI can badge it as a job entry.
    isJobPost: !!isJobPost,
  };
  await thread(docClient, 'circle', id).add(message);
  return respondWithGroup(201, id, event, { message });
}

/** Edit or pin a message, or a reply when replyId is given. */
async function editPost(id, messageId, replyId, event) {
  const { content, isPinned } = parseBody(event);
  const [one, many] = replyId ? ['Reply', 'comments'] : ['Message', 'posts'];
  if (!content && isPinned === undefined) return createResponse(400, { error: 'content or isPinned is required' });
  const group = await readGroup(id);
  if (!group) return notFound('Group');
  const posts = thread(docClient, 'circle', id);
  const post = await posts.find(messageId, replyId, group);
  if (!post) return notFound(one);

  // Moderators pin; authors and moderators edit.
  const moderator = await isModerator(group, event);
  if (isPinned !== undefined && !moderator) {
    return createResponse(403, { error: `Only circle owners and organisers can pin or unpin ${many}` });
  }
  if (content && !moderator && post.userId !== callerId(event)) {
    return createResponse(403, { error: `You can only edit your own ${many}` });
  }
  const changed = await posts.edit(messageId, replyId, {
    ...(content ? { content } : {}), ...(isPinned !== undefined ? { isPinned: !!isPinned } : {}),
  });
  if (!changed) return notFound(one);
  return respondWithGroup(200, id, event);
}
const updateMessage = (id, messageId, event) => editPost(id, messageId, null, event);
const updateReply = editPost;

async function removePost(id, messageId, replyId, event) {
  const [one, many] = replyId ? ['Reply', 'comments'] : ['Message', 'posts'];
  const group = await readGroup(id);
  if (!group) return notFound('Group');
  const posts = thread(docClient, 'circle', id);
  const post = await posts.find(messageId, replyId, group);
  if (!post) return notFound(one);
  if (post.userId !== callerId(event) && !(await isModerator(group, event))) {
    return createResponse(403, { error: `You can only delete your own ${many}` });
  }
  if (!(await posts.remove(messageId, replyId))) return notFound(one);
  return respondWithGroup(200, id, event);
}
const deleteMessage = (id, messageId, event) => removePost(id, messageId, null, event);
const deleteReply = removePost;

async function toggleLike(id, messageId, replyId, event) {
  if (!(await readGroup(id))) return notFound('Group');
  const liked = await thread(docClient, 'circle', id).toggleLike(messageId, replyId, callerId(event));
  if (liked === null) return notFound(replyId ? 'Reply' : 'Message');
  return respondWithGroup(200, id, event, { liked });
}
const toggleMessageLike = (id, messageId, event) => toggleLike(id, messageId, null, event);
const toggleReplyLike = toggleLike;

async function addReply(id, messageId, event) {
  const { content } = parseBody(event);
  if (!content) return createResponse(400, { error: 'Missing required field: content' });
  const [group, author] = await Promise.all([readGroup(id), authorOf(docClient, callerId(event))]);
  if (!group) return notFound('Group');
  if (!author) return createResponse(403, { error: 'Finish setting up your profile before posting.' });
  const reply = { id: newId('reply'), messageId, ...author, content, createdAt: new Date().toISOString(), likes: 0, likedBy: [] };
  if (!(await thread(docClient, 'circle', id).addReply(messageId, reply))) return notFound('Message');
  return respondWithGroup(201, id, event, { reply });
}

/** Change a circle's sessions, if nobody else has since they were read. */
async function changeSessions(id, event, change) {
  for (let attempt = 1; ; attempt += 1) {
    const group = await readGroup(id);
    if (!group) return { response: notFound('Group') };
    if (!(await isModerator(group, event))) {
      return { response: createResponse(403, { error: 'Only circle owners and organisers can manage sessions' }) };
    }
    const next = change(group.scheduledSessions || []);
    if (!next) return { response: notFound('Session') };
    try {
      await updateGroupFields(id, { scheduledSessions: next }, group.scheduledSessions ? '#scheduledSessions = :was' : 'attribute_not_exists(#scheduledSessions)', group.scheduledSessions ? { ':was': group.scheduledSessions } : {});
      return {};
    } catch (error) {
      if (error.name !== 'ConditionalCheckFailedException' || attempt >= 10) throw error;
    }
  }
}

async function createSession(id, event) {
  const { title, description, date, time, hostId, hostName, meetingLink } = parseBody(event);
  if (!title || !description || !date || !time || !hostId || !hostName) {
    return createResponse(400, { error: 'Missing required fields: title, description, date, time, hostId, hostName' });
  }
  const session = { id: newId('session'), groupId: id, title, description, date, time, hostId, hostName, meetingLink: meetingLink || '' };
  const { response } = await changeSessions(id, event, (sessions) => [...sessions, session]);
  return response || respondWithGroup(201, id, event, { session });
}

async function updateSession(id, sessionId, event) {
  const body = parseBody(event);
  const changes = {};
  for (const key of ['title', 'description', 'date', 'time']) if (body[key]) changes[key] = body[key];
  if (body.meetingLink !== undefined) changes.meetingLink = body.meetingLink;
  const { response } = await changeSessions(id, event, (sessions) => (sessions.some((s) => s.id === sessionId)
    ? sessions.map((s) => (s.id === sessionId ? { ...s, ...changes } : s)) : null));
  return response || respondWithGroup(200, id, event);
}

async function deleteSession(id, sessionId, event) {
  const { response } = await changeSessions(id, event, (sessions) => (sessions.some((s) => s.id === sessionId)
    ? sessions.filter((s) => s.id !== sessionId) : null));
  return response || respondWithGroup(200, id, event);
}

exports.handler = withAccess('circles', handleRequest);
