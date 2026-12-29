const test = require('node:test');
const assert = require('node:assert/strict');
const { world, T, organiser, volunteer, member } = require('./harness');

const meetup = (extra = {}) => ({
  id: 'm1', title: 'Launch', date: '2099-01-01', time: '10:00', type: 'in-person', status: 'upcoming', attendees: 0, registeredUsers: [],
  speakers: [], hosts: [{ userId: 'org', name: 'Org', email: 'private@example.com' }], volunteers: [], hostPoints: 100, attendeePoints: 50, feedbackEnabled: true,
  socialPlan: { secret: true }, internalNote: 'secret', ...extra,
});
const invited = (extra = {}) => ({ id: 's1', name: 'Ann', topic: 'Lambda', invitedEmail: 'ann@example.com', inviteToken: 'tok-ann', inviteStatus: 'pending', ...extra });
const other = { id: 's2', name: 'Bob', topic: 'S3', invitedEmail: 'bob@example.com', inviteToken: 'tok-bob', inviteStatus: 'pending' };
const verified = (id, n) => member(id, { meetupVerified: true, meetupEmail: `https://www.meetup.com/members/${n}/group/36938462/` });
const people = [organiser(), volunteer(), verified('ann', 1), verified('bob', 2), member('cat', { meetupEmail: '' })];

for (const stage of ['dual', 'read-new', 'new']) {
  const setUp = (extra, env) => {
    const w = world({ REGISTRATIONS_STAGE: stage, POINTS_STAGE: stage, ...env });
    w.db.seed(T.users, ...people).seed(T.meetups, meetup(extra));
    return { w, call: w.load('meetups-crud') };
  };
  const name = (s) => `[${stage}] ${s}`;
  const secrets = /tok-|invitedEmail|inviteToken|socialPlan|internalNote|private@example/;

  test(name('no response to a member or visitor leaks invitations or private fields'), async () => {
    const { w, call } = setUp({ speakers: [invited(), other] });
    const replies = [
      await call('GET', '/meetups'), await call('GET', '/meetups/m1'), await call('GET', '/meetups/m1', { as: 'cat' }),
      await call('POST', '/meetups/m1/register', { as: 'cat' }), await call('POST', '/meetups/m1/register', { as: 'cat' }),
      await call('POST', '/meetups/m1/speaker-invite/tok-ann', { as: 'ann', body: { action: 'accept', userId: 'ann', agreedToCodeOfConduct: true } }),
    ];
    for (const r of replies) { assert.equal(r.status, 200); assert.doesNotMatch(r.res.body, secrets); }
    assert.match((await call('GET', '/meetups/m1', { as: 'vol' })).res.body, /tok-bob/);
    assert.deepEqual(replies[5].json.meetup.speakers.map((s) => s.name), ['Name ann']);
    assert.deepEqual(new Set(replies[5].json.meetup.registeredUsers), new Set(['cat', 'ann']));
    assert.equal(w.db.item(T.meetups, 'm1').speakers[1].inviteStatus, 'pending');
  });

  test(name('only the invited person can answer an invitation'), async () => {
    const { w, call } = setUp({ speakers: [invited()] });
    const at = '/meetups/m1/speaker-invite/tok-ann';
    assert.equal((await call('GET', at)).json.invite.topic, 'Lambda');
    for (const action of ['accept', 'decline']) {
      const body = { action, userId: 'ann', agreedToCodeOfConduct: true };
      assert.equal((await call('POST', at, { body })).status, 401);
      assert.equal((await call('POST', at, { as: 'bob', body })).status, 403);
    }
    assert.equal(w.db.item(T.meetups, 'm1').speakers[0].inviteStatus, 'pending');
    assert.equal((await call('POST', at, { as: 'ann', body: { action: 'decline' } })).status, 200);
    assert.equal((await call('POST', at, { as: 'ann', body: { agreedToCodeOfConduct: true } })).status, 400);
  });

  test(name('drafts exist only for the team'), async () => {
    const { call } = setUp({ status: 'draft' });
    assert.equal((await call('GET', '/meetups')).json.meetups.length, 0);
    assert.equal((await call('GET', '/meetups?status=draft', { as: 'ann' })).json.meetups.length, 0);
    assert.equal((await call('GET', '/meetups/m1', { as: 'ann' })).status, 404);
    assert.equal((await call('GET', '/meetups/m1/participants')).status, 404);
    assert.equal((await call('POST', '/meetups/m1/register', { as: 'ann' })).status, 404);
    assert.equal((await call('GET', '/meetups?status=draft', { as: 'vol' })).json.meetups.length, 1);
  });

  test(name('simultaneous sign-ups are all kept, up to the capacity'), async () => {
    const { w, call } = setUp({ maxAttendees: 12 });
    const ids = Array.from({ length: 30 }, (_, i) => `u${i}`);
    w.db.seed(T.users, ...ids.map((u) => member(u)));
    const replies = await Promise.all(ids.map((u) => call('POST', '/meetups/m1/register', { as: u })));
    assert.equal(replies.filter((r) => r.status === 200).length, 12);
    assert.equal(replies.filter((r) => r.status === 400).length, 18);
    const { meetup: m } = (await call('GET', '/meetups/m1')).json;
    assert.deepEqual([m.attendees, new Set(m.registeredUsers).size], [12, 12]);
    assert.equal((await call('GET', '/meetups/m1/participants')).json.participants.length, 12);
  });

  test(name('editing the event while people sign up keeps them'), async () => {
    const { call } = setUp();
    await Promise.all([
      call('PUT', '/meetups/m1', { as: 'org', body: { title: 'New', hosts: [{ userId: 'vol', name: 'V' }] } }),
      call('POST', '/meetups/m1/register', { as: 'ann' }), call('POST', '/meetups/m1/register', { as: 'bob' }),
    ]);
    const { meetup: m } = (await call('GET', '/meetups/m1', { as: 'org' })).json;
    assert.equal(m.title, 'New');
    for (const u of ['vol', 'ann', 'bob']) assert.ok(m.registeredUsers.includes(u), u);
  });

  test(name('attendance points are paid once, by import or feedback'), async () => {
    const { w, call } = setUp();
    const mark = () => call('POST', '/meetups/m1/mark-attendance', { as: 'vol', body: { memberIds: ['1', '2', '99'] } });
    const feedback = () => call('POST', '/meetups/m1/feedback', { as: 'ann', body: { rating: 5, userId: 'bob' } });
    const [first, fb] = await Promise.all([mark(), feedback()]);
    assert.equal(first.status, 200);
    assert.equal(fb.status, 201);
    assert.equal(fb.json.feedback.userId, 'ann');
    assert.equal((await mark()).json.summary.alreadyMarked, 2);
    assert.equal((await feedback()).status, 409);
    assert.deepEqual(['ann', 'bob'].map((u) => w.db.item(T.users, u).points), [50, 50]);
    assert.deepEqual(new Set((await call('GET', '/meetups/m1')).json.meetup.attendedUsers), new Set(['ann', 'bob']));
    assert.equal((await call('GET', '/meetups/m1/feedback', { as: 'ann' })).status, 403);
    assert.equal((await call('GET', '/meetups/m1/feedback', { as: 'vol' })).json.feedback.length, 1);
  });

  test(name('a finished event completes once and pays its team once'), async () => {
    const { w, call } = setUp({ date: '2026-01-01', collegeId: 'k1', sessionPoints: 30 });
    w.db.seed(T.colleges, { id: 'k1', totalPoints: 5, hostedEvents: [{ id: 'x' }, { id: 'm1', status: 'upcoming' }] });
    await Promise.all([call('GET', '/meetups'), call('GET', '/meetups'), call('PATCH', '/meetups/m1/end', { as: 'org', body: { endNow: true } })]);
    assert.equal(w.db.item(T.users, 'org').points, 100);
    const college = w.db.item(T.colleges, 'k1');
    assert.deepEqual([college.totalPoints, college.hostedEvents[1].status, college.hostedEvents[1].pointsAwarded], [35, 'completed', 30]);
  });

  test(name('volunteers run events but cannot change points'), async () => {
    const { call } = setUp();
    const base = { title: 'V', date: '2099-02-02', time: '10:00', type: 'virtual' };
    assert.equal((await call('POST', '/meetups', { as: 'ann', body: base })).status, 403);
    assert.equal((await call('POST', '/meetups', { as: 'vol', body: { ...base, hostPoints: 500 } })).status, 403);
    const made = await call('POST', '/meetups', { as: 'vol', body: { ...base, hostPoints: 0, hosts: [{ userId: 'vol', name: 'V' }] } });
    assert.equal(made.status, 201);
    assert.deepEqual([made.json.meetup.status, made.json.meetup.registeredUsers], ['draft', ['vol']]);
    assert.equal((await call('PUT', '/meetups/m1', { as: 'vol', body: { title: 'x', hostPoints: 100 } })).status, 200, 'unchanged points are fine');
    assert.equal((await call('PUT', '/meetups/m1', { as: 'vol', body: { hostPoints: 999 } })).status, 403);
    assert.equal((await call('POST', '/meetups/m1/mark-attendance', { as: 'vol', body: { memberIds: ['1'], pointsPerAttendee: 9999 } })).status, 403);
    assert.equal((await call('PATCH', '/meetups/m1/feedback-settings', { as: 'vol', body: { attendeePoints: 999 } })).status, 403);
    assert.equal((await call('PATCH', '/meetups/m1/feedback-settings', { as: 'org', body: { attendeePoints: 70 } })).json.meetup.attendeePoints, 70);
    assert.equal((await call('DELETE', '/meetups/m1', { as: 'vol' })).status, 403);
    assert.equal((await call('DELETE', '/meetups/m1', { as: 'org' })).status, 200);
  });

  test(name('invitations and answers at the same moment are all kept'), async () => {
    const { w, call } = setUp({ speakers: [invited(), other] });
    const yes = { agreedToCodeOfConduct: true };
    const replies = await Promise.all([
      call('POST', '/meetups/m1/speaker-invite/tok-ann', { as: 'ann', body: yes }),
      call('POST', '/meetups/m1/speaker-invite/tok-bob', { as: 'bob', body: yes }),
      call('POST', '/meetups/m1/invite-speaker', { as: 'vol', body: { email: 'New@example.com', name: 'New' } }),
    ]);
    assert.deepEqual(replies.map((r) => r.status), [200, 200, 200]);
    assert.deepEqual(w.db.item(T.meetups, 'm1').speakers.map((s) => s.inviteStatus), ['accepted', 'accepted', 'pending']);
  });

  test(name('post-event photos'), async () => {
    const { call } = setUp();
    await Promise.all(['a', 'b'].map((p) => call('POST', '/meetups/m1/photos', { as: 'vol', body: { photoUrls: [p] } })));
    const r = await call('DELETE', '/meetups/m1/photos', { as: 'vol', body: { photoUrl: 'a' } });
    assert.deepEqual(r.json.meetup.eventPhotos, ['b']);
  });
}

test('awards from before the ledger are not paid again', async () => {
  const w = world();
  w.db.seed(T.meetups, meetup({ status: 'upcoming', date: '2026-01-01' }));
  w.db.seed(T.users, { ...organiser(), teamAwardIds: new Set(['m1#organizer']), points: 100 },
    { ...verified('ann', 1), attendedMeetupIds: new Set(['m1']), points: 50 }, { ...verified('bob', 2), activities: [{ type: 'meetup_attended', meetupId: 'm1' }], points: 50 });
  const call = w.load('meetups-crud');
  await call('GET', '/meetups');
  await call('POST', '/meetups/m1/mark-attendance', { as: 'org', body: { memberIds: ['1', '2'] } });
  assert.deepEqual(['org', 'ann', 'bob'].map((u) => w.db.item(T.users, u).points), [100, 50, 50]);
});
