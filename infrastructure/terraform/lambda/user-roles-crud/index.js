const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { withAccess } = require('./shared/access');
const { callerId, callerIsAdmin } = require('./shared/verify-auth');
const { scanAll } = require('./shared/db');
const { safeMessage } = require('./shared/errors');

const client = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(client);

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
    if (method === 'GET' && routeParts[0] === 'users' && routeParts[1] === 'roles' && !routeParts[2]) {
      // GET /users/roles - Get all role assignments
      return await getAllUserRoles();
    } else if (method === 'GET' && routeParts[0] === 'users' && routeParts[2] === 'roles') {
      // GET /users/{userId}/roles - Get roles for specific user
      return await getUserRoles(routeParts[1], event);
    } else if (method === 'POST' && routeParts[0] === 'users' && routeParts[1] === 'roles') {
      // POST /users/roles - Assign role to user
      return await assignRole(event);
    } else if (method === 'DELETE' && routeParts[0] === 'users' && routeParts[1] === 'roles' && routeParts[2]) {
      // DELETE /users/roles/{roleId} - Remove role
      return await removeRole(routeParts[2]);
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
  return (await docClient.send(new GetCommand({ TableName: USERS_TABLE, Key: { userId }, ConsistentRead: true }))).Item || null;
}
const scanRoles = () => scanAll(docClient, {
  TableName: USERS_TABLE,
  FilterExpression: 'attribute_exists(#roles)',
  ProjectionExpression: 'userId, #roles',
  ExpressionAttributeNames: { '#roles': 'roles' },
});

// Get all role assignments
async function getAllUserRoles() {
  const users = await scanRoles();
  return createResponse(200, { roles: users.flatMap((u) => (Array.isArray(u.roles) ? u.roles : [])) });
}

// A member's roles. Who assigned them is for that member and organisers.
async function getUserRoles(userId, event) {
  const user = await readUser(userId);
  if (!user) return createResponse(404, { error: 'User not found' });
  const roles = Array.isArray(user.roles) ? user.roles : [];
  if (callerId(event) === userId || (await callerIsAdmin(event))) return createResponse(200, { roles });
  return createResponse(200, { roles: roles.map((r) => ({ userId, role: typeof r === 'string' ? r : r?.role })) });
}

// Give a member a role. Only the roles list is written, so nothing else that
// changed on the profile meanwhile (points, say) is put back to an old value.
async function assignRole(event) {
  const { userId, role } = (typeof event.body === 'string' ? JSON.parse(event.body) : event.body) || {};
  if (!userId || !role) return createResponse(400, { error: 'Missing required fields: userId, role' });
  const validRoles = ['member', 'volunteer', 'organiser', 'champ', 'cloud_club_captain', 'speaker', 'mentor', 'judge', 'social_media', 'admin'];
  if (!validRoles.includes(role)) return createResponse(400, { error: 'Invalid role' });

  const now = new Date().toISOString();
  const newRole = {
    id: `role-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`,
    userId, role, assignedAt: now, assignedBy: callerId(event),
  };
  for (let attempt = 1; ; attempt += 1) {
    const user = await readUser(userId);
    if (!user) return createResponse(404, { error: 'User not found' });
    const roles = user.roles || [];
    const existing = roles.find((r) => r.role === role);
    if (existing) return createResponse(200, { role: existing, message: 'User already has this role' });
    try {
      await docClient.send(new UpdateCommand({
        TableName: USERS_TABLE,
        Key: { userId },
        UpdateExpression: 'SET #roles = list_append(if_not_exists(#roles, :empty), :new), updatedAt = :now',
        ConditionExpression: 'attribute_exists(userId) AND (attribute_not_exists(#roles) OR size(#roles) = :count)',
        ExpressionAttributeNames: { '#roles': 'roles' },
        ExpressionAttributeValues: { ':empty': [], ':new': [newRole], ':now': now, ':count': roles.length },
      }));
      return createResponse(201, { role: newRole });
    } catch (error) {
      if (error.name !== 'ConditionalCheckFailedException' || attempt >= 10) throw error;
    }
  }
}

// Take a role away
async function removeRole(roleId) {
  const holder = (await scanRoles()).find((u) => Array.isArray(u.roles) && u.roles.some((r) => r.id === roleId));
  if (!holder) return createResponse(404, { error: 'Role not found' });
  for (let attempt = 1; ; attempt += 1) {
    const index = ((await readUser(holder.userId))?.roles || []).findIndex((r) => r.id === roleId);
    if (index === -1) return createResponse(200, { message: 'Role removed successfully' });
    try {
      await docClient.send(new UpdateCommand({
        TableName: USERS_TABLE,
        Key: { userId: holder.userId },
        UpdateExpression: `SET updatedAt = :now REMOVE #roles[${index}]`,
        ConditionExpression: `#roles[${index}].id = :id`,
        ExpressionAttributeNames: { '#roles': 'roles' },
        ExpressionAttributeValues: { ':now': new Date().toISOString(), ':id': roleId },
      }));
      return createResponse(200, { message: 'Role removed successfully' });
    } catch (error) {
      if (error.name !== 'ConditionalCheckFailedException' || attempt >= 10) throw error;
    }
  }
}

exports.handler = withAccess('user-roles', handleRequest);
