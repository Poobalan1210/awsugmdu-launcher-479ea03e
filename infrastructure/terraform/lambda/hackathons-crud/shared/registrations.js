// Who is registered for what: one row per event and member.
//
//   eventKey  meetup#<id>, sprint#<id>, sprint-session#<sprintId>#<sessionId>, circle#<id>
//   userId    the member
//
// The row, the event's count and (until the move is finished) the event's old
// embedded list are written in one transaction, so simultaneous sign-ups are
// all kept and an event cannot overfill.
//
// Master copy: lambda/shared/. Run `npm run sync` in lambda/ after editing.
const { GetCommand } = require('@aws-sdk/lib-dynamodb');
const { transact, cancelCodes, queryAll, mapLimit } = require('./db');
const stages = require('./stages');

const TABLE = () => process.env.REGISTRATIONS_TABLE_NAME || 'awsug-registrations';

/**
 * Where an event keeps its people. `at` is a path inside the event's item, for
 * sprint sessions, which are entries of the sprint's `sessions` list.
 */
const KINDS = {
  meetup: { table: () => process.env.MEETUPS_TABLE_NAME || 'awsug-meetups', list: 'registeredUsers', count: 'attendees', attended: 'attendedUsers' },
  sprint: { table: () => process.env.SPRINTS_TABLE_NAME || 'awsug-sprints', list: 'registeredUsers', count: 'participants' },
  'sprint-session': { table: () => process.env.SPRINTS_TABLE_NAME || 'awsug-sprints', list: 'registeredUsers', count: 'registeredCount' },
  circle: { table: () => process.env.CERTIFICATION_GROUPS_TABLE_NAME || process.env.CIRCLES_TABLE_NAME || 'awsug-circles', list: 'members', count: 'memberCount' },
};
const eventKey = (kind, id, sessionId) => [kind, id, sessionId].filter(Boolean).join('#');

const readParent = async (docClient, kind, id) =>
  (await docClient.send(new GetCommand({ TableName: KINDS[kind].table(), Key: { id }, ConsistentRead: true }))).Item || null;

const rowsOf = (docClient, key) => queryAll(docClient, {
  TableName: TABLE(), KeyConditionExpression: '#e = :e', ConsistentRead: true,
  ExpressionAttributeNames: { '#e': 'eventKey' }, ExpressionAttributeValues: { ':e': key },
});

/**
 * Add members to an event, and mark them attended when `attended` is set.
 *
 * Returns { status, added, parent }: status is 'ok', 'not_found', or 'full'
 * (only when `capacity` is given; organisers adding people pass none). Members
 * already there are left alone, and `added` lists only the new ones.
 */
async function register(docClient, { kind, id, sessionId, userIds, capacity, attended = false, source = 'member', now = new Date().toISOString() }) {
  const def = KINDS[kind];
  const people = [...new Set(userIds)].filter(Boolean);
  const added = [];
  for (let i = 0; i < people.length; i += 40) {
    const chunk = people.slice(i, i + 40);
    for (let attempt = 1; ; attempt += 1) {
      const parent = await readParent(docClient, kind, id);
      if (!parent) return { status: 'not_found', added };
      const at = sessionId ? (parent.sessions || []).findIndex((s) => s.id === sessionId) : -1;
      if (sessionId && at === -1) return { status: 'not_found', added };
      const holder = sessionId ? parent.sessions[at] : parent;
      const writesOld = stages.registrations().writesOld;
      const inOld = new Set(holder[def.list] || []);
      const attendedOld = new Set((def.attended && holder[def.attended]) || []);

      const key = eventKey(kind, id, sessionId);
      const rows = new Map((await readRows(docClient, key, chunk)).map((r) => [r.userId, r]));
      // Before the copy has run, someone can be on the old list with no row.
      const isIn = (u) => rows.has(u) || (writesOld && inOld.has(u));
      const joining = chunk.filter((u) => !isIn(u));
      const newRows = chunk.filter((u) => !rows.has(u));
      const nowAttending = attended ? chunk.filter((u) => !rows.get(u)?.attendedAt && !(writesOld && attendedOld.has(u))) : [];
      if (joining.length === 0 && nowAttending.length === 0) break;

      const names = { '#id': 'id', '#ua': 'updatedAt' };
      const values = { ':now': now };
      const sets = ['#ua = :now'];
      const conditions = ['attribute_exists(#id)'];
      let prefix = '';
      if (sessionId) {
        names['#ss'] = 'sessions'; values[':sid'] = sessionId;
        prefix = `#ss[${at}].`;
        conditions.push(`${prefix}#id = :sid`);
      }
      if (joining.length > 0) {
        names['#n'] = def.count;
        const current = typeof holder[def.count] === 'number' && !(writesOld && holder[def.list])
          ? holder[def.count] : inOld.size;
        values[':start'] = current; values[':add'] = joining.length;
        sets.push(`${prefix}#n = if_not_exists(${prefix}#n, :start) + :add`);
        if (writesOld) {
          names['#l'] = def.list; values[':people'] = joining; values[':empty'] = [];
          sets.push(`${prefix}#l = list_append(if_not_exists(${prefix}#l, :empty), :people)`);
          // Someone else added one of these since: read again.
          joining.forEach((u, n) => { values[`:u${n}`] = u; conditions.push(`NOT contains(${prefix}#l, :u${n})`); });
        }
        if (capacity > 0) {
          if (current + joining.length > capacity) return { status: 'full', added, parent };
          values[':room'] = capacity - joining.length;
          conditions.push(writesOld
            ? `(attribute_not_exists(${prefix}#l) OR size(${prefix}#l) <= :room)`
            : `(attribute_not_exists(${prefix}#n) OR ${prefix}#n <= :room)`);
        }
      }
      if (nowAttending.length > 0 && writesOld && def.attended) {
        names['#at'] = def.attended; values[':attending'] = nowAttending; values[':empty'] = [];
        sets.push('#at = list_append(if_not_exists(#at, :empty), :attending)');
        nowAttending.forEach((u, n) => { values[`:a${n}`] = u; conditions.push(`NOT contains(#at, :a${n})`); });
      }

      const items = [{ Update: {
        TableName: def.table(), Key: { id }, UpdateExpression: `SET ${sets.join(', ')}`,
        ConditionExpression: conditions.join(' AND '), ExpressionAttributeNames: names, ExpressionAttributeValues: values,
      } }];
      for (const userId of newRows) {
        items.push({ Put: {
          TableName: TABLE(),
          Item: { eventKey: key, userId, registeredAt: now, source, ...(attended ? { attendedAt: now } : {}) },
          ConditionExpression: 'attribute_not_exists(userId)',
        } });
      }
      for (const userId of nowAttending.filter((u) => rows.has(u))) {
        items.push({ Update: {
          TableName: TABLE(), Key: { eventKey: key, userId }, UpdateExpression: 'SET attendedAt = :now',
          ConditionExpression: 'attribute_exists(userId)', ExpressionAttributeValues: { ':now': now },
        } });
      }
      try {
        await transact(docClient, items);
        added.push(...joining);
        break;
      } catch (error) {
        if (!cancelCodes(error)?.includes('ConditionalCheckFailed') || attempt >= 25) throw error;
      }
    }
  }
  return { status: 'ok', added, parent: await readParent(docClient, kind, id) };
}

async function readRows(docClient, key, userIds) {
  if (userIds.length > 10) {
    const wanted = new Set(userIds);
    return (await rowsOf(docClient, key)).filter((r) => wanted.has(r.userId));
  }
  const rows = await Promise.all(userIds.map((userId) =>
    docClient.send(new GetCommand({ TableName: TABLE(), Key: { eventKey: key, userId }, ConsistentRead: true }))));
  return rows.map((r) => r.Item).filter(Boolean);
}

/** Take a member off an event. Returns whether they were on it. */
async function unregister(docClient, { kind, id, sessionId, userId, now = new Date().toISOString() }) {
  const def = KINDS[kind];
  const key = eventKey(kind, id, sessionId);
  for (let attempt = 1; ; attempt += 1) {
    const parent = await readParent(docClient, kind, id);
    const at = sessionId ? (parent?.sessions || []).findIndex((s) => s.id === sessionId) : -1;
    const holder = sessionId ? parent?.sessions?.[at] : parent;
    const [row] = await readRows(docClient, key, [userId]);
    const items = [];
    if (row) items.push({ Delete: { TableName: TABLE(), Key: { eventKey: key, userId } } });
    const index = (holder?.[def.list] || []).indexOf(userId);
    const attendedIndex = ((def.attended && holder?.[def.attended]) || []).indexOf(userId);
    // The old lists are cleared even after the move, so none keep the member.
    if (holder && (row || index !== -1 || attendedIndex !== -1)) {
      const p = sessionId ? `#ss[${at}].` : '';
      const names = { '#ua': 'updatedAt' };
      const values = { ':now': now };
      const sets = ['#ua = :now']; const removes = []; const conditions = [];
      if (sessionId) { names['#ss'] = 'sessions'; names['#id'] = 'id'; values[':sid'] = sessionId; conditions.push(`${p}#id = :sid`); }
      if (index !== -1 || attendedIndex !== -1) values[':u'] = userId;
      if (index !== -1) { names['#l'] = def.list; removes.push(`${p}#l[${index}]`); conditions.push(`${p}#l[${index}] = :u`); }
      if (attendedIndex !== -1) { names['#at'] = def.attended; removes.push(`#at[${attendedIndex}]`); conditions.push(`#at[${attendedIndex}] = :u`); }
      const count = holder[def.count];
      if (typeof count === 'number' && count > 0 && (row || index !== -1)) {
        names['#n'] = def.count; values[':one'] = 1;
        sets.push(`${p}#n = ${p}#n - :one`);
      }
      items.push({ Update: {
        TableName: def.table(), Key: { id },
        UpdateExpression: `SET ${sets.join(', ')}${removes.length ? ` REMOVE ${removes.join(', ')}` : ''}`,
        ...(conditions.length ? { ConditionExpression: conditions.join(' AND ') } : {}),
        ExpressionAttributeNames: names, ExpressionAttributeValues: values,
      } });
    }
    if (items.length === 0) return false;
    // A row added since (by the copy into this table) would put them back.
    if (!row) items.push({ ConditionCheck: { TableName: TABLE(), Key: { eventKey: key, userId }, ConditionExpression: 'attribute_not_exists(userId)' } });
    try {
      await transact(docClient, items);
      return true;
    } catch (error) {
      if (!cancelCodes(error)?.includes('ConditionalCheckFailed') || attempt >= 10) throw error;
    }
  }
}

/** Fill in an event's people from the table, once reads have moved there. */
async function withPeople(docClient, kind, parent) {
  if (!parent || !stages.registrations().readsNew) return parent;
  const def = KINDS[kind];
  const fill = async (holder, key, names) => {
    const rows = (await rowsOf(docClient, key)).sort((a, b) => String(a.registeredAt).localeCompare(String(b.registeredAt)));
    return {
      ...holder,
      [names.list]: rows.map((r) => r.userId),
      [names.count]: rows.length,
      ...(names.attended ? { [names.attended]: rows.filter((r) => r.attendedAt).map((r) => r.userId) } : {}),
    };
  };
  const out = await fill(parent, eventKey(kind, parent.id), def);
  if (kind === 'sprint' && Array.isArray(parent.sessions)) {
    out.sessions = await mapLimit(parent.sessions, 10, (s) => fill(s, eventKey('sprint-session', parent.id, s.id), KINDS['sprint-session']));
  }
  return out;
}
const withPeopleAll = (docClient, kind, parents) =>
  (stages.registrations().readsNew ? mapLimit(parents, 20, (p) => withPeople(docClient, kind, p)) : parents);

/** Remove an event's rows after the event itself is deleted. */
async function removeEvent(docClient, kind, id, sessionId) {
  const { DeleteCommand } = require('@aws-sdk/lib-dynamodb');
  const rows = await rowsOf(docClient, eventKey(kind, id, sessionId));
  await mapLimit(rows, 10, (r) => docClient.send(new DeleteCommand({ TableName: TABLE(), Key: { eventKey: r.eventKey, userId: r.userId } })));
}

/** Everything a member is registered for. */
const eventsOf = (docClient, userId) => queryAll(docClient, {
  TableName: TABLE(), IndexName: 'user-index', KeyConditionExpression: '#u = :u',
  ExpressionAttributeNames: { '#u': 'userId' }, ExpressionAttributeValues: { ':u': userId },
});

module.exports = { register, unregister, withPeople, withPeopleAll, removeEvent, eventsOf, eventKey, rowsOf, KINDS };
