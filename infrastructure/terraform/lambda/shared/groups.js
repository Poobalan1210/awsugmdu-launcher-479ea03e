// College Champs and Cloud Clubs: the same thing twice, with different names.
// colleges-crud and cloud-clubs-crud each call groupApi with theirs.
//
// One table holds the groups, their shared tasks (type global_task) and the
// work sent in for them (type task_submission). Points here belong to the
// group, not to members, so none of this touches the points ledger.
//
// Master copy: lambda/shared/. Run `npm run sync` in lambda/ after editing.
const crypto = require('crypto');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand, GetCommand, UpdateCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { scanAll, transact, cancelCodes } = require('./db');
const { authorOf } = require('./people');
const { safeMessage } = require('./errors');
const { sendResult } = require('./result-email');
const { callerId, callerIsTeam, reviewPointsProblem } = require('./verify-auth');

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
};
const respond = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });
const newId = (prefix) => `${prefix}-${Date.now()}-${crypto.randomBytes(5).toString('hex')}`;
const isConditionFailure = (e) => e.name === 'ConditionalCheckFailedException';
const withoutType = ({ type, ...item }) => item;

/**
 * names:
 *   path         'colleges'            the route
 *   label        'College'             in messages
 *   one, many    'college', 'colleges' response keys
 *   idField      'collegeId'           on submissions and activities
 *   lead         'champsLead'          and champsLeadId
 *   activity     'college_task_approved'
 *   userId, userFlag  'champCollegeId', 'isCollegeChamp' on the member
 *   role         given to the lead
 *   page         the site's page for these groups
 */
function groupApi(TABLE, names) {
  const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({ region: process.env.AWS_REGION }));
  const USERS_TABLE = process.env.USERS_TABLE_NAME || 'awsug-users';
  const { label, one, many, idField, lead } = names;
  const leadId = `${lead}Id`;

  const notFound = (what = label) => respond(404, { error: `${what} not found` });
  const read = async (id) => (await docClient.send(new GetCommand({ TableName: TABLE, Key: { id }, ConsistentRead: true }))).Item || null;
  const readGroup = async (id) => { const item = await read(id); return item && !item.type ? item : null; };
  const ofType = (type) => scanAll(docClient, {
    TableName: TABLE, FilterExpression: '#type = :type', ExpressionAttributeNames: { '#type': 'type' }, ExpressionAttributeValues: { ':type': type },
  });

  /** SET these fields on a group. Resolves to the group, or null if it is gone. */
  async function update(id, sets, values, { condition, names: extra = {} } = {}) {
    try {
      const r = await docClient.send(new UpdateCommand({
        TableName: TABLE,
        Key: { id },
        UpdateExpression: `SET ${[...sets, 'updatedAt = :now'].join(', ')}`,
        ConditionExpression: ['attribute_exists(id)', 'attribute_not_exists(#type)', condition].filter(Boolean).join(' AND '),
        ExpressionAttributeNames: { '#type': 'type', ...extra },
        ExpressionAttributeValues: { ...values, ':now': new Date().toISOString() },
        ReturnValues: 'ALL_NEW',
      }));
      return r.Attributes;
    } catch (error) {
      if (isConditionFailure(error)) return null;
      throw error;
    }
  }
  const saved = (group) => (group ? respond(200, { success: true, [one]: group }) : notFound());

  /** Replace one of a group's lists, starting again if someone else changed it. */
  async function changeList(id, field, change) {
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const group = await readGroup(id);
      if (!group) return notFound();
      const next = change(group[field] || [], group);
      if (!Array.isArray(next)) return next;
      const group2 = await update(id, [`${field} = :next`], { ':next': next, ...(group[field] ? { ':was': group[field] } : {}) },
        { condition: group[field] ? `${field} = :was` : `attribute_not_exists(${field})` });
      if (group2) return saved(group2);
    }
    throw Object.assign(new Error('Too many changes at once. Please try again.'), { expose: true });
  }

  // ── Groups ──────────────────────────────────────────────────────
  const groups = async () => (await scanAll(docClient, { TableName: TABLE })).filter((item) => !item.type);

  async function list() {
    const items = (await groups()).sort((a, b) => a.rank - b.rank);
    return respond(200, { [many]: items, count: items.length });
  }

  async function create(body) {
    const { id, name, shortName, location, logo } = body;
    if (!id || !name || !shortName || !location || !body[lead]) {
      return respond(400, { error: `Missing required fields: id, name, shortName, location, ${lead}` });
    }
    const now = new Date().toISOString();
    const group = {
      id, name, shortName, location,
      [lead]: body[lead],
      [leadId]: body[leadId] || null,
      totalPoints: 0,
      rank: Math.max(0, ...(await groups()).map((g) => g.rank || 0)) + 1,
      joinedDate: now,
      logo: logo || null,
      completedTasks: [],
      hostedEvents: [],
      members: body[leadId] ? [body[leadId]] : [],
      createdAt: now,
      updatedAt: now,
    };
    try {
      await docClient.send(new PutCommand({ TableName: TABLE, Item: group, ConditionExpression: 'attribute_not_exists(id)' }));
    } catch (error) {
      if (isConditionFailure(error)) return respond(409, { error: `A ${label.toLowerCase()} with this id already exists` });
      throw error;
    }
    if (body[leadId]) await markMember(body[leadId], id, true);
    return respond(201, { success: true, [one]: group });
  }

  const UPDATABLE = ['name', 'shortName', 'location', lead, leadId, 'totalPoints', 'rank', 'logo', 'completedTasks', 'hostedEvents', 'members', 'pointActivities'];
  async function edit(id, body) {
    // { addPoints: { points, reason } } adds to whatever the total is now.
    if (body.addPoints) {
      const points = Number(body.addPoints.points);
      const reason = String(body.addPoints.reason || '').trim();
      if (!Number.isInteger(points) || points === 0 || !reason) return respond(400, { error: 'Enter the points, a whole number, and a reason' });
      const now = new Date().toISOString();
      return saved(await update(id, [
        'totalPoints = if_not_exists(totalPoints, :zero) + :points',
        'pointActivities = list_append(if_not_exists(pointActivities, :empty), :activity)',
      ], { ':zero': 0, ':points': points, ':empty': [], ':activity': [{ id: newId('pa'), points, reason, awardedAt: now, date: now }] }));
    }
    const fields = UPDATABLE.filter((f) => body[f] !== undefined);
    if (fields.length === 0) return respond(400, { error: 'No valid fields to update' });
    return saved(await update(id, fields.map((f) => `#${f} = :${f}`), Object.fromEntries(fields.map((f) => [`:${f}`, body[f]])),
      { names: Object.fromEntries(fields.map((f) => [`#${f}`, f])) }));
  }

  async function remove(id) {
    if (!(await readGroup(id))) return notFound();
    await docClient.send(new DeleteCommand({ TableName: TABLE, Key: { id } }));
    return respond(200, { success: true, message: `${label} deleted successfully` });
  }

  // ── Tasks ───────────────────────────────────────────────────────
  const TASK_FIELDS = ['title', 'description', 'points', 'category', 'order', 'isDefault'];

  async function createTask(body) {
    const { title, description, points, category, order, isDefault } = body;
    if (!title || !description || !points || !category) return respond(400, { error: 'Missing required fields' });
    const task = {
      id: newId('task'), type: 'global_task', title, description, points, category,
      order: order || 999, isDefault: isDefault || false, createdAt: new Date().toISOString(),
    };
    await docClient.send(new PutCommand({ TableName: TABLE, Item: task }));
    return respond(200, { task: withoutType(task) });
  }

  async function updateTask(taskId, body) {
    const task = await read(taskId);
    if (task?.type !== 'global_task') return notFound('Task');
    const changes = Object.fromEntries(TASK_FIELDS
      .filter((f) => (['order', 'isDefault'].includes(f) ? body[f] !== undefined : body[f])).map((f) => [f, body[f]]));
    const updated = { ...task, ...changes, updatedAt: new Date().toISOString() };
    await docClient.send(new PutCommand({ TableName: TABLE, Item: updated }));
    return respond(200, { task: withoutType(updated) });
  }

  async function deleteTask(taskId) {
    if ((await read(taskId))?.type !== 'global_task') return notFound('Task');
    await docClient.send(new DeleteCommand({ TableName: TABLE, Key: { id: taskId } }));
    return respond(200, { success: true });
  }

  /** The update that marks a task done and adds its points, or null if it is done already. */
  function completion(group, { taskId, taskPoints, bonusPoints = 0 }) {
    if ((group.completedTasks || []).some((t) => t.taskId === taskId)) return null;
    const now = new Date().toISOString();
    return {
      TableName: TABLE,
      Key: { id: group.id },
      UpdateExpression: 'SET completedTasks = list_append(if_not_exists(completedTasks, :empty), :task), '
        + 'totalPoints = if_not_exists(totalPoints, :zero) + :points, updatedAt = :now',
      ConditionExpression: group.completedTasks ? 'completedTasks = :was' : 'attribute_exists(id) AND attribute_not_exists(completedTasks)',
      ExpressionAttributeValues: {
        ':empty': [], ':zero': 0, ':now': now,
        ':task': [{ taskId, completedAt: now, ...(bonusPoints > 0 && { bonusPoints }), ...(taskPoints !== undefined && { taskPoints }) }],
        ':points': (Number(taskPoints) || 0) + (Number(bonusPoints) || 0),
        ...(group.completedTasks ? { ':was': group.completedTasks } : {}),
      },
    };
  }

  async function completeTask(id, body) {
    if (!body.taskId) return respond(400, { error: 'Task ID is required' });
    for (let attempt = 1; ; attempt += 1) {
      const group = await readGroup(id);
      if (!group) return notFound();
      const write = completion(group, body);
      if (!write) return respond(400, { error: 'Task already completed' });
      try {
        return saved((await docClient.send(new UpdateCommand({ ...write, ReturnValues: 'ALL_NEW' }))).Attributes);
      } catch (error) {
        if (!isConditionFailure(error) || attempt >= 10) throw error;
      }
    }
  }

  // ── Work sent in for tasks ──────────────────────────────────────
  async function submit(event, id, taskId, body) {
    if (!body.comments) return respond(400, { error: 'Comments are required' });
    const [group, author] = await Promise.all([readGroup(id), authorOf(docClient, callerId(event))]);
    if (!group) return notFound();
    if (!author) return respond(403, { error: 'Finish setting up your profile before submitting.' });
    const now = new Date().toISOString();
    const submission = {
      id: newId('sub'),
      [idField]: id,
      taskId,
      submittedBy: author.userId,
      submittedByName: author.userName,
      comments: body.comments,
      ...(body.fileUrl && { fileUrl: body.fileUrl }),
      ...(body.fileName && { fileName: body.fileName }),
      submittedAt: now,
      status: 'pending',
    };
    await docClient.send(new PutCommand({ TableName: TABLE, Item: { type: 'task_submission', ...submission, createdAt: now } }));
    return respond(200, { success: true, submission });
  }

  /** Everything for the team; for anyone else, their own and their group's. */
  async function submissions(event) {
    const me = callerId(event);
    let items = await ofType('task_submission');
    if (!(await callerIsTeam(event))) {
      const mine = new Set((await groups()).filter((g) => g[leadId] === me || (g.members || []).includes(me)).map((g) => g.id));
      items = items.filter((s) => s.submittedBy === me || mine.has(s[idField]));
    }
    return respond(200, { submissions: items.map(withoutType) });
  }

  async function review(event, submissionId, body) {
    const { status, reviewComments } = body;
    if (!['approved', 'rejected', 'needs_revision'].includes(status)) return respond(400, { error: 'Valid status is required' });
    const points = Number(body.pointsAwarded || 0);
    const problem = await reviewPointsProblem(event, points);
    if (problem) return respond(400, { error: problem });
    const reviewedBy = callerId(event);

    for (let attempt = 1; ; attempt += 1) {
      const submission = await read(submissionId);
      if (submission?.type !== 'task_submission') return notFound('Submission');
      if (submission.status === 'approved') return respond(409, { error: 'This submission is already approved.' });

      const now = new Date().toISOString();
      const changes = { status, reviewedBy, reviewedAt: now, ...(reviewComments && { reviewComments }), ...(points > 0 && { pointsAwarded: points }) };
      const fields = Object.keys(changes);
      const items = [{ Update: {
        TableName: TABLE,
        Key: { id: submissionId },
        UpdateExpression: `SET ${fields.map((f) => `#${f} = :${f}`).join(', ')}`,
        ConditionExpression: '#status = :was',
        ExpressionAttributeNames: Object.fromEntries(fields.map((f) => [`#${f}`, f])),
        ExpressionAttributeValues: { ...Object.fromEntries(fields.map((f) => [`:${f}`, changes[f]])), ':was': submission.status },
      } }];
      if (status === 'approved') {
        // The task and the group's points are saved with the review.
        const group = await readGroup(submission[idField]);
        const write = group && completion(group, { taskId: submission.taskId, taskPoints: points });
        if (write) items.push({ Update: write });
      }
      try {
        await transact(docClient, items);
      } catch (error) {
        if (!cancelCodes(error)?.includes('ConditionalCheckFailed') || attempt >= 8) throw error;
        continue;
      }
      if (status === 'approved' && submission.submittedBy) await logApproval(submission, points, reviewedBy, now);
      await tellMember(submission, { status, points, reviewComments });
      return respond(200, { success: true, submission: withoutType({ ...submission, ...changes }) });
    }
  }

  async function tellMember(submission, { status, points, reviewComments }) {
    const [task, group] = await Promise.all([read(submission.taskId), readGroup(submission[idField])]).catch(() => []);
    await sendResult(docClient, {
      userIds: [submission.submittedBy], status, kind: 'task', title: task?.title || `${label} task`, points, pointsFor: group?.name || `Your ${label}`,
      feedback: reviewComments, nextStep: 'You can send it again from the task list.', page: names.page,
    });
  }

  /** Show the approval in the member's activity. The points are the group's. */
  async function logApproval(submission, points, reviewedBy, timestamp) {
    try {
      await docClient.send(new UpdateCommand({
        TableName: USERS_TABLE,
        Key: { userId: submission.submittedBy },
        UpdateExpression: 'SET activities = list_append(if_not_exists(activities, :empty), :activity), updatedAt = :now',
        ConditionExpression: 'attribute_exists(userId)',
        ExpressionAttributeValues: {
          ':empty': [], ':now': timestamp,
          ':activity': [{ type: names.activity, [idField]: submission[idField], taskId: submission.taskId, points, reviewedBy, timestamp }],
        },
      }));
    } catch (error) {
      if (!isConditionFailure(error)) console.error('Error logging activity for user:', error);
    }
  }

  // ── Members and events ──────────────────────────────────────────
  async function addMember(id, { userId }) {
    if (!userId) return respond(400, { error: 'User ID is required' });
    let added = false;
    const result = await changeList(id, 'members', (members, group) => {
      added = !members.includes(userId);
      return added ? [...members, userId] : respond(200, { success: true, message: 'User already a member', [one]: group });
    });
    if (added && result.statusCode === 200) await markMember(userId, id, false);
    return result;
  }

  async function addEvent(id, body) {
    const { title, description, date, type, attendees = 0, pointsAwarded = 0, status = 'upcoming' } = body;
    if (!body.id || !title || !date || !type) return respond(400, { error: 'Missing required fields: id, title, date, type' });
    return saved(await update(id, ['hostedEvents = list_append(if_not_exists(hostedEvents, :empty), :event)'],
      { ':empty': [], ':event': [{ id: body.id, title, description: description || '', date, type, attendees, pointsAwarded, status }] }));
  }

  /** Note the group on the member's profile, and give a lead their role. */
  async function markMember(userId, id, isLead) {
    try {
      const now = new Date().toISOString();
      const { Attributes: user } = await docClient.send(new UpdateCommand({
        TableName: USERS_TABLE,
        Key: { userId },
        UpdateExpression: `SET ${names.userId} = :id, ${names.userFlag} = :yes, updatedAt = :now`,
        ConditionExpression: 'attribute_exists(userId)',
        ExpressionAttributeValues: { ':id': id, ':yes': true, ':now': now },
        ReturnValues: 'ALL_NEW',
      }));
      if (!isLead || (user?.roles || []).some((r) => r.role === names.role)) return;
      await docClient.send(new UpdateCommand({
        TableName: USERS_TABLE,
        Key: { userId },
        UpdateExpression: 'SET #roles = list_append(if_not_exists(#roles, :empty), :role), updatedAt = :now',
        ExpressionAttributeNames: { '#roles': 'roles' },
        ExpressionAttributeValues: { ':empty': [], ':now': now, ':role': [{ id: newId('role'), userId, role: names.role, assignedAt: now, assignedBy: 'system' }] },
      }));
    } catch (error) {
      console.error(`Error updating the member's ${label.toLowerCase()}:`, error); // not critical
    }
  }

  // ── Routes ──────────────────────────────────────────────────────
  return async function handleRequest(event) {
    console.log('Request:', event.httpMethod, event.path || event.resource);
    if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };
    // Who may call each route is in shared/access.js.
    try {
      const body = (typeof event.body === 'string' ? JSON.parse(event.body) : event.body) || {};
      const parts = (event.path || '').split('/').filter(Boolean).map(decodeURIComponent);
      const [a, b, c, d] = parts.slice(parts.indexOf(names.path) + 1);
      const method = event.httpMethod;

      if (a === 'submissions') {
        if (method === 'GET' && !b) return await submissions(event);
        if (method === 'POST' && b && c === 'review') return await review(event, b, body);
      } else if (a === 'tasks') {
        if (method === 'GET' && !b) return respond(200, { tasks: (await ofType('global_task')).map(withoutType) });
        if (method === 'POST' && !b) return await createTask(body);
        if (method === 'PUT' && b) return await updateTask(b, body);
        if (method === 'DELETE' && b) return await deleteTask(b);
      } else if (!a) {
        if (method === 'GET') return await list();
        if (method === 'POST') return await create(body);
      } else if (!b) {
        if (method === 'GET') { const group = await readGroup(a); return group ? respond(200, group) : notFound(); }
        if (method === 'PUT') return await edit(a, body);
        if (method === 'DELETE') return await remove(a);
      } else if (b === 'tasks') {
        if (method === 'POST' && c && d === 'submit') return await submit(event, a, c, body);
        if (method === 'POST' && !c) return await completeTask(a, body);
        if (method === 'PUT' && c) {
          return await changeList(a, 'completedTasks', (tasks) => (tasks.some((t) => t.taskId === c)
            ? tasks.map((t) => (t.taskId === c ? { ...t, ...body, taskId: c } : t)) : notFound('Task')));
        }
        if (method === 'DELETE' && c) return await changeList(a, 'completedTasks', (tasks) => tasks.filter((t) => t.taskId !== c));
      } else if (b === 'assign-tasks' && method === 'POST') {
        if (!Array.isArray(body.taskIds)) return respond(400, { error: 'taskIds must be an array' });
        return saved(await update(a, ['assignedTaskIds = :ids'], { ':ids': body.taskIds }));
      } else if (b === 'events' && method === 'POST') {
        return await addEvent(a, body);
      } else if (b === 'members') {
        if (method === 'POST') return await addMember(a, body);
        if (method === 'DELETE') {
          if (!body.userId) return respond(400, { error: 'User ID is required' });
          return await changeList(a, 'members', (members) => members.filter((m) => m !== body.userId));
        }
      }
      return respond(404, { error: 'Not found' });
    } catch (error) {
      console.error('Error:', error);
      return respond(500, { error: safeMessage(error) });
    }
  };
}

module.exports = { groupApi };
