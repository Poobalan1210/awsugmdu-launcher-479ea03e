const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand, GetCommand, UpdateCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { withAccess } = require('./shared/access');
const { callerId, callerIsAdmin, callerIsTeam, reviewPointsProblem } = require('./shared/verify-auth');
const { scanAll, queryAll } = require('./shared/db');
const { authorOf } = require('./shared/people');
const { saveWithPoints, changePoints } = require('./shared/points');
const { safeMessage } = require('./shared/errors');
const { sendResult } = require('./shared/result-email');

const client = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(client);

const SPOTLIGHT_TABLE = process.env.SPOTLIGHT_TABLE_NAME || 'awsug-spotlight';

// How long an approved submission stays listed in the public spotlight.
const VISIBILITY_DAYS = parseInt(process.env.SPOTLIGHT_VISIBILITY_DAYS || '30', 10);
const DAY_MS = 24 * 60 * 60 * 1000;

// The moment a submission became publicly visible. Older records may predate
// reviewedAt, so fall back to the submission timestamps.
function getPublishedAt(item) {
  return item.reviewedAt || item.submittedAt || item.createdAt || null;
}

// Annotate an approved submission with its listing window. Records are never
// deleted on expiry — they simply stop being served to the public listing, and
// stay visible to their owner and to admins.
function withVisibility(item) {
  if (!item || item.status !== 'approved') return item;

  const publishedAt = getPublishedAt(item);
  const publishedMs = publishedAt ? new Date(publishedAt).getTime() : NaN;
  if (Number.isNaN(publishedMs)) return item;

  const expiresMs = publishedMs + VISIBILITY_DAYS * DAY_MS;

  return {
    ...item,
    publishedAt,
    expiresAt: new Date(expiresMs).toISOString(),
    expired: Date.now() >= expiresMs,
  };
}

// What everyone sees of an approved submission. The review itself is for the
// submitter and the reviewers.
const PUBLIC_FIELDS = [
  'id', 'userId', 'userName', 'userAvatar', 'title', 'description', 'type', 'url', 'imageUrl', 'tags', 'status', 'points',
  'submittedAt', 'createdAt', 'publishedAt', 'expiresAt', 'expired',
];

/** A submission as this caller may see it, or null when it isn't theirs to see. */
function shownTo(submission, { userId, isTeam }) {
  const full = withVisibility(submission);
  if (isTeam || submission.userId === userId) return full;
  if (submission.status !== 'approved') return null;
  return Object.fromEntries(PUBLIC_FIELDS.filter((f) => full[f] !== undefined).map((f) => [f, full[f]]));
}
const viewer = async (event) => ({ userId: callerId(event), isTeam: await callerIsTeam(event) });

// Helper function to generate CORS headers
function getCorsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  };
}

// Helper function to generate response
function createResponse(statusCode, body, headers = {}) {
  return {
    statusCode,
    headers: {
      ...getCorsHeaders(),
      ...headers,
    },
    body: JSON.stringify(body),
  };
}

const handleRequest = async (event) => {
  console.log('Request:', event.httpMethod, event.path || event.resource);

  // Handle CORS preflight
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 200,
      headers: getCorsHeaders(),
      body: ''
    };
  }

  try {
    const method = event.httpMethod;
    const path = event.path || event.requestContext?.path || '';

    // Parse path
    const pathParts = path.split('/').filter(p => p);
    const stageIndex = pathParts.findIndex(p => ['dev', 'staging', 'prod'].includes(p));
    const startIndex = stageIndex >= 0 ? stageIndex + 1 : 0;
    const routeParts = pathParts.slice(startIndex);

    const resource = routeParts[0]; // 'spotlight'
    const id = routeParts[1];
    const action = routeParts[2]; // 'review'

    // Who may call each route is in shared/access.js.

    if (resource === 'spotlight') {
      if (method === 'GET' && !id) {
        // GET /spotlight — List submissions
        return await listSubmissions(event);
      } else if (method === 'POST' && !id) {
        // POST /spotlight — Create submission
        return await createSubmission(event);
      } else if (method === 'POST' && id && action === 'review') {
        // POST /spotlight/{id}/review — Review submission
        return await reviewSubmission(id, event);
      } else if ((method === 'PUT' || method === 'PATCH') && id && !action) {
        // PUT /spotlight/{id} — Owner updates their own submission
        return await updateSubmission(id, event);
      } else if (method === 'DELETE' && id && !action) {
        // DELETE /spotlight/{id} — Delete submission
        return await deleteSubmission(id, event);
      } else if (method === 'GET' && id && !action) {
        // GET /spotlight/{id} — Get single submission
        return await getSubmission(id, event);
      }
    }

    console.log('Route not matched:', { resource, id, action, method, path, routeParts });

    return createResponse(404, { error: 'Not found' });
  } catch (error) {
    console.error('Error:', error);
    return createResponse(500, {
      error: 'Internal server error',
      message: safeMessage(error)
    });
  }
};

// List submissions with optional filters
async function listSubmissions(event) {
  const queryParams = event.queryStringParameters || {};
  const { status, userId } = queryParams;

  const byIndex = (IndexName, field, value) => queryAll(docClient, {
    TableName: SPOTLIGHT_TABLE, IndexName, KeyConditionExpression: '#k = :v',
    ExpressionAttributeNames: { '#k': field }, ExpressionAttributeValues: { ':v': value },
  });
  let submissions;
  if (userId) submissions = await byIndex('userId-index', 'userId', userId);
  else if (status) submissions = await byIndex('status-index', 'status', status);
  else submissions = await scanAll(docClient, { TableName: SPOTLIGHT_TABLE });
  if (status) submissions = submissions.filter((s) => s.status === status);

  // Sort by submittedAt descending
  submissions.sort((a, b) => new Date(b.submittedAt) - new Date(a.submittedAt));

  const who = await viewer(event);
  const decorated = submissions.map((s) => shownTo(s, who)).filter(Boolean);

  // The public listing opts in to dropping submissions past their window.
  // Owner ("My Submissions") and admin views omit the flag and see everything.
  const visibleOnly = ['1', 'true', 'yes'].includes(String(queryParams.visibleOnly).toLowerCase());

  return createResponse(200, {
    submissions: visibleOnly ? decorated.filter((s) => !s.expired) : decorated,
    visibilityDays: VISIBILITY_DAYS,
  });
}

// Get single submission
async function getSubmission(id, event) {
  const { Item } = await docClient.send(new GetCommand({ TableName: SPOTLIGHT_TABLE, Key: { id } }));
  const submission = Item && shownTo(Item, await viewer(event));
  return submission ? createResponse(200, { submission }) : createResponse(404, { error: 'Spotlight submission not found' });
}

// Create a new spotlight submission
async function createSubmission(event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;

  const { title, description, type, url, imageUrl, tags } = body || {};

  if (!title || !description || !type || !url) {
    return createResponse(400, {
      error: 'Missing required fields: title, description, type, url'
    });
  }

  // Validate type
  const validTypes = ['project', 'blog', 'video', 'other'];
  if (!validTypes.includes(type)) {
    return createResponse(400, { error: 'Type must be one of: project, blog, video, other' });
  }

  const author = await authorOf(docClient, callerId(event));
  if (!author) return createResponse(403, { error: 'Finish setting up your profile before submitting.' });

  const id = `spotlight-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  const now = new Date().toISOString();

  const submission = {
    id,
    ...author,
    title,
    description,
    type,
    url,
    ...(imageUrl && { imageUrl }),
    tags: tags || [],
    status: 'pending',
    points: 0,
    submittedAt: now,
    createdAt: now,
    updatedAt: now
  };

  await docClient.send(new PutCommand({
    TableName: SPOTLIGHT_TABLE,
    Item: submission
  }));

  return createResponse(201, { submission });
}

// Statuses a submitter is allowed to edit.
// Approved submissions are locked: they are publicly listed and may already have
// awarded points, so changing their content would bypass moderation.
const OWNER_EDITABLE_STATUSES = ['pending', 'rejected'];

// Update a spotlight submission (owner only)
async function updateSubmission(id, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;

  const { title, description, type, url, imageUrl, tags } = body || {};
  const userId = callerId(event);

  if (!title || !description || !type || !url) {
    return createResponse(400, {
      error: 'Missing required fields: title, description, type, url'
    });
  }

  const validTypes = ['project', 'blog', 'video', 'other'];
  if (!validTypes.includes(type)) {
    return createResponse(400, { error: 'Type must be one of: project, blog, video, other' });
  }

  const existing = await docClient.send(new GetCommand({
    TableName: SPOTLIGHT_TABLE,
    Key: { id }
  }));

  if (!existing.Item) {
    return createResponse(404, { error: 'Spotlight submission not found' });
  }

  const submission = existing.Item;

  if (submission.userId !== userId) {
    return createResponse(403, { error: 'You can only edit your own submissions' });
  }

  if (!OWNER_EDITABLE_STATUSES.includes(submission.status)) {
    return createResponse(409, {
      error: 'Approved submissions can no longer be edited. Please contact an admin.'
    });
  }

  const now = new Date().toISOString();
  const sets = [];
  const removes = [];
  const names = {};
  const values = {};

  const setAttr = (attr, value) => {
    names[`#${attr}`] = attr;
    values[`:${attr}`] = value;
    sets.push(`#${attr} = :${attr}`);
  };
  const removeAttr = (attr) => {
    names[`#${attr}`] = attr;
    removes.push(`#${attr}`);
  };

  setAttr('title', String(title).trim());
  setAttr('description', String(description).trim());
  setAttr('type', type);
  setAttr('url', String(url).trim());
  setAttr('tags', Array.isArray(tags) ? tags : []);
  setAttr('updatedAt', now);

  if (imageUrl) {
    setAttr('imageUrl', imageUrl);
  } else if (submission.imageUrl) {
    removeAttr('imageUrl');
  }

  // A rejected submission that gets edited goes back into the review queue.
  if (submission.status === 'rejected') {
    setAttr('status', 'pending');
    setAttr('points', 0);
    ['reviewedBy', 'reviewerName', 'reviewedAt', 'adminNotes'].forEach((attr) => {
      if (submission[attr] !== undefined) removeAttr(attr);
    });
  }

  const updateExpression = `SET ${sets.join(', ')}` +
    (removes.length ? ` REMOVE ${removes.join(', ')}` : '');

  await docClient.send(new UpdateCommand({
    TableName: SPOTLIGHT_TABLE,
    Key: { id },
    UpdateExpression: updateExpression,
    // It may have been approved while it was being edited.
    ConditionExpression: '#status = :was',
    ExpressionAttributeNames: { ...names, '#status': 'status' },
    ExpressionAttributeValues: { ...values, ':was': submission.status }
  }));

  const updated = await docClient.send(new GetCommand({
    TableName: SPOTLIGHT_TABLE,
    Key: { id }
  }));

  return createResponse(200, { submission: withVisibility(updated.Item) });
}

// Review a spotlight submission (approve/reject with optional points)
async function reviewSubmission(id, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;

  const { status, points, adminNotes, reviewerName } = body || {};
  const reviewedBy = callerId(event);

  if (!['approved', 'rejected'].includes(status)) {
    return createResponse(400, { error: 'Status must be either "approved" or "rejected"' });
  }

  // Check if submission exists
  const existing = await docClient.send(new GetCommand({
    TableName: SPOTLIGHT_TABLE,
    Key: { id }
  }));

  if (!existing.Item) {
    return createResponse(404, { error: 'Spotlight submission not found' });
  }

  const submission = existing.Item;

  // An organiser can correct the points of one already approved.
  if (submission.status === 'approved' && status === 'approved' && (await callerIsAdmin(event))) {
    return await correctPoints(submission, points, reviewedBy);
  }

  // Don't allow re-reviewing already reviewed submissions 
  // (unless it's still pending)
  if (submission.status !== 'pending') {
    return createResponse(400, { error: 'Submission has already been reviewed' });
  }

  if (submission.userId === reviewedBy && !(await callerIsAdmin(event))) {
    return createResponse(403, { error: 'Someone else has to review your own submission.' });
  }

  const awardedPoints = status === 'approved' ? Number(points || 0) : 0;
  const problem = await reviewPointsProblem(event, awardedPoints);
  if (problem) return createResponse(400, { error: problem });
  const now = new Date().toISOString();

  // The review and the points it earns are saved together.
  const review = { Update: {
    TableName: SPOTLIGHT_TABLE,
    Key: { id },
    UpdateExpression: 'SET #status = :status, points = :points, reviewedBy = :reviewedBy, reviewedAt = :now, updatedAt = :now' +
      (reviewerName ? ', reviewerName = :reviewerName' : '') +
      (adminNotes ? ', adminNotes = :adminNotes' : ''),
    ConditionExpression: '#status = :pending',
    ExpressionAttributeNames: { '#status': 'status' },
    ExpressionAttributeValues: {
      ':status': status, ':points': awardedPoints, ':reviewedBy': reviewedBy, ':now': now, ':pending': 'pending',
      ...(reviewerName ? { ':reviewerName': reviewerName } : {}),
      ...(adminNotes ? { ':adminNotes': adminNotes } : {}),
    },
  } };
  const saved = await saveWithPoints(docClient, [review], {
    userId: submission.userId,
    points: awardedPoints,
    entryKey: `spotlight#${id}`,
    type: 'submission',
    reason: `Community Spotlight approved: ${submission.title}`,
    awardedBy: reviewedBy,
    activity: {
      type: 'submission_approved', spotlightId: id, spotlightTitle: submission.title, points: awardedPoints, reviewedBy, timestamp: now,
      description: `Community Spotlight "${submission.title}" approved`,
    },
    now,
  });
  if (!saved) return createResponse(409, { error: 'Someone else just reviewed this submission. Refresh to see it.' });
  // adminNotes are for organisers only, so the email leaves them out.
  await sendResult(docClient, { userIds: [submission.userId], status, kind: 'Community Spotlight submission', title: submission.title, points: awardedPoints });

  // Fetch updated submission
  const updated = await docClient.send(new GetCommand({
    TableName: SPOTLIGHT_TABLE,
    Key: { id }
  }));

  return createResponse(200, { submission: withVisibility(updated.Item) });
}

/**
 * Change what an approved submission earned. The member's balances move by the
 * difference, never below zero. reviewedAt stays: it sets how long the
 * submission is listed.
 */
async function correctPoints(submission, value, reviewedBy) {
  const { id } = submission;
  const points = typeof value === 'number' ? value : NaN;
  if (!Number.isInteger(points) || points < 0) return createResponse(400, { error: 'Points must be a whole number, 0 or more' });
  const before = Number(submission.points) || 0;
  if (points === before) return createResponse(200, { submission: withVisibility(submission) });

  const now = new Date().toISOString();
  const rev = (submission.pointsRev || 0) + 1;
  const write = { Update: {
    TableName: SPOTLIGHT_TABLE,
    Key: { id },
    UpdateExpression: 'SET points = :points, pointsRev = :rev, updatedAt = :now',
    // Two corrections at once: only the first is saved.
    ConditionExpression: `#status = :approved AND ${submission.pointsRev ? 'pointsRev = :was' : 'attribute_not_exists(pointsRev)'}`,
    ExpressionAttributeNames: { '#status': 'status' },
    ExpressionAttributeValues: { ':points': points, ':rev': rev, ':now': now, ':approved': 'approved', ...(submission.pointsRev ? { ':was': submission.pointsRev } : {}) },
  } };
  const delta = points - before;
  const reason = `Community Spotlight points changed: ${submission.title}`;
  const { status } = await changePoints(docClient, {
    userId: submission.userId,
    points: delta,
    clamp: delta < 0,
    entryKey: `spotlight#${id}#${rev}`,
    type: 'submission',
    reason,
    awardedBy: reviewedBy,
    activity: delta > 0 ? { type: 'points_awarded', points: delta, reason, pointType: 'submission', awardedBy: reviewedBy, timestamp: now } : undefined,
    now,
    also: [write],
  });
  if (status === 'no_user') return createResponse(409, { error: 'This member deleted their account, so their points cannot be changed.' });
  if (status !== 'done') return createResponse(409, { error: 'Someone else just changed this submission. Refresh to see it.' });
  return createResponse(200, { submission: withVisibility({ ...submission, points, pointsRev: rev, updatedAt: now }) });
}

// Delete a spotlight submission.
// When a userId is supplied (submitter deleting their own entry) ownership is enforced.
// Admin callers omit userId and keep the previous unrestricted behaviour.
async function deleteSubmission(id, event) {
  const requesterId = callerId(event);

  const existing = await docClient.send(new GetCommand({
    TableName: SPOTLIGHT_TABLE,
    Key: { id }
  }));

  if (!existing.Item) {
    return createResponse(404, { error: 'Spotlight submission not found' });
  }

  if (existing.Item.userId !== requesterId && !(await callerIsAdmin(event))) {
    return createResponse(403, { error: 'You can only delete your own submissions' });
  }

  await docClient.send(new DeleteCommand({
    TableName: SPOTLIGHT_TABLE,
    Key: { id }
  }));

  return createResponse(200, { message: 'Spotlight submission deleted successfully', id });
}

exports.handler = withAccess('spotlight', handleRequest);
