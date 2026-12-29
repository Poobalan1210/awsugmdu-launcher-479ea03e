// Points ledger: the one place that changes a member's points.
//
// Each award or spend is one row in the ledger, keyed by member and by what it
// was for (`meetup#123#attended`). The row and the member's balance are written
// in one transaction, so a balance always has a matching row, two awards at
// the same moment both count, and the same award can never be paid twice.
//
// Two balances: `points` is everything earned (the leaderboard) and
// `redeemablePoints` is what is left to spend. Profiles from before the second
// one existed have none: it starts from their points.
//
// Master copy: lambda/shared/. Run `npm run sync` in lambda/ after editing.
const crypto = require('crypto');
const { GetCommand } = require('@aws-sdk/lib-dynamodb');
const { transact, cancelCodes, queryAll } = require('./db');
const stages = require('./stages');

const USERS = () => process.env.USERS_TABLE_NAME || 'awsug-users';
const LEDGER = () => process.env.POINTS_LEDGER_TABLE_NAME || 'awsug-points-ledger';
const HIDDEN_TYPES = new Set(['opening', 'spend']); // not shown as point history

const baseOf = (user) => Number(user?.points) || 0;
const redeemableOf = (user) => (typeof user?.redeemablePoints === 'number' ? user.redeemablePoints : baseOf(user));

/**
 * The transaction items for one change: [member update, ledger row].
 *
 *   user       the member as just read (for profiles with no spendable balance)
 *   points     change to the total earned
 *   spendable  change to the spendable balance (default: the same)
 *   entryKey   what it is for; the same key is only ever accepted once
 *   activity   entry for the member's activity feed (or a list of them)
 *   onceIn     { set, value }: also refuse if this set on the member has value.
 *              For awards made before the ledger, which only left that mark.
 *   exact      refuse if the balances changed since `user` was read
 */
function pointsItems({ user, points = 0, spendable = points, entryKey, type, reason, awardedBy = 'system', activity, onceIn, exact, extra = {}, now = new Date().toISOString() }) {
  if (!user?.userId || !entryKey) throw new Error('pointsItems needs a user and an entryKey');
  if (!Number.isFinite(points) || !Number.isFinite(spendable)) throw new Error('points must be a number');
  const { userId } = user;
  const activities = (Array.isArray(activity) ? activity : [activity]).filter(Boolean).map((a) => ({ ...a, ledgerKey: entryKey }));
  const pointActivity = {
    id: `pa-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
    userId, points, reason, type, awardedBy, awardedAt: now, ...extra, ledgerKey: entryKey,
  };

  const names = { '#id': 'userId', '#rp': 'redeemablePoints', '#ua': 'updatedAt' };
  const values = { ':now': now };
  const sets = ['#ua = :now'];
  const conditions = ['attribute_exists(#id)'];
  const legacy = typeof user.redeemablePoints !== 'number';
  if (legacy) {
    // Write the starting balance down. The condition covers another award
    // having done so since this profile was read.
    sets.push('#rp = :rp');
    values[':rp'] = baseOf(user) + spendable;
    conditions.push('attribute_not_exists(#rp)');
  } else {
    sets.push('#rp = #rp + :spendable');
    values[':spendable'] = spendable;
    if (spendable < 0) { conditions.push('#rp >= :need'); values[':need'] = -spendable; }
  }
  if (legacy && baseOf(user) + spendable < 0) throw Object.assign(new Error('Insufficient points'), { name: 'InsufficientPoints' });
  if (points !== 0 || exact) names['#pt'] = 'points';
  if (points !== 0) { sets.push('#pt = if_not_exists(#pt, :zero) + :points'); values[':points'] = points; values[':zero'] = 0; }
  if (exact) {
    if (user.points === undefined) conditions.push('attribute_not_exists(#pt)');
    else { conditions.push('#pt = :wasPoints'); values[':wasPoints'] = user.points; }
    if (!legacy) { conditions.push('#rp = :wasRedeemable'); values[':wasRedeemable'] = user.redeemablePoints; }
  }
  if (stages.points().writesOld) {
    const append = (name, attr, value, list) => {
      names[name] = attr; values[value] = list; values[':empty'] = [];
      sets.push(`${name} = list_append(if_not_exists(${name}, :empty), ${value})`);
    };
    if (!HIDDEN_TYPES.has(type)) append('#pa', 'pointActivities', ':pa', [pointActivity]);
    if (activities.length) append('#ac', 'activities', ':ac', activities);
  }
  let add = '';
  if (onceIn) {
    names['#once'] = onceIn.set;
    values[':once'] = onceIn.value; values[':onceSet'] = new Set([onceIn.value]);
    conditions.push('(attribute_not_exists(#once) OR NOT contains(#once, :once))');
    add = ' ADD #once :onceSet';
  }

  const item = {
    userId, entryKey, id: pointActivity.id, points, spendable, type, reason, awardedBy, createdAt: now, feed: 'all', ...extra,
    ...(activities.length ? { activities } : {}),
  };
  for (const k of Object.keys(item)) if (item[k] === undefined) delete item[k];
  for (const k of Object.keys(pointActivity)) if (pointActivity[k] === undefined) delete pointActivity[k];
  return {
    pointActivity,
    items: [
      { Update: {
        TableName: USERS(), Key: { userId }, UpdateExpression: `SET ${sets.join(', ')}${add}`,
        ConditionExpression: conditions.join(' AND '), ExpressionAttributeNames: names, ExpressionAttributeValues: values,
      } },
      { Put: { TableName: LEDGER(), Item: item, ConditionExpression: 'attribute_not_exists(entryKey)' } },
    ],
  };
}

async function readUser(docClient, userId) {
  return (await docClient.send(new GetCommand({ TableName: USERS(), Key: { userId }, ConsistentRead: true }))).Item || null;
}

/**
 * Change a member's points once. `also` adds more writes to the transaction,
 * so whatever earned the points (an approval, say) is saved with them or not
 * at all. With `clamp`, a reversal takes back no more than is left.
 *
 * Returns { status, total, redeemable, points, pointActivity }, where status is
 *   'done'      the change was made
 *   'already'   this entryKey (or onceIn value) was used before; nothing changed
 *   'no_user'   there is no such member; nothing changed
 *   'refused'   one of the `also` conditions failed; nothing changed
 */
async function changePoints(docClient, { userId, clamp = false, also = [], ...change }) {
  for (let attempt = 1; ; attempt += 1) {
    const user = await readUser(docClient, userId);
    if (!user) return { status: 'no_user' };
    let { points = 0 } = change;
    let spendable = change.spendable ?? points;
    if (clamp) {
      points = Math.max(points, -baseOf(user));
      spendable = Math.max(spendable, -redeemableOf(user));
    }
    const { items, pointActivity } = pointsItems({ ...change, user, points, spendable, exact: clamp });
    try {
      await transact(docClient, [...items, ...also]);
      return { status: 'done', points, total: baseOf(user) + points, redeemable: redeemableOf(user) + spendable, pointActivity, user };
    } catch (error) {
      const codes = cancelCodes(error);
      if (!codes) throw error;
      const failed = (i) => codes[i] === 'ConditionalCheckFailed';
      if (failed(1)) return { status: 'already' };
      if (codes.slice(2).includes('ConditionalCheckFailed')) return { status: 'refused' };
      if (!failed(0)) throw error;
      if (change.onceIn) {
        const now = await readUser(docClient, userId);
        const mark = now?.[change.onceIn.set];
        if (mark && [...mark].includes(change.onceIn.value)) return { status: 'already' };
      }
      // The balance changed between reading and writing: read it again.
      if (attempt >= 8) throw error;
    }
  }
}

/**
 * Save `items` together with the points they earn someone, if any. For reviews:
 * an approval and its points are both saved or neither is. Returns false when a
 * condition on the items failed, because someone else got there first.
 */
async function saveWithPoints(docClient, items, award) {
  if (award?.points > 0) {
    const { status } = await changePoints(docClient, { ...award, also: items });
    if (status === 'done') return true;
    if (status === 'refused') return false;
  }
  // Nothing to award, already awarded, or the member deleted their account.
  try {
    await transact(docClient, items);
    return true;
  } catch (error) {
    if (!cancelCodes(error)?.includes('ConditionalCheckFailed')) throw error;
    return false;
  }
}

/** A member's ledger rows, newest first. */
async function ledgerOf(docClient, userId) {
  const rows = await queryAll(docClient, {
    TableName: LEDGER(), KeyConditionExpression: '#u = :u', ConsistentRead: true,
    ExpressionAttributeNames: { '#u': 'userId' }, ExpressionAttributeValues: { ':u': userId },
  });
  return rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

/** A ledger row in the shape the site already reads. */
function toPointActivity({ entryKey, createdAt, feed, spendable, activities, ...row }) {
  return { ...row, awardedAt: createdAt };
}

/** A member's point history, newest first. */
async function pointHistory(docClient, user) {
  const list = stages.points().readsNew
    ? (await ledgerOf(docClient, user.userId)).filter((r) => !HIDDEN_TYPES.has(r.type)).map(toPointActivity)
    : [...(user.pointActivities || [])];
  return list.sort((a, b) => String(b.awardedAt).localeCompare(String(a.awardedAt)));
}

/** The member with both histories filled in, wherever they are stored. */
async function withHistory(docClient, user) {
  if (!stages.points().readsNew) return user;
  const rows = await ledgerOf(docClient, user.userId);
  const old = (user.activities || []).filter((a) => !a.ledgerKey);
  return {
    ...user,
    pointActivities: rows.filter((r) => !HIDDEN_TYPES.has(r.type)).map(toPointActivity).reverse(),
    // Rows copied from the old history keep their feed entry on the member.
    activities: [...old, ...rows.flatMap((r) => r.activities || [])]
      .sort((a, b) => String(a.timestamp || '').localeCompare(String(b.timestamp || ''))),
  };
}

module.exports = { pointsItems, changePoints, saveWithPoints, pointHistory, withHistory, ledgerOf, toPointActivity, baseOf, redeemableOf, HIDDEN_TYPES };
