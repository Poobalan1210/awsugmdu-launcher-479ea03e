// Tells members the result of a review, after it is saved. A review never
// fails or waits long because of its email: nothing here throws, and sending
// is given up on after a few seconds.
//
// Master copy: lambda/shared/. Run `npm run sync` in lambda/ after editing.
const { GetCommand } = require('@aws-sdk/lib-dynamodb');
const { sendEmail, renderEmail, escapeHtml, APP_URL } = require('./email');

const MAX_WAIT_MS = 5000;
const WORDING = {
  approved: { subject: 'Approved', heading: 'Your work is approved', line: 'has been approved. Thank you for taking part!' },
  rejected: { subject: 'Not approved', heading: 'Your work was not approved', line: 'was not approved this time.' },
  needs_revision: { subject: 'Changes needed', heading: 'Your work needs some changes', line: 'needs some changes before it can be approved.' },
};
const paragraph = (html) => `<p style="margin:0 0 16px;">${html}</p>`;

/**
 *   userIds   who to tell
 *   status    'approved', 'rejected' or 'needs_revision'
 *   kind      what was reviewed, such as 'sprint submission'
 *   title     its name, or the name of what it was for
 *   points    what it earned, if any; `pointsFor` names whose they are ('Your college')
 *   feedback  words meant for the member. Never pass a reviewer's private note.
 *   nextStep  what they can do now, when it was not approved
 *   page      the page the button opens
 */
async function sendResult(docClient, { userIds, status, kind, title, points = 0, pointsFor, feedback, nextStep, page = '/profile?tab=submissions' }) {
  let timer;
  const send = async (userId) => {
    const { Item: user } = await docClient.send(new GetCommand({
      TableName: process.env.USERS_TABLE_NAME || 'awsug-users', Key: { userId }, ProjectionExpression: 'userId, email, #n', ExpressionAttributeNames: { '#n': 'name' },
    }));
    if (!user?.email) return;
    const words = WORDING[status];
    const earned = status === 'approved' && points > 0;
    await sendEmail({
      to: user.email,
      subject: `${words.subject}: ${title}`.replace(/\s+/g, ' ').slice(0, 150),
      html: renderEmail({
        heading: words.heading,
        bodyHtml: [
          paragraph(`Hi ${escapeHtml(user.name || 'there')},`),
          paragraph(`Your ${escapeHtml(kind)} <strong>${escapeHtml(title)}</strong> ${words.line}`),
          earned && paragraph(`${escapeHtml(pointsFor || 'You')} earned <strong>${points} point${points === 1 ? '' : 's'}</strong>.`),
          feedback && paragraph(`<strong>From the reviewer:</strong><br>${escapeHtml(feedback).replace(/\r?\n/g, '<br>')}`),
          status !== 'approved' && nextStep && paragraph(escapeHtml(nextStep)),
        ].filter(Boolean).join(''),
        cta: { label: 'Open the website', url: `${APP_URL}${page}` },
      }),
    });
  };
  try {
    await Promise.race([
      Promise.all([...new Set(userIds)].filter(Boolean).map(send)),
      new Promise((resolve) => { timer = setTimeout(resolve, MAX_WAIT_MS); }),
    ]);
  } catch (error) {
    console.error('Could not send a review result:', error);
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { sendResult };
