const { ScanCommand } = require('@aws-sdk/lib-dynamodb');
const { hasAdminRole } = require('./shared/verify-auth');

const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

/** Emails of every main lead except the person acting. The drafting agent uses this too. */
async function leadEmails(docClient, usersTable, exceptId) {
  const emails = new Set(ADMIN_EMAILS);
  let ownEmail = null;
  let ExclusiveStartKey;
  do {
    const page = await docClient.send(new ScanCommand({
      TableName: usersTable,
      ProjectionExpression: 'userId, email, #role, #roles',
      ExpressionAttributeNames: { '#role': 'role', '#roles': 'roles' },
      ExclusiveStartKey,
    }));
    for (const user of page.Items || []) {
      const email = String(user.email || '').toLowerCase();
      if (user.userId === exceptId) ownEmail = email;
      else if (email && hasAdminRole(user)) emails.add(email);
    }
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  emails.delete(ownEmail);
  return [...emails];
}

module.exports = { ADMIN_EMAILS, leadEmails };
