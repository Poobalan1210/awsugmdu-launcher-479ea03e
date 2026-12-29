const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { world, T, organiser, member } = require('./harness');

/** The script, using the same in-memory tables as the Lambdas. */
function script(w) {
  w.load('sprints-crud'); // replaces the AWS SDK and sets the table names
  const file = path.join(__dirname, '../../scripts/data-moves.cjs');
  delete require.cache[require.resolve(file)];
  const { moves } = require(file);
  return { dry: moves(w.db), real: moves(w.db, { apply: true }) };
}
const copy = (w) => JSON.stringify([...Object.values(T)].map((t) => w.db.all(t)), (k, v) => (v instanceof Set ? [...v] : v));

/** Dry run writes nothing, applying fixes every difference, and a second run has nothing to do. */
async function backfillAndCheck(w, move, nothingToDo) {
  const { dry, real } = script(w);
  assert.ok((await dry.check[move]()).problems.length > 0, 'the check finds what is missing');
  const before = copy(w);
  await dry.backfill[move]();
  assert.equal(copy(w), before, 'a dry run changes nothing');
  await real.backfill[move]();
  assert.deepEqual((await dry.check[move]()).problems, []);
  const after = copy(w);
  const again = await real.backfill[move]();
  for (const field of nothingToDo) assert.equal(again[field], 0, `${field} on the second run`);
  assert.equal(copy(w), after);
}

test('points: the report counts every member, and balances come from fresh reads', async () => {
  const w = world();
  w.db.seed(T.users, ...Array.from({ length: 12 }, (_, i) => member(`u${i}`, { points: 70, redeemablePoints: 70 })));
  const send = w.db.send.bind(w.db);
  w.db.send = async (command) => {
    if (command.constructor.name === 'QueryCommand' && command.input.TableName === T.ledger) assert.equal(command.input.ConsistentRead, true);
    await new Promise((resolve) => setTimeout(resolve, 1));
    return send(command);
  };
  const report = await script(w).real.backfill.points();
  assert.deepEqual(report, { members: 12, historyRows: 0, openingRows: 12 });
});

test('points: history copied, balances kept, and the site shows the same totals', async () => {
  const w = world();
  const pa = (id, points, extra = {}) => ({ id, points, reason: `for ${id}`, type: 'meetup', awardedAt: `2025-01-0${id}T00:00:00Z`, ...extra });
  w.db.seed(T.users, organiser(), member('ann', { points: 100, redeemablePoints: 40, pointActivities: [pa('1', 60), pa('2', 40)] }),
    member('bob', { points: 500, redeemablePoints: undefined, pointActivities: [pa('1', 50), pa('1', 50), pa(undefined, 10)] }),
    member('cat', { points: undefined, redeemablePoints: undefined }));
  await w.load('points-crud')('POST', '/users/points/award', { as: 'org', body: { userId: 'ann', points: 5, reason: 'After the deploy', type: 'adhoc' } });
  await backfillAndCheck(w, 'points', ['historyRows', 'openingRows']);
  const rows = (id) => w.db.all(T.ledger).filter((r) => r.userId === id);
  assert.equal(rows('bob').length, 4);
  assert.equal(rows('bob').find((r) => r.type === 'opening').points, 390);
  assert.deepEqual([w.db.item(T.users, 'ann').points, w.db.item(T.users, 'ann').redeemablePoints], [105, 45]);
  const read = world({ POINTS_STAGE: 'new' });
  for (const t of [T.users, T.ledger]) read.db.seed(t, ...w.db.all(t));
  const me = await read.load('users-crud')('GET', '/users/bob', { as: 'bob', params: { userId: 'bob' } });
  assert.equal(me.status, 200);
  const bob = me.json.user || me.json;
  assert.deepEqual([bob.points, bob.pointActivities?.length], [500, 3], me.res.body);
});

test('registrations: every list copied in order, with attendance and counts', async () => {
  const w = world();
  w.db.seed(T.meetups, { id: 'm', createdAt: '2025-01-01T00:00:00.000Z', registeredUsers: Array.from({ length: 120 }, (_, i) => `u${i}`), attendees: 3, attendedUsers: ['u5', 'walkin'] }, { id: 'empty' })
    .seed(T.sprints, { id: 's', registeredUsers: ['ann', 'ann', 'bob'], participants: 3, sessions: [{ id: 'x', registeredUsers: ['bob'] }, { id: 'y' }] })
    .seed(T.circles, { id: 'c', members: ['ann'], memberCount: 1 });
  await backfillAndCheck(w, 'registrations', ['rows', 'countsCorrected']);
  assert.equal(w.db.item(T.meetups, 'm').attendees, 121);
  const read = world({ REGISTRATIONS_STAGE: 'new' });
  for (const t of [T.meetups, T.registrations]) read.db.seed(t, ...w.db.all(t));
  const m = (await read.load('meetups-crud')('GET', '/meetups/m', { params: { id: 'm' } })).json;
  assert.deepEqual([(m.meetup || m).registeredUsers.slice(0, 3), (m.meetup || m).attendedUsers.sort()], [['u0', 'u1', 'u2'], ['u5', 'walkin']]);
});

test('registrations: someone leaving during the copy is not put back', async () => {
  const w = world();
  w.db.seed(T.users, member('ann'), member('bob')).seed(T.circles, { id: 'c', name: 'C', members: ['ann', 'bob'], memberCount: 2 });
  const { real, dry } = script(w);
  const call = w.load('circles-crud');
  await Promise.all([real.backfill.registrations(), call('POST', '/circles/c/leave', { as: 'bob', params: { id: 'c' } })]);
  await real.backfill.registrations();
  assert.ok(!w.db.item(T.circles, 'c').members.includes('bob'));
  assert.deepEqual((await dry.check.registrations()).problems, []);
});

test('posts: messages, replies, likes, pins and submissions copied; deleted ones removed', async () => {
  const w = world();
  const id = (n) => `msg-${1700000000000 + n}-abc`;
  const message = (n, extra = {}) => ({ id: id(n), userId: 'ann', message: `m${n}`, createdAt: new Date(1700000000000 + n).toISOString(), ...extra });
  w.db.seed(T.circles, { id: 'c', messages: [message(1, { isPinned: true, likedBy: ['bob'], likes: 1, replies: [{ id: 'reply-1700000000009-x', userId: 'bob', message: 'hi', likedBy: [] }] }), message(2)] })
    .seed(T.sprints, { id: 's', forumPosts: [{ ...message(3), id: 'post-1700000000003-abc' }], submissions: [{ id: 's1', userId: 'ann', status: 'approved', points: 5 }, { id: 's2', userId: 'ann', status: 'pending' }] });
  await backfillAndCheck(w, 'posts', ['rows', 'countsCorrected']);
  w.db.seed(T.circles, { ...w.db.item(T.circles, 'c'), messages: [w.db.item(T.circles, 'c').messages[0]] });
  const { real, dry } = script(w);
  await real.backfill.posts();
  assert.deepEqual((await dry.check.posts()).problems, []);
  assert.deepEqual([w.db.all(T.posts).length, w.db.item(T.circles, 'c').messageCount, w.db.item(T.sprints, 's').submissionCount], [3, 1, 2]);
  const read = world({ POSTS_STAGE: 'new' });
  for (const t of [T.circles, T.posts]) read.db.seed(t, ...w.db.all(t));
  read.db.seed(T.users, member('ann'));
  const c = (await read.load('circles-crud')('GET', '/circles/c', { as: 'ann', params: { id: 'c' } })).json;
  assert.match(JSON.stringify(c), /"message":"hi"/);
});

test('profiles: leaderboard and link fields filled in, hidden members left out', async () => {
  const w = world();
  w.db.seed(T.users, member('ann', { points: 5 }), member('bob', { hideFromLeaderboard: true, leaderboard: 'all' }), member('cat', { points: undefined }));
  await backfillAndCheck(w, 'profiles', ['changed']);
  assert.deepEqual(['ann', 'bob', 'cat'].map((u) => w.db.item(T.users, u).leaderboard), ['all', undefined, 'all']);
  assert.match(w.db.item(T.users, 'ann').profileSlug, /^name-ann-[0-9a-f]{4}$/);
});
