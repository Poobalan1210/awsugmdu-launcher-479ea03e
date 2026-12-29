#!/usr/bin/env node
/**
 * Copies data from lists inside other items into its own tables, and checks the
 * copy. data-moves.tf has the order to do this in.
 *
 *   node scripts/data-moves.cjs backfill <move>           show what would be copied
 *   node scripts/data-moves.cjs backfill <move> --apply   copy it
 *   node scripts/data-moves.cjs check <move>              compare both; exits 1 on a difference
 *
 *   move: points | registrations | posts | profiles
 *   --prefix awsug, --region us-east-1   which tables (the defaults)
 *
 * Copying again is safe: what is already there is left as it is. Nothing is
 * removed from the old lists. Every write fails, and is retried from a fresh
 * read, if the member or event changed in the meantime.
 *
 * Copy posts only while posts_stage is "paused", or a message sent during the
 * copy may be missed.
 */
const path = require('path');
const shared = (name) => require(path.join(__dirname, '../lambda/shared', name));

const TABLES = {
  USERS_TABLE_NAME: 'users', POINTS_LEDGER_TABLE_NAME: 'points-ledger', REGISTRATIONS_TABLE_NAME: 'registrations',
  COMMUNITY_POSTS_TABLE_NAME: 'community-posts', SPRINT_SUBMISSIONS_TABLE_NAME: 'sprint-submissions',
  MEETUPS_TABLE_NAME: 'meetups', SPRINTS_TABLE_NAME: 'sprints', CERTIFICATION_GROUPS_TABLE_NAME: 'circles',
};
const START = Date.parse('2020-01-01T00:00:00.000Z');
const people = (list) => [...new Set((list || []).filter((u) => typeof u === 'string' && u))];
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

function moves(docClient, { apply = false } = {}) {
  const { GetCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
  const { scanAll, queryAll, transact, cancelCodes, mapLimit } = shared('db');
  const { baseOf, redeemableOf, ledgerOf, HIDDEN_TYPES } = shared('points');
  const { eventKey, rowsOf, KINDS } = shared('registrations');
  const { indexFields } = shared('people');
  const { lockId, isLock } = shared('submissions');
  const env = process.env;

  const read = async (TableName, Key) => (await docClient.send(new GetCommand({ TableName, Key, ConsistentRead: true }))).Item || null;
  /** Read, work out the writes, and write them; again if something changed. */
  async function settle(plan) {
    for (let attempt = 1; ; attempt += 1) {
      const items = await plan();
      if (items.length === 0 || !apply) return items.length;
      try { await transact(docClient, items); return items.length; } catch (error) {
        const changed = cancelCodes(error)?.includes('ConditionalCheckFailed') || error.name === 'ConditionalCheckFailedException';
        if (!changed || attempt >= 10) throw error;
      }
    }
  }
  /** A condition that an attribute is still what we read. */
  const unchanged = (TableName, Key, item, attributes) => ({ ConditionCheck: {
    TableName, Key,
    ConditionExpression: attributes.map((a, i) => (item[a] === undefined ? `attribute_not_exists(#a${i})` : `#a${i} = :a${i}`)).join(' AND '),
    ExpressionAttributeNames: Object.fromEntries(attributes.map((a, i) => [`#a${i}`, a])),
    ...(attributes.some((a) => item[a] !== undefined)
      ? { ExpressionAttributeValues: Object.fromEntries(attributes.map((a, i) => [`:a${i}`, item[a]]).filter(([, v]) => v !== undefined)) } : {}),
  } });
  const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

  // ── Points ──────────────────────────────────────────────────────
  /** Ledger rows for the history kept on the profile from before the ledger. */
  function oldRows(user) {
    const used = new Set();
    return (user.pointActivities || []).map((pa, i) => ({ pa, i })).filter(({ pa }) => pa && !pa.ledgerKey).map(({ pa, i }) => {
      let entryKey = `old#${pa.id || i}`;
      if (used.has(entryKey)) entryKey = `${entryKey}#${i}`;
      used.add(entryKey);
      const points = Number(pa.points) || 0;
      const { awardedAt, date, userId, ...rest } = pa;
      return { ...rest, id: pa.id || `pa-old-${i}`, userId: user.userId, entryKey, points, spendable: points, type: pa.type || 'other', reason: pa.reason || '',
        createdAt: awardedAt || date || user.joinedDate || new Date(START).toISOString(), feed: 'all' };
    });
  }
  const total = (rows, field) => rows.reduce((sum, r) => sum + (Number(r[field]) || 0), 0);

  async function backfillPoints() {
    const report = { members: 0, historyRows: 0, openingRows: 0 };
    const ids = (await scanAll(docClient, { TableName: env.USERS_TABLE_NAME, ProjectionExpression: 'userId' })).map((u) => u.userId);
    await mapLimit(ids, 5, async (userId) => {
      const user = await read(env.USERS_TABLE_NAME, { userId });
      if (!user) return;
      report.members += 1;
      const have = new Set((await ledgerOf(docClient, userId)).map((r) => r.entryKey));
      const missing = oldRows(user).filter((r) => !have.has(r.entryKey));
      report.historyRows += missing.length;
      for (const part of chunks(missing, 50)) {
        await settle(async () => {
          const now = new Set((await ledgerOf(docClient, userId)).map((r) => r.entryKey));
          return part.filter((r) => !now.has(r.entryKey)).map((Item) => ({ Put: { TableName: env.POINTS_LEDGER_TABLE_NAME, Item, ConditionExpression: 'attribute_not_exists(entryKey)' } }));
        });
      }
      // Where the history does not add up to the balance, the balance is right:
      // an opening row makes up the difference.
      const openingRows = await settle(async () => {
        const fresh = await read(env.USERS_TABLE_NAME, { userId });
        if (!fresh) return [];
        const rows = await ledgerOf(docClient, userId);
        const known = new Set(rows.map((r) => r.entryKey));
        const all = [...rows.filter((r) => r.entryKey !== 'opening'), ...(apply ? [] : oldRows(fresh).filter((r) => !known.has(r.entryKey)))];
        const points = baseOf(fresh) - total(all, 'points');
        const spendable = redeemableOf(fresh) - total(all, 'spendable');
        const old = rows.find((r) => r.entryKey === 'opening');
        if ((old?.points || 0) === points && (old?.spendable || 0) === spendable) return [];
        return [
          { Put: { TableName: env.POINTS_LEDGER_TABLE_NAME, Item: {
            userId, entryKey: 'opening', id: `opening-${userId}`, type: 'opening', points, spendable, feed: 'all',
            reason: 'Balance carried over', awardedBy: 'system', createdAt: fresh.joinedDate || new Date(START).toISOString(),
          } } },
          unchanged(env.USERS_TABLE_NAME, { userId }, fresh, ['points', 'redeemablePoints']),
        ];
      }) > 0 ? 1 : 0;
      report.openingRows += openingRows;
    });
    return report;
  }

  async function checkPoints() {
    const problems = [];
    const users = await scanAll(docClient, { TableName: env.USERS_TABLE_NAME, ConsistentRead: true });
    const byUser = new Map(users.map((u) => [u.userId, []]));
    for (const row of await scanAll(docClient, { TableName: env.POINTS_LEDGER_TABLE_NAME, ConsistentRead: true })) {
      if (byUser.has(row.userId)) byUser.get(row.userId).push(row);
      else problems.push(`${row.userId}: has ledger rows but no profile`);
    }
    for (const u of users) {
      const rows = byUser.get(u.userId);
      const sums = [total(rows, 'points'), total(rows, 'spendable')];
      if (sums[0] !== baseOf(u) || sums[1] !== redeemableOf(u)) problems.push(`${u.userId}: balance ${baseOf(u)}/${redeemableOf(u)}, ledger ${sums.join('/')}`);
      const shown = rows.filter((r) => !HIDDEN_TYPES.has(r.type)).length;
      if (env.POINTS_STAGE !== 'new' && shown < (u.pointActivities || []).length) problems.push(`${u.userId}: ${(u.pointActivities || []).length} history entries, ${shown} ledger rows`);
    }
    return { checked: users.length, problems: [...new Set(problems)] };
  }

  // ── Registrations ───────────────────────────────────────────────
  const eventsIn = async () => {
    const [meetups, sprints, circles] = await Promise.all(['meetup', 'sprint', 'circle'].map((k) => scanAll(docClient, { TableName: KINDS[k].table(), ConsistentRead: true })));
    return [
      ...meetups.map((m) => ({ kind: 'meetup', id: m.id })),
      ...sprints.flatMap((s) => [{ kind: 'sprint', id: s.id }, ...(s.sessions || []).filter((x) => x?.id).map((x) => ({ kind: 'sprint-session', id: s.id, sessionId: x.id }))]),
      ...circles.map((c) => ({ kind: 'circle', id: c.id })),
    ];
  };
  async function eventState({ kind, id, sessionId }) {
    const def = KINDS[kind];
    const parent = await read(def.table(), { id });
    const at = sessionId ? (parent?.sessions || []).findIndex((s) => s.id === sessionId) : -1;
    const holder = sessionId ? parent?.sessions?.[at] : parent;
    if (!holder) return null;
    const attended = people(def.attended && holder[def.attended]);
    // Someone marked as attending without being registered was there all the same.
    const wanted = people([...(holder[def.list] || []), ...attended]);
    const rows = await rowsOf(docClient, eventKey(kind, id, sessionId));
    return { def, parent, holder, at, attended, wanted, rows };
  }

  async function backfillRegistrations() {
    const report = { events: 0, rows: 0, countsCorrected: 0 };
    await mapLimit(await eventsIn(), 5, async (event) => {
      const { kind, id, sessionId } = event;
      report.events += 1;
      const TableName = KINDS[kind].table();
      for (;;) {
        const written = await settle(async () => {
          const state = await eventState(event);
          if (!state) return [];
          const { def, parent, holder, attended, wanted, rows } = state;
          const have = new Map(rows.map((r) => [r.userId, r]));
          const base = Date.parse(holder.createdAt || parent.createdAt) || START;
          const attendedAt = holder.endedAt || holder.date || parent.date || new Date(base).toISOString();
          const todo = wanted.filter((u) => !have.has(u) || (attended.includes(u) && !have.get(u).attendedAt)).slice(0, 50);
          if (todo.length === 0) return [];
          return [
            unchanged(TableName, { id }, parent, sessionId ? ['sessions'] : [def.list, ...(def.attended ? [def.attended] : [])]),
            ...todo.map((userId) => (have.has(userId)
              ? { Update: { TableName: env.REGISTRATIONS_TABLE_NAME, Key: { eventKey: eventKey(kind, id, sessionId), userId }, UpdateExpression: 'SET attendedAt = :a', ConditionExpression: 'attribute_exists(userId)', ExpressionAttributeValues: { ':a': attendedAt } } }
              : { Put: {
                TableName: env.REGISTRATIONS_TABLE_NAME, ConditionExpression: 'attribute_not_exists(userId)',
                // A millisecond apart, so the old order is kept.
                Item: { eventKey: eventKey(kind, id, sessionId), userId, source: 'copied', registeredAt: new Date(base + wanted.indexOf(userId)).toISOString(), ...(attended.includes(userId) ? { attendedAt } : {}) },
              } })),
          ];
        });
        report.rows += Math.max(0, written - 1);
        if (written === 0 || !apply) break;
      }
      // The count limits sign-ups once the list is no longer kept.
      const countsCorrected = await settle(async () => {
        const state = await eventState(event);
        if (!state) return [];
        const { def, parent, holder, at, wanted } = state;
        if (holder[def.count] === wanted.length || (holder[def.count] === undefined && wanted.length === 0)) return [];
        const p = sessionId ? `#ss[${at}].` : '';
        const was = holder[def.list];
        return [{ Update: {
          TableName, Key: { id: parent.id }, UpdateExpression: `SET ${p}#n = :n`,
          ConditionExpression: [was === undefined ? `attribute_not_exists(${p}#l)` : `${p}#l = :l`, sessionId ? `${p}#id = :sid` : 'attribute_exists(#id)'].join(' AND '),
          ExpressionAttributeNames: { '#n': def.count, '#l': def.list, '#id': 'id', ...(sessionId ? { '#ss': 'sessions' } : {}) },
          ExpressionAttributeValues: { ':n': wanted.length, ...(was === undefined ? {} : { ':l': was }), ...(sessionId ? { ':sid': sessionId } : {}) },
        } }];
      });
      report.countsCorrected += countsCorrected;
    });
    return report;
  }

  async function checkRegistrations() {
    const problems = [];
    const events = await eventsIn();
    const keys = new Set(events.map((e) => eventKey(e.kind, e.id, e.sessionId)));
    await mapLimit(events, 10, async (event) => {
      const state = await eventState(event);
      if (!state) return;
      const key = eventKey(event.kind, event.id, event.sessionId);
      const inTable = state.rows.map((r) => r.userId);
      if (!sameSet(state.wanted, inTable)) {
        problems.push(`${key}: ${state.wanted.filter((u) => !inTable.includes(u)).length} missing from the table, ${inTable.filter((u) => !state.wanted.includes(u)).length} only in the table`);
      }
      if (state.def.attended && !sameSet(state.attended, state.rows.filter((r) => r.attendedAt).map((r) => r.userId))) problems.push(`${key}: attendance differs`);
      if ((state.holder[state.def.count] || 0) !== inTable.length) problems.push(`${key}: count is ${state.holder[state.def.count]}, table has ${inTable.length}`);
    });
    for (const row of await scanAll(docClient, { TableName: env.REGISTRATIONS_TABLE_NAME })) if (!keys.has(row.eventKey)) problems.push(`${row.eventKey}: has rows but no longer exists`);
    return { checked: events.length, problems: [...new Set(problems)] };
  }

  // ── Messages, forum posts and sprint submissions ────────────────
  const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
  const likes = (p) => (p.likedBy?.length ? { likedBy: new Set(p.likedBy) } : {});
  function postRows(threadKey, list) {
    return (list || []).filter((m) => m?.id).flatMap((message) => {
      const { replies, likedBy, ...row } = message;
      return [
        clean({ ...row, ...likes(message), threadKey, postKey: message.id, ...(message.isPinned ? { pinnedIn: threadKey } : {}) }),
        ...(replies || []).filter((r) => r?.id).map((reply) => { const { likedBy: _, ...r } = reply; return clean({ ...r, ...likes(reply), threadKey, postKey: `${message.id}#${reply.id}` }); }),
      ];
    });
  }
  function submissionRows(sprint) {
    const rows = (sprint.submissions || []).filter(Boolean).map((s, i) => clean({ ...s, id: s.id || `sub-old-${i}`, sprintId: sprint.id, status: s.status || 'pending' }));
    const waiting = new Map(rows.filter((r) => r.status === 'pending' && r.userId).map((r) => [r.userId, r.id]));
    return [...rows, ...[...waiting].map(([userId, submissionId]) => ({ sprintId: sprint.id, id: lockId(userId), submissionId }))];
  }
  async function postSources() {
    const [circles, sprints] = await Promise.all([scanAll(docClient, { TableName: env.CERTIFICATION_GROUPS_TABLE_NAME, ConsistentRead: true }), scanAll(docClient, { TableName: env.SPRINTS_TABLE_NAME, ConsistentRead: true })]);
    const posts = (table, item, kind, list, count) => ({
      name: `${kind}#${item.id}`, table, item, list, count: { field: count, value: (item[list] || []).filter((m) => m?.id).length },
      to: env.COMMUNITY_POSTS_TABLE_NAME, key: ['threadKey', 'postKey'], rows: postRows(`${kind}#${item.id}`, item[list]),
    });
    return [
      ...circles.map((c) => posts(env.CERTIFICATION_GROUPS_TABLE_NAME, c, 'circle', 'messages', 'messageCount')),
      ...sprints.map((s) => posts(env.SPRINTS_TABLE_NAME, s, 'sprint', 'forumPosts', 'forumPostCount')),
      ...sprints.map((s) => ({
        name: `submissions of ${s.id}`, table: env.SPRINTS_TABLE_NAME, item: s, list: 'submissions', count: { field: 'submissionCount', value: (s.submissions || []).filter(Boolean).length },
        to: env.SPRINT_SUBMISSIONS_TABLE_NAME, key: ['sprintId', 'id'], rows: submissionRows(s),
      })),
    ];
  }
  const rowsIn = (source) => queryAll(docClient, {
    TableName: source.to, ConsistentRead: true, KeyConditionExpression: '#h = :h', ExpressionAttributeNames: { '#h': source.key[0] },
    ExpressionAttributeValues: { ':h': source.to === env.COMMUNITY_POSTS_TABLE_NAME ? source.name : source.item.id },
  });
  const text = (row) => JSON.stringify(Object.keys(row).sort().map((k) => [k, row[k] instanceof Set ? [...row[k]].sort() : row[k]]));

  async function backfillPosts() {
    const report = { rows: 0, countsCorrected: 0 };
    await mapLimit(await postSources(), 5, async (source) => {
      const range = source.key[1];
      const have = new Map((await rowsIn(source)).map((r) => [r[range], r]));
      const todo = source.rows.filter((r) => !have.has(r[range]) || text(have.get(r[range])) !== text(r));
      report.rows += todo.length;
      for (const part of chunks(todo, 50)) await settle(async () => part.map((Item) => ({ Put: { TableName: source.to, Item } })));
      // Copied earlier, but gone from the list since.
      const wanted = new Set(source.rows.map((r) => r[range]));
      const gone = [...have.keys()].filter((k) => !wanted.has(k));
      for (const part of chunks(gone, 50)) await settle(async () => part.map((k) => ({ Delete: { TableName: source.to, Key: { [source.key[0]]: have.get(k)[source.key[0]], [range]: k } } })));
      if ((source.item[source.count.field] || 0) !== source.count.value) {
        report.countsCorrected += 1;
        if (apply) {
          await docClient.send(new UpdateCommand({
            TableName: source.table, Key: { id: source.item.id }, UpdateExpression: 'SET #n = :n', ConditionExpression: 'attribute_exists(id)',
            ExpressionAttributeNames: { '#n': source.count.field }, ExpressionAttributeValues: { ':n': source.count.value },
          }));
        }
      }
    });
    return report;
  }

  async function checkPosts() {
    const problems = [];
    const sources = await postSources();
    await mapLimit(sources, 10, async (source) => {
      const range = source.key[1];
      const have = new Map((await rowsIn(source)).map((r) => [r[range], r]));
      const differ = source.rows.filter((r) => !have.has(r[range]) || text(have.get(r[range])) !== text(r)).length;
      if (differ > 0 || have.size !== source.rows.length) problems.push(`${source.name}: ${source.rows.length} expected, ${have.size} in the table, ${differ} missing or different`);
      if ((source.item[source.count.field] || 0) !== source.count.value) problems.push(`${source.name}: count is ${source.item[source.count.field] || 0}, should be ${source.count.value}`);
      const skipped = (source.item[source.list] || []).filter((m) => !m?.id && source.list !== 'submissions').length;
      if (skipped > 0) problems.push(`${source.name}: ${skipped} posts have no id and were not copied`);
      // Pages are read in id order, so an id must start with when it was sent.
      const odd = source.list === 'submissions' ? 0 : source.rows.filter((r) => !/^(msg|post)-\d{13}-/.test(r.postKey)).length;
      if (odd > 0) problems.push(`${source.name}: ${odd} posts have ids without a time, and would be out of order`);
    });
    return { checked: sources.length, problems };
  }

  // ── Leaderboard and profile links ───────────────────────────────
  const wrongFields = (user) => Object.entries(indexFields(user)).filter(([k, v]) => user[k] !== v);
  async function backfillProfiles() {
    const report = { members: 0, changed: 0 };
    await mapLimit(await scanAll(docClient, { TableName: env.USERS_TABLE_NAME }), 5, async ({ userId }) => {
      report.members += 1;
      const changed = (await settle(async () => {
        const user = await read(env.USERS_TABLE_NAME, { userId });
        const wrong = user ? wrongFields(user) : [];
        if (user && typeof user.points !== 'number') wrong.push(['points', baseOf(user)]);
        if (wrong.length === 0) return [];
        const sets = wrong.filter(([, v]) => v !== undefined); const removes = wrong.filter(([, v]) => v === undefined);
        const names = Object.fromEntries(wrong.map(([k]) => [`#${k}`, k]));
        const same = ['name', 'hideFromLeaderboard', 'points'];
        const check = unchanged(env.USERS_TABLE_NAME, { userId }, user, same).ConditionCheck;
        return [{ Update: {
          TableName: env.USERS_TABLE_NAME, Key: { userId },
          UpdateExpression: [sets.length ? `SET ${sets.map(([k]) => `#${k} = :${k}`).join(', ')}` : '', removes.length ? `REMOVE ${removes.map(([k]) => `#${k}`).join(', ')}` : ''].filter(Boolean).join(' '),
          ConditionExpression: check.ConditionExpression,
          ExpressionAttributeNames: { ...names, ...check.ExpressionAttributeNames },
          ExpressionAttributeValues: { ...Object.fromEntries(sets.map(([k, v]) => [`:${k}`, v])), ...check.ExpressionAttributeValues },
        } }];
      })) > 0 ? 1 : 0;
      report.changed += changed;
    });
    return report;
  }
  async function checkProfiles() {
    const users = await scanAll(docClient, { TableName: env.USERS_TABLE_NAME, ConsistentRead: true });
    return { checked: users.length, problems: users.filter((u) => wrongFields(u).length > 0 || typeof u.points !== 'number').map((u) => `${u.userId}: leaderboard, link or points field needs filling in`) };
  }

  return {
    backfill: { points: backfillPoints, registrations: backfillRegistrations, posts: backfillPosts, profiles: backfillProfiles },
    check: { points: checkPoints, registrations: checkRegistrations, posts: checkPosts, profiles: checkProfiles },
  };
}

async function main() {
  const args = process.argv.slice(2);
  const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
  const [action, move] = args;
  const known = ['points', 'registrations', 'posts', 'profiles'];
  if (!['backfill', 'check'].includes(action) || !known.includes(move)) {
    console.error(`Usage: node scripts/data-moves.cjs <backfill|check> <${known.join('|')}> [--apply] [--prefix awsug] [--region us-east-1]`);
    process.exit(2);
  }
  const prefix = option('--prefix', 'awsug');
  for (const [name, table] of Object.entries(TABLES)) process.env[name] = `${prefix}-${table}`;
  const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');
  const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({ region: option('--region', 'us-east-1') }), { marshallOptions: { removeUndefinedValues: true } });
  const apply = args.includes('--apply');
  const result = await moves(docClient, { apply })[action][move]();
  if (action === 'backfill') {
    console.log(apply ? 'Copied:' : 'Would copy (nothing written; add --apply to do it):', result);
    return;
  }
  console.log(`Checked ${result.checked}. ${result.problems.length === 0 ? 'No differences.' : `${result.problems.length} differences:`}`);
  result.problems.slice(0, 50).forEach((p) => console.log(`  ${p}`));
  if (result.problems.length > 50) console.log(`  … and ${result.problems.length - 50} more`);
  if (result.problems.length > 0) process.exitCode = 1;
}

module.exports = { moves, TABLES };
if (require.main === module) main().catch((error) => { console.error(error); process.exit(1); });
