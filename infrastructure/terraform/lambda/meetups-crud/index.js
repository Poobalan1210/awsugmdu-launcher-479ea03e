const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand, GetCommand, UpdateCommand, ScanCommand, QueryCommand, DeleteCommand, BatchGetCommand } = require('@aws-sdk/lib-dynamodb');
const crypto = require('crypto');
const { authorize, createUnauthorizedResponse, extractUserId, getUserRoles } = require('./shared/auth');
const { sendEmail, renderEmail, APP_URL } = require('./shared/email');
const { withVerifiedAuth, callerId, callerIsAdmin } = require('./verify-auth');
const { cleanSocialPlan } = require('./social-plan');
const { syncFromMeetup } = require('./meetup-sync');

const client = new DynamoDBClient({ region: process.env.AWS_REGION });
let docClient = DynamoDBDocumentClient.from(client, {
  marshallOptions: {
    // Strip undefined values so optional fields (e.g. speaker.userId, company)
    // don't break PutCommand/UpdateCommand marshalling.
    removeUndefinedValues: true,
  },
});

const MEETUPS_TABLE = process.env.MEETUPS_TABLE_NAME || 'awsug-meetups';
const USERS_TABLE = process.env.USERS_TABLE_NAME || 'awsug-users';
const FEEDBACK_TABLE = process.env.MEETUP_FEEDBACK_TABLE_NAME || 'awsug-meetup-feedback';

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

  // Skip authorization for GET requests (read-only operations)
  // This allows public access to view meetups
  // EXCEPT for feedback paths which always require authentication so we can identify the user
  const _path = event.path || event.requestContext?.path || '';
  const _isFeedbackPath = _path.includes('/feedback');

  if (event.httpMethod !== 'GET' || _isFeedbackPath) {
    // Authorize request for write operations (and feedback reads)
    const authResult = await authorize(event, USERS_TABLE, callerIsAdmin);
    if (!authResult.authorized) {
      return createUnauthorizedResponse(authResult.error, getCorsHeaders());
    }

    // Add user context to event
    event.userContext = {
      userId: authResult.userId,
      roles: authResult.roles,
    };

    // Members register, give feedback and answer a speaker invitation, always
    // as themselves. Every other write is for organisers and volunteers; the
    // role table alone left routes it does not map open to any member.
    if (event.httpMethod !== 'GET') {
      const memberAction = event.httpMethod === 'POST' &&
        /\/meetups\/[^/]+\/(register|feedback|speaker-invite\/[^/]+)\/?$/.test(_path);
      if (memberAction) {
        let body = {};
        try { body = (typeof event.body === 'string' ? JSON.parse(event.body) : event.body) || {}; } catch { body = {}; }
        event.body = JSON.stringify({ ...body, userId: callerId(event) });
      } else if (!authResult.roles.includes('volunteer') && !(await callerIsAdmin(event))) {
        return createUnauthorizedResponse('Only organisers can do that.', getCorsHeaders());
      }
    }
  }

  try {
    const method = event.httpMethod;
    const path = event.path || event.requestContext?.path || '';

    // Parse path - handle both /dev/meetups and /meetups formats
    const pathParts = path.split('/').filter(p => p);
    const stageIndex = pathParts.findIndex(p => ['dev', 'staging', 'prod'].includes(p));
    const startIndex = stageIndex >= 0 ? stageIndex + 1 : 0;
    const routeParts = pathParts.slice(startIndex);

    const resource = routeParts[0];
    const id = routeParts[1];
    const action = routeParts[2];

    // Route handling
    if (resource === 'meetups') {
      if (method === 'POST' && id === 'sync-meetup' && !action) {
        // POST /meetups/sync-meetup - Create drafts for new Meetup.com events (organisers only)
        if (!(await callerIsAdmin(event))) {
          return createResponse(403, { error: 'Only organisers can sync from Meetup.' });
        }
        let body = {};
        try { body = (typeof event.body === 'string' ? JSON.parse(event.body) : event.body) || {}; } catch { body = {}; }
        try {
          return createResponse(200, await syncFromMeetup({ docClient, table: MEETUPS_TABLE, body }));
        } catch (error) {
          if (error.statusCode === 400 || error.statusCode === 502) return createResponse(error.statusCode, { error: error.message });
          console.error('Meetup sync failed:', error);
          return createResponse(500, { error: `Meetup sync failed: ${error.message}` });
        }
      }
      if (method === 'GET' && !id) {
        // GET /meetups - List all meetups
        return await listMeetups(event);
      } else if (method === 'GET' && id && !action) {
        // GET /meetups/{id} - Get single meetup
        return await getMeetup(id, event);
      } else if (method === 'GET' && id && action === 'participants') {
        // GET /meetups/{id}/participants - Get meetup participants
        return await getMeetupParticipants(id);
      } else if (method === 'POST' && !id) {
        // POST /meetups - Create meetup
        return await createMeetup(event);
      } else if (method === 'PUT' && id && !action) {
        // PUT /meetups/{id} - Update meetup
        return await updateMeetup(id, event);
      } else if (method === 'DELETE' && id && !action) {
        // DELETE /meetups/{id} - Delete meetup
        return await deleteMeetup(id);
      } else if (method === 'PATCH' && id && action === 'publish') {
        // PATCH /meetups/{id}/publish - Publish/unpublish meetup
        return await publishMeetup(id, event);
      } else if (method === 'POST' && id && action === 'register') {
        // POST /meetups/{id}/register - Register user for meetup
        return await registerForMeetup(id, event);
      } else if (method === 'POST' && id && action === 'invite-speaker') {
        // POST /meetups/{id}/invite-speaker - Invite a speaker (admin only)
        return await inviteSpeaker(id, event);
      } else if (method === 'GET' && id && action === 'speaker-invite' && routeParts[3]) {
        // GET /meetups/{id}/speaker-invite/{token} - Public: look up an invite
        return await getSpeakerInvite(id, routeParts[3]);
      } else if (method === 'POST' && id && action === 'speaker-invite' && routeParts[3]) {
        // POST /meetups/{id}/speaker-invite/{token} - Accept or decline (body.action)
        return await respondToSpeakerInvite(id, routeParts[3], event);
      } else if (method === 'POST' && id && action === 'mark-attendance') {
        // POST /meetups/{id}/mark-attendance - Mark attendance for users
        return await markAttendance(id, event);
      } else if (method === 'PATCH' && id && action === 'end') {
        // PATCH /meetups/{id}/end - End a meetup event
        return await endMeetup(id, event);
      } else if (method === 'POST' && id && action === 'photos') {
        // POST /meetups/{id}/photos - Add post-event photos
        return await addEventPhotos(id, event);
      } else if (method === 'POST' && id && action === 'report') {
        // POST /meetups/{id}/report - Add post-event report (for college-champ sessions)
        return await addEventReport(id, event);
      } else if (method === 'DELETE' && id && action === 'photos') {
        // DELETE /meetups/{id}/photos - Remove a photo
        return await removeEventPhoto(id, event);
      } else if (method === 'POST' && id && action === 'feedback') {
        // POST /meetups/{id}/feedback - Submit feedback (and auto-mark attendance)
        return await submitFeedback(id, event);
      } else if (method === 'GET' && id && action === 'feedback' && routeParts[3] === 'me') {
        // GET /meetups/{id}/feedback/me - Get current user's feedback for this meetup
        return await getMyFeedback(id, event);
      } else if (method === 'GET' && id && action === 'feedback') {
        // GET /meetups/{id}/feedback - List all feedback for a meetup (admin only)
        return await listFeedback(id, event);
      } else if (method === 'PATCH' && id && action === 'feedback-settings') {
        // PATCH /meetups/{id}/feedback-settings - Update feedback settings (admin only)
        return await updateFeedbackSettings(id, event);
      }
    }

    // Log for debugging
    console.log('Route not matched:', { resource, id, action, method, path, routeParts });

    return createResponse(404, { error: 'Not found' });
  } catch (error) {
    console.error('Error:', error);
    return createResponse(500, {
      error: 'Internal server error',
      message: error.message
    });
  }
};

// List all meetups
async function listMeetups(event) {
  const queryParams = event.queryStringParameters || {};
  const status = queryParams.status; // 'draft', 'upcoming', 'completed'
  const sprintId = queryParams.sprintId; // Filter by sprint
  const certificationGroupId = queryParams.certificationGroupId; // Filter by certification group
  const hackathonId = queryParams.hackathonId; // Filter by hackathon

  // Organisers receive full speaker-invitation details (tokens, invited emails,
  // pending/declined entries). Public callers get a sanitized view.
  const organiser = await callerIsOrganiser(event);

  let meetups;

  if (sprintId) {
    // Query by sprintId using GSI
    const result = await docClient.send(new QueryCommand({
      TableName: MEETUPS_TABLE,
      IndexName: 'sprintId-index',
      KeyConditionExpression: 'sprintId = :sprintId',
      ExpressionAttributeValues: {
        ':sprintId': sprintId
      }
    }));
    meetups = result.Items || [];

    // Further filter by status if provided
    if (status) {
      meetups = meetups.filter(m => m.status === status);
    }
  } else if (certificationGroupId) {
    // Query by certificationGroupId using GSI
    const result = await docClient.send(new QueryCommand({
      TableName: MEETUPS_TABLE,
      IndexName: 'certificationGroupId-index',
      KeyConditionExpression: 'certificationGroupId = :certificationGroupId',
      ExpressionAttributeValues: {
        ':certificationGroupId': certificationGroupId
      }
    }));
    meetups = result.Items || [];

    // Further filter by status if provided
    if (status) {
      meetups = meetups.filter(m => m.status === status);
    }
  } else if (status) {
    // Query by status using GSI
    const result = await docClient.send(new QueryCommand({
      TableName: MEETUPS_TABLE,
      IndexName: 'status-index',
      KeyConditionExpression: '#status = :status',
      ExpressionAttributeNames: {
        '#status': 'status'
      },
      ExpressionAttributeValues: {
        ':status': status
      }
    }));
    meetups = result.Items || [];
  } else {
    // Scan all meetups
    const result = await docClient.send(new ScanCommand({
      TableName: MEETUPS_TABLE
    }));
    meetups = result.Items || [];
  }

  // Hackathon linkage is filtered in memory rather than via a GSI. A meetup's
  // `type` already carries its program (college-champ, skill-sprint, ...), so
  // hackathonId is an independent optional link that any type can set — which
  // means it can't be the partition key of a type-specific index. Meetup counts
  // are low enough that filtering here is cheaper than a new GSI.
  if (hackathonId) {
    meetups = meetups.filter(m => m.hackathonId === hackathonId);
  }

  // Sort by date (newest first)
  meetups.sort((a, b) => {
    const dateA = new Date(a.date + 'T' + (a.time || '00:00'));
    const dateB = new Date(b.date + 'T' + (b.time || '00:00'));
    return dateB - dateA;
  });

  // Complete events that are over, awarding the team's points. If that fails,
  // the stored status stays 'upcoming' so the next list tries again.
  for (const meetup of meetups) {
    if (meetup.status !== 'upcoming' || !meetupHasEnded(meetup)) continue;
    try {
      await completeMeetup(meetup.id, { onlyFrom: 'upcoming' });
    } catch (error) {
      console.error(`Could not complete meetup ${meetup.id}:`, error);
    }
    meetup.status = 'completed';
  }

  return createResponse(200, { meetups: organiser ? meetups : meetups.map(sanitizeMeetupForPublic) });
}

// Get single meetup
async function getMeetup(id, event) {
  const result = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  if (!result.Item) {
    return createResponse(404, { error: 'Meetup not found' });
  }

  const organiser = await callerIsOrganiser(event);
  return createResponse(200, {
    meetup: organiser ? result.Item : sanitizeMeetupForPublic(result.Item),
  });
}

// Create meetup
async function createMeetup(event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;

  const {
    title,
    description,
    richDescription,
    date,
    time,
    duration,
    type,
    location,
    meetingLink,
    meetupUrl,
    image,
    maxAttendees,
    speakers,
    hosts,
    volunteers,
    sprintId,
    certificationGroupId,
    collegeId,
    cloudClubId,
    hackathonId,
    sessionPoints,
    speakerPoints,
    volunteerPoints,
    hostPoints
  } = body;

  // Validation
  if (!title || !date || !time || !type) {
    return createResponse(400, {
      error: 'Missing required fields: title, date, time, type'
    });
  }

  let socialPlan;
  try {
    socialPlan = cleanSocialPlan(body.socialPlan);
  } catch (error) {
    return createResponse(400, { error: error.message });
  }

  // Validate sprint selection if type is skill-sprint
  if (type === 'skill-sprint' && !sprintId) {
    return createResponse(400, {
      error: 'Sprint ID is required when type is skill-sprint'
    });
  }

  // Validate certification group selection if type is circles
  if (type === 'circles' && !certificationGroupId) {
    return createResponse(400, {
      error: 'Certification Group ID is required when type is circles'
    });
  }

  // Validate college selection if type is college-champ
  if (type === 'college-champ' && !collegeId) {
    return createResponse(400, {
      error: 'College ID is required when type is college-champ'
    });
  }

  // Validate cloud club selection if type is cloud-club
  if (type === 'cloud-club' && !cloudClubId) {
    return createResponse(400, {
      error: 'Cloud Club ID is required when type is cloud-club'
    });
  }

  // Generate ID
  const id = `meetup-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

  const now = new Date().toISOString();
  const eventDate = new Date(date + 'T' + time);
  const isPast = eventDate < new Date();

  // Determine initial status
  let status = 'draft'; // Always start as draft

  // Auto-register organizers, speakers, and volunteers
  const autoRegisteredUsers = new Set();

  // Add speakers (skip pending/declined invitations — they register on accept)
  if (speakers && Array.isArray(speakers)) {
    speakers.forEach(speaker => {
      if (speaker.userId && isActiveSpeakerEntry(speaker)) {
        autoRegisteredUsers.add(speaker.userId);
      }
    });
  }

  // Add hosts (organizers)
  if (hosts && Array.isArray(hosts)) {
    hosts.forEach(host => {
      if (host.userId) {
        autoRegisteredUsers.add(host.userId);
      }
    });
  }

  // Add volunteers
  if (volunteers && Array.isArray(volunteers)) {
    volunteers.forEach(volunteer => {
      if (volunteer.userId) {
        autoRegisteredUsers.add(volunteer.userId);
      }
    });
  }

  const registeredUsers = Array.from(autoRegisteredUsers);
  const attendees = registeredUsers.length;

  const meetup = {
    id,
    title,
    description: description || '',
    richDescription: richDescription || '',
    date,
    time,
    duration: duration || undefined,
    type,
    location: location || undefined,
    meetingLink: meetingLink || undefined,
    meetupUrl: meetupUrl || undefined,
    image: image || undefined,
    status,
    attendees,
    maxAttendees: maxAttendees ? parseInt(maxAttendees) : undefined,
    registeredUsers,
    ...(type === 'skill-sprint' && sprintId ? { sprintId } : {}),
    ...(type === 'circles' && certificationGroupId ? { certificationGroupId } : {}),
    ...(type === 'college-champ' && collegeId ? { collegeId } : {}),
    ...(type === 'cloud-club' && cloudClubId ? { cloudClubId } : {}),
    // Deliberately NOT gated on type: a college-champ or cloud-club event can
    // also be part of a hackathon, and `type` only holds one value.
    ...(hackathonId ? { hackathonId } : {}),
    ...((type === 'college-champ' || type === 'cloud-club') && sessionPoints ? { sessionPoints: parseInt(sessionPoints) || 0 } : {}),
    speakerPoints: speakerPoints ? parseInt(speakerPoints) : 0,
    volunteerPoints: volunteerPoints ? parseInt(volunteerPoints) : 0,
    hostPoints: hostPoints ? parseInt(hostPoints) : 0,
    speakers: speakers || [],
    hosts: hosts || [],
    volunteers: volunteers || [],
    ...(socialPlan ? { socialPlan } : {}),
    createdAt: now,
    updatedAt: now
  };

  await docClient.send(new PutCommand({
    TableName: MEETUPS_TABLE,
    Item: meetup
  }));

  // If college-champ type, add event to college's hostedEvents
  if (type === 'college-champ' && collegeId) {
    try {
      const COLLEGES_TABLE = process.env.COLLEGES_TABLE_NAME || 'awsug-colleges';

      // Get college
      const college = await docClient.send(new GetCommand({
        TableName: COLLEGES_TABLE,
        Key: { id: collegeId }
      }));

      if (college.Item) {
        const hostedEvents = college.Item.hostedEvents || [];
        hostedEvents.push({
          id,
          title,
          description: description || '',
          date,
          type: 'meetup',
          attendees: 0,
          pointsAwarded: 0,
          status: 'upcoming'
        });

        await docClient.send(new UpdateCommand({
          TableName: COLLEGES_TABLE,
          Key: { id: collegeId },
          UpdateExpression: 'SET hostedEvents = :events, updatedAt = :updatedAt',
          ExpressionAttributeValues: {
            ':events': hostedEvents,
            ':updatedAt': now
          }
        }));
      }
    } catch (error) {
      console.error('Error adding event to college:', error);
      // Don't fail the meetup creation if college update fails
    }
  }

  return createResponse(201, { meetup });
}

// Update meetup
async function updateMeetup(id, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;

  // Check if meetup exists
  const existing = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  if (!existing.Item) {
    return createResponse(404, { error: 'Meetup not found' });
  }

  // Build update expression
  const updateExpressions = [];
  const removeExpressions = [];
  const expressionAttributeNames = {};
  const expressionAttributeValues = {};

  const allowedFields = [
    'title', 'description', 'richDescription', 'date', 'time', 'duration', 'type',
    'location', 'meetingLink', 'meetupUrl', 'image', 'maxAttendees',
    'speakers', 'hosts', 'volunteers', 'endDate', 'sessionPoints',
    'speakerPoints', 'volunteerPoints', 'hostPoints',
    'feedbackEnabled', 'attendeePoints'
  ];

  allowedFields.forEach(field => {
    if (body[field] !== undefined) {
      updateExpressions.push(`#${field} = :${field}`);
      expressionAttributeNames[`#${field}`] = field;
      expressionAttributeValues[`:${field}`] = body[field];
    }
  });

  // Auto-register organizers, speakers, and volunteers when they are updated
  if (body.speakers || body.hosts || body.volunteers) {
    const autoRegisteredUsers = new Set(existing.Item.registeredUsers || []);

    // Add speakers (skip pending/declined invitations — they register on accept)
    if (body.speakers && Array.isArray(body.speakers)) {
      body.speakers.forEach(speaker => {
        if (speaker.userId && isActiveSpeakerEntry(speaker)) {
          autoRegisteredUsers.add(speaker.userId);
        }
      });
    } else if (existing.Item.speakers) {
      // Keep existing (accepted/direct) speakers registered
      existing.Item.speakers.forEach(speaker => {
        if (speaker.userId && isActiveSpeakerEntry(speaker)) {
          autoRegisteredUsers.add(speaker.userId);
        }
      });
    }

    // Add hosts (organizers)
    if (body.hosts && Array.isArray(body.hosts)) {
      body.hosts.forEach(host => {
        if (host.userId) {
          autoRegisteredUsers.add(host.userId);
        }
      });
    } else if (existing.Item.hosts) {
      // Keep existing hosts registered
      existing.Item.hosts.forEach(host => {
        if (host.userId) {
          autoRegisteredUsers.add(host.userId);
        }
      });
    }

    // Add volunteers
    if (body.volunteers && Array.isArray(body.volunteers)) {
      body.volunteers.forEach(volunteer => {
        if (volunteer.userId) {
          autoRegisteredUsers.add(volunteer.userId);
        }
      });
    } else if (existing.Item.volunteers) {
      // Keep existing volunteers registered
      existing.Item.volunteers.forEach(volunteer => {
        if (volunteer.userId) {
          autoRegisteredUsers.add(volunteer.userId);
        }
      });
    }

    const registeredUsers = Array.from(autoRegisteredUsers);
    updateExpressions.push('registeredUsers = :registeredUsers');
    expressionAttributeValues[':registeredUsers'] = registeredUsers;

    updateExpressions.push('attendees = :attendees');
    expressionAttributeValues[':attendees'] = registeredUsers.length;
  }

  // Handle linkage fields (sprintId, certificationGroupId, collegeId, cloudClubId):
  // - value provided  -> set it
  // - explicit null    -> remove the attribute
  // - undefined        -> leave unchanged
  const linkageFields = ['sprintId', 'certificationGroupId', 'collegeId', 'cloudClubId', 'hackathonId'];
  linkageFields.forEach(field => {
    if (body[field] === null) {
      expressionAttributeNames[`#${field}`] = field;
      removeExpressions.push(`#${field}`);
    } else if (body[field] !== undefined) {
      expressionAttributeNames[`#${field}`] = field;
      expressionAttributeValues[`:${field}`] = body[field];
      updateExpressions.push(`#${field} = :${field}`);
    }
  });

  // Same rule for the social media plan, which is checked first.
  if (body.socialPlan !== undefined) {
    let plan;
    try {
      plan = cleanSocialPlan(body.socialPlan);
    } catch (error) {
      return createResponse(400, { error: error.message });
    }
    expressionAttributeNames['#socialPlan'] = 'socialPlan';
    if (plan) {
      expressionAttributeValues[':socialPlan'] = plan;
      updateExpressions.push('#socialPlan = :socialPlan');
    } else {
      removeExpressions.push('#socialPlan');
    }
  }

  // Always update updatedAt
  expressionAttributeNames['#updatedAt'] = 'updatedAt';
  updateExpressions.push('#updatedAt = :updatedAt');
  expressionAttributeValues[':updatedAt'] = new Date().toISOString();

  if (updateExpressions.length === 0 && removeExpressions.length === 0) {
    return createResponse(400, { error: 'No fields to update' });
  }

  // Combine SET and REMOVE into separate clauses (DynamoDB requires this)
  const clauses = [];
  if (updateExpressions.length > 0) {
    clauses.push(`SET ${updateExpressions.join(', ')}`);
  }
  if (removeExpressions.length > 0) {
    clauses.push(`REMOVE ${removeExpressions.join(', ')}`);
  }

  const updateParams = {
    TableName: MEETUPS_TABLE,
    Key: { id },
    UpdateExpression: clauses.join(' ')
  };
  // Only include these maps when non-empty (DynamoDB rejects empty objects)
  if (Object.keys(expressionAttributeNames).length > 0) {
    updateParams.ExpressionAttributeNames = expressionAttributeNames;
  }
  if (Object.keys(expressionAttributeValues).length > 0) {
    updateParams.ExpressionAttributeValues = expressionAttributeValues;
  }

  await docClient.send(new UpdateCommand(updateParams));

  // Fetch updated meetup
  const updated = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  return createResponse(200, { meetup: updated.Item });
}

// Publish/unpublish meetup
async function publishMeetup(id, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const { publish } = body; // true to publish, false to unpublish

  // Check if meetup exists
  const existing = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  if (!existing.Item) {
    return createResponse(404, { error: 'Meetup not found' });
  }

  const meetup = existing.Item;

  let newStatus;
  if (publish) {
    // Publish: change from draft to upcoming (if not past) or completed (if past)
    if (meetupHasEnded(meetup)) {
      newStatus = 'completed';
    } else {
      newStatus = 'upcoming';
    }
  } else {
    // Unpublish: change to draft
    newStatus = 'draft';
  }

  await docClient.send(new UpdateCommand({
    TableName: MEETUPS_TABLE,
    Key: { id },
    UpdateExpression: 'SET #status = :status, updatedAt = :updatedAt',
    ExpressionAttributeNames: {
      '#status': 'status'
    },
    ExpressionAttributeValues: {
      ':status': newStatus,
      ':updatedAt': new Date().toISOString()
    }
  }));

  // Fetch updated meetup
  const updated = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  return createResponse(200, { meetup: updated.Item });
}

// Register user for meetup
async function registerForMeetup(id, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const { userId } = body;

  if (!userId) {
    return createResponse(400, { error: 'Missing required field: userId' });
  }

  // Check if meetup exists
  const existing = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  if (!existing.Item) {
    return createResponse(404, { error: 'Meetup not found' });
  }

  const meetup = existing.Item;

  // Check if user is already registered
  const registeredUsers = meetup.registeredUsers || [];
  if (registeredUsers.includes(userId)) {
    return createResponse(200, {
      meetup: meetup,
      message: 'User already registered',
      alreadyRegistered: true
    });
  }

  // Check if meetup is at capacity
  if (meetup.maxAttendees && registeredUsers.length >= meetup.maxAttendees) {
    return createResponse(400, { error: 'Meetup is at full capacity' });
  }

  // Add user to registeredUsers array and increment attendees
  const updatedRegisteredUsers = [...registeredUsers, userId];
  const newAttendeesCount = updatedRegisteredUsers.length;

  await docClient.send(new UpdateCommand({
    TableName: MEETUPS_TABLE,
    Key: { id },
    UpdateExpression: 'SET registeredUsers = :registeredUsers, attendees = :attendees, updatedAt = :updatedAt',
    ExpressionAttributeValues: {
      ':registeredUsers': updatedRegisteredUsers,
      ':attendees': newAttendeesCount,
      ':updatedAt': new Date().toISOString()
    }
  }));

  // Fetch updated meetup
  const updated = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  return createResponse(200, {
    meetup: updated.Item,
    message: 'Successfully registered for meetup',
    alreadyRegistered: false
  });
}

// ============== Speaker invitations + code of conduct ==============

const APP_BASE_URL = (process.env.APP_URL || 'https://www.awsugmdu.in').replace(/\/$/, '');

// Invite a speaker to a meetup. Records a pending speaker entry with an invite
// token and emails the invitee a link to review the code of conduct and accept.
// Does NOT add them to the active speaker list until they accept.
// Authorization is enforced by the route gate (meetups:update) in shared/auth.js.
async function inviteSpeaker(id, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const { email, name, topic, sessionDetails, userId } = body || {};

  if (!email || typeof email !== 'string' || !email.includes('@')) {
    return createResponse(400, { error: 'A valid speaker email is required' });
  }
  const normalizedEmail = email.trim().toLowerCase();

  const existing = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));
  if (!existing.Item) {
    return createResponse(404, { error: 'Meetup not found' });
  }
  const meetup = existing.Item;
  const speakers = Array.isArray(meetup.speakers) ? [...meetup.speakers] : [];

  // If this email is already an accepted speaker, don't re-invite.
  const already = speakers.find(s =>
    (s.invitedEmail && s.invitedEmail.toLowerCase() === normalizedEmail) ||
    (s.email && s.email.toLowerCase() === normalizedEmail)
  );
  if (already && already.inviteStatus === 'accepted') {
    return createResponse(200, {
      meetup,
      message: 'This speaker has already accepted an invitation for this meetup',
      inviteUrl: `${APP_BASE_URL}/speaker-invite/${id}/${already.inviteToken || ''}`,
      emailSent: false,
    });
  }

  const token = crypto.randomBytes(24).toString('hex');
  const now = new Date().toISOString();

  const speakerEntry = {
    id: already ? already.id : `speaker-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
    userId: userId || (already ? already.userId : undefined),
    name: name || (already ? already.name : normalizedEmail.split('@')[0]),
    photo: already ? (already.photo || '') : '',
    designation: already ? (already.designation || '') : '',
    topic: topic || (already ? already.topic : '') || '',
    sessionDetails: sessionDetails || (already ? already.sessionDetails : '') || '',
    invitedEmail: normalizedEmail,
    inviteToken: token,
    inviteStatus: 'pending',
    invitedAt: now,
  };

  let updatedSpeakers;
  if (already) {
    updatedSpeakers = speakers.map(s => (s.id === already.id ? speakerEntry : s));
  } else {
    updatedSpeakers = [...speakers, speakerEntry];
  }

  await docClient.send(new UpdateCommand({
    TableName: MEETUPS_TABLE,
    Key: { id },
    UpdateExpression: 'SET speakers = :speakers, updatedAt = :updatedAt',
    ExpressionAttributeValues: {
      ':speakers': updatedSpeakers,
      ':updatedAt': now,
    },
  }));

  const inviteUrl = `${APP_BASE_URL}/speaker-invite/${id}/${token}`;
  const eventDateStr = meetup.date
    ? `${meetup.date}${meetup.time ? ' at ' + meetup.time : ''}`
    : '';

  const bodyHtml = `
    <p>Hi ${escapeForEmail(speakerEntry.name)},</p>
    <p>You have been invited to speak at <strong>${escapeForEmail(meetup.title)}</strong>${eventDateStr ? `, scheduled for <strong>${escapeForEmail(eventDateStr)}</strong>` : ''}.</p>
    ${topic ? `<p><strong>Proposed topic:</strong> ${escapeForEmail(topic)}</p>` : ''}
    <p>Before confirming, please review and agree to our <strong>Speaker Code of Conduct</strong>. Click the button below to view the invitation, read the code of conduct, and accept.</p>
    <p>If you don't yet have an AWS User Group Madurai account, you'll be asked to create one first &mdash; it only takes a minute, and you'll return to this invitation right after.</p>
  `;

  const html = renderEmail({
    heading: 'You\u2019re invited to speak \uD83C\uDF99\uFE0F',
    bodyHtml,
    cta: { label: 'Review & accept invitation', url: inviteUrl },
    footerNote: 'You received this because an AWS User Group Madurai organiser invited you to speak.',
  });

  const sendResult = await sendEmail({
    to: normalizedEmail,
    subject: `Speaker invitation: ${meetup.title}`,
    html,
  });

  return createResponse(200, {
    meetup: { ...meetup, speakers: updatedSpeakers },
    message: 'Speaker invitation sent',
    inviteUrl,
    emailSent: !!(sendResult && sendResult.ok),
  });
}

// Public: look up a speaker invitation by token (no auth required so an
// unregistered speaker can see the details before signing up).
async function getSpeakerInvite(id, token) {
  if (!token) {
    return createResponse(400, { error: 'Missing invite token' });
  }
  const result = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));
  if (!result.Item) {
    return createResponse(404, { error: 'Meetup not found' });
  }
  const meetup = result.Item;
  const speaker = (meetup.speakers || []).find(s => s.inviteToken === token);
  if (!speaker) {
    return createResponse(404, { error: 'Invitation not found or no longer valid' });
  }

  return createResponse(200, {
    invite: {
      meetupId: id,
      meetupTitle: meetup.title,
      meetupDate: meetup.date || '',
      meetupTime: meetup.time || '',
      speakerName: speaker.name || '',
      invitedEmail: speaker.invitedEmail || speaker.email || '',
      topic: speaker.topic || '',
      inviteStatus: speaker.inviteStatus || 'pending',
    },
  });
}

// Authenticated/public: speaker responds to an invitation. The token comes from
// the URL path; the body's `action` selects accept vs decline.
async function respondToSpeakerInvite(id, token, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  const action = (body.action || '').toLowerCase();
  if (action === 'decline') {
    return declineSpeakerInvite(id, token, event);
  }
  // Default to accept
  return acceptSpeakerInvite(id, token, event);
}

// Authenticated: speaker accepts the invitation after agreeing to the CoC.
// Adds them to the speaker list (accepted) and registers them for the meetup,
// bypassing the Meetup.com membership gate (the organiser invite is the trust
// signal here).
async function acceptSpeakerInvite(id, token, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  const { userId, agreedToCodeOfConduct, codeOfConductVersion } = body;

  if (!token) return createResponse(400, { error: 'Missing invite token' });
  if (!userId) return createResponse(400, { error: 'Missing userId' });
  if (!agreedToCodeOfConduct) {
    return createResponse(400, { error: 'You must agree to the Speaker Code of Conduct to accept' });
  }

  // The authenticated caller must be the user accepting on their own behalf.
  const callerId = event.userContext && event.userContext.userId;
  if (callerId && callerId !== userId) {
    return createResponse(403, { error: 'You can only accept an invitation for your own account' });
  }

  const result = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));
  if (!result.Item) {
    return createResponse(404, { error: 'Meetup not found' });
  }
  const meetup = result.Item;
  const speakers = Array.isArray(meetup.speakers) ? [...meetup.speakers] : [];
  const idx = speakers.findIndex(s => s.inviteToken === token);
  if (idx === -1) {
    return createResponse(404, { error: 'Invitation not found or no longer valid' });
  }

  const speaker = speakers[idx];
  if (speaker.inviteStatus === 'declined') {
    return createResponse(400, { error: 'This invitation was declined and can no longer be accepted' });
  }

  // Fetch the accepting user's profile to validate the email matches and to
  // enrich the speaker entry with their details.
  let userProfile = null;
  try {
    const userResult = await docClient.send(new GetCommand({
      TableName: USERS_TABLE,
      Key: { userId },
    }));
    userProfile = userResult.Item || null;
  } catch (err) {
    console.error('Failed to load accepting user profile:', err);
  }

  if (!userProfile) {
    return createResponse(404, { error: 'Your user profile was not found. Please complete your sign up first.' });
  }

  const invitedEmail = (speaker.invitedEmail || speaker.email || '').toLowerCase();
  const profileEmail = (userProfile.email || '').toLowerCase();
  if (invitedEmail && profileEmail && invitedEmail !== profileEmail) {
    return createResponse(403, {
      error: `This invitation was sent to ${speaker.invitedEmail}. Please sign in with that email address to accept.`,
    });
  }

  const now = new Date().toISOString();
  speakers[idx] = {
    ...speaker,
    userId,
    name: userProfile.name || speaker.name,
    photo: userProfile.avatar || speaker.photo || '',
    designation: userProfile.designation || speaker.designation || '',
    company: userProfile.companyName || userProfile.company || speaker.company,
    linkedIn: userProfile.linkedIn || speaker.linkedIn,
    inviteStatus: 'accepted',
    respondedAt: now,
    codeOfConductAgreedAt: now,
    codeOfConductVersion: codeOfConductVersion || null,
  };

  // Register the speaker for the meetup (bypasses Meetup.com verification).
  const registeredUsers = new Set(meetup.registeredUsers || []);
  registeredUsers.add(userId);
  const updatedRegisteredUsers = Array.from(registeredUsers);

  await docClient.send(new UpdateCommand({
    TableName: MEETUPS_TABLE,
    Key: { id },
    UpdateExpression: 'SET speakers = :speakers, registeredUsers = :registeredUsers, attendees = :attendees, updatedAt = :updatedAt',
    ExpressionAttributeValues: {
      ':speakers': speakers,
      ':registeredUsers': updatedRegisteredUsers,
      ':attendees': updatedRegisteredUsers.length,
      ':updatedAt': now,
    },
  }));

  const updated = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  return createResponse(200, {
    meetup: updated.Item,
    message: 'Invitation accepted. You are confirmed as a speaker.',
  });
}

// Public: speaker declines the invitation.
async function declineSpeakerInvite(id, token, event) {
  if (!token) return createResponse(400, { error: 'Missing invite token' });

  const result = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));
  if (!result.Item) {
    return createResponse(404, { error: 'Meetup not found' });
  }
  const meetup = result.Item;
  const speakers = Array.isArray(meetup.speakers) ? [...meetup.speakers] : [];
  const idx = speakers.findIndex(s => s.inviteToken === token);
  if (idx === -1) {
    return createResponse(404, { error: 'Invitation not found or no longer valid' });
  }
  if (speakers[idx].inviteStatus === 'accepted') {
    return createResponse(400, { error: 'This invitation was already accepted and cannot be declined here' });
  }

  const now = new Date().toISOString();
  speakers[idx] = { ...speakers[idx], inviteStatus: 'declined', respondedAt: now };

  await docClient.send(new UpdateCommand({
    TableName: MEETUPS_TABLE,
    Key: { id },
    UpdateExpression: 'SET speakers = :speakers, updatedAt = :updatedAt',
    ExpressionAttributeValues: {
      ':speakers': speakers,
      ':updatedAt': now,
    },
  }));

  return createResponse(200, { message: 'Invitation declined' });
}

// Minimal HTML escaper for values interpolated into email bodies.
function escapeForEmail(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// A speaker entry is "active" (registered + shown publicly) when it was added
// directly by an organiser (no invite flow, so no inviteStatus) or the invitee
// has accepted. Pending/declined invitations are excluded.
function isActiveSpeakerEntry(speaker) {
  if (!speaker) return false;
  return !speaker.inviteStatus || speaker.inviteStatus === 'accepted';
}

// Roles allowed to see speaker invitation internals (tokens, invited emails,
// pending/declined entries, code-of-conduct timestamps).
const ORGANISER_ROLES = ['admin', 'organiser', 'volunteer'];

// Determine whether the caller is an organiser, based on the Authorization
// header. Returns false for anonymous/public callers. Never throws.
async function callerIsOrganiser(event) {
  try {
    const authHeader = event.headers?.Authorization || event.headers?.authorization;
    const userId = extractUserId(authHeader);
    if (!userId) return false;
    const roles = await getUserRoles(userId, USERS_TABLE);
    if (Array.isArray(roles) && roles.some(r => ORGANISER_ROLES.includes(r))) return true;
    return await callerIsAdmin(event);
  } catch (err) {
    console.error('callerIsOrganiser check failed:', err);
    return false;
  }
}

// Strip sensitive speaker-invitation fields and drop not-yet-accepted invitees
// from a meetup before returning it to a non-organiser (public) viewer.
function sanitizeMeetupForPublic(fullMeetup) {
  if (!fullMeetup) return fullMeetup;
  const { socialPlan, ...meetup } = fullMeetup; // for organisers only
  if (!Array.isArray(meetup.speakers)) return meetup;
  const speakers = meetup.speakers
    .filter(isActiveSpeakerEntry)
    .map(({ inviteToken, invitedEmail, inviteStatus, invitedAt, respondedAt,
            codeOfConductAgreedAt, codeOfConductVersion, ...rest }) => rest);
  return { ...meetup, speakers };
}

// Get meetup participants
async function getMeetupParticipants(id) {
  // Check if meetup exists
  const meetupResult = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  if (!meetupResult.Item) {
    return createResponse(404, { error: 'Meetup not found' });
  }

  const meetup = meetupResult.Item;
  const registeredUsers = meetup.registeredUsers || [];

  if (registeredUsers.length === 0) {
    return createResponse(200, { participants: [] });
  }

  // Fetch user details for all registered users in batches (BatchGetItem
  // supports up to 100 keys per request). This replaces the previous
  // one-GetItem-per-user loop, which caused a multi-second delay for large
  // participant lists.
  const USERS_TABLE = process.env.USERS_TABLE_NAME || 'awsug-users';

  // De-duplicate userIds while preserving first-seen order
  const uniqueUserIds = [...new Set(registeredUsers)];

  // Map userId -> user item so we can return results in registration order
  const userById = new Map();

  // Chunk into groups of 100 (BatchGetItem hard limit)
  for (let i = 0; i < uniqueUserIds.length; i += 100) {
    const chunk = uniqueUserIds.slice(i, i + 100);
    let keys = chunk.map(userId => ({ userId }));

    // Retry any UnprocessedKeys with simple backoff
    let attempt = 0;
    while (keys.length > 0) {
      try {
        const resp = await docClient.send(new BatchGetCommand({
          RequestItems: {
            [USERS_TABLE]: { Keys: keys }
          }
        }));

        const returned = (resp.Responses && resp.Responses[USERS_TABLE]) || [];
        for (const user of returned) {
          userById.set(user.userId, user);
        }

        const unprocessed = resp.UnprocessedKeys
          && resp.UnprocessedKeys[USERS_TABLE]
          && resp.UnprocessedKeys[USERS_TABLE].Keys;

        keys = unprocessed && unprocessed.length > 0 ? unprocessed : [];

        if (keys.length > 0 && ++attempt <= 5) {
          await new Promise(r => setTimeout(r, 50 * attempt));
        } else if (keys.length > 0) {
          console.error(`Giving up on ${keys.length} unprocessed user keys after ${attempt} retries`);
          break;
        }
      } catch (error) {
        console.error('Error batch-fetching users:', error);
        // Fall back to individual GetItem calls (in parallel) so a BatchGetItem
        // failure never silently returns an incomplete participant list.
        const fallback = await Promise.all(keys.map(async (key) => {
          try {
            const r = await docClient.send(new GetCommand({ TableName: USERS_TABLE, Key: key }));
            return r.Item || null;
          } catch (e) {
            console.error(`Error fetching user ${key.userId}:`, e);
            return null;
          }
        }));
        for (const user of fallback) {
          if (user) userById.set(user.userId, user);
        }
        keys = [];
      }
    }
  }

  // Build participant list in original registration order, skipping any
  // userIds that no longer resolve to a user record.
  const participants = [];
  for (const userId of uniqueUserIds) {
    const user = userById.get(userId);
    if (user) {
      participants.push({
        id: user.userId,
        name: user.name || 'Unknown User',
        avatar: user.avatar || user.profilePicture,
        designation: user.designation,
        company: user.company
      });
    }
  }

  return createResponse(200, { participants });
}

// Delete meetup
async function deleteMeetup(id) {
  // Check if meetup exists
  const existing = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  if (!existing.Item) {
    return createResponse(404, { error: 'Meetup not found' });
  }

  // Delete the meetup
  await docClient.send(new DeleteCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  return createResponse(200, { message: 'Meetup deleted successfully' });
}

// Extract the numeric Meetup member ID from a stored membership URL.
// Verification stores the URL in user.meetupEmail, e.g.
//   https://www.meetup.com/members/456181201/group/36938462/
function extractMeetupMemberId(meetupUrl) {
  if (!meetupUrl || typeof meetupUrl !== 'string') {
    return null;
  }
  const match = meetupUrl.match(/\/members\/(\d+)/);
  return match ? match[1] : null;
}

// Determine whether a user counts as Meetup-verified.
// Mirrors the front-end derivation in src/lib/userProfile.ts. Because a member
// ID is only ever stored as a result of completing verification, any user we
// can match by member ID is verified by definition (final fallback).
function isMeetupVerified(user) {
  if (!user) return false;
  if (user.meetupVerified === true) return true;
  if (user.meetupVerificationStatus === 'approved') return true;
  const pointActivities = user.pointActivities || [];
  if (pointActivities.some(a =>
    a.type === 'signup' ||
    a.type === 'meetup_verification' ||
    (a.reason && a.reason.toLowerCase().includes('meetup'))
  )) {
    return true;
  }
  return !!extractMeetupMemberId(user.meetupEmail);
}

// Build a map of Meetup member ID -> user record by scanning the users table.
// There is no GSI on the member ID (it lives inside the meetupEmail URL), so a
// paginated scan is used. This is acceptable for the group's current scale.
async function buildMemberIdIndex() {
  const map = new Map();
  let lastKey;
  do {
    const resp = await docClient.send(new ScanCommand({
      TableName: USERS_TABLE,
      ProjectionExpression: 'userId, email, #nm, points, redeemablePoints, meetupEmail, meetupVerified, meetupVerificationStatus, pointActivities, activities',
      ExpressionAttributeNames: { '#nm': 'name' },
      ExclusiveStartKey: lastKey,
    }));
    for (const item of resp.Items || []) {
      const memberId = extractMeetupMemberId(item.meetupEmail);
      if (memberId && !map.has(memberId)) {
        map.set(memberId, item);
      }
    }
    lastKey = resp.LastEvaluatedKey;
  } while (lastKey);
  return map;
}

// Send a "thanks for attending" email with the points earned and a CTA to
// redeem in the store. Best-effort: never throws, so an email failure cannot
// affect point-awarding. Skips silently if the user has no email on file.
async function sendAttendanceThankYouEmail(user, meetup, pointsAwarded, redeemableBalance) {
  try {
    if (!user || !user.email) return;

    const name = user.name ? String(user.name).trim().split(/\s+/)[0] : 'there';
    const eventTitle = meetup.title || 'our event';
    const balanceLine = redeemableBalance != null
      ? `<p style="margin:0 0 16px;">Your redeemable balance is now
           <strong style="color:#232f3e;">${redeemableBalance} points</strong>.</p>`
      : '';

    const bodyHtml = `
      <p style="margin:0 0 16px;">Thanks for joining us at <strong>${escapeHtmlInline(eventTitle)}</strong>, ${escapeHtmlInline(name)}! It was great to have you there.</p>
      <p style="margin:0 0 16px;">You've been awarded
        <strong style="color:#ff9900;">${pointsAwarded} points</strong> for attending. 🎉</p>
      ${balanceLine}
      <p style="margin:0 0 8px;">Put them to good use - redeem your points for community swag and rewards in our store.</p>
    `;

    const html = renderEmail({
      heading: `Thanks for attending, ${name}! 🎉`,
      bodyHtml,
      cta: { label: 'Redeem in Store', url: `${APP_URL}/store` },
      footerNote: 'You received this because you attended an AWS User Group Madurai event.',
    });

    await sendEmail({
      to: user.email,
      subject: `Thanks for attending ${eventTitle}! You earned ${pointsAwarded} points 🎉`,
      html,
    });
  } catch (err) {
    console.error('sendAttendanceThankYouEmail failed:', err.message);
  }
}

// Minimal inline HTML escape for values interpolated into email body.
function escapeHtmlInline(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Send a batch of attendance thank-you emails with a small delay between each
// to stay comfortably under the SES per-second send rate. Best-effort.
async function sendThankYouEmailsThrottled(queue, meetup) {
  if (!Array.isArray(queue) || queue.length === 0) return;

  const DELAY_MS = 120; // ~8/sec, well under the 14/sec SES rate
  let sent = 0;
  for (const item of queue) {
    await sendAttendanceThankYouEmail(item.user, meetup, item.points, item.redeemable);
    sent++;
    if (sent < queue.length) {
      await new Promise(resolve => setTimeout(resolve, DELAY_MS));
    }
  }
  console.log(`Attendance thank-you emails dispatched: ${sent}/${queue.length}`);
}

// Atomically award attendance points to a user for a meetup, exactly once.
//
// Idempotency is enforced at the database level: each award adds the meetup ID
// to a per-user string set (attendedMeetupIds) under a ConditionExpression that
// the meetup ID is not already present. Concurrent attempts (e.g. a CSV import
// and a feedback submission landing at the same time) therefore cannot
// double-award - the first write wins and any subsequent one fails the
// condition. Point/redeemable increments use additive server-side expressions
// so they remain correct regardless of read staleness.
//
// Returns { status: 'awarded', newTotal, pointActivity } on success,
// or { status: 'already' } if points were already awarded for this meetup.
async function awardAttendancePointsAtomic(user, meetup, meetupId, points, opts = {}) {
  const userId = user.userId;
  const now = new Date().toISOString();

  // Legacy idempotency guard: awards made before attendedMeetupIds existed only
  // left a meetup_attended activity. Honour that so a re-run doesn't double-award
  // users who earned points under the previous implementation.
  const existingActivities = Array.isArray(user.activities) ? user.activities : [];
  if (existingActivities.some(a => a.type === 'meetup_attended' && a.meetupId === meetupId)) {
    return { status: 'already' };
  }

  const pointActivity = {
    id: `pa-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
    userId,
    points,
    reason: opts.reason || `Attended ${meetup.title}`,
    type: 'event',
    awardedBy: opts.awardedBy || 'system',
    awardedAt: now,
  };

  const activity = {
    type: 'meetup_attended',
    meetupId,
    meetupTitle: meetup.title,
    points,
    timestamp: now,
  };
  if (opts.source) {
    activity.source = opts.source;
  }

  // Baseline only used if redeemablePoints doesn't exist yet (legacy users):
  // mirrors the historic `redeemablePoints ?? points` semantics.
  const redeemBaseline = user.redeemablePoints != null
    ? user.redeemablePoints
    : (user.points || 0);

  try {
    const result = await docClient.send(new UpdateCommand({
      TableName: USERS_TABLE,
      Key: { userId },
      UpdateExpression:
        'SET points = if_not_exists(points, :zero) + :p, ' +
        'redeemablePoints = if_not_exists(redeemablePoints, :rb) + :p, ' +
        'activities = list_append(if_not_exists(activities, :empty), :actList), ' +
        'pointActivities = list_append(if_not_exists(pointActivities, :empty), :paList), ' +
        'updatedAt = :now ' +
        'ADD attendedMeetupIds :midSet',
      ConditionExpression: 'attribute_not_exists(attendedMeetupIds) OR NOT contains(attendedMeetupIds, :mid)',
      ExpressionAttributeValues: {
        ':p': points,
        ':zero': 0,
        ':rb': redeemBaseline,
        ':empty': [],
        ':actList': [activity],
        ':paList': [pointActivity],
        ':now': now,
        ':midSet': new Set([meetupId]),
        ':mid': meetupId,
      },
      ReturnValues: 'UPDATED_NEW',
    }));

    const newTotal = result.Attributes?.points ?? ((user.points || 0) + points);
    const newRedeemable = result.Attributes?.redeemablePoints ?? (redeemBaseline + points);
    return { status: 'awarded', newTotal, newRedeemable, pointActivity };
  } catch (err) {
    if (err.name === 'ConditionalCheckFailedException') {
      return { status: 'already' };
    }
    throw err;
  }
}

// Mark attendance for meetup (by Meetup member ID).
//
// Matches each member ID against verified members, awards attendance points,
// and registers them as participants (added to both attendedUsers and
// registeredUsers). Idempotent: a member already in attendedUsers is not
// awarded again. Body: { memberIds: string[], pointsPerAttendee?: number }
async function markAttendance(id, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;

  // Check if meetup exists
  const meetupResult = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  if (!meetupResult.Item) {
    return createResponse(404, { error: 'Meetup not found' });
  }

  const meetup = meetupResult.Item;

  // Default points: explicit body value > meetup.attendeePoints > 50 (legacy default)
  const pointsPerAttendee = body.pointsPerAttendee != null
    ? body.pointsPerAttendee
    : (meetup.attendeePoints != null ? meetup.attendeePoints : 50);

  // Normalize and de-duplicate incoming member IDs
  const memberIds = [...new Set(
    (Array.isArray(body.memberIds) ? body.memberIds : [])
      .map(m => String(m).trim())
      .filter(Boolean)
  )];

  if (memberIds.length === 0) {
    return createResponse(400, { error: 'Missing required field: memberIds (array)' });
  }

  // Build member ID -> user index from the users table
  const memberIdToUser = await buildMemberIdIndex();

  const results = {
    success: [],
    notFound: [],
    alreadyMarked: [],
    notVerified: [],
    errors: []
  };

  // Track attendance and participation as sets so we can persist once at the end
  const attendedUsers = new Set(meetup.attendedUsers || []);
  const registeredUsers = new Set(meetup.registeredUsers || []);

  // Collect users who were freshly awarded so we can email them after persisting.
  const emailQueue = [];

  for (const memberId of memberIds) {
    try {
      const user = memberIdToUser.get(memberId);

      // No matching member in our system
      if (!user) {
        results.notFound.push(memberId);
        continue;
      }

      const userId = user.userId;

      // They appear in the attendees CSV, so record attendance and register
      // them as a participant regardless of verification status.
      attendedUsers.add(userId);
      registeredUsers.add(userId);

      // Enforce Meetup verification: only verified members earn points.
      // Unverified members are still recorded as attended/participants above.
      if (!isMeetupVerified(user)) {
        results.notVerified.push({ memberId, userId, name: user.name });
        continue;
      }

      // Award points atomically (idempotent per meetup, race-safe across the
      // CSV import and feedback flows). A re-run also awards points to someone
      // who attended while unverified and has since verified.
      const award = await awardAttendancePointsAtomic(user, meetup, id, pointsPerAttendee, {
        awardedBy: event.userContext?.userId || 'system'
      });

      if (award.status === 'already') {
        results.alreadyMarked.push({ memberId, userId, name: user.name });
        continue;
      }

      // Freshly awarded -> queue a thank-you email (sent after persistence).
      emailQueue.push({ user, points: pointsPerAttendee, redeemable: award.newRedeemable });

      results.success.push({
        memberId,
        userId,
        name: user.name,
        pointsAwarded: pointsPerAttendee,
        newTotal: award.newTotal
      });
    } catch (error) {
      console.error(`Error processing member ID ${memberId}:`, error);
      results.errors.push({ memberId, error: error.message });
    }
  }

  // Persist attendance + participation on the meetup
  const registeredArray = [...registeredUsers];
  await docClient.send(new UpdateCommand({
    TableName: MEETUPS_TABLE,
    Key: { id },
    UpdateExpression: 'SET attendedUsers = :attendedUsers, registeredUsers = :registeredUsers, attendees = :attendees, updatedAt = :updatedAt',
    ExpressionAttributeValues: {
      ':attendedUsers': [...attendedUsers],
      ':registeredUsers': registeredArray,
      ':attendees': registeredArray.length,
      ':updatedAt': new Date().toISOString()
    }
  }));

  // Send thank-you emails to freshly-awarded attendees. Throttled to stay well
  // under the SES send rate, and best-effort (failures are logged, not fatal).
  await sendThankYouEmailsThrottled(emailQueue, meetup);

  return createResponse(200, {
    message: 'Attendance marked successfully',
    results,
    summary: {
      total: memberIds.length,
      successful: results.success.length,
      notFound: results.notFound.length,
      alreadyMarked: results.alreadyMarked.length,
      notVerified: results.notVerified.length,
      errors: results.errors.length
    }
  });
}

/**
 * Is the event over? Dates are India time, and an event runs to the end of its
 * last day (endDate for multi-day events, otherwise its date).
 */
function meetupHasEnded(meetup, now = new Date()) {
  const start = String(meetup.date || '').slice(0, 10);
  const end = String(meetup.endDate || '').slice(0, 10);
  const lastDay = end > start ? end : start;
  return new Date(`${lastDay}T23:59:59+05:30`) < now;
}

/**
 * Award one team member for one role at a meetup, once. The award is recorded
 * on the member in the same write as the points, so retries and simultaneous
 * requests cannot award it again.
 */
async function awardTeamMember(userId, meetup, { roleName, points, awardedBy }) {
  const { Item: user } = await docClient.send(new GetCommand({
    TableName: USERS_TABLE,
    Key: { userId }
  }));
  if (!user) return;

  // Awards made before teamAwardIds existed only left this activity.
  const activities = Array.isArray(user.activities) ? user.activities : [];
  if (activities.some(a => a.type === 'meetup_organized' && a.meetupId === meetup.id && a.role === roleName)) return;

  const now = new Date().toISOString();
  const awardId = `${meetup.id}#${roleName}`;
  try {
    await docClient.send(new UpdateCommand({
      TableName: USERS_TABLE,
      Key: { userId },
      UpdateExpression:
        'SET points = if_not_exists(points, :zero) + :p, ' +
        'redeemablePoints = if_not_exists(redeemablePoints, :rb) + :p, ' +
        'activities = list_append(if_not_exists(activities, :empty), :actList), ' +
        'pointActivities = list_append(if_not_exists(pointActivities, :empty), :paList), ' +
        'updatedAt = :now ' +
        'ADD teamAwardIds :awardSet',
      ConditionExpression:
        'attribute_exists(userId) AND (attribute_not_exists(teamAwardIds) OR NOT contains(teamAwardIds, :award))',
      ExpressionAttributeValues: {
        ':p': points,
        ':zero': 0,
        ':rb': user.redeemablePoints ?? user.points ?? 0,
        ':empty': [],
        ':actList': [{
          type: 'meetup_organized',
          meetupId: meetup.id,
          meetupTitle: meetup.title,
          points,
          role: roleName,
          timestamp: now
        }],
        ':paList': [{
          id: `pa-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
          userId,
          points,
          reason: `Hosted/Spoke/Volunteered at ${meetup.title} as ${roleName}`,
          type: 'event',
          awardedBy,
          awardedAt: now
        }],
        ':now': now,
        ':awardSet': new Set([awardId]),
        ':award': awardId
      }
    }));
  } catch (error) {
    if (error.name !== 'ConditionalCheckFailedException') throw error;
  }
}

/**
 * Mark a meetup completed and award its team and college. Used when an
 * organiser ends it and when it completes on its own. Team points go first:
 * they are safe to repeat, so a failure leaves the meetup open to try again.
 */
async function completeMeetup(id, { onlyFrom, endDate, awardedBy = 'system' } = {}) {
  // Read again: the caller's copy may come from an index that lags behind.
  const { Item: meetup } = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id },
    ConsistentRead: true
  }));
  if (!meetup || meetup.status === 'completed') return;
  if (onlyFrom && meetup.status !== onlyFrom) return;

  const team = [
    { people: meetup.hosts, points: meetup.hostPoints, roleName: 'organizer' },
    // Speakers who declined or never answered their invitation are left out.
    { people: (meetup.speakers || []).filter(isActiveSpeakerEntry), points: meetup.speakerPoints, roleName: 'speaker' },
    { people: meetup.volunteers, points: meetup.volunteerPoints, roleName: 'volunteer' }
  ];
  for (const { people, points, roleName } of team) {
    if (!(Number(points) > 0)) continue;
    for (const person of people || []) {
      if (person.userId) {
        await awardTeamMember(person.userId, meetup, { roleName, points: Number(points), awardedBy });
      }
    }
  }

  try {
    await docClient.send(new UpdateCommand({
      TableName: MEETUPS_TABLE,
      Key: { id },
      UpdateExpression: `SET #status = :completed, updatedAt = :updatedAt${endDate ? ', endDate = :endDate' : ''}`,
      ConditionExpression: '#status = :current',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: {
        ':completed': 'completed',
        ':current': meetup.status,
        ':updatedAt': new Date().toISOString(),
        ...(endDate ? { ':endDate': endDate } : {})
      }
    }));
  } catch (error) {
    // Another request completed it first, and awards the college.
    if (error.name === 'ConditionalCheckFailedException') return;
    throw error;
  }

  if (meetup.collegeId) await recordCollegeEvent(meetup);
}

/** Update the college's hosted event and points when its meetup completes. */
async function recordCollegeEvent(meetup) {
  try {
    const COLLEGES_TABLE = process.env.COLLEGES_TABLE_NAME || 'awsug-colleges';

    const college = await docClient.send(new GetCommand({
      TableName: COLLEGES_TABLE,
      Key: { id: meetup.collegeId }
    }));

    if (college.Item) {
      let updateExpression = 'SET hostedEvents = :events, updatedAt = :updatedAt';
      const expressionAttributeValues = {
        ':updatedAt': new Date().toISOString()
      };

      const hostedEvents = college.Item.hostedEvents || [];
      expressionAttributeValues[':events'] = hostedEvents;
      const eventIndex = hostedEvents.findIndex(e => e.id === meetup.id);

      // Award points if configured
      const pointsToAward = meetup.sessionPoints || 0;

      if (eventIndex !== -1) {
        // Update the existing event's status, attendees, and points awarded
        hostedEvents[eventIndex].status = 'completed';
        hostedEvents[eventIndex].attendees = (meetup.attendedUsers || []).length;
        hostedEvents[eventIndex].pointsAwarded = pointsToAward;
      }

      // Add to totalPoints if there are points to award
      if (pointsToAward > 0) {
        const currentTotal = college.Item.totalPoints || 0;
        updateExpression += ', totalPoints = :totalPoints';
        expressionAttributeValues[':totalPoints'] = currentTotal + pointsToAward;
      }

      if (eventIndex !== -1 || pointsToAward > 0) {
        await docClient.send(new UpdateCommand({
          TableName: COLLEGES_TABLE,
          Key: { id: meetup.collegeId },
          UpdateExpression: updateExpression,
          ExpressionAttributeValues: expressionAttributeValues
        }));
      }
    }
  } catch (error) {
    console.error('Error updating college hostedEvents and points on meetup end:', error);
    // Don't fail the end operation if college update fails
  }
}

// End a meetup event
async function endMeetup(id, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const { endDate, endNow } = body;

  // Check if meetup exists
  const existing = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  if (!existing.Item) {
    return createResponse(404, { error: 'Meetup not found' });
  }

  const meetup = existing.Item;
  const now = new Date();

  // If endNow is true or no endDate provided, end immediately
  // Otherwise check if the scheduled end date is in the past
  const shouldCompleteNow = endNow || !endDate || new Date(endDate) <= now;

  if (shouldCompleteNow && meetup.status !== 'completed') {
    await completeMeetup(id, {
      endDate: endDate || now.toISOString().split('T')[0],
      awardedBy: event.userContext?.userId || 'system'
    });
  } else {
    await docClient.send(new UpdateCommand({
      TableName: MEETUPS_TABLE,
      Key: { id },
      UpdateExpression: 'SET endDate = :endDate, updatedAt = :updatedAt',
      ExpressionAttributeValues: {
        ':endDate': endDate || now.toISOString().split('T')[0],
        ':updatedAt': now.toISOString()
      }
    }));
  }

  // Fetch updated meetup
  const updated = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  return createResponse(200, {
    meetup: updated.Item,
    message: shouldCompleteNow
      ? 'Meetup ended successfully'
      : `Meetup scheduled to end on ${endDate}`
  });
}

// Add post-event photos to a meetup
async function addEventPhotos(id, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const { photoUrls } = body;

  if (!photoUrls || !Array.isArray(photoUrls) || photoUrls.length === 0) {
    return createResponse(400, { error: 'photoUrls array is required' });
  }

  // Check if meetup exists
  const existing = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  if (!existing.Item) {
    return createResponse(404, { error: 'Meetup not found' });
  }

  // Append new photos to existing ones
  const existingPhotos = existing.Item.eventPhotos || [];
  const updatedPhotos = [...existingPhotos, ...photoUrls];

  await docClient.send(new UpdateCommand({
    TableName: MEETUPS_TABLE,
    Key: { id },
    UpdateExpression: 'SET eventPhotos = :photos, updatedAt = :updatedAt',
    ExpressionAttributeValues: {
      ':photos': updatedPhotos,
      ':updatedAt': new Date().toISOString()
    }
  }));

  const updated = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  return createResponse(200, { meetup: updated.Item });
}

// Remove a photo from a meetup
async function removeEventPhoto(id, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const { photoUrl } = body;

  if (!photoUrl) {
    return createResponse(400, { error: 'photoUrl is required' });
  }

  const existing = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  if (!existing.Item) {
    return createResponse(404, { error: 'Meetup not found' });
  }

  const existingPhotos = existing.Item.eventPhotos || [];
  const updatedPhotos = existingPhotos.filter(url => url !== photoUrl);

  await docClient.send(new UpdateCommand({
    TableName: MEETUPS_TABLE,
    Key: { id },
    UpdateExpression: 'SET eventPhotos = :photos, updatedAt = :updatedAt',
    ExpressionAttributeValues: {
      ':photos': updatedPhotos,
      ':updatedAt': new Date().toISOString()
    }
  }));

  const updated = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  return createResponse(200, { meetup: updated.Item });
}

// Add post-event report to a meetup (primarily for college-champ sessions)
async function addEventReport(id, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const { url, fileName } = body;

  if (!url || !fileName) {
    return createResponse(400, { error: 'url and fileName are required' });
  }

  const existing = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  if (!existing.Item) {
    return createResponse(404, { error: 'Meetup not found' });
  }

  await docClient.send(new UpdateCommand({
    TableName: MEETUPS_TABLE,
    Key: { id },
    UpdateExpression: 'SET eventReport = :report, updatedAt = :updatedAt',
    ExpressionAttributeValues: {
      ':report': { url, fileName },
      ':updatedAt': new Date().toISOString()
    }
  }));

  const updated = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id }
  }));

  return createResponse(200, { meetup: updated.Item });
}




// =====================================================
// FEEDBACK / SELF-SERVICE ATTENDANCE
// =====================================================

// Roles that can read all feedback / change feedback settings
const ADMIN_ROLES = new Set(['admin', 'organiser', 'volunteer']);

function isAdminUser(userContext) {
  if (!userContext || !Array.isArray(userContext.roles)) return false;
  return userContext.roles.some(r => ADMIN_ROLES.has(r));
}

// POST /meetups/{id}/feedback
// Authenticated user submits feedback. If they are not already in attendedUsers
// for this meetup, this submission also marks attendance and awards points
// (using meetup.attendeePoints, falling back to 50 for backward compatibility).
async function submitFeedback(meetupId, event) {
  const userContext = event.userContext || {};
  const userId = userContext.userId;
  if (!userId) {
    return createResponse(401, { error: 'Authentication required' });
  }

  let body = {};
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  } catch (e) {
    return createResponse(400, { error: 'Invalid JSON body' });
  }

  // Validate body
  const ratingNum = Number(body.rating);
  if (!Number.isFinite(ratingNum) || ratingNum < 1 || ratingNum > 5) {
    return createResponse(400, { error: 'rating must be a number between 1 and 5' });
  }

  // Load meetup
  const meetupResult = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id: meetupId }
  }));

  if (!meetupResult.Item) {
    return createResponse(404, { error: 'Meetup not found' });
  }

  const meetup = meetupResult.Item;

  if (meetup.feedbackEnabled !== true) {
    return createResponse(403, { error: 'Feedback is not enabled for this meetup' });
  }

  // Reject duplicate submissions for the same user/meetup
  try {
    const existing = await docClient.send(new QueryCommand({
      TableName: FEEDBACK_TABLE,
      IndexName: 'meetupId-index',
      KeyConditionExpression: 'meetupId = :m',
      FilterExpression: 'userId = :u',
      ExpressionAttributeValues: {
        ':m': meetupId,
        ':u': userId
      }
    }));

    if (existing.Items && existing.Items.length > 0) {
      return createResponse(409, {
        error: 'You have already submitted feedback for this meetup',
        feedback: existing.Items[0]
      });
    }
  } catch (queryError) {
    console.error('Error checking existing feedback:', queryError);
    // Continue - allow submission. Worst case duplicate at db level.
  }

  // Load user (needed for denormalized fields and points update)
  let user = null;
  try {
    const userResult = await docClient.send(new GetCommand({
      TableName: USERS_TABLE,
      Key: { userId }
    }));
    user = userResult.Item || null;
  } catch (e) {
    console.error('Error fetching user:', e);
  }

  if (!user) {
    return createResponse(404, { error: 'User profile not found' });
  }

  const now = new Date().toISOString();
  const attendedUsers = Array.isArray(meetup.attendedUsers) ? [...meetup.attendedUsers] : [];
  const wasAlreadyAttended = attendedUsers.includes(userId);

  // Enforce Meetup verification: only verified members earn attendance points.
  // Unverified members still get their feedback saved and attendance recorded.
  const verified = isMeetupVerified(user);

  const attendeePoints = (meetup.attendeePoints != null ? Number(meetup.attendeePoints) : 50) || 0;

  // Award points atomically. The helper is idempotent and race-safe across the
  // feedback and CSV import flows (a per-user/meetup conditional write), so a
  // concurrent CSV import cannot cause a double award. Unverified members are
  // not awarded here but still have their attendance recorded below.
  let pointsToAward = 0;
  let pointActivityId = null;
  if (verified && attendeePoints > 0) {
    try {
      const award = await awardAttendancePointsAtomic(user, meetup, meetupId, attendeePoints, {
        reason: `Submitted feedback for ${meetup.title}`,
        source: 'feedback'
      });
      if (award.status === 'awarded') {
        pointsToAward = attendeePoints;
        pointActivityId = award.pointActivity.id;
        // Best-effort thank-you email (never blocks/breaks the feedback flow).
        await sendAttendanceThankYouEmail(user, meetup, attendeePoints, award.newRedeemable);
      }
      // status 'already' -> pointsToAward stays 0 (already awarded for this meetup)
    } catch (e) {
      console.error('Error updating user points:', e);
      return createResponse(500, { error: 'Failed to award points' });
    }
  }

  // Record attendance and participation regardless of verification/points
  // (they did attend). Mirrors the CSV import which also registers participants.
  if (!wasAlreadyAttended) {
    attendedUsers.push(userId);
    const registeredUsers = Array.isArray(meetup.registeredUsers) ? [...meetup.registeredUsers] : [];
    if (!registeredUsers.includes(userId)) {
      registeredUsers.push(userId);
    }
    try {
      await docClient.send(new UpdateCommand({
        TableName: MEETUPS_TABLE,
        Key: { id: meetupId },
        UpdateExpression: 'SET attendedUsers = :a, registeredUsers = :r, attendees = :n, updatedAt = :u',
        ExpressionAttributeValues: {
          ':a': attendedUsers,
          ':r': registeredUsers,
          ':n': registeredUsers.length,
          ':u': now
        }
      }));
    } catch (e) {
      console.error('Error updating attendedUsers:', e);
      // Continue - feedback is more important; points already awarded
    }
  }

  // Save feedback record
  const feedbackId = `fb-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  const feedback = {
    id: feedbackId,
    meetupId,
    userId,
    userName: user.name || '',
    userEmail: user.email || '',
    userAvatar: user.avatar || user.profilePicture || '',
    rating: ratingNum,
    wouldRecommend: body.wouldRecommend === true,
    learnings: typeof body.learnings === 'string' ? body.learnings : '',
    suggestions: typeof body.suggestions === 'string' ? body.suggestions : '',
    favoritePart: typeof body.favoritePart === 'string' ? body.favoritePart : '',
    submittedAt: now,
    pointsAwarded: pointsToAward,
    pointActivityId: pointActivityId
  };

  try {
    await docClient.send(new PutCommand({
      TableName: FEEDBACK_TABLE,
      Item: feedback
    }));
  } catch (e) {
    console.error('Error saving feedback:', e);
    return createResponse(500, { error: 'Failed to save feedback' });
  }

  return createResponse(201, {
    feedback,
    pointsAwarded: pointsToAward,
    alreadyAttended: wasAlreadyAttended,
    verified,
    message: pointsToAward > 0
      ? `Feedback submitted. +${pointsToAward} points awarded.`
      : (!verified
          ? 'Feedback submitted. Complete Meetup verification to earn your attendance points.'
          : 'Feedback submitted. Your attendance points were already awarded for this meetup.')
  });
}

// GET /meetups/{id}/feedback/me
async function getMyFeedback(meetupId, event) {
  const userId = event.userContext && event.userContext.userId;
  if (!userId) {
    return createResponse(401, { error: 'Authentication required' });
  }

  try {
    const result = await docClient.send(new QueryCommand({
      TableName: FEEDBACK_TABLE,
      IndexName: 'meetupId-index',
      KeyConditionExpression: 'meetupId = :m',
      FilterExpression: 'userId = :u',
      ExpressionAttributeValues: {
        ':m': meetupId,
        ':u': userId
      }
    }));

    return createResponse(200, {
      feedback: (result.Items && result.Items[0]) || null
    });
  } catch (e) {
    console.error('Error fetching my feedback:', e);
    return createResponse(500, { error: 'Failed to fetch feedback' });
  }
}

// GET /meetups/{id}/feedback - admin only
async function listFeedback(meetupId, event) {
  if (!isAdminUser(event.userContext)) {
    return createResponse(403, { error: 'Admin access required' });
  }

  try {
    const result = await docClient.send(new QueryCommand({
      TableName: FEEDBACK_TABLE,
      IndexName: 'meetupId-index',
      KeyConditionExpression: 'meetupId = :m',
      ExpressionAttributeValues: {
        ':m': meetupId
      }
    }));

    const items = (result.Items || []).slice().sort((a, b) => {
      const ta = a.submittedAt || '';
      const tb = b.submittedAt || '';
      return tb.localeCompare(ta);
    });

    return createResponse(200, { feedback: items });
  } catch (e) {
    console.error('Error listing feedback:', e);
    return createResponse(500, { error: 'Failed to list feedback' });
  }
}

// PATCH /meetups/{id}/feedback-settings - admin only
async function updateFeedbackSettings(meetupId, event) {
  if (!isAdminUser(event.userContext)) {
    return createResponse(403, { error: 'Admin access required' });
  }

  let body = {};
  try {
    body = typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  } catch (e) {
    return createResponse(400, { error: 'Invalid JSON body' });
  }

  // Verify meetup exists
  const existing = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id: meetupId }
  }));

  if (!existing.Item) {
    return createResponse(404, { error: 'Meetup not found' });
  }

  const updateExpressions = [];
  const expressionAttributeValues = {};

  if (typeof body.feedbackEnabled === 'boolean') {
    updateExpressions.push('feedbackEnabled = :fe');
    expressionAttributeValues[':fe'] = body.feedbackEnabled;
  }

  if (body.attendeePoints !== undefined && body.attendeePoints !== null) {
    const ap = Number(body.attendeePoints);
    if (!Number.isFinite(ap) || ap < 0) {
      return createResponse(400, { error: 'attendeePoints must be a non-negative number' });
    }
    updateExpressions.push('attendeePoints = :ap');
    expressionAttributeValues[':ap'] = ap;
  }

  if (updateExpressions.length === 0) {
    return createResponse(400, { error: 'No settings provided to update' });
  }

  updateExpressions.push('updatedAt = :u');
  expressionAttributeValues[':u'] = new Date().toISOString();

  await docClient.send(new UpdateCommand({
    TableName: MEETUPS_TABLE,
    Key: { id: meetupId },
    UpdateExpression: 'SET ' + updateExpressions.join(', '),
    ExpressionAttributeValues: expressionAttributeValues
  }));

  const updated = await docClient.send(new GetCommand({
    TableName: MEETUPS_TABLE,
    Key: { id: meetupId }
  }));

  return createResponse(200, { meetup: updated.Item });
}

// Test-only hooks. Not used in production; allows unit tests to inject a fake
// DynamoDB document client and exercise the pure award/verification helpers.
exports.__test__ = {
  extractMeetupMemberId,
  isMeetupVerified,
  awardAttendancePointsAtomic,
  __setDocClient: (fake) => { docClient = fake; },
  __getCommands: () => ({ UpdateCommand, GetCommand, ScanCommand }),
};

const apiHandler = withVerifiedAuth(handleRequest);

// The daily EventBridge rule (meetup-sync.tf) invokes this function directly
// with { task: "meetup-sync" }. Requests through API Gateway always carry
// httpMethod and cannot set top-level fields, so they never take this path.
exports.handler = async (event, context) => {
  if (event && event.task === 'meetup-sync' && !event.httpMethod) {
    const result = await syncFromMeetup({ docClient, table: MEETUPS_TABLE, body: {} });
    console.log('Scheduled Meetup sync:', JSON.stringify({
      checked: result.checked, created: result.created, failed: result.failed, remaining: result.remaining,
    }));
    return result;
  }
  return apiHandler(event, context);
};
