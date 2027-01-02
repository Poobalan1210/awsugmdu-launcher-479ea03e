const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const {
  DynamoDBDocumentClient,
  PutCommand,
  GetCommand,
  UpdateCommand,
  DeleteCommand
} = require('@aws-sdk/lib-dynamodb');
const { randomUUID } = require('crypto');
const { safeMessage } = require('./shared/errors');

const client = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(client);

const EVENTS_TABLE = process.env.AWS_EVENTS_TABLE_NAME;
const SUBMISSIONS_TABLE = process.env.AWS_EVENT_SUBMISSIONS_TABLE_NAME;

const { withAccess } = require('./shared/access');
const { callerId, callerIsAdmin } = require('./shared/verify-auth');
const { scanAll, queryAll, transact, cancelCodes } = require('./shared/db');
const { authorOf } = require('./shared/people');
const { saveWithPoints } = require('./shared/points');
const { sendResult } = require('./shared/result-email');

// A member has one proof per event, unless it is rejected. A second row in the
// submissions table, `held#<eventId>#<userId>`, keeps their place so two
// requests at once can't both get through. It has no eventId or status, so it
// is in neither of the indexes reviewers read.
const heldId = (eventId, userId) => `held#${eventId}#${userId}`;
const isHeld = (row) => row.id.startsWith('held#');
const heldRow = ({ id, eventId, userId }) => ({ id: heldId(eventId, userId), userId, submissionId: id });

/** Every proof a member has sent, newest first. */
async function submissionsOf(userId) {
  const rows = await queryAll(docClient, {
    TableName: SUBMISSIONS_TABLE,
    IndexName: 'UserIdIndex',
    KeyConditionExpression: 'userId = :userId',
    ExpressionAttributeValues: { ':userId': userId }
  });
  return rows.filter((r) => !isHeld(r)).sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)));
}

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Credentials': true,
  'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Amz-Date,X-Api-Key,X-Amz-Security-Token',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS'
};

const handleRequest = async (event) => {
  console.log('Request:', event.httpMethod, event.resource);

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  try {
    const resource = event.resource;
    const method = event.httpMethod;

    // Who may call each route is in shared/access.js.

    // Route: /aws-events
    if (resource === '/aws-events') {
      if (method === 'GET') {
        const events = await scanAll(docClient, { TableName: EVENTS_TABLE });
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify(events)
        };
      }
      
      if (method === 'POST') {
        const body = JSON.parse(event.body);
        const newEvent = {
          id: randomUUID(),
          title: body.title,
          description: body.description,
          date: body.date,
          points: body.points || 0,
          createdAt: new Date().toISOString()
        };

        await docClient.send(new PutCommand({
          TableName: EVENTS_TABLE,
          Item: newEvent
        }));

        return {
          statusCode: 201,
          headers,
          body: JSON.stringify(newEvent)
        };
      }
    }

    // Route: /aws-events/{id}
    if (resource === '/aws-events/{id}') {
      const id = event.pathParameters.id;

      if (method === 'PUT') {
        const body = JSON.parse(event.body);
        const fields = ['title', 'description', 'date', 'points'].filter((f) => body[f] !== undefined);
        if (!fields.length) return { statusCode: 400, headers, body: JSON.stringify({ message: 'There is nothing to change.' }) };
        if (body.points !== undefined && !(Number.isInteger(body.points) && body.points >= 0)) {
          return { statusCode: 400, headers, body: JSON.stringify({ message: 'Points must be a whole number, 0 or more.' }) };
        }

        try {
          const result = await docClient.send(new UpdateCommand({
            TableName: EVENTS_TABLE,
            Key: { id },
            UpdateExpression: `SET ${fields.map((f) => `#${f} = :${f}`).join(', ')}`,
            ConditionExpression: 'attribute_exists(id)', // it may have just been deleted
            ExpressionAttributeNames: Object.fromEntries(fields.map((f) => [`#${f}`, f])),
            ExpressionAttributeValues: Object.fromEntries(fields.map((f) => [`:${f}`, body[f]])),
            ReturnValues: 'ALL_NEW'
          }));
          return { statusCode: 200, headers, body: JSON.stringify(result.Attributes) };
        } catch (error) {
          if (error.name !== 'ConditionalCheckFailedException') throw error;
          return { statusCode: 404, headers, body: JSON.stringify({ message: 'Event not found' }) };
        }
      }

      if (method === 'DELETE') {
        // Without the event, nobody could tell what a waiting proof is worth.
        const proofs = await queryAll(docClient, {
          TableName: SUBMISSIONS_TABLE,
          IndexName: 'EventIdIndex',
          KeyConditionExpression: 'eventId = :eventId',
          ExpressionAttributeValues: { ':eventId': id }
        });
        const waiting = proofs.filter((p) => p.status === 'pending').length;
        if (waiting) {
          const message = `${waiting} ${waiting === 1 ? 'proof is' : 'proofs are'} still waiting for this event. Review ${waiting === 1 ? 'it' : 'them'} first.`;
          return { statusCode: 409, headers, body: JSON.stringify({ message }) };
        }

        await docClient.send(new DeleteCommand({
          TableName: EVENTS_TABLE,
          Key: { id }
        }));

        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({ message: 'Event deleted' })
        };
      }
    }

    // Route: /aws-events/{id}/submissions
    if (resource === '/aws-events/{id}/submissions') {
      const eventId = event.pathParameters.id;

      if (method === 'GET') {
        const submissions = await queryAll(docClient, {
          TableName: SUBMISSIONS_TABLE,
          IndexName: 'EventIdIndex',
          KeyConditionExpression: 'eventId = :eventId',
          ExpressionAttributeValues: { ':eventId': eventId }
        });
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify(submissions)
        };
      }

      if (method === 'POST') {
        const body = JSON.parse(event.body);
        
        // A member submits for themselves; an organiser may submit for anyone.
        const userId = (await callerIsAdmin(event)) ? (body.userId || callerId(event)) : callerId(event);
        const author = await authorOf(docClient, userId);
        if (!author) {
          return { statusCode: 403, headers, body: JSON.stringify({ message: 'Finish setting up your profile before submitting.' }) };
        }

        const submission = {
          id: randomUUID(),
          eventId: eventId,
          ...author,
          linkedInUrl: body.linkedInUrl,
          photoUrl: body.photoUrl,
          status: 'pending',
          submittedAt: new Date().toISOString()
        };

        const alreadySent = { statusCode: 409, headers, body: JSON.stringify({ message: 'A proof for this event has already been sent.' }) };
        // Proofs from before places were held have no such row.
        const earlier = await submissionsOf(userId);
        if (earlier.some((s) => s.eventId === eventId && s.status !== 'rejected')) return alreadySent;
        try {
          await transact(docClient, [
            { Put: { TableName: SUBMISSIONS_TABLE, Item: heldRow(submission), ConditionExpression: 'attribute_not_exists(id)' } },
            { Put: { TableName: SUBMISSIONS_TABLE, Item: submission } }
          ]);
        } catch (error) {
          if (cancelCodes(error)?.includes('ConditionalCheckFailed')) return alreadySent;
          throw error;
        }

        return {
          statusCode: 201,
          headers,
          body: JSON.stringify(submission)
        };
      }
    }

    // Route: /aws-events/submissions/pending
    if (resource === '/aws-events/submissions/pending') {
      if (method === 'GET') {
        const pending = await queryAll(docClient, {
          TableName: SUBMISSIONS_TABLE,
          IndexName: 'StatusIndex',
          KeyConditionExpression: '#status = :status',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':status': 'pending' }
        });

        return {
          statusCode: 200,
          headers,
          body: JSON.stringify(pending)
        };
      }
    }

    // Route: /aws-events/submissions/mine
    if (resource === '/aws-events/submissions/mine' && method === 'GET') {
      return { statusCode: 200, headers, body: JSON.stringify(await submissionsOf(callerId(event))) };
    }

    // Route: /aws-events/submissions/{id}/review
    if (resource === '/aws-events/submissions/{id}/review') {
      if (method === 'POST') {
        const submissionId = event.pathParameters.id;
        const body = JSON.parse(event.body);
        const { status, reviewerName } = body;

        // 1. Get submission
        const getSubResult = await docClient.send(new GetCommand({
          TableName: SUBMISSIONS_TABLE,
          Key: { id: submissionId }
        }));
        
        const submission = getSubResult.Item;
        if (!submission) {
          return { statusCode: 404, headers, body: JSON.stringify({ message: 'Submission not found' }) };
        }
        if (!['approved', 'rejected'].includes(status)) {
          return { statusCode: 400, headers, body: JSON.stringify({ message: 'Status must be either "approved" or "rejected"' }) };
        }
        const reviewedBy = callerId(event);
        if (submission.userId === reviewedBy && !(await callerIsAdmin(event))) {
          return { statusCode: 403, headers, body: JSON.stringify({ message: 'Someone else has to review your own submission.' }) };
        }
        if (submission.status === 'approved') {
          return { statusCode: 409, headers, body: JSON.stringify({ message: 'This submission is already approved.' }) };
        }

        // A member is paid once per event, even if they sent several proofs.
        const heldKey = { id: heldId(submission.eventId, submission.userId) };
        const { Item: held } = await docClient.send(new GetCommand({ TableName: SUBMISSIONS_TABLE, Key: heldKey, ConsistentRead: true }));
        const holdsPlace = held?.submissionId === submissionId;
        const place = [];
        if (status === 'approved') {
          const paidBefore = (await submissionsOf(submission.userId))
            .some((s) => s.id !== submissionId && s.eventId === submission.eventId && s.status === 'approved');
          if (paidBefore || (held && !holdsPlace)) {
            return { statusCode: 409, headers, body: JSON.stringify({ message: 'This member has another proof for this event. Reject the one you do not need.' }) };
          }
          place.push({ Put: {
            TableName: SUBMISSIONS_TABLE,
            Item: heldRow(submission),
            ConditionExpression: 'attribute_not_exists(id) OR submissionId = :submissionId',
            ExpressionAttributeValues: { ':submissionId': submissionId }
          } });
        } else if (holdsPlace) {
          // They may send another one.
          place.push({ Delete: {
            TableName: SUBMISSIONS_TABLE,
            Key: heldKey,
            ConditionExpression: 'submissionId = :submissionId',
            ExpressionAttributeValues: { ':submissionId': submissionId }
          } });
        }

        // 2. Save the review and the event's points together
        const { Item: awsEvent } = await docClient.send(new GetCommand({ TableName: EVENTS_TABLE, Key: { id: submission.eventId } }));
        if (status === 'approved' && !awsEvent) {
          return { statusCode: 409, headers, body: JSON.stringify({ message: 'This event was deleted, so its points are not known. You can only reject this proof.' }) };
        }
        const points = status === 'approved' ? Number(awsEvent?.points) || 0 : 0;
        const reason = `Attendance approved for ${awsEvent?.title}`;
        const now = new Date().toISOString();
        const review = { status, reviewedBy, reviewerName: reviewerName || 'Admin', reviewedAt: now };
        const saved = await saveWithPoints(docClient, [{ Update: {
          TableName: SUBMISSIONS_TABLE,
          Key: { id: submissionId },
          UpdateExpression: 'SET #status = :status, reviewedBy = :reviewedBy, reviewerName = :reviewerName, reviewedAt = :reviewedAt',
          ConditionExpression: '#status = :was',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':status': status, ':reviewedBy': reviewedBy, ':reviewerName': review.reviewerName, ':reviewedAt': now, ':was': submission.status
          }
        } }, ...place], {
          userId: submission.userId,
          points,
          entryKey: `aws-event#${submissionId}`,
          type: 'event',
          reason,
          awardedBy: reviewedBy,
          activity: { type: 'points_awarded', points, reason, pointType: 'event', awardedBy: reviewedBy, timestamp: now },
          now
        });
        if (!saved) {
          return { statusCode: 409, headers, body: JSON.stringify({ message: 'Someone else just reviewed this submission. Refresh to see it.' }) };
        }
        await sendResult(docClient, {
          userIds: [submission.userId], status, kind: 'proof of attendance for', title: awsEvent?.title || 'an AWS event', points,
          // Another of their proofs may already hold the place for this event.
          nextStep: !held || holdsPlace ? 'You can send another photo from the AWS Events page.' : undefined,
        });

        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({ ...submission, ...review })
        };
      }
    }

    return {
      statusCode: 404,
      headers,
      body: JSON.stringify({ message: 'Route not found' })
    };

  } catch (error) {
    console.error('Error:', error);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ message: 'Internal server error', error: safeMessage(error) })
    };
  }
};

exports.handler = withAccess('aws-events', handleRequest);
