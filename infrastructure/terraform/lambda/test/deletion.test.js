const test = require('node:test');
const assert = require('node:assert/strict');
const { world, T, organiser, member } = require('./harness');

const params = { userId: 'ann' };
function setUp() {
  const w = world({ POSTS_STAGE: 'new' });
  const list = ['ann', 'bob'];
  w.db.seed(T.users, organiser(), member('bob', { avatar: 'https://photos.cdn.test/profiles/2-shared.png' }),
    member('ann', { avatar: 'https://photos.cdn.test/profiles/ann/1-me.png', profilePicture: 'https://photos.cdn.test/profiles/2-shared.png' }));
  w.db.seed(T.ledger, { userId: 'ann', entryKey: 'x' }, { userId: 'bob', entryKey: 'x' })
    .seed(T.registrations, { eventKey: 'meetup#m1', userId: 'ann', registeredAt: '1', attendedAt: '1' }, { eventKey: 'sprint-session#s1#a', userId: 'ann', registeredAt: '1' }, { eventKey: 'meetup#m1', userId: 'bob', registeredAt: '1' })
    .seed(T.meetups, { id: 'm1', registeredUsers: list, attendedUsers: ['ann'], attendees: 2, speakers: [{ userId: 'ann', name: 'Ann' }, { userId: 'bob' }], hosts: [], volunteers: [] }, { id: 'm2', registeredUsers: list, attendees: 2 })
    .seed(T.sprints, { id: 's1', registeredUsers: list, participants: 2, sessions: [{ id: 'a', registeredUsers: list }], submissionCount: 1, forumPosts: [{ id: 'f', userId: 'bob', likes: 1, likedBy: ['ann'], replies: [{ id: 'r', userId: 'ann' }] }], submissions: [{ id: 'o', userId: 'ann', supportingDocuments: ['https://meetup-posters.s3.us-east-1.amazonaws.com/posters/9-old.pdf'] }, { id: 'p', userId: 'bob' }] })
    .seed(T.circles, { id: 'c1', members: list, owners: ['ann', 'bob'], messageCount: 2, messages: [{ id: 'm', userId: 'ann' }] })
    .seed(T.posts, { threadKey: 'circle#c1', postKey: 'p1', userId: 'ann', createdAt: '1' }, { threadKey: 'circle#c1', postKey: 'p1#r', userId: 'bob', createdAt: '2' }, { threadKey: 'circle#c1', postKey: 'p2', userId: 'bob', createdAt: '3', likedBy: new Set(['ann', 'org']) })
    .seed(T.submissions, { sprintId: 's1', id: 'n', userId: 'ann', submittedAt: '1', supportingDocuments: ['https://meetup-posters.s3.us-east-1.amazonaws.com/submissions/ann/3-x.pdf'] })
    .seed(T.discussions, { id: 'd1', userId: 'ann' }, { id: 'd2', userId: 'bob', likedBy: ['ann'], likes: 1, replies: [{ userId: 'ann', id: 'q' }] })
    .seed(T.colleges, { id: 'k', members: list }).seed(T.clubs, { id: 'k', members: ['ann'] })
    .seed(T.orders, { id: 'o1', userId: 'ann' }, { id: 'o2', userId: 'bob' }).seed(T.spotlight, { id: 'z', userId: 'ann' }).seed(T.feedback, { id: 'fb', userId: 'ann', meetupId: 'm1' })
    .seed(T.assertions, { assertionId: 'as', userId: 'ann' }).seed(T.eventSubs, { id: 'e', userId: 'ann' })
    .seed(T.hackathons, { id: 'h', registeredUsers: list }).seed(T.teams, { id: 't1', leadUserId: 'ann', members: [{ userId: 'ann', role: 'lead' }, { userId: 'bob', role: 'member' }] }, { id: 't2', leadUserId: 'ann', members: [{ userId: 'ann' }] })
    .seed(T.hackSubs, { id: 'i', userId: 'ann', kind: 'individual' }, { id: 'g', userId: 'ann', kind: 'team', userName: 'Ann', teamId: 't1' })
    .seed(T.participation, { campaignId: 'c', userId: 'ann' }).seed(T.kironomics, { userId: 'ann', token: 'k' })
    .seed(T.builder, { userId: 'ann', itemKey: 'article#1', status: 'claimed' }, { userId: '__claimed__', itemKey: 'article#1', ownerUserId: 'ann' }, { userId: '__claimed__', itemKey: 'article#2', ownerUserId: 'bob' });
  return { w, call: w.load('users-crud') };
}

test('deleting an account removes the member everywhere and nobody else', async () => {
  const { w, call } = setUp();
  assert.equal((await call('DELETE', '/users/ann', { as: 'bob', params })).status, 403);
  const r = await call('DELETE', '/users/ann', { as: 'ann', params });
  assert.equal(r.status, 200, r.res.body);
  for (const [name, t] of Object.entries(T)) {
    if (name === 'deletions') continue;
    assert.doesNotMatch(JSON.stringify(w.db.all(t), (_, v) => (v instanceof Set ? [...v] : v)), /"ann"|Ann/, name);
  }
  assert.equal(w.db.item(T.meetups, 'm1').attendees, 1);
  assert.equal(w.db.item(T.teams, 't1').leadUserId, 'bob');
  assert.equal(w.db.item(T.teams, 't2'), undefined);
  assert.equal(w.db.item(T.circles, 'c1').messageCount, 1);
  assert.ok(w.db.item(T.orders, 'o2') && w.db.item(T.users, 'bob'));
  assert.deepEqual(w.sent.filter((s) => s.kind === 'DeleteObject').map((s) => s.input.Key).sort(), ['profiles/ann/1-me.png', 'submissions/ann/3-x.pdf'], "a photo another member uses stays");
  const record = w.db.item(T.deletions, 'ann');
  assert.equal(record.status, 'done');
  assert.ok(record.filesLeft.includes('meetup-posters/posters/9-old.pdf'));
  assert.equal(w.sent.filter((s) => s.kind === 'AdminDeleteUser').length, 1);
});

test('if a step fails, the login and profile stay and trying again finishes it', async () => {
  const { w, call } = setUp();
  const send = w.db.send.bind(w.db);
  w.db.send = (c) => (c.input.TableName === T.orders ? Promise.reject(new Error('down')) : send(c));
  const r = await call('DELETE', '/users/ann', { as: 'ann', params });
  assert.equal(r.status, 500);
  assert.deepEqual(r.json.failed, ['orders']);
  assert.ok(w.db.item(T.users, 'ann'));
  assert.ok(!w.sent.some((s) => s.kind === 'AdminDeleteUser'));
  assert.equal(w.db.item(T.deletions, 'ann').status, 'failed');
  w.db.send = send;
  w.failOther = (kind) => kind === 'AdminDeleteUserCommand' && Object.assign(new Error('gone'), { name: 'UserNotFoundException' });
  assert.equal((await call('DELETE', '/users/ann', { as: 'ann', params })).status, 200);
  assert.equal(w.db.item(T.users, 'ann'), undefined);
});

test('an avatar link cannot be used to delete someone else\'s file', async () => {
  for (const avatar of ['https://evil.test/profiles/1.png', 'https://photos.cdn.test/profiles/2-shared.png', 'https://photos.cdn.test/college-documents/1-logo.png',
    'https://meetup-posters.s3.us-east-1.amazonaws.com/posters/1.png', 'https://photos.cdn.test/profiles/bob/1.png', 'https://photos.cdn.test/profiles/%2e%2e/x']) {
    const { w, call } = setUp();
    w.db.seed(T.users, member('ann', { avatar }));
    assert.equal((await call('DELETE', '/users/ann', { as: 'ann', params })).status, 200);
    assert.deepEqual(w.sent.filter((s) => s.kind === 'DeleteObject' && !s.input.Key.startsWith('submissions/ann/')), [], avatar);
  }
});

test('an open tab of a deleted member cannot change anything, but others can', async () => {
  const { w, call } = setUp();
  assert.equal((await call('DELETE', '/users/ann', { as: 'ann', params })).status, 200);
  assert.equal((await call('POST', '/users', { as: 'ann', body: { userId: 'ann', name: 'Ann', email: 'ann@example.com' } })).status, 401);
  assert.equal(w.db.item(T.users, 'ann'), undefined);
  const circles = w.load('circles-crud');
  assert.equal((await circles('POST', '/circles/c1/join', { as: 'ann', params: { id: 'c1' } })).status, 401);
  assert.ok(!w.db.item(T.circles, 'c1').members.includes('ann'));
  assert.equal((await circles('POST', '/circles/c1/join', { as: 'org', params: { id: 'c1' } })).status, 200);
});

test('changes are refused from the start of a deletion, allowed again if it fails, and it can be finished', async () => {
  const { w } = setUp();
  const circles = w.load('circles-crud');
  const join = () => circles('POST', '/circles/c2/join', { as: 'ann', params: { id: 'c2' } });
  w.db.seed(T.circles, { id: 'c2', members: [], owners: [] });
  w.db.seed(T.deletions, { userId: 'ann', status: 'running' });
  assert.equal((await join()).status, 401);
  w.db.seed(T.deletions, { userId: 'ann', status: 'failed' });
  assert.equal((await join()).status, 200);
  w.db.seed(T.deletions, { userId: 'ann', status: 'running' });
  assert.equal((await w.load('users-crud')('DELETE', '/users/ann', { as: 'ann', params })).status, 200);
  assert.equal(w.db.item(T.deletions, 'ann').status, 'done');
});

test('a problem reading the deletion records does not stop members', async () => {
  const { w } = setUp();
  const circles = w.load('circles-crud');
  const send = w.db.send.bind(w.db);
  w.db.send = (c) => (c.input.TableName === T.deletions ? Promise.reject(new Error('down')) : send(c));
  assert.equal((await circles('POST', '/circles/c1/join', { as: 'org', params: { id: 'c1' } })).status, 200);
});
