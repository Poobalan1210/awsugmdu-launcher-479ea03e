const crypto = require('crypto');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, QueryCommand } = require('@aws-sdk/lib-dynamodb');
const { withAccess } = require('./shared/access');
const { callerId } = require('./shared/verify-auth');
const { scanAll } = require('./shared/db');
const { changePoints, pointHistory, toPointActivity, HIDDEN_TYPES } = require('./shared/points');
const stages = require('./shared/stages');
const { safeMessage } = require('./shared/errors');

const client = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(client);

const LEDGER_TABLE = process.env.POINTS_LEDGER_TABLE_NAME || 'awsug-points-ledger';
const USERS_TABLE = process.env.USERS_TABLE_NAME || 'awsug-users';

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
  
  // Who may call each route is in shared/access.js.
  try {
    const method = event.httpMethod;
    const path = event.path || event.requestContext?.path || '';
    
    // Parse path
    const pathParts = path.split('/').filter(p => p);
    const stageIndex = pathParts.findIndex(p => ['dev', 'staging', 'prod'].includes(p));
    const startIndex = stageIndex >= 0 ? stageIndex + 1 : 0;
    const routeParts = pathParts.slice(startIndex);
    
    // Route handling
    if (method === 'GET' && routeParts[0] === 'users' && routeParts[1] === 'points' && routeParts[2] === 'activities') {
      // GET /users/points/activities - Get all point activities
      return await getAllPointActivities(event);
    } else if (method === 'GET' && routeParts[0] === 'users' && routeParts[2] === 'points' && routeParts[3] === 'activities') {
      // GET /users/{userId}/points/activities - Get activities for specific user
      return await getUserPointActivities(routeParts[1]);
    } else if (method === 'GET' && routeParts[0] === 'users' && routeParts[2] === 'points' && !routeParts[3]) {
      // GET /users/{userId}/points - Get user's total points
      return await getUserPoints(routeParts[1]);
    } else if (method === 'POST' && routeParts[0] === 'users' && routeParts[1] === 'points' && routeParts[2] === 'award') {
      // POST /users/points/award - Award points to user
      return await awardPoints(event);
    }
    
    console.log('Route not matched:', { method, path, routeParts });
    return createResponse(404, { error: 'Not found' });
  } catch (error) {
    console.error('Error:', error);
    return createResponse(500, { 
      error: 'Internal server error',
      message: safeMessage(error) 
    });
  }
};

async function readUser(userId) {
  return (await docClient.send(new GetCommand({ TableName: USERS_TABLE, Key: { userId } }))).Item || null;
}

// Everyone's point activity, newest first. ?limit=N (200, at most 1000).
async function getAllPointActivities(event) {
  const limit = Math.min(Math.max(parseInt(event.queryStringParameters?.limit, 10) || 200, 1), 1000);
  if (!stages.points().readsNew) {
    const users = await scanAll(docClient, { TableName: USERS_TABLE, ProjectionExpression: 'pointActivities' });
    const activities = users.flatMap((u) => u.pointActivities || [])
      .sort((a, b) => String(b.awardedAt).localeCompare(String(a.awardedAt)));
    return createResponse(200, { activities: activities.slice(0, limit) });
  }
  const activities = [];
  let ExclusiveStartKey;
  do {
    const page = await docClient.send(new QueryCommand({
      TableName: LEDGER_TABLE,
      IndexName: 'recent-index',
      KeyConditionExpression: '#feed = :all',
      ExpressionAttributeNames: { '#feed': 'feed' },
      ExpressionAttributeValues: { ':all': 'all' },
      ScanIndexForward: false,
      Limit: limit,
      ExclusiveStartKey,
    }));
    activities.push(...(page.Items || []).filter((r) => !HIDDEN_TYPES.has(r.type)).map(toPointActivity));
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey && activities.length < limit);
  return createResponse(200, { activities: activities.slice(0, limit) });
}

// One member's point activity, newest first
async function getUserPointActivities(userId) {
  const user = await readUser(userId);
  if (!user) return createResponse(404, { error: 'User not found' });
  return createResponse(200, { activities: await pointHistory(docClient, user) });
}

// A member's balances
async function getUserPoints(userId) {
  const user = await readUser(userId);
  if (!user) return createResponse(404, { error: 'User not found' });
  const points = user.points || 0;
  return createResponse(200, { points, redeemablePoints: user.redeemablePoints ?? points });
}

// Award points to a member. Sending the same requestId again awards nothing.
async function awardPoints(event) {
  const body = (typeof event.body === 'string' ? JSON.parse(event.body) : event.body) || {};
  const { userId, reason, type, requestId } = body;
  const points = Number(body.points);
  if (!userId || !body.points || !reason || !type) {
    return createResponse(400, { error: 'Missing required fields: userId, points, reason, type' });
  }
  if (!['adhoc', 'submission', 'badge', 'event', 'signup'].includes(type)) {
    return createResponse(400, { error: 'Invalid type. Must be one of: adhoc, submission, badge, event' });
  }
  if (!Number.isInteger(points) || points <= 0 || points > 100000) {
    return createResponse(400, { error: 'Points must be a whole number between 1 and 100,000' });
  }

  const awardedBy = callerId(event);
  const now = new Date().toISOString();
  const result = await changePoints(docClient, {
    userId, points, reason, type, awardedBy, now,
    entryKey: `award#${typeof requestId === 'string' && requestId ? requestId.slice(0, 100) : crypto.randomUUID()}`,
    activity: { type: 'points_awarded', points, reason, pointType: type, awardedBy, timestamp: now },
  });
  if (result.status === 'no_user') return createResponse(404, { error: 'User not found' });
  if (result.status === 'already') return createResponse(200, { message: 'These points were already awarded.', alreadyAwarded: true });
  return createResponse(201, { activity: result.pointActivity, points: result.total, redeemablePoints: result.redeemable });
}

exports.handler = withAccess('points', handleRequest);
