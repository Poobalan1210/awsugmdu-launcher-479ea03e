const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand, GetCommand, UpdateCommand, ScanCommand, QueryCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { withVerifiedAuth, callerId, callerIsAdmin } = require('./verify-auth');

const client = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(client);

const GROUPS_TABLE = process.env.CERTIFICATION_GROUPS_TABLE_NAME || 'awsug-circles';
const USERS_TABLE = process.env.USERS_TABLE_NAME || 'awsug-users';

// Platform roles allowed to moderate ANY circle (pin/unpin a post, add entries
// by hand to an agent circle). Mirrors ADMIN_ROLES in meetups-crud.
const ADMIN_ROLES = new Set(['admin', 'organiser']);

// Email allow-list fallback, same convention as users-crud/adminUtils.js.
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

// Identify the caller from the Authorization header instead of a body field, so
// a client can't just claim someone else's userId to unlock moderator actions.
//
// The token is verified by withVerifiedAuth before the handler runs.
function getCallerId(event) {
  return callerId(event);
}

// A circle's moderators are its own owners plus platform admins/organisers.
// Returns false (never throws) so callers can treat it as a plain permission
// check — a failed lookup denies rather than opens the action up.
async function isModerator(circle, callerId) {
  if (!callerId) return false;
  if ((circle.owners || []).includes(callerId)) return true;

  try {
    const res = await docClient.send(new GetCommand({
      TableName: USERS_TABLE,
      Key: { userId: callerId },
    }));
    const user = res.Item;
    if (!user) return false;

    // roles is stored as [{ role: 'organiser', ... }]; tolerate plain strings.
    const roles = (user.roles || []).map((r) => (typeof r === 'string' ? r : r && r.role));
    if (roles.some((r) => ADMIN_ROLES.has(r))) return true;
    if (user.role && ADMIN_ROLES.has(user.role)) return true;

    const email = String(user.email || '').toLowerCase();
    return !!email && ADMIN_EMAILS.includes(email);
  } catch (e) {
    console.error('Moderator lookup failed:', e);
    return false;
  }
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
  // eslint-disable-next-line import/no-unresolved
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
  if (!type) throw new Error('Invalid agentConfig: unknown agent type');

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

    // Every write is by the signed-in member, whatever userId the body names.
    // Creating, editing and deleting circles is organiser-only; scheduling
    // sessions is for the circle's moderators.
    if (method !== 'GET' && resource === 'circles') {
      const uid = callerId(event);
      if (!uid) return createResponse(401, { error: 'Please sign in again.' });
      if (!action && !(await callerIsAdmin(event))) {
        return createResponse(403, { error: 'Only organisers can do that.' });
      }
      if (action === 'sessions') {
        const g = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
        if (g.Item && !(await isModerator(g.Item, uid))) {
          return createResponse(403, { error: 'Only circle owners and organisers can manage sessions' });
        }
      }
      if (method === 'POST' && action !== 'sessions') {
        let body = {};
        try { body = (typeof event.body === 'string' ? JSON.parse(event.body) : event.body) || {}; } catch { body = {}; }
        event.body = JSON.stringify({ ...body, userId: uid });
      }
    }

    if (resource === 'circles') {
      if (method === 'GET' && !id) return await listGroups(event);
      if (method === 'GET' && id && !action) return await getGroup(id);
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
      if (method === 'DELETE' && id && action === 'sessions' && subId) return await deleteSession(id, subId);
    }
    
    return createResponse(404, { error: 'Not found' });
  } catch (error) {
    console.error('Error:', error);
    return createResponse(500, { error: 'Internal server error', message: error.message });
  }
};

async function listGroups(event) {
  const queryParams = event.queryStringParameters || {};
  const level = queryParams.level;
  // ?view=summary leaves out the messages, which are most of the response.
  // GET /circles/{id} still has them.
  const view = (groups) => (queryParams.view === 'summary'
    ? groups.map(({ messages, ...group }) => ({ ...group, messageCount: (messages || []).length }))
    : groups);
  
  if (level) {
    const result = await docClient.send(new QueryCommand({
      TableName: GROUPS_TABLE,
      IndexName: 'level-index',
      KeyConditionExpression: '#level = :level',
      ExpressionAttributeNames: { '#level': 'level' },
      ExpressionAttributeValues: { ':level': level }
    }));
    return createResponse(200, { groups: view(result.Items || []) });
  }
  
  const result = await docClient.send(new ScanCommand({ TableName: GROUPS_TABLE }));
  return createResponse(200, { groups: view(result.Items || []) });
}

async function getGroup(id) {
  const result = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  if (!result.Item) return createResponse(404, { error: 'Group not found' });
  return createResponse(200, { group: result.Item });
}

async function createGroup(event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const { name, level, description, ownerId, ownerIds, color } = body;
  
  if (!name || !level || !description) {
    return createResponse(400, { error: 'Missing required fields: name, level, description' });
  }
  
  // Support both single ownerId and multiple ownerIds
  let owners = [];
  if (ownerIds && Array.isArray(ownerIds) && ownerIds.length > 0) {
    owners = ownerIds;
  } else if (ownerId) {
    owners = [ownerId];
  } else {
    return createResponse(400, { error: 'At least one owner is required' });
  }
  
  const id = `group-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
  const now = new Date().toISOString();
  
  const group = {
    id, name, level, description,
    members: owners, // Owners are automatically members
    owners: owners,
    color: color || 'bg-blue-500',
    scheduledSessions: [],
    messages: [],
    createdAt: now,
    updatedAt: now
  };
  
  await docClient.send(new PutCommand({ TableName: GROUPS_TABLE, Item: group }));
  return createResponse(201, { group });
}

async function updateGroup(id, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const existing = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  if (!existing.Item) return createResponse(404, { error: 'Group not found' });
  
  const { name, description, color, agentConfig } = body;
  const updates = [];
  const values = { ':updatedAt': new Date().toISOString() };
  // Alias every attribute name. Several of these ("name", "level") are
  // DynamoDB reserved words, and an unaliased reserved word makes the WHOLE
  // UpdateExpression fail (e.g. editing a circle's level silently 500s because
  // the form also sends "name"). Routing all attributes through
  // ExpressionAttributeNames sidesteps the reserved-word list entirely.
  const names = { '#updatedAt': 'updatedAt' };

  if (name) { updates.push('#name = :name'); values[':name'] = name; names['#name'] = 'name'; }
  if (description) { updates.push('#description = :description'); values[':description'] = description; names['#description'] = 'description'; }
  if (color) { updates.push('#color = :color'); values[':color'] = color; names['#color'] = 'color'; }
  if (body.level) { updates.push('#level = :level'); values[':level'] = body.level; names['#level'] = 'level'; }

  // agentConfig is set/cleared by admins from the UI. Pass null to remove it.
  if (agentConfig !== undefined) {
    updates.push('#agentConfig = :agentConfig');
    names['#agentConfig'] = 'agentConfig';
    values[':agentConfig'] = agentConfig === null
      ? null
      : sanitizeAgentConfig(agentConfig, existing.Item.agentConfig);
  }
  updates.push('#updatedAt = :updatedAt');

  await docClient.send(new UpdateCommand({
    TableName: GROUPS_TABLE, Key: { id },
    UpdateExpression: `SET ${updates.join(', ')}`,
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
  }));
  
  const updated = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  return createResponse(200, { group: updated.Item });
}

async function deleteGroup(id) {
  const existing = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  if (!existing.Item) return createResponse(404, { error: 'Group not found' });
  await docClient.send(new DeleteCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  return createResponse(200, { message: 'Group deleted successfully' });
}

async function joinGroup(id, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const { userId } = body;
  if (!userId) return createResponse(400, { error: 'userId is required' });
  
  const existing = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  if (!existing.Item) return createResponse(404, { error: 'Group not found' });
  
  const group = existing.Item;
  if (group.members.includes(userId)) {
    return createResponse(400, { error: 'User already a member' });
  }
  
  const updatedMembers = [...group.members, userId];
  await docClient.send(new UpdateCommand({
    TableName: GROUPS_TABLE, Key: { id },
    UpdateExpression: 'SET members = :members, updatedAt = :updatedAt',
    ExpressionAttributeValues: {
      ':members': updatedMembers,
      ':updatedAt': new Date().toISOString()
    }
  }));
  
  const updated = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  return createResponse(200, { group: updated.Item });
}

async function leaveGroup(id, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const { userId } = body;
  if (!userId) return createResponse(400, { error: 'userId is required' });
  
  const existing = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  if (!existing.Item) return createResponse(404, { error: 'Group not found' });
  
  const group = existing.Item;
  if (group.owners.includes(userId)) {
    return createResponse(400, { error: 'Owners cannot leave the group' });
  }
  
  const updatedMembers = group.members.filter(m => m !== userId);
  await docClient.send(new UpdateCommand({
    TableName: GROUPS_TABLE, Key: { id },
    UpdateExpression: 'SET members = :members, updatedAt = :updatedAt',
    ExpressionAttributeValues: {
      ':members': updatedMembers,
      ':updatedAt': new Date().toISOString()
    }
  }));
  
  const updated = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  return createResponse(200, { group: updated.Item });
}

async function postMessage(id, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const { userId, userName, userAvatar, content, isPinned, isJobPost } = body;
  
  if (!userId || !userName || !content) {
    return createResponse(400, { error: 'Missing required fields: userId, userName, content' });
  }
  
  const existing = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  if (!existing.Item) return createResponse(404, { error: 'Group not found' });
  
  const group = existing.Item;
  const isAgentPost = String(userId).startsWith('agent-');
  // Only resolve the caller when a privileged path actually needs it, so plain
  // member posts keep their single-read cost.
  const needsModerator = (group.agentConfig && group.agentConfig.enabled && !isAgentPost) || isPinned;
  const moderator = needsModerator ? await isModerator(group, getCallerId(event)) : false;

  // Agent circles are broadcast channels: the agent posts automatically, and a
  // moderator may add an entry by hand (e.g. a job the scraper missed). Regular
  // members can still reply/like (handled by other routes).
  if (group.agentConfig && group.agentConfig.enabled && !isAgentPost && !moderator) {
    return createResponse(403, { error: 'This is an agent circle. Top-level posting is disabled; you can reply to the agent\'s updates.' });
  }

  const messageId = `msg-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
  const now = new Date().toISOString();
  
  const message = {
    id: messageId, groupId: id, userId, userName,
    userAvatar: userAvatar || '', content, createdAt: now,
    replies: [], likes: 0, likedBy: [],
    // Pinning on create is a moderator action; agents pin via the digest Lambda.
    isPinned: isPinned ? (isAgentPost || moderator) : false,
    // Marks a hand-added listing so the UI can badge it as a job entry.
    isJobPost: !!isJobPost,
  };
  
  const updatedMessages = [...(group.messages || []), message];
  await docClient.send(new UpdateCommand({
    TableName: GROUPS_TABLE, Key: { id },
    UpdateExpression: 'SET messages = :messages, updatedAt = :updatedAt',
    ExpressionAttributeValues: { ':messages': updatedMessages, ':updatedAt': now }
  }));
  
  const updated = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  return createResponse(201, { group: updated.Item, message });
}

async function updateMessage(id, messageId, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const { content, isPinned } = body;
  
  const existing = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  if (!existing.Item) return createResponse(404, { error: 'Group not found' });
  
  const group = existing.Item;
  const messages = group.messages || [];
  const msgIndex = messages.findIndex(m => m.id === messageId);
  if (msgIndex === -1) return createResponse(404, { error: 'Message not found' });

  const callerId = getCallerId(event);
  const moderator = await isModerator(group, callerId);

  // Pinning is a moderator action. Content edits stay with the author (a
  // moderator can edit too).
  if (isPinned !== undefined && !moderator) {
    return createResponse(403, { error: 'Only circle owners and organisers can pin or unpin posts' });
  }
  if (content !== undefined && !moderator && messages[msgIndex].userId !== callerId) {
    return createResponse(403, { error: 'You can only edit your own posts' });
  }
  
  if (content) messages[msgIndex].content = content;
  if (isPinned !== undefined) messages[msgIndex].isPinned = !!isPinned;
  messages[msgIndex].updatedAt = new Date().toISOString();
  
  await docClient.send(new UpdateCommand({
    TableName: GROUPS_TABLE, Key: { id },
    UpdateExpression: 'SET messages = :messages, updatedAt = :updatedAt',
    ExpressionAttributeValues: { ':messages': messages, ':updatedAt': new Date().toISOString() }
  }));
  
  const updated = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  return createResponse(200, { group: updated.Item });
}

async function deleteMessage(id, messageId, event) {
  const existing = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  if (!existing.Item) return createResponse(404, { error: 'Group not found' });
  
  const group = existing.Item;
  const messages = group.messages || [];
  const updatedMessages = messages.filter(m => m.id !== messageId);
  
  if (messages.length === updatedMessages.length) {
    return createResponse(404, { error: 'Message not found' });
  }
  const target = messages.find(m => m.id === messageId);
  const uid = getCallerId(event);
  if (target.userId !== uid && !(await isModerator(group, uid))) {
    return createResponse(403, { error: 'You can only delete your own posts' });
  }
  
  await docClient.send(new UpdateCommand({
    TableName: GROUPS_TABLE, Key: { id },
    UpdateExpression: 'SET messages = :messages, updatedAt = :updatedAt',
    ExpressionAttributeValues: { ':messages': updatedMessages, ':updatedAt': new Date().toISOString() }
  }));
  
  const updated = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  return createResponse(200, { group: updated.Item });
}

async function toggleMessageLike(id, messageId, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const { userId } = body;
  if (!userId) return createResponse(400, { error: 'userId is required' });
  
  const existing = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  if (!existing.Item) return createResponse(404, { error: 'Group not found' });
  
  const group = existing.Item;
  const messages = group.messages || [];
  const msgIndex = messages.findIndex(m => m.id === messageId);
  if (msgIndex === -1) return createResponse(404, { error: 'Message not found' });
  
  const message = messages[msgIndex];
  const likedBy = message.likedBy || [];
  const hasLiked = likedBy.includes(userId);
  
  if (hasLiked) {
    message.likedBy = likedBy.filter(id => id !== userId);
    message.likes = Math.max(0, (message.likes || 0) - 1);
  } else {
    message.likedBy = [...likedBy, userId];
    message.likes = (message.likes || 0) + 1;
  }
  
  messages[msgIndex] = message;
  await docClient.send(new UpdateCommand({
    TableName: GROUPS_TABLE, Key: { id },
    UpdateExpression: 'SET messages = :messages, updatedAt = :updatedAt',
    ExpressionAttributeValues: { ':messages': messages, ':updatedAt': new Date().toISOString() }
  }));
  
  const updated = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  return createResponse(200, { group: updated.Item, liked: !hasLiked });
}

async function addReply(id, messageId, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const { userId, userName, userAvatar, content } = body;
  
  if (!userId || !userName || !content) {
    return createResponse(400, { error: 'Missing required fields: userId, userName, content' });
  }
  
  const existing = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  if (!existing.Item) return createResponse(404, { error: 'Group not found' });
  
  const group = existing.Item;
  const messages = group.messages || [];
  const msgIndex = messages.findIndex(m => m.id === messageId);
  if (msgIndex === -1) return createResponse(404, { error: 'Message not found' });
  
  const replyId = `reply-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
  const now = new Date().toISOString();
  
  const reply = {
    id: replyId, messageId, userId, userName,
    userAvatar: userAvatar || '', content, createdAt: now,
    likes: 0, likedBy: []
  };
  
  messages[msgIndex].replies = [...(messages[msgIndex].replies || []), reply];
  
  await docClient.send(new UpdateCommand({
    TableName: GROUPS_TABLE, Key: { id },
    UpdateExpression: 'SET messages = :messages, updatedAt = :updatedAt',
    ExpressionAttributeValues: { ':messages': messages, ':updatedAt': now }
  }));
  
  const updated = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  return createResponse(201, { group: updated.Item, reply });
}

async function updateReply(id, messageId, replyId, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const { content, isPinned } = body;
  if (content === undefined && isPinned === undefined) {
    return createResponse(400, { error: 'content or isPinned is required' });
  }
  
  const existing = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  if (!existing.Item) return createResponse(404, { error: 'Group not found' });
  
  const group = existing.Item;
  const messages = group.messages || [];
  const msgIndex = messages.findIndex(m => m.id === messageId);
  if (msgIndex === -1) return createResponse(404, { error: 'Message not found' });
  
  const replies = messages[msgIndex].replies || [];
  const replyIndex = replies.findIndex(r => r.id === replyId);
  if (replyIndex === -1) return createResponse(404, { error: 'Reply not found' });

  const callerId = getCallerId(event);
  const moderator = await isModerator(group, callerId);

  // Same split as top-level posts: moderators pin, authors edit.
  if (isPinned !== undefined && !moderator) {
    return createResponse(403, { error: 'Only circle owners and organisers can pin or unpin comments' });
  }
  if (content !== undefined && !moderator && replies[replyIndex].userId !== callerId) {
    return createResponse(403, { error: 'You can only edit your own comments' });
  }
  
  if (content !== undefined) replies[replyIndex].content = content;
  if (isPinned !== undefined) replies[replyIndex].isPinned = !!isPinned;
  replies[replyIndex].updatedAt = new Date().toISOString();
  messages[msgIndex].replies = replies;
  
  await docClient.send(new UpdateCommand({
    TableName: GROUPS_TABLE, Key: { id },
    UpdateExpression: 'SET messages = :messages, updatedAt = :updatedAt',
    ExpressionAttributeValues: { ':messages': messages, ':updatedAt': new Date().toISOString() }
  }));
  
  const updated = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  return createResponse(200, { group: updated.Item });
}

async function deleteReply(id, messageId, replyId, event) {
  const existing = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  if (!existing.Item) return createResponse(404, { error: 'Group not found' });
  
  const group = existing.Item;
  const messages = group.messages || [];
  const msgIndex = messages.findIndex(m => m.id === messageId);
  if (msgIndex === -1) return createResponse(404, { error: 'Message not found' });
  
  const replies = messages[msgIndex].replies || [];
  const updatedReplies = replies.filter(r => r.id !== replyId);
  
  if (replies.length === updatedReplies.length) {
    return createResponse(404, { error: 'Reply not found' });
  }
  const target = replies.find(r => r.id === replyId);
  const uid = getCallerId(event);
  if (target.userId !== uid && !(await isModerator(group, uid))) {
    return createResponse(403, { error: 'You can only delete your own comments' });
  }
  
  messages[msgIndex].replies = updatedReplies;
  
  await docClient.send(new UpdateCommand({
    TableName: GROUPS_TABLE, Key: { id },
    UpdateExpression: 'SET messages = :messages, updatedAt = :updatedAt',
    ExpressionAttributeValues: { ':messages': messages, ':updatedAt': new Date().toISOString() }
  }));
  
  const updated = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  return createResponse(200, { group: updated.Item });
}

async function toggleReplyLike(id, messageId, replyId, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const { userId } = body;
  if (!userId) return createResponse(400, { error: 'userId is required' });
  
  const existing = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  if (!existing.Item) return createResponse(404, { error: 'Group not found' });
  
  const group = existing.Item;
  const messages = group.messages || [];
  const msgIndex = messages.findIndex(m => m.id === messageId);
  if (msgIndex === -1) return createResponse(404, { error: 'Message not found' });
  
  const replies = messages[msgIndex].replies || [];
  const replyIndex = replies.findIndex(r => r.id === replyId);
  if (replyIndex === -1) return createResponse(404, { error: 'Reply not found' });
  
  const reply = replies[replyIndex];
  const likedBy = reply.likedBy || [];
  const hasLiked = likedBy.includes(userId);
  
  if (hasLiked) {
    reply.likedBy = likedBy.filter(id => id !== userId);
    reply.likes = Math.max(0, (reply.likes || 0) - 1);
  } else {
    reply.likedBy = [...likedBy, userId];
    reply.likes = (reply.likes || 0) + 1;
  }
  
  replies[replyIndex] = reply;
  messages[msgIndex].replies = replies;
  
  await docClient.send(new UpdateCommand({
    TableName: GROUPS_TABLE, Key: { id },
    UpdateExpression: 'SET messages = :messages, updatedAt = :updatedAt',
    ExpressionAttributeValues: { ':messages': messages, ':updatedAt': new Date().toISOString() }
  }));
  
  const updated = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  return createResponse(200, { group: updated.Item, liked: !hasLiked });
}

async function createSession(id, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const { title, description, date, time, hostId, hostName, meetingLink } = body;
  
  if (!title || !description || !date || !time || !hostId || !hostName) {
    return createResponse(400, { error: 'Missing required fields: title, description, date, time, hostId, hostName' });
  }
  
  const existing = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  if (!existing.Item) return createResponse(404, { error: 'Group not found' });
  
  const group = existing.Item;
  const sessionId = `session-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
  
  const session = {
    id: sessionId, groupId: id, title, description, date, time,
    hostId, hostName, meetingLink: meetingLink || ''
  };
  
  const updatedSessions = [...(group.scheduledSessions || []), session];
  await docClient.send(new UpdateCommand({
    TableName: GROUPS_TABLE, Key: { id },
    UpdateExpression: 'SET scheduledSessions = :sessions, updatedAt = :updatedAt',
    ExpressionAttributeValues: { ':sessions': updatedSessions, ':updatedAt': new Date().toISOString() }
  }));
  
  const updated = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  return createResponse(201, { group: updated.Item, session });
}

async function updateSession(id, sessionId, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  
  const existing = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  if (!existing.Item) return createResponse(404, { error: 'Group not found' });
  
  const group = existing.Item;
  const sessions = group.scheduledSessions || [];
  const sessionIndex = sessions.findIndex(s => s.id === sessionId);
  if (sessionIndex === -1) return createResponse(404, { error: 'Session not found' });
  
  const { title, description, date, time, meetingLink } = body;
  if (title) sessions[sessionIndex].title = title;
  if (description) sessions[sessionIndex].description = description;
  if (date) sessions[sessionIndex].date = date;
  if (time) sessions[sessionIndex].time = time;
  if (meetingLink !== undefined) sessions[sessionIndex].meetingLink = meetingLink;
  
  await docClient.send(new UpdateCommand({
    TableName: GROUPS_TABLE, Key: { id },
    UpdateExpression: 'SET scheduledSessions = :sessions, updatedAt = :updatedAt',
    ExpressionAttributeValues: { ':sessions': sessions, ':updatedAt': new Date().toISOString() }
  }));
  
  const updated = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  return createResponse(200, { group: updated.Item });
}

async function deleteSession(id, sessionId) {
  const existing = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  if (!existing.Item) return createResponse(404, { error: 'Group not found' });
  
  const group = existing.Item;
  const sessions = group.scheduledSessions || [];
  const updatedSessions = sessions.filter(s => s.id !== sessionId);
  
  if (sessions.length === updatedSessions.length) {
    return createResponse(404, { error: 'Session not found' });
  }
  
  await docClient.send(new UpdateCommand({
    TableName: GROUPS_TABLE, Key: { id },
    UpdateExpression: 'SET scheduledSessions = :sessions, updatedAt = :updatedAt',
    ExpressionAttributeValues: { ':sessions': updatedSessions, ':updatedAt': new Date().toISOString() }
  }));
  
  const updated = await docClient.send(new GetCommand({ TableName: GROUPS_TABLE, Key: { id } }));
  return createResponse(200, { group: updated.Item });
}

exports.handler = withVerifiedAuth(handleRequest);
