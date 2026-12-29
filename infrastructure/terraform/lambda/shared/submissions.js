// Sprint submissions, one row per submission in the sprint-submissions table.
// A second row, `pending#<userId>`, holds a member's place while they have one
// waiting, so they can't send two at once. Until the move (POSTS_STAGE, see
// stages.js) submissions are a list inside the sprint.
//
// Master copy: lambda/shared/. Run `npm run sync` in lambda/ after editing.
const { GetCommand, UpdateCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { transact, cancelCodes, queryAll, mapLimit } = require('./db');
const stages = require('./stages');
const { paused } = require('./threads');

const TABLE = () => process.env.SPRINT_SUBMISSIONS_TABLE_NAME || 'awsug-sprint-submissions';
const SPRINTS = () => process.env.SPRINTS_TABLE_NAME || 'awsug-sprints';
const lockId = (userId) => `pending#${userId}`;
const isLock = (row) => String(row.id).startsWith('pending#');
const isNew = () => stages.posts() === 'new';
const conditionFailed = (e) => e.name === 'ConditionalCheckFailedException' || Boolean(cancelCodes(e)?.includes('ConditionalCheckFailed'));

const rowsOf = (docClient, sprintId) => queryAll(docClient, {
  TableName: TABLE(), KeyConditionExpression: '#s = :s',
  ExpressionAttributeNames: { '#s': 'sprintId' }, ExpressionAttributeValues: { ':s': sprintId },
});

async function listSubmissions(docClient, sprint) {
  if (!isNew()) return sprint.submissions || [];
  return (await rowsOf(docClient, sprint.id)).filter((r) => !isLock(r)).sort((a, b) => String(a.submittedAt).localeCompare(String(b.submittedAt)));
}

/** Returns false if the member already has a submission waiting. */
async function addSubmission(docClient, submission) {
  if (stages.posts() === 'paused') throw paused();
  const now = new Date().toISOString();
  const { sprintId, userId } = submission;
  if (isNew()) {
    try {
      await transact(docClient, [
        { Put: { TableName: TABLE(), Item: { sprintId, id: lockId(userId), submissionId: submission.id }, ConditionExpression: 'attribute_not_exists(id)' } },
        { Put: { TableName: TABLE(), Item: submission } },
        { Update: {
          TableName: SPRINTS(), Key: { id: sprintId }, UpdateExpression: 'SET #ua = :now ADD #n :one', ConditionExpression: 'attribute_exists(#id)',
          ExpressionAttributeNames: { '#ua': 'updatedAt', '#n': 'submissionCount', '#id': 'id' }, ExpressionAttributeValues: { ':now': now, ':one': 1 },
        } },
      ]);
      return true;
    } catch (e) { if (conditionFailed(e)) return false; throw e; }
  }
  for (let attempt = 1; ; attempt += 1) {
    const { Item } = await docClient.send(new GetCommand({ TableName: SPRINTS(), Key: { id: sprintId }, ConsistentRead: true }));
    const list = Item?.submissions || [];
    if (list.some((s) => s.userId === userId && s.status === 'pending')) return false;
    try {
      await docClient.send(new UpdateCommand({
        TableName: SPRINTS(), Key: { id: sprintId },
        UpdateExpression: 'SET #l = list_append(if_not_exists(#l, :empty), :new), #ua = :now',
        // Nobody, this member included, added one since the check above.
        ConditionExpression: 'attribute_exists(#id) AND (attribute_not_exists(#l) OR size(#l) = :n)',
        ExpressionAttributeNames: { '#l': 'submissions', '#ua': 'updatedAt', '#id': 'id' },
        ExpressionAttributeValues: { ':empty': [], ':new': [submission], ':now': now, ':n': list.length },
      }));
      return true;
    } catch (e) { if (!conditionFailed(e) || attempt >= 25) throw e; }
  }
}

async function findSubmission(docClient, sprint, id) {
  if (!isNew()) return (sprint.submissions || []).find((s) => s.id === id) || null;
  return (await docClient.send(new GetCommand({ TableName: TABLE(), Key: { sprintId: sprint.id, id }, ConsistentRead: true }))).Item || null;
}

/**
 * The writes that save a review, for a transaction with the points it earns.
 * They fail if the submission changed since it was read, so two reviewers
 * can't both approve it.
 */
function reviewItems(sprint, submission, changes) {
  if (stages.posts() === 'paused') throw paused();
  const entries = Object.entries(changes).filter(([, v]) => v !== undefined);
  const names = Object.fromEntries(entries.map(([k], i) => [`#f${i}`, k]));
  const values = Object.fromEntries(entries.map(([, v], i) => [`:f${i}`, v]));
  if (isNew()) {
    const items = [{ Update: {
      TableName: TABLE(), Key: { sprintId: sprint.id, id: submission.id },
      UpdateExpression: `SET ${entries.map((_, i) => `#f${i} = :f${i}`).join(', ')}`, ConditionExpression: '#st = :was',
      ExpressionAttributeNames: { ...names, '#st': 'status' }, ExpressionAttributeValues: { ...values, ':was': submission.status },
    } }];
    if (submission.status === 'pending') items.push({ Delete: { TableName: TABLE(), Key: { sprintId: sprint.id, id: lockId(submission.userId) } } });
    return items;
  }
  const at = `#l[${sprint.submissions.findIndex((s) => s.id === submission.id)}]`;
  return [{ Update: {
    TableName: SPRINTS(), Key: { id: sprint.id },
    UpdateExpression: `SET ${entries.map((_, i) => `${at}.#f${i} = :f${i}`).join(', ')}, #ua = :now`,
    ConditionExpression: `${at}.#id = :id AND ${at}.#st = :was`,
    ExpressionAttributeNames: { ...names, '#l': 'submissions', '#id': 'id', '#st': 'status', '#ua': 'updatedAt' },
    ExpressionAttributeValues: { ...values, ':id': submission.id, ':was': submission.status, ':now': new Date().toISOString() },
  } }];
}

/** Remove a deleted sprint's rows. */
async function removeSubmissions(docClient, sprintId) {
  if (stages.posts() === 'old') return;
  await mapLimit(await rowsOf(docClient, sprintId), 10, (r) => docClient.send(new DeleteCommand({ TableName: TABLE(), Key: { sprintId, id: r.id } })));
}

const submissionCount = (sprint) => (isNew() ? sprint.submissionCount || 0 : (sprint.submissions || []).length);

module.exports = { listSubmissions, addSubmission, findSubmission, reviewItems, submissionCount, removeSubmissions, isLock, lockId, TABLE };
