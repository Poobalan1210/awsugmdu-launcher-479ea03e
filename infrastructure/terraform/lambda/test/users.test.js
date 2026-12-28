const test = require('node:test');
const assert = require('node:assert/strict');
const { world, token, T, organiser, volunteer, member } = require('./harness');

const PRIVATE = /@example\.com|meetupEmail|roles|redeemablePoints|secretField|prizeCode|orderId|awardedBy|awardedAt.*org-secret/;
const url = (userId) => `/users/${userId}`;
const person = (id) => ({ params: { userId: id } });

for (const stage of ['dual', 'read-new', 'new']) {
  for (const ready of ['false', 'true']) {
    const setUp = (...users) => {
      const w = world({ POINTS_STAGE: stage, REGISTRATIONS_STAGE: stage, USER_INDEXES_READY: ready });
      w.db.seed(T.users, organiser(), volunteer(), ...users);
      return { w, call: w.load('users-crud') };
    };
    const name = (s) => `[${stage}, indexes ${ready}] ${s}`;

    test(name('the leaderboard reads only the fields it shows'), async () => {
      const long = { pointActivities: [{ id: 'p1', points: 5 }], activities: [{ id: 'a1' }], leaderboard: 'all' };
      const { w, call } = setUp(
        member('ann', { ...long, points: 10, badges: [{ id: 'b1' }] }), member('bob', { ...long, points: 30 }),
        member('cat', { ...long, points: 50, hideFromLeaderboard: true, leaderboard: undefined }));
      const read = [];
      const send = w.db.send.bind(w.db);
      w.db.send = async (command) => { const out = await send(command); read.push(...(out.Items || [])); return out; };
      const { users } = (await call('GET', '/users?view=leaderboard&limit=2')).json;
      assert.deepEqual(users.map((u) => [u.userId, u.name, u.points, u.badgeCount, u.rank]), [['bob', 'Name bob', 30, 0, 1], ['ann', 'Name ann', 10, 1, 2]]);
      assert.ok(read.length >= 2);
      assert.ok(read.every((u) => !u.pointActivities && !u.activities && !u.email));
    });

    test(name('sign up, sign up again, look up, and the leaderboard'), async () => {
      const { w, call } = setUp();
      const body = { userId: 'ann', email: 'fake@example.com', name: 'Ann Lee', points: 9999, role: 'admin', roles: [{ role: 'admin' }], badges: ['b'], meetupVerified: true };
      assert.equal((await call('POST', '/users', { body })).status, 401);
      assert.equal((await call('POST', '/users', { as: 'bob', body })).status, 403);
      assert.equal((await call('POST', '/users', { as: 'ann', body })).status, 201);
      const made = w.db.item(T.users, 'ann');
      assert.deepEqual([made.points, made.role, made.roles, made.badges, made.meetupVerified, made.email], [0, 'member', undefined, [], false, 'ann@example.com']);
      const points = w.load('points-crud');
      const award = { userId: 'ann', points: 40, reason: 'Help', type: 'adhoc', requestId: 'r1' };
      assert.equal((await points('POST', '/users/points/award', { as: 'org', body: award })).status, 201);
      assert.equal((await points('POST', '/users/points/award', { as: 'org', body: award })).json.alreadyAwarded, true);
      const users = w.load('users-crud');
      assert.equal((await users('POST', '/users', { as: 'ann', body: { userId: 'ann', email: 'x', name: 'Ann B' } })).status, 201);
      assert.deepEqual([w.db.item(T.users, 'ann').points, w.db.item(T.users, 'ann').name], [40, 'Ann B']);

      const { profileSlug } = w.db.item(T.users, 'ann');
      const bySlug = await users('GET', `/users?slug=${profileSlug}`);
      assert.deepEqual(bySlug.json.users.map((u) => u.userId), ['ann']);
      assert.doesNotMatch(bySlug.res.body, PRIVATE);
      assert.deepEqual((await users('GET', '/users?ids=ann,nobody,ann')).json.users.map((u) => u.name), ['Ann B']);
      const top = () => users('GET', '/users?view=leaderboard&limit=1');
      if (ready === 'false') assert.equal((await top()).json.users[0].userId, 'ann');
      else assert.equal((await top()).json.users[0]?.userId, 'ann');
      assert.equal((await users('PUT', url('ann'), { as: 'ann', body: { hideFromLeaderboard: true }, ...person('ann') })).status, 400);
      assert.equal((await users('PUT', url('ann'), { as: 'org', body: { hideFromLeaderboard: true }, ...person('ann') })).status, 200);
      assert.ok(!(await users('GET', '/users?view=leaderboard')).json.users.some((u) => u.userId === 'ann'));
    });

    test(name('others see only public fields; the member and organisers see everything'), async () => {
      const { call } = setUp(member('ann', {
        secretField: 'x', meetupEmail: 'https://m', roles: [], points: 10, badges: ['b1'],
        pointActivities: [{ id: 'p', points: 10, reason: 'r', type: 'adhoc', awardedBy: 'org', awardedAt: '1' }],
        activities: [{ type: 'store_redeemed', orderId: 'o', prizeCode: 'c' }, { type: 'meetup_attended', meetupId: 'm1' }],
      }));
      for (const as of [undefined, 'bob', 'vol']) {
        for (const path of [url('ann'), '/users', '/users?ids=ann']) {
          const r = await call('GET', path, { as, ...(path === url('ann') ? person('ann') : {}) });
          assert.equal(r.status, 200);
          assert.doesNotMatch(r.res.body, PRIVATE, `${as} ${path}`);
        }
      }
      for (const as of ['ann', 'org']) assert.match((await call('GET', url('ann'), { as, ...person('ann') })).res.body, /secretField/);
      assert.match((await call('GET', '/users', { as: 'org' })).res.body, /ann@example\.com/);
      assert.doesNotMatch((await call('GET', '/users', { as: 'org' })).res.body, /pointActivities/);
    });

    test(name('verification bonus is paid once and needs our group'), async () => {
      const { w, call } = setUp(member('ann'), member('old', { pointActivities: [{ type: 'signup', points: 100 }], points: 100, redeemablePoints: undefined }));
      const verify = (id, meetupEmail) => call('PUT', url(id), { as: id, body: { meetupVerified: true, meetupEmail }, ...person(id) });
      await verify('ann', 'https://evil.test/www.meetup.com/members/1/group/36938462');
      await verify('ann', 'https://www.meetup.com/members/1/group/111/');
      assert.deepEqual([w.db.item(T.users, 'ann').points, w.db.item(T.users, 'ann').meetupVerified], [0, undefined]);
      const good = 'https://www.meetup.com/members/1/group/36938462/';
      await Promise.all([verify('ann', good), verify('ann', good), verify('old', good)]);
      assert.deepEqual(['ann', 'old'].map((u) => w.db.item(T.users, u).points), [100, 100]);
      assert.equal(w.db.item(T.users, 'ann').meetupVerified, true);
    });

    test(name('members cannot touch other profiles or their own points'), async () => {
      const { w, call } = setUp(member('ann'));
      assert.equal((await call('PUT', url('ann'), { as: 'bob', body: { name: 'x' }, ...person('ann') })).status, 403);
      assert.equal((await call('PUT', url('ann'), { as: 'vol', body: { name: 'x' }, ...person('ann') })).status, 403);
      await call('PUT', url('ann'), { as: 'ann', body: { name: 'Ann', points: 5, badges: ['x'], roles: ['admin'], pointActivities: [] }, ...person('ann') });
      const u = w.db.item(T.users, 'ann');
      assert.deepEqual([u.name, u.points, u.badges, u.roles], ['Ann', 0, undefined, undefined]);
      await call('PUT', url('ann'), { as: 'org', body: { points: 30 }, ...person('ann') });
      assert.deepEqual([w.db.item(T.users, 'ann').points, w.db.item(T.users, 'ann').redeemablePoints], [30, 30]);
      assert.equal(w.db.all(T.ledger).filter((r) => r.userId === 'ann').reduce((s, r) => s + r.points, 0), 30);
    });
  }
}

test('awards and role changes at the same moment are all kept', async () => {
  const w = world();
  w.db.seed(T.users, organiser(), member('ann'));
  const points = w.load('points-crud');
  const roles = w.load('user-roles-crud');
  const give = (n) => points('POST', '/users/points/award', { as: 'org', body: { userId: 'ann', points: 10, reason: `r${n}`, type: 'adhoc' } });
  const role = (r) => roles('POST', '/users/roles', { as: 'org', body: { userId: 'ann', role: r, assignedBy: 'fake' } });
  await Promise.all([give(1), role('volunteer'), give(2), role('mentor'), give(3), role('volunteer'), give(4), give(5)]);
  const ann = w.db.item(T.users, 'ann');
  assert.deepEqual([ann.points, ann.redeemablePoints, ann.pointActivities.length], [50, 50, 5]);
  assert.deepEqual(ann.roles.map((r) => r.role).sort(), ['mentor', 'volunteer']);
  assert.ok(ann.roles.every((r) => r.assignedBy === 'org'));
  assert.equal((await give('6 refused')).status, 201);
  assert.equal((await points('POST', '/users/points/award', { as: 'ann', body: { userId: 'ann', points: 1, reason: 'r', type: 'adhoc' } })).status, 403);

  const seen = await roles('GET', '/users/ann/roles');
  assert.doesNotMatch(seen.res.body, /assignedBy|assignedAt/);
  assert.match((await roles('GET', '/users/ann/roles', { as: 'ann' })).res.body, /assignedBy/);
  assert.equal((await roles('GET', '/users/roles', { as: 'ann' })).status, 403);
  await Promise.all(ann.roles.map((r) => roles('DELETE', `/users/roles/${r.id}`, { as: 'org' })));
  assert.deepEqual(w.db.item(T.users, 'ann').roles, []);
  assert.equal(w.db.item(T.users, 'ann').points, 60);
  assert.equal((await points('GET', '/users/points/activities', { as: 'org' })).json.activities.length, 6);
  assert.equal((await points('GET', '/users/points/activities')).status, 401);
});

test('uploads: who may send what, where', async () => {
  const w = world();
  w.db.seed(T.users, organiser(), volunteer(), member('ann'));
  const call = w.load('s3-upload');
  const up = (as, bucketType, contentType = 'image/png', fileSize = 1000) => call('POST', '/upload', { as, body: { fileName: '../a b.png', contentType, bucketType, fileSize } });
  assert.equal((await up(undefined, 'profile-photos')).status, 401);
  const mine = await up('ann', 'profile-photos');
  assert.match(mine.json.publicUrl, /^https:\/\/photos\.cdn\.test\/profiles\/ann\/\d+-\.\._a_b\.png$/);
  const signed = w.sent.find((s) => s.kind === 'Presign').input;
  assert.deepEqual([signed.ContentType, signed.ContentLength], ['image/png', 1000]);
  assert.match((await up('ann', 'meetup-posters')).json.key, /^submissions\/ann\//);
  assert.match((await up('vol', 'meetup-posters')).json.key, /^posters\//);
  for (const [as, folder, status] of [['ann', 'badge-images', 403], ['vol', 'badge-images', 403], ['org', 'badge-images', 200], ['ann', 'meetup-photos', 403], ['vol', 'meetup-photos', 200], ['org', '__proto__', 400], ['ann', 'nope', 400]]) {
    assert.equal((await up(as, folder)).status, status, `${as} ${folder}`);
  }
  assert.equal((await up('ann', 'profile-photos', 'text/html')).status, 400);
  assert.equal((await up('ann', 'profile-photos', 'image/svg+xml')).status, 400);
  assert.equal((await up('ann', 'profile-photos', 'image/png', 11 * 1024 * 1024)).status, 400);
  assert.equal((await call('POST', '/upload', { as: 'ann', body: { fileName: 'a', contentType: 'image/png', bucketType: 'profile-photos' } })).status, 400);
});

test('a forged or expired token is refused', async () => {
  const w = world();
  w.db.seed(T.users, organiser());
  const call = w.load('users-crud');
  const { wrongKey } = require('./harness');
  for (const as of [token('org', { key: wrongKey }), token('org', { exp: 1 }), token('org', { aud: 'other' }), 'Bearer junk']) {
    assert.equal((await call('PUT', url('org'), { as, body: { name: 'x' }, ...person('org') })).status, 401);
  }
});
