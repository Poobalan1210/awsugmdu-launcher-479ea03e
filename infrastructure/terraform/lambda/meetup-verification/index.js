const { withAccess } = require('./shared/access');
const { isMembershipUrl } = require('./shared/people');
const { safeMessage } = require('./shared/errors');

const handleRequest = async (event) => {
  console.log('Request:', event.httpMethod || event.triggerSource);
  
  // Handle CORS preflight
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 200,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
      },
      body: '',
    };
  }
  
  try {
    const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;
    const { email, meetupProfileUrl } = body;
    
    if (!email || !meetupProfileUrl) {
      return {
        statusCode: 400,
        headers: {
          'Access-Control-Allow-Origin': '*',
        },
        body: JSON.stringify({
          isMember: false,
          isPending: false,
          error: 'Missing required fields: email, meetupProfileUrl',
        }),
      };
    }
    
    // Meetup has no open API to confirm a membership with, so the check is that
    // the link is a membership page of this group.
    const isMember = isMembershipUrl(meetupProfileUrl);
    
    return {
      statusCode: 200,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
      },
      body: JSON.stringify({
        isMember,
        isPending: !isMember,
        meetupName: isMember ? 'AWS User Group Madurai' : null,
      }),
    };
  } catch (error) {
    console.error('Error:', error);
    return {
      statusCode: 500,
      headers: {
        'Access-Control-Allow-Origin': '*',
      },
      body: JSON.stringify({
        isMember: false,
        isPending: false,
        error: safeMessage(error),
      }),
    };
  }
};

exports.handler = withAccess('meetup-verification', handleRequest);
