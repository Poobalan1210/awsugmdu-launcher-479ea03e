const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand, GetCommand, UpdateCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { withAccess } = require('./shared/access');
const { callerId, callerIsAdmin, callerIsTeam, reviewPointsProblem } = require('./shared/verify-auth');
const { scanAll, queryAll, mapLimit } = require('./shared/db');
const { saveWithPoints } = require('./shared/points');
const { register, withPeople, withPeopleAll, removeEvent } = require('./shared/registrations');
const { thread } = require('./shared/threads');
const { listSubmissions, addSubmission, findSubmission, reviewItems, submissionCount, removeSubmissions } = require('./shared/submissions');
const { authorOf } = require('./shared/people');
const { safeMessage } = require('./shared/errors');
const { sendResult } = require('./shared/result-email');

const client = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(client);

const SPRINTS_TABLE = process.env.SPRINTS_TABLE_NAME || 'awsug-sprints';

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
  
  // Handle CORS preflight - must be first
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
    
    // Parse path - handle both /dev/sprints and /sprints formats
    const pathParts = path.split('/').filter(p => p);
    const stageIndex = pathParts.findIndex(p => ['dev', 'staging', 'prod'].includes(p));
    const startIndex = stageIndex >= 0 ? stageIndex + 1 : 0;
    const routeParts = pathParts.slice(startIndex);
    
    const resource = routeParts[0];
    const id = routeParts[1];
    const action = routeParts[2];
    const subAction = routeParts[3];

    // Who may call each route is in shared/access.js.

    // Route handling
    if (resource === 'sprints') {
      if (method === 'GET' && !id) {
        // GET /sprints - List all sprints
        return await listSprints(event);
      } else if (method === 'GET' && id && !action) {
        // GET /sprints/{id} - Get single sprint
        return await getSprint(id, event);
      } else if (method === 'POST' && !id) {
        // POST /sprints - Create sprint
        return await createSprint(event);
      } else if (method === 'PUT' && id && !action) {
        // PUT /sprints/{id} - Update sprint
        return await updateSprint(id, event);
      } else if (method === 'POST' && id && action === 'sessions' && !subAction) {
        // POST /sprints/{id}/sessions - Add session to sprint
        return await addSession(id, event);
      } else if (method === 'PUT' && id && action === 'sessions' && subAction) {
        // PUT /sprints/{id}/sessions/{sessionId} - Update session
        return await updateSession(id, subAction, event);
      } else if (method === 'DELETE' && id && action === 'sessions' && subAction) {
        // DELETE /sprints/{id}/sessions/{sessionId} - Delete session
        return await deleteSession(id, subAction, event);
      } else if (method === 'DELETE' && id && !action) {
        // DELETE /sprints/{id} - Delete sprint
        return await deleteSprint(id, event);
      } else if (method === 'POST' && id && action === 'sessions' && subAction && routeParts[4] === 'register') {
        // POST /sprints/{id}/sessions/{sessionId}/register - Register user for session
        return await registerForSession(id, subAction, event);
      } else if (method === 'POST' && id && action === 'register') {
        // POST /sprints/{id}/register - Register user for sprint
        return await registerForSprint(id, event);
      } else if (method === 'POST' && id && action === 'submit') {
        // POST /sprints/{id}/submit - Submit work for sprint
        return await submitWork(id, event);
      } else if (method === 'POST' && id && action === 'submissions' && subAction && routeParts[4] === 'review') {
        // POST /sprints/{id}/submissions/{submissionId}/review - Review submission
        return await reviewSubmission(id, subAction, event);
      } else if (method === 'POST' && id && action === 'forum' && !subAction) {
        // POST /sprints/{id}/forum - Create forum post
        return await createForumPost(id, event);
      } else if (method === 'POST' && id && action === 'forum' && subAction && routeParts[4] === 'reply') {
        // POST /sprints/{id}/forum/{postId}/reply - Reply to forum post
        return await replyToForumPost(id, subAction, event);
      }
    }
    
    // Log for debugging
    console.log('Route not matched:', { resource, id, action, subAction, method, path, routeParts });
    
    // For OPTIONS requests, always return CORS headers even for unmatched routes
    if (method === 'OPTIONS') {
      return {
        statusCode: 200,
        headers: getCorsHeaders(),
        body: ''
      };
    }
    
    return createResponse(404, { error: 'Not found' });
  } catch (error) {
    if (error.statusCode) return createResponse(error.statusCode, { error: error.message });
    console.error('Error:', error);
    return createResponse(500, { 
      error: 'Internal server error',
      message: safeMessage(error) 
    });
  }
};

const parseBody = (event) => (typeof event.body === 'string' ? JSON.parse(event.body) : event.body) || {};
const newId = (prefix) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
const notFound = (what) => createResponse(404, { error: `${what} not found` });

async function readSprint(id) {
  return (await docClient.send(new GetCommand({ TableName: SPRINTS_TABLE, Key: { id } }))).Item || null;
}

// What everyone may see of someone else's submission. Feedback, uploaded
// documents and form answers are for that member and the reviewers.
const PUBLIC_SUBMISSION_FIELDS = [
  'id', 'sprintId', 'userId', 'userName', 'userAvatar', 'blogUrl', 'githubUrl', 'submittedAt', 'points', 'status',
];
function publicSubmission(submission) {
  return Object.fromEntries(PUBLIC_SUBMISSION_FIELDS.filter((f) => submission[f] !== undefined).map((f) => [f, submission[f]]));
}

/** A sprint without its submissions and forum, for lists. */
const summary = ({ submissions, forumPosts, ...sprint }) => ({ ...sprint, submissionCount: submissionCount({ submissions, ...sprint }) });

/** A sprint with its people, submissions and forum, as this caller may see them. */
async function sprintFor(event, sprint) {
  const [full, submissions, forum, isTeam] = await Promise.all([
    withPeople(docClient, 'sprint', sprint),
    listSubmissions(docClient, sprint),
    thread(docClient, 'sprint', sprint.id).load({ parent: sprint }),
    callerIsTeam(event),
  ]);
  return {
    ...full,
    submissions: submissions.map((s) => (isTeam || s.userId === callerId(event) ? s : publicSubmission(s))),
    forumPosts: forum.messages,
  };
}
const respondWithSprint = async (statusCode, id, event, extra = {}) =>
  createResponse(statusCode, { sprint: await sprintFor(event, await readSprint(id)), ...extra });

// Sprint dates are days in India. The last day counts until midnight there.
const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const startOf = (date) => new Date(DAY_ONLY.test(date) ? `${date}T00:00:00+05:30` : date);
const endOf = (date) => new Date(DAY_ONLY.test(date) ? `${date}T23:59:59.999+05:30` : date);

/** Save the status its dates give a sprint, when that has changed. */
async function refreshStatus(sprint) {
  const now = new Date();
  const startDate = startOf(sprint.startDate);
  const endDate = endOf(sprint.endDate);
  let status = sprint.status;
  if (now < startDate) status = 'upcoming';
  else if (now >= startDate && now <= endDate) status = 'active';
  else if (now > endDate) status = 'completed';
  if (status === sprint.status) return;

  sprint.status = status;
  try {
    await docClient.send(new UpdateCommand({
      TableName: SPRINTS_TABLE,
      Key: { id: sprint.id },
      UpdateExpression: 'SET #status = :status, updatedAt = :updatedAt',
      ConditionExpression: 'attribute_exists(id)', // it may have just been deleted
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ':status': status, ':updatedAt': now.toISOString() },
    }));
  } catch (error) {
    if (error.name !== 'ConditionalCheckFailedException') throw error;
  }
}

// List all sprints
async function listSprints(event) {
  const { status, view } = event.queryStringParameters || {};
  const sprints = status
    ? await queryAll(docClient, {
      TableName: SPRINTS_TABLE,
      IndexName: 'status-index',
      KeyConditionExpression: '#status = :status',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ':status': status },
    })
    : await scanAll(docClient, { TableName: SPRINTS_TABLE });

  // Newest first
  sprints.sort((a, b) => new Date(b.startDate) - new Date(a.startDate));
  for (const sprint of sprints) await refreshStatus(sprint);

  // ?view=summary leaves out the submissions, which are most of the response.
  // GET /sprints/{id} still has them.
  if (view === 'summary') {
    return createResponse(200, { sprints: (await withPeopleAll(docClient, 'sprint', sprints)).map(summary) });
  }
  return createResponse(200, { sprints: await mapLimit(sprints, 10, (s) => sprintFor(event, s)) });
}

// Get single sprint
async function getSprint(id, event) {
  const sprint = await readSprint(id);
  if (!sprint) return notFound('Sprint');
  await refreshStatus(sprint);
  return createResponse(200, { sprint: await sprintFor(event, sprint) });
}

// Create sprint
async function createSprint(event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  
  const {
    title,
    theme,
    description,
    startDate,
    endDate,
    githubRepo,
    submissionFormConfig
  } = body;
  
  // Validation
  if (!title || !description || !startDate || !endDate) {
    return createResponse(400, { 
      error: 'Missing required fields: title, description, startDate, endDate' 
    });
  }
  
  // Validate dates
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (end <= start) {
    return createResponse(400, { 
      error: 'End date must be after start date' 
    });
  }
  
  // Generate ID
  const id = `sprint-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  
  const now = new Date().toISOString();
  const startDateObj = startOf(startDate);
  const endDateObj = endOf(endDate);
  const currentDate = new Date();
  
  // Determine initial status based on dates
  let status = 'upcoming';
  if (currentDate >= startDateObj && currentDate <= endDateObj) {
    status = 'active';
  } else if (currentDate > endDateObj) {
    status = 'completed';
  }
  
  const sprint = {
    id,
    title,
    theme: theme || '', // Default to empty string if not provided
    description,
    startDate,
    endDate,
    status,
    participants: 0,
    sessions: [],
    submissions: [],
    registeredUsers: [],
    githubRepo: githubRepo || undefined,
    submissionFormConfig: submissionFormConfig || undefined,
    createdAt: now,
    updatedAt: now
  };
  
  await docClient.send(new PutCommand({
    TableName: SPRINTS_TABLE,
    Item: sprint
  }));
  
  return createResponse(201, { sprint: await sprintFor(event, sprint) });
}

// Update sprint
async function updateSprint(id, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  
  // Check if sprint exists
  const existing = await docClient.send(new GetCommand({
    TableName: SPRINTS_TABLE,
    Key: { id }
  }));
  
  if (!existing.Item) {
    return createResponse(404, { error: 'Sprint not found' });
  }

  const startDate = body.startDate ?? existing.Item.startDate;
  const endDate = body.endDate ?? existing.Item.endDate;
  if ((body.startDate !== undefined || body.endDate !== undefined) && !(new Date(endDate) > new Date(startDate))) {
    return createResponse(400, { error: 'End date must be after start date' });
  }
  
  // Build update expression
  const updateExpressions = [];
  const expressionAttributeNames = {};
  const expressionAttributeValues = {};
  
  const allowedFields = [
    'title', 'theme', 'description', 'startDate', 'endDate', 'githubRepo', 'status', 'submissionFormConfig'
  ];
  
  allowedFields.forEach(field => {
    if (body[field] !== undefined) {
      updateExpressions.push(`#${field} = :${field}`);
      expressionAttributeNames[`#${field}`] = field;
      expressionAttributeValues[`:${field}`] = body[field];
    }
  });
  
  // Always update updatedAt
  updateExpressions.push('updatedAt = :updatedAt');
  expressionAttributeValues[':updatedAt'] = new Date().toISOString();
  
  if (updateExpressions.length === 0) {
    return createResponse(400, { error: 'No fields to update' });
  }
  
  await docClient.send(new UpdateCommand({
    TableName: SPRINTS_TABLE,
    Key: { id },
    UpdateExpression: `SET ${updateExpressions.join(', ')}`,
    ExpressionAttributeNames: expressionAttributeNames,
    ExpressionAttributeValues: expressionAttributeValues
  }));

  // New dates can mean it has started or ended.
  await refreshStatus({ ...existing.Item, ...body, id, startDate, endDate, status: body.status ?? existing.Item.status });
  return respondWithSprint(200, id, event);
}

/** Change a sprint's sessions, if nobody changed them since they were read. */
async function changeSessions(id, change) {
  for (let attempt = 1; ; attempt += 1) {
    const sprint = await readSprint(id);
    if (!sprint) return notFound('Sprint');
    const sessions = change(sprint.sessions || []);
    if (!sessions) return notFound('Session');
    try {
      await docClient.send(new UpdateCommand({
        TableName: SPRINTS_TABLE,
        Key: { id },
        UpdateExpression: 'SET sessions = :sessions, updatedAt = :updatedAt',
        ConditionExpression: sprint.sessions ? 'sessions = :was' : 'attribute_exists(id) AND attribute_not_exists(sessions)',
        ExpressionAttributeValues: {
          ':sessions': sessions,
          ':updatedAt': new Date().toISOString(),
          ...(sprint.sessions ? { ':was': sprint.sessions } : {}),
        },
      }));
      return null;
    } catch (error) {
      if (error.name !== 'ConditionalCheckFailedException' || attempt >= 10) throw error;
    }
  }
}

/** The session details an organiser sends. Who is registered is never one of them. */
function sessionDetails(event) {
  const { id, registeredUsers, registeredCount, createdAt, updatedAt, ...details } = parseBody(event);
  return details;
}

// Add session to sprint
async function addSession(id, event) {
  const session = { ...sessionDetails(event), id: newId('ses'), registeredUsers: [], createdAt: new Date().toISOString() };
  const refused = await changeSessions(id, (sessions) => [...sessions, session]);
  return refused || respondWithSprint(201, id, event, { session });
}

// Update session in sprint
async function updateSession(sprintId, sessionId, event) {
  const details = { ...sessionDetails(event), updatedAt: new Date().toISOString() };
  let session;
  const refused = await changeSessions(sprintId, (sessions) => {
    session = sessions.find((s) => s.id === sessionId);
    if (!session) return null;
    session = { ...session, ...details };
    return sessions.map((s) => (s.id === sessionId ? session : s));
  });
  return refused || respondWithSprint(200, sprintId, event, { session });
}

// Delete session from sprint
async function deleteSession(sprintId, sessionId, event) {
  const refused = await changeSessions(sprintId, (sessions) => (sessions.some((s) => s.id === sessionId)
    ? sessions.filter((s) => s.id !== sessionId) : null));
  if (refused) return refused;
  await removeEvent(docClient, 'sprint-session', sprintId, sessionId);
  return respondWithSprint(200, sprintId, event, { message: 'Session deleted successfully' });
}

// Register the caller for a sprint
async function registerForSprint(id, event) {
  const result = await register(docClient, { kind: 'sprint', id, userIds: [callerId(event)] });
  if (result.status === 'not_found') return notFound('Sprint');
  const alreadyRegistered = result.added.length === 0;
  return respondWithSprint(200, id, event, {
    message: alreadyRegistered ? 'User already registered' : 'Successfully registered for sprint',
    alreadyRegistered,
  });
}

// Register the caller for one session
async function registerForSession(sprintId, sessionId, event) {
  const result = await register(docClient, { kind: 'sprint-session', id: sprintId, sessionId, userIds: [callerId(event)] });
  if (result.status === 'not_found') return notFound('Session');
  const alreadyRegistered = result.added.length === 0;
  const sprint = await sprintFor(event, await readSprint(sprintId));
  return createResponse(200, {
    sprint,
    session: sprint.sessions.find((s) => s.id === sessionId),
    message: alreadyRegistered ? 'User already registered for this session' : 'Successfully registered for session',
    alreadyRegistered,
  });
}

// Delete sprint, with its sessions, submissions, forum and registrations
async function deleteSprint(id) {
  const sprint = await readSprint(id);
  if (!sprint) return notFound('Sprint');
  await docClient.send(new DeleteCommand({ TableName: SPRINTS_TABLE, Key: { id } }));
  await Promise.all([
    removeEvent(docClient, 'sprint', id),
    ...(sprint.sessions || []).map((s) => removeEvent(docClient, 'sprint-session', id, s.id)),
    thread(docClient, 'sprint', id).removeAll(),
    removeSubmissions(docClient, id),
  ]);
  return createResponse(200, { message: 'Sprint deleted successfully', id });
}

// Submit work for sprint
async function submitWork(id, event) {
  const { blogUrl, githubUrl, comments, supportingDocuments, isFirstTimeKiro, customFields } = parseBody(event);

  // Validate the blog URL is hosted on AWS Builder Center if provided.
  // Any path is accepted (/content/..., /project/..., etc.) — only the host is
  // enforced, plus a non-empty path so the bare homepage isn't accepted.
  if (blogUrl) {
    const builderUrlPattern = /^https:\/\/builder\.aws\.com\/.+$/;
    if (!builderUrlPattern.test(blogUrl)) {
      return createResponse(400, { 
        error: 'Invalid blog URL. Please provide a valid AWS Builder Center URL (e.g., https://builder.aws.com/...)' 
      });
    }
  }
  
  // Validate GitHub URL if provided
  if (githubUrl) {
    const githubUrlPattern = /^https:\/\/(www\.)?github\.com\/.+\/.+$/;
    if (!githubUrlPattern.test(githubUrl)) {
      return createResponse(400, { 
        error: 'Invalid GitHub URL. Please provide a valid GitHub repository URL' 
      });
    }
  }
  
  // At least one of blogUrl or githubUrl must be provided
  if (!blogUrl && !githubUrl) {
    return createResponse(400, { 
      error: 'Please provide at least one of: AWS Builder Center blog URL or GitHub repository URL' 
    });
  }
  
  const [sprint, author] = await Promise.all([readSprint(id), authorOf(docClient, callerId(event))]);
  if (!sprint) return notFound('Sprint');
  if (!author) return createResponse(403, { error: 'Finish setting up your profile before submitting.' });

  const submission = {
    id: newId('sub'),
    sprintId: id,
    ...author,
    ...(blogUrl && { blogUrl }),
    ...(githubUrl && { githubUrl }),
    ...(comments && { comments }),
    ...(supportingDocuments && supportingDocuments.length > 0 && { supportingDocuments }),
    ...(isFirstTimeKiro !== undefined && { isFirstTimeKiro }),
    ...(customFields && { customFields }),
    submittedAt: new Date().toISOString(),
    points: 0,
    status: 'pending',
  };
  if (!(await addSubmission(docClient, submission))) {
    return createResponse(400, { error: 'You already have a pending submission for this sprint' });
  }
  return respondWithSprint(201, id, event, { submission });
}

// Review submission. The review and the points it earns are saved together.
async function reviewSubmission(sprintId, submissionId, event) {
  const { status, points, feedback, reviewerName } = parseBody(event);
  if (!['approved', 'rejected'].includes(status)) {
    return createResponse(400, { error: 'Status must be either "approved" or "rejected"' });
  }
  const awarded = status === 'approved' ? Number(points || 0) : 0;
  const problem = await reviewPointsProblem(event, awarded);
  if (problem) return createResponse(400, { error: problem });

  const sprint = await readSprint(sprintId);
  if (!sprint) return notFound('Sprint');
  const submission = await findSubmission(docClient, sprint, submissionId);
  if (!submission) return notFound('Submission');
  const reviewedBy = callerId(event);
  if (submission.userId === reviewedBy && !(await callerIsAdmin(event))) {
    return createResponse(403, { error: 'Someone else has to review your own submission.' });
  }
  if (submission.status === 'approved') {
    return createResponse(409, { error: 'This submission is already approved.' });
  }

  const now = new Date().toISOString();
  const changes = {
    status, points: awarded, reviewedBy, reviewedAt: now,
    ...(feedback && { feedback }),
    ...(reviewerName && { reviewerName }),
  };
  const title = sprint.title || sprintId;
  const saved = await saveWithPoints(docClient, reviewItems(sprint, submission, changes), {
    userId: submission.userId,
    points: awarded,
    entryKey: `sprint-submission#${sprintId}#${submissionId}`,
    type: 'submission',
    reason: `Sprint submission approved: ${title}`,
    awardedBy: reviewedBy,
    activity: { type: 'submission_approved', sprintId, sprintTitle: title, submissionId, points: awarded, reviewedBy, timestamp: now },
    now,
  });
  if (!saved) return createResponse(409, { error: 'Someone else just reviewed this submission. Refresh to see it.' });
  await sendResult(docClient, {
    userIds: [submission.userId], status, kind: 'sprint submission for', title, points: awarded, feedback,
    nextStep: 'You can send a new submission while the sprint is open.',
  });
  return respondWithSprint(200, sprintId, event, { submission: { ...submission, ...changes } });
}

// Create forum post
async function createForumPost(id, event) {
  const { title, content } = parseBody(event);
  if (!title || !content) return createResponse(400, { error: 'Missing required fields: title, content' });
  const [sprint, author] = await Promise.all([readSprint(id), authorOf(docClient, callerId(event))]);
  if (!sprint) return notFound('Sprint');
  if (!author) return createResponse(403, { error: 'Finish setting up your profile before posting.' });

  const post = { id: newId('post'), sprintId: id, ...author, title, content, createdAt: new Date().toISOString(), replies: [], likes: 0 };
  await thread(docClient, 'sprint', id).add(post);
  return respondWithSprint(201, id, event, { post });
}

// Reply to forum post
async function replyToForumPost(sprintId, postId, event) {
  const { content } = parseBody(event);
  if (!content) return createResponse(400, { error: 'Missing required field: content' });
  const [sprint, author] = await Promise.all([readSprint(sprintId), authorOf(docClient, callerId(event))]);
  if (!sprint) return notFound('Sprint');
  if (!author) return createResponse(403, { error: 'Finish setting up your profile before posting.' });

  const reply = { id: newId('reply'), postId, ...author, content, createdAt: new Date().toISOString(), likes: 0 };
  if (!(await thread(docClient, 'sprint', sprintId).addReply(postId, reply))) return notFound('Post');
  return respondWithSprint(201, sprintId, event, { reply });
}

exports.handler = withAccess('sprints', handleRequest);
