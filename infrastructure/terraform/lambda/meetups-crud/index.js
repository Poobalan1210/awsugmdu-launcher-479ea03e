const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand, GetCommand, UpdateCommand, QueryCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const crypto = require('crypto');
const { sendEmail, renderEmail, APP_URL } = require('./shared/email');
const { withAccess } = require('./shared/access');
const { callerId, callerIsAdmin, callerIsTeam } = require('./shared/verify-auth');
const { scanAll, queryAll, batchGet } = require('./shared/db');
const { register, withPeople, withPeopleAll, removeEvent } = require('./shared/registrations');
const { changePoints } = require('./shared/points');
const { cleanSocialPlan } = require('./social-plan');
const { syncFromMeetup } = require('./meetup-sync');

const client = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(client, {
  marshallOptions: {
    // Strip undefined values so optional fields (e.g. speaker.userId, company)
    // don't break PutCommand/UpdateCommand marshalling.
    removeUndefinedValues: true,
  },
});

const MEETUPS_TABLE = process.env.MEETUPS_TABLE_NAME || 'awsug-meetups';
const USERS_TABLE = process.env.USERS_TABLE_NAME || 'awsug-users';
const FEEDBACK_TABLE = process.env.MEETUP_FEEDBACK_TABLE_NAME || 'awsug-meetup-feedback';
const COLLEGES_TABLE = process.env.COLLEGES_TABLE_NAME || 'awsug-colleges';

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

  // Who may call each route is in shared/access.js.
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
        return await getMeetupParticipants(id, event);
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

  const team = await callerIsTeam(event);
  const byIndex = (IndexName, field, value) => queryAll(docClient, {
    TableName: MEETUPS_TABLE, IndexName, KeyConditionExpression: '#k = :v',
    ExpressionAttributeNames: { '#k': field }, ExpressionAttributeValues: { ':v': value },
  });

  let meetups;
  if (sprintId) meetups = await byIndex('sprintId-index', 'sprintId', sprintId);
  else if (certificationGroupId) meetups = await byIndex('certificationGroupId-index', 'certificationGroupId', certificationGroupId);
  else if (status) meetups = await byIndex('status-index', 'status', status);
  else meetups = await scanAll(docClient, { TableName: MEETUPS_TABLE });
  if (status) meetups = meetups.filter(m => m.status === status);
  // Drafts are for the team until they are published.
  if (!team) meetups = meetups.filter(m => m.status !== 'draft');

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

  meetups = await withPeopleAll(docClient, 'meetup', meetups);
  return createResponse(200, { meetups: team ? meetups : meetups.map(publicMeetup) });
}

async function readMeetup(id) {
  return (await docClient.send(new GetCommand({ TableName: MEETUPS_TABLE, Key: { id }, ConsistentRead: true }))).Item || null;
}

/** A meetup as this caller may see it, or null: a draft doesn't exist for members. */
async function meetupFor(event, id) {
  const meetup = await withPeople(docClient, 'meetup', await readMeetup(id));
  if (!meetup) return null;
  if (await callerIsTeam(event)) return meetup;
  return meetup.status === 'draft' ? null : publicMeetup(meetup);
}

// Get single meetup
async function getMeetup(id, event) {
  const meetup = await meetupFor(event, id);
  return meetup ? createResponse(200, { meetup }) : createResponse(404, { error: 'Meetup not found' });
}

// Points on an event are set by organisers. Volunteers can run everything else,
// and events they create give the usual points.
const USUAL_POINTS = { sessionPoints: 0, speakerPoints: 100, volunteerPoints: 75, hostPoints: 50, attendeePoints: 50 };
async function changesPoints(event, body, current) {
  const changed = Object.entries(USUAL_POINTS).some(([f, usual]) => {
    if (body[f] === undefined || body[f] === null) return false;
    const allowed = current ? [current[f] ?? usual] : [usual, 0];
    return !allowed.some((points) => Number(points) === Number(body[f]));
  });
  return changed && !(await callerIsAdmin(event));
}
const POINTS_REFUSED = { error: 'Only organisers can set or change the points for an event.' };

/** The people running an event, who are registered for it automatically. */
function teamOf({ speakers, hosts, volunteers }) {
  const list = (people) => (Array.isArray(people) ? people : []);
  // Pending and declined speaker invitations are left out until accepted.
  return [...list(speakers).filter(isActiveSpeakerEntry), ...list(hosts), ...list(volunteers)].map(p => p.userId).filter(Boolean);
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

  if (await changesPoints(event, body)) return createResponse(403, POINTS_REFUSED);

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

  // Determine initial status
  let status = 'draft'; // Always start as draft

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
    attendees: 0,
    maxAttendees: maxAttendees ? parseInt(maxAttendees) : undefined,
    registeredUsers: [],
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

  await register(docClient, { kind: 'meetup', id, userIds: teamOf(meetup), source: 'team' });

  // A College Champ event also shows on the college's page
  if (type === 'college-champ' && collegeId) {
    try {
      await docClient.send(new UpdateCommand({
        TableName: COLLEGES_TABLE,
        Key: { id: collegeId },
        UpdateExpression: 'SET hostedEvents = list_append(if_not_exists(hostedEvents, :empty), :events), updatedAt = :now',
        ConditionExpression: 'attribute_exists(id)',
        ExpressionAttributeValues: {
          ':empty': [],
          ':events': [{ id, title, description: description || '', date, type: 'meetup', attendees: 0, pointsAwarded: 0, status: 'upcoming' }],
          ':now': now
        }
      }));
    } catch (error) {
      console.error('Error adding event to college:', error);
      // Don't fail the meetup creation if college update fails
    }
  }

  return createResponse(201, { meetup: await meetupFor(event, id) });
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

  if (await changesPoints(event, body, existing.Item)) return createResponse(403, POINTS_REFUSED);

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
  // Added after the save, so nobody who signed up meanwhile is dropped.
  if (body.speakers || body.hosts || body.volunteers) {
    await register(docClient, { kind: 'meetup', id, userIds: teamOf({ ...existing.Item, ...body }), source: 'team' });
  }

  return createResponse(200, { meetup: await meetupFor(event, id) });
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

  return createResponse(200, { meetup: await meetupFor(event, id) });
}

// Register the caller for a meetup
async function registerForMeetup(id, event) {
  const meetup = await readMeetup(id);
  if (!meetup || (meetup.status === 'draft' && !(await callerIsTeam(event)))) {
    return createResponse(404, { error: 'Meetup not found' });
  }
  const result = await register(docClient, {
    kind: 'meetup', id, userIds: [callerId(event)], capacity: Number(meetup.maxAttendees) || 0,
  });
  if (result.status === 'not_found') return createResponse(404, { error: 'Meetup not found' });
  if (result.status === 'full') return createResponse(400, { error: 'Meetup is at full capacity' });
  const alreadyRegistered = result.added.length === 0;
  return createResponse(200, {
    meetup: await meetupFor(event, id),
    message: alreadyRegistered ? 'User already registered' : 'Successfully registered for meetup',
    alreadyRegistered
  });
}

/**
 * Change a meetup's speakers. `change` gets the current list and returns the
 * new one, or a response to send instead. It runs again if someone else
 * changed the list in between.
 */
async function changeSpeakers(id, change) {
  for (let attempt = 1; ; attempt += 1) {
    const meetup = await readMeetup(id);
    if (!meetup) return { response: createResponse(404, { error: 'Meetup not found' }) };
    const outcome = await change(Array.isArray(meetup.speakers) ? meetup.speakers : [], meetup);
    if (!Array.isArray(outcome)) return { response: outcome };
    try {
      await docClient.send(new UpdateCommand({
        TableName: MEETUPS_TABLE,
        Key: { id },
        UpdateExpression: 'SET speakers = :speakers, updatedAt = :now',
        ConditionExpression: meetup.speakers === undefined ? 'attribute_not_exists(speakers)' : 'speakers = :was',
        ExpressionAttributeValues: {
          ':speakers': outcome,
          ':now': new Date().toISOString(),
          ...(meetup.speakers === undefined ? {} : { ':was': meetup.speakers }),
        },
      }));
      return { meetup: { ...meetup, speakers: outcome } };
    } catch (error) {
      if (error.name !== 'ConditionalCheckFailedException' || attempt >= 8) throw error;
    }
  }
}

/** Is the signed-in caller the person this invitation was emailed to? */
async function isInvitee(event, speaker, profile) {
  const invited = String(speaker.invitedEmail || speaker.email || '').trim().toLowerCase();
  if (!invited) return true;
  const claims = event.verifiedClaims || {};
  const email = claims.email || profile?.email || '';
  return String(email).toLowerCase() === invited;
}

// ============== Speaker invitations + code of conduct ==============

const APP_BASE_URL = (process.env.APP_URL || 'https://www.awsugmdu.in').replace(/\/$/, '');

// Invite a speaker to a meetup. Records a pending speaker entry with an invite
// token and emails the invitee a link to review the code of conduct and accept.
// Does NOT add them to the active speaker list until they accept.
// For organisers and volunteers.
async function inviteSpeaker(id, event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
  const { email, name, topic, sessionDetails, userId } = body || {};

  if (!email || typeof email !== 'string' || !email.includes('@')) {
    return createResponse(400, { error: 'A valid speaker email is required' });
  }
  const normalizedEmail = email.trim().toLowerCase();

  const token = crypto.randomBytes(24).toString('hex');
  const now = new Date().toISOString();
  let speakerEntry;
  const { response, meetup } = await changeSpeakers(id, async (speakers) => {
    const already = speakers.find(s => [s.invitedEmail, s.email].some(e => e && e.toLowerCase() === normalizedEmail));
    // If this email is already an accepted speaker, don't re-invite.
    if (already && already.inviteStatus === 'accepted') {
      return createResponse(200, {
        meetup: await meetupFor(event, id),
        message: 'This speaker has already accepted an invitation for this meetup',
        inviteUrl: `${APP_BASE_URL}/speaker-invite/${id}/${already.inviteToken || ''}`,
        emailSent: false,
      });
    }
    speakerEntry = {
      id: already?.id || `speaker-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`,
      userId: userId || already?.userId,
      name: name || already?.name || normalizedEmail.split('@')[0],
      photo: already?.photo || '',
      designation: already?.designation || '',
      topic: topic || already?.topic || '',
      sessionDetails: sessionDetails || already?.sessionDetails || '',
      invitedEmail: normalizedEmail,
      inviteToken: token,
      inviteStatus: 'pending',
      invitedAt: now,
    };
    return already ? speakers.map(s => (s === already ? speakerEntry : s)) : [...speakers, speakerEntry];
  });
  if (response) return response;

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
    meetup: await meetupFor(event, id),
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
  const body = (typeof event.body === 'string' ? JSON.parse(event.body) : event.body) || {};
  const userId = callerId(event);
  if (!userId) return createResponse(401, { error: 'Please sign in to accept this invitation.' });
  if (!body.agreedToCodeOfConduct) {
    return createResponse(400, { error: 'You must agree to the Speaker Code of Conduct to accept' });
  }

  const { Item: profile } = await docClient.send(new GetCommand({ TableName: USERS_TABLE, Key: { userId } }));
  if (!profile) {
    return createResponse(404, { error: 'Your user profile was not found. Please complete your sign up first.' });
  }

  const now = new Date().toISOString();
  const { response } = await changeSpeakers(id, async (speakers) => {
    const speaker = speakers.find(s => s.inviteToken === token);
    if (!speaker) return createResponse(404, { error: 'Invitation not found or no longer valid' });
    if (!(await isInvitee(event, speaker, profile))) {
      return createResponse(403, {
        error: `This invitation was sent to ${speaker.invitedEmail || speaker.email}. Please sign in with that email address to accept.`,
      });
    }
    if (speaker.inviteStatus === 'declined') {
      return createResponse(400, { error: 'This invitation was declined and can no longer be accepted' });
    }
    if (speaker.inviteStatus === 'accepted' && speaker.userId === userId) return speakers;
    if (speaker.inviteStatus === 'accepted') return createResponse(400, { error: 'This invitation was already accepted' });
    return speakers.map(s => (s !== speaker ? s : {
      ...speaker,
      userId,
      name: profile.name || speaker.name,
      photo: profile.avatar || speaker.photo || '',
      designation: profile.designation || speaker.designation || '',
      company: profile.companyName || profile.company || speaker.company,
      linkedIn: profile.linkedIn || speaker.linkedIn,
      inviteStatus: 'accepted',
      respondedAt: now,
      codeOfConductAgreedAt: now,
      codeOfConductVersion: body.codeOfConductVersion || null,
    }));
  });
  if (response) return response;

  // Register the speaker for the meetup (bypasses Meetup.com verification).
  await register(docClient, { kind: 'meetup', id, userIds: [userId], source: 'speaker' });
  return createResponse(200, {
    // Other invitations and unpublished plans on it are for the team.
    meetup: (await meetupFor(event, id)) || publicMeetup(await withPeople(docClient, 'meetup', await readMeetup(id))),
    message: 'Invitation accepted. You are confirmed as a speaker.',
  });
}

// Authenticated: the invited speaker declines the invitation.
async function declineSpeakerInvite(id, token, event) {
  if (!callerId(event)) return createResponse(401, { error: 'Please sign in to decline this invitation.' });
  const { response } = await changeSpeakers(id, async (speakers) => {
    const speaker = speakers.find(s => s.inviteToken === token);
    if (!speaker) return createResponse(404, { error: 'Invitation not found or no longer valid' });
    if (!(await isInvitee(event, speaker)) && !(await callerIsTeam(event))) {
      return createResponse(403, { error: 'This invitation was sent to a different email address.' });
    }
    if (speaker.inviteStatus === 'accepted') {
      return createResponse(400, { error: 'This invitation was already accepted and cannot be declined here' });
    }
    return speakers.map(s => (s === speaker ? { ...s, inviteStatus: 'declined', respondedAt: new Date().toISOString() } : s));
  });
  return response || createResponse(200, { message: 'Invitation declined' });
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

// What everyone but the team sees of a meetup. A new field stays private until
// it is added here.
const PUBLIC_MEETUP_FIELDS = [
  'id', 'title', 'description', 'richDescription', 'date', 'time', 'endDate', 'duration', 'type', 'status', 'location', 'meetingLink',
  'meetupUrl', 'image', 'attendees', 'maxAttendees', 'registeredUsers', 'attendedUsers', 'sprintId', 'certificationGroupId', 'collegeId',
  'cloudClubId', 'hackathonId', 'sessionPoints', 'speakerPoints', 'volunteerPoints', 'hostPoints', 'attendeePoints', 'feedbackEnabled',
  'eventPhotos', 'eventReport', 'createdAt', 'updatedAt',
];
const PUBLIC_PERSON_FIELDS = ['id', 'uniqueLink', 'userId', 'name', 'photo', 'designation', 'company', 'topic', 'bio', 'linkedIn', 'sessionDetails'];
const pick = (from, fields) => Object.fromEntries(fields.filter(f => from?.[f] !== undefined).map(f => [f, from[f]]));

function publicMeetup(meetup) {
  const people = (list) => (Array.isArray(list) ? list : []).filter(Boolean).map(p => pick(p, PUBLIC_PERSON_FIELDS));
  return {
    ...pick(meetup, PUBLIC_MEETUP_FIELDS),
    speakers: people((meetup.speakers || []).filter(isActiveSpeakerEntry)),
    hosts: people(meetup.hosts),
    volunteers: people(meetup.volunteers),
  };
}

// Get meetup participants
async function getMeetupParticipants(id, event) {
  const meetup = await meetupFor(event, id);
  if (!meetup) return createResponse(404, { error: 'Meetup not found' });

  const uniqueUserIds = [...new Set(meetup.registeredUsers || [])];
  const users = await batchGet(docClient, USERS_TABLE, uniqueUserIds.map(userId => ({ userId })));
  const userById = new Map(users.map(u => [u.userId, u]));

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

  await removeEvent(docClient, 'meetup', id);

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
  const users = await scanAll(docClient, {
    TableName: USERS_TABLE,
    ProjectionExpression: 'userId, email, #nm, meetupEmail, meetupVerified, meetupVerificationStatus, pointActivities, activities',
    ExpressionAttributeNames: { '#nm': 'name' },
  });
  for (const item of users) {
    const memberId = extractMeetupMemberId(item.meetupEmail);
    if (memberId && !map.has(memberId)) map.set(memberId, item);
  }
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

// Award attendance points to a member for a meetup, exactly once: the CSV
// import and the feedback form use the same ledger key, and `onceIn` covers
// awards made before the ledger existed.
//
// Returns { status: 'awarded', newTotal, newRedeemable, pointActivity }, or
// { status: 'already' } if points were already awarded for this meetup.
async function awardAttendancePoints(user, meetup, points, { reason, awardedBy, source } = {}) {
  // Awards from before attendedMeetupIds only left this activity.
  if ((user.activities || []).some(a => a.type === 'meetup_attended' && a.meetupId === meetup.id)) return { status: 'already' };
  const now = new Date().toISOString();
  const result = await changePoints(docClient, {
    userId: user.userId,
    points,
    reason: reason || `Attended ${meetup.title}`,
    type: 'event',
    awardedBy,
    now,
    entryKey: `meetup#${meetup.id}#attended`,
    onceIn: { set: 'attendedMeetupIds', value: meetup.id },
    activity: { type: 'meetup_attended', meetupId: meetup.id, meetupTitle: meetup.title, points, timestamp: now, ...(source ? { source } : {}) },
  });
  if (result.status === 'already') return { status: 'already' };
  if (result.status !== 'done') throw new Error(`Could not award points: ${result.status}`);
  return { status: 'awarded', newTotal: result.total, newRedeemable: result.redeemable, pointActivity: result.pointActivity };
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

  // The event's own setting, or 50. Only an organiser may award another amount.
  const usual = meetup.attendeePoints != null ? Number(meetup.attendeePoints) : 50;
  const pointsPerAttendee = body.pointsPerAttendee != null ? Number(body.pointsPerAttendee) : usual;
  if (!Number.isInteger(pointsPerAttendee) || pointsPerAttendee < 0) {
    return createResponse(400, { error: 'Points must be a whole number, 0 or more' });
  }
  if (pointsPerAttendee !== usual && !(await callerIsAdmin(event))) return createResponse(403, POINTS_REFUSED);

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

  // They are in the attendees CSV, so record attendance and register them as
  // participants, whether or not they are verified and earn points.
  await register(docClient, {
    kind: 'meetup', id, attended: true, source: 'attendance',
    userIds: memberIds.map(m => memberIdToUser.get(m)?.userId),
  });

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

      // Enforce Meetup verification: only verified members earn points.
      // Unverified members are still recorded as attended/participants above.
      if (!isMeetupVerified(user)) {
        results.notVerified.push({ memberId, userId, name: user.name });
        continue;
      }

      // Award points atomically (idempotent per meetup, race-safe across the
      // CSV import and feedback flows). A re-run also awards points to someone
      // who attended while unverified and has since verified.
      const award = await awardAttendancePoints(user, meetup, pointsPerAttendee, { awardedBy: callerId(event) });

      if (award.status === 'already') {
        results.alreadyMarked.push({ memberId, userId, name: user.name });
        continue;
      }

      // Freshly awarded -> queue a thank-you email (sent at the end).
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
 * Award one team member for one role at a meetup, once, however often it is
 * retried or requested at the same moment.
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
  await changePoints(docClient, {
    userId,
    points,
    reason: `Hosted/Spoke/Volunteered at ${meetup.title} as ${roleName}`,
    type: 'event',
    awardedBy,
    now,
    entryKey: `meetup#${meetup.id}#${roleName}`,
    onceIn: { set: 'teamAwardIds', value: `${meetup.id}#${roleName}` },
    activity: { type: 'meetup_organized', meetupId: meetup.id, meetupTitle: meetup.title, points, role: roleName, timestamp: now }
  });
}

/**
 * Mark a meetup completed and award its team and college. Used when an
 * organiser ends it and when it completes on its own. Team points go first:
 * they are safe to repeat, so a failure leaves the meetup open to try again.
 */
async function completeMeetup(id, { onlyFrom, endDate, awardedBy = 'system' } = {}) {
  // Read again: the caller's copy may come from an index that lags behind.
  const meetup = await withPeople(docClient, 'meetup', await readMeetup(id));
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
  const points = Number(meetup.sessionPoints) || 0;
  try {
    for (let attempt = 1; ; attempt += 1) {
      const { Item: college } = await docClient.send(new GetCommand({
        TableName: COLLEGES_TABLE, Key: { id: meetup.collegeId }, ConsistentRead: true
      }));
      if (!college) return;
      const index = (college.hostedEvents || []).findIndex(e => e.id === meetup.id);
      if (index === -1 && points === 0) return;
      const at = `hostedEvents[${index}]`;
      try {
        await docClient.send(new UpdateCommand({
          TableName: COLLEGES_TABLE,
          Key: { id: meetup.collegeId },
          UpdateExpression: `SET updatedAt = :now, totalPoints = if_not_exists(totalPoints, :zero) + :points${index === -1 ? '' : `, ${at}.#status = :done, ${at}.attendees = :attendees, ${at}.pointsAwarded = :points`}`,
          ConditionExpression: index === -1 ? 'attribute_exists(id)' : `${at}.id = :id`,
          ...(index === -1 ? {} : { ExpressionAttributeNames: { '#status': 'status' } }),
          ExpressionAttributeValues: {
            ':now': new Date().toISOString(), ':zero': 0, ':points': points,
            ...(index === -1 ? {} : { ':done': 'completed', ':attendees': (meetup.attendedUsers || []).length, ':id': meetup.id })
          }
        }));
        return;
      } catch (error) {
        if (error.name !== 'ConditionalCheckFailedException' || attempt >= 5) throw error;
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
      awardedBy: callerId(event)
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

  return createResponse(200, {
    meetup: await meetupFor(event, id),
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


  await docClient.send(new UpdateCommand({
    TableName: MEETUPS_TABLE,
    Key: { id },
    UpdateExpression: 'SET eventPhotos = list_append(if_not_exists(eventPhotos, :empty), :photos), updatedAt = :updatedAt',
    ExpressionAttributeValues: {
      ':empty': [],
      ':photos': photoUrls,
      ':updatedAt': new Date().toISOString()
    }
  }));

  return createResponse(200, { meetup: await meetupFor(event, id) });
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

  return createResponse(200, { meetup: await meetupFor(event, id) });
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

  return createResponse(200, { meetup: await meetupFor(event, id) });
}




// =====================================================
// FEEDBACK / SELF-SERVICE ATTENDANCE
// =====================================================

// POST /meetups/{id}/feedback
// Authenticated user submits feedback. If they are not already in attendedUsers
// for this meetup, this submission also marks attendance and awards points
// (using meetup.attendeePoints, falling back to 50 for backward compatibility).
async function submitFeedback(meetupId, event) {
  const userId = callerId(event);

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

  const meetup = await withPeople(docClient, 'meetup', await readMeetup(meetupId));
  if (!meetup || meetup.status === 'draft') return createResponse(404, { error: 'Meetup not found' });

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
  const wasAlreadyAttended = (meetup.attendedUsers || []).includes(userId);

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
      const award = await awardAttendancePoints(user, meetup, attendeePoints, {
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
  try {
    await register(docClient, { kind: 'meetup', id: meetupId, userIds: [userId], attended: true, source: 'feedback' });
  } catch (e) {
    console.error('Error recording attendance:', e);
    // Continue - feedback is more important; points already awarded
  }

  // Save feedback record
  // One per member and meetup, even if the form is sent twice at once.
  const feedbackId = `fb-${meetupId}-${userId}`;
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
      Item: feedback,
      ConditionExpression: 'attribute_not_exists(id)'
    }));
  } catch (e) {
    if (e.name === 'ConditionalCheckFailedException') {
      return createResponse(409, { error: 'You have already submitted feedback for this meetup' });
    }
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
  const userId = callerId(event);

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

  if (await changesPoints(event, { attendeePoints: body.attendeePoints }, existing.Item)) return createResponse(403, POINTS_REFUSED);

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

  return createResponse(200, { meetup: await meetupFor(event, meetupId) });
}

const apiHandler = withAccess('meetups', handleRequest);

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
