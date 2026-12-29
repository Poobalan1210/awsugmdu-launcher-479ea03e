const test = require('node:test');
const assert = require('node:assert/strict');
const { world, T, organiser, volunteer, member } = require('./harness');

const balance = (w, id) => { const u = w.db.item(T.users, id); return [u.points, u.redeemablePoints]; };

for (const stage of ['dual', 'read-new', 'new']) {
  for (const posts of ['old', 'new']) {
    const name = (s) => `[${stage}, posts ${posts}] ${s}`;
    const setUp = () => {
      const w = world({ POINTS_STAGE: stage, REGISTRATIONS_STAGE: stage, POSTS_STAGE: posts });
      w.db.seed(T.users, organiser(), volunteer(), member('ann'), member('bob'))
        .seed(T.sprints, { id: 's1', title: 'S', startDate: '2020-01-01', endDate: '2099-01-01', status: 'active', participants: 0, registeredUsers: [], sessions: [], submissions: [], forumPosts: [], updatedAt: 'x' });
      return { w, call: w.load('sprints-crud') };
    };

    test(name('sprint work: submit, hide details from others, approve once'), async () => {
      const { w, call } = setUp();
      const body = { userId: 'bob', userName: 'Fake', blogUrl: 'https://builder.aws.com/x', comments: 'private words' };
      assert.equal((await call('POST', '/sprints/s1/submit', { body })).status, 401);
      const tries = await Promise.all([1, 2, 3].map(() => call('POST', '/sprints/s1/submit', { as: 'ann', body })));
      assert.deepEqual(tries.map((r) => r.status).sort(), [201, 400, 400]);
      const { submission } = tries.find((r) => r.status === 201).json;
      assert.deepEqual([submission.userId, submission.userName], ['ann', 'Name ann']);
      for (const as of [undefined, 'bob']) {
        const seen = await call('GET', '/sprints/s1', { as });
        assert.equal(seen.json.sprint.submissions.length, 1);
        assert.doesNotMatch(seen.res.body, /private words/);
      }
      for (const as of ['ann', 'vol']) assert.match((await call('GET', '/sprints/s1', { as })).res.body, /private words/);

      const at = `/sprints/s1/submissions/${submission.id}/review`;
      assert.equal((await call('POST', at, { as: 'ann', body: { status: 'approved', points: 9 } })).status, 403);
      const reviews = await Promise.all(['vol', 'org', 'vol'].map((as) => call('POST', at, { as, body: { status: 'approved', points: 50 } })));
      assert.deepEqual(reviews.map((r) => r.status).sort(), [200, 409, 409]);
      assert.deepEqual(balance(w, 'ann'), [50, 50]);
      assert.equal((await call('GET', '/sprints?view=summary')).json.sprints[0].submissionCount, 1);
      assert.equal((await call('POST', '/sprints/s1/submit', { as: 'ann', body })).status, 201, 'may submit again once reviewed');
    });

    test(name('sprint sign-ups, sessions and forum at the same moment'), async () => {
      const { w, call } = setUp();
      const made = await Promise.all(['A', 'B', 'C'].map((title) => call('POST', '/sprints/s1/sessions', { as: 'org', body: { title, registeredUsers: ['fake'] } })));
      const sessionId = made[0].json.session.id;
      const crowd = Array.from({ length: 15 }, (_, i) => `u${i}`);
      w.db.seed(T.users, ...crowd.map((u) => member(u)));
      await Promise.all(crowd.flatMap((as) => [call('POST', '/sprints/s1/register', { as }), call('POST', `/sprints/s1/sessions/${sessionId}/register`, { as }),
        call('POST', '/sprints/s1/forum', { as, body: { title: 't', content: 'c' } })]));
      await call('PUT', `/sprints/s1/sessions/${sessionId}`, { as: 'org', body: { title: 'A2', registeredUsers: [] } });
      const { sprint } = (await call('GET', '/sprints/s1')).json;
      const session = sprint.sessions.find((s) => s.id === sessionId);
      assert.deepEqual([sprint.participants, sprint.registeredUsers.length, session.registeredUsers.length, session.title, sprint.sessions.length, sprint.forumPosts.length], [15, 15, 15, 'A2', 3, 15]);
      const reply = await call('POST', `/sprints/s1/forum/${sprint.forumPosts[0].id}/reply`, { as: 'ann', body: { content: 'r', userName: 'Fake' } });
      assert.equal(reply.json.reply.userName, 'Name ann');
      assert.equal((await call('DELETE', '/sprints/s1', { as: 'vol' })).status, 403);
      assert.equal((await call('DELETE', '/sprints/s1', { as: 'org' })).status, 200);
      assert.deepEqual([w.db.all(T.registrations).length, w.db.all(T.posts).length, w.db.all(T.submissions).length], [0, 0, 0]);
    });
  }

  test(`[${stage}] spotlight: pending and rejected work is private, and approval pays once`, async () => {
    const w = world({ POINTS_STAGE: stage });
    w.db.seed(T.users, organiser(), volunteer(), member('ann'));
    const call = w.load('spotlight-crud');
    const body = { title: 'T', description: 'd', type: 'blog', url: 'https://x', userName: 'Fake', userId: 'bob' };
    const { submission } = (await call('POST', '/spotlight', { as: 'ann', body })).json;
    assert.deepEqual([submission.userId, submission.userName, submission.status], ['ann', 'Name ann', 'pending']);
    const at = `/spotlight/${submission.id}`;
    for (const as of [undefined, 'bob']) {
      assert.equal((await call('GET', at, { as })).status, 404);
      for (const q of ['', '?status=pending', '?userId=ann']) assert.equal((await call('GET', `/spotlight${q}`, { as })).json.submissions.length, 0);
    }
    assert.equal((await call('GET', '/spotlight?userId=ann', { as: 'ann' })).json.submissions.length, 1);
    assert.equal((await call('GET', '/spotlight?status=pending', { as: 'vol' })).json.submissions.length, 1);
    assert.equal((await call('POST', `${at}/review`, { as: 'ann', body: { status: 'approved', points: 5 } })).status, 403);
    const reviews = await Promise.all(['org', 'vol'].map((as) => call('POST', `${at}/review`, { as, body: { status: 'approved', points: 25, adminNotes: 'note!' } })));
    assert.equal(reviews.filter((r) => r.status === 200).length, 1);
    assert.deepEqual(balance(w, 'ann'), [25, 25]);
    const seen = await call('GET', at);
    assert.equal(seen.status, 200);
    assert.doesNotMatch(seen.res.body, /note!|reviewedBy/);
    assert.equal((await call('PUT', at, { as: 'ann', body })).status, 409);
    assert.equal((await call('DELETE', at, { as: 'bob' })).status, 403);
    assert.equal((await call('DELETE', at, { as: 'ann' })).status, 200);
  });

  test(`[${stage}] AWS events: approval pays the event's points once`, async () => {
    const w = world({ POINTS_STAGE: stage });
    w.db.seed(T.users, organiser(), volunteer(), member('ann')).seed(T.events, { id: 'e1', title: 'Summit', points: 200 });
    const call = w.load('aws-events-crud');
    const list = { resource: '/aws-events/{id}/submissions', params: { id: 'e1' } };
    const made = await call('POST', '/aws-events/e1/submissions', { as: 'ann', body: { userId: 'bob', userName: 'Fake', photoUrl: 'https://proof' }, ...list });
    assert.deepEqual([made.status, made.json.userId, made.json.userName], [201, 'ann', 'Name ann']);
    assert.equal((await call('GET', '/aws-events/e1/submissions', { as: 'bob', ...list })).status, 403);
    assert.match((await call('GET', '/aws-events/e1/submissions', { as: 'vol', ...list })).res.body, /proof/);
    const review = (as, status) => call('POST', `/aws-events/submissions/${made.json.id}/review`, { as, body: { status }, resource: '/aws-events/submissions/{id}/review', params: { id: made.json.id } });
    assert.equal((await review('ann', 'approved')).status, 403);
    assert.equal((await review('org', 'nonsense')).status, 400);
    const both = await Promise.all([review('org', 'approved'), review('vol', 'approved')]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    assert.deepEqual(balance(w, 'ann'), [200, 200]);
  });

  test(`[${stage}] AWS events: one proof per member and event`, async () => {
    const w = world({ POINTS_STAGE: stage });
    w.db.seed(T.users, organiser(), member('ann'), member('bob')).seed(T.events, { id: 'e1', title: 'Summit', points: 200 }, { id: 'e2', title: 'Community Day', points: 50 });
    const call = w.load('aws-events-crud');
    const send = (as, id = 'e1') => call('POST', `/aws-events/${id}/submissions`, { as, body: { photoUrl: 'https://proof' }, resource: '/aws-events/{id}/submissions', params: { id } });
    const review = (id, status) => call('POST', `/aws-events/submissions/${id}/review`, { as: 'org', body: { status }, resource: '/aws-events/submissions/{id}/review', params: { id } });
    const mine = async (as) => (await call('GET', '/aws-events/submissions/mine', { as, resource: '/aws-events/submissions/mine' })).json.map((s) => [s.eventId, s.status]).sort();

    // Two at the same moment: one gets through.
    const both = await Promise.all([send('ann'), send('ann')]);
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
    assert.equal((await send('bob')).status, 201);
    assert.equal((await send('ann', 'e2')).status, 201);
    assert.deepEqual(await mine('ann'), [['e1', 'pending'], ['e2', 'pending']]);
    assert.deepEqual(await mine('bob'), [['e1', 'pending']]);
    const pending = await call('GET', '/aws-events/submissions/pending', { as: 'org', resource: '/aws-events/submissions/pending' });
    assert.equal(pending.json.length, 3);

    // A rejected proof can be replaced; an approved one can't.
    const first = both.find((r) => r.status === 201).json.id;
    assert.equal((await review(first, 'rejected')).status, 200);
    const second = await send('ann');
    assert.equal(second.status, 201);
    assert.equal((await review(first, 'approved')).status, 409);
    assert.equal((await review(second.json.id, 'approved')).status, 200);
    assert.equal((await send('ann')).status, 409);
    assert.deepEqual(balance(w, 'ann'), [200, 200]);
  });

  test(`[${stage}] AWS events: repeats sent before places were held are paid once`, async () => {
    const w = world({ POINTS_STAGE: stage });
    const old = (id, userId, status) => ({ id, eventId: 'e1', userId, status, submittedAt: '2026-01-01T00:00:00.000Z' });
    w.db.seed(T.users, organiser(), volunteer(), member('ann'), member('bob')).seed(T.events, { id: 'e1', title: 'Summit', points: 200 })
      .seed(T.eventSubs, old('a1', 'ann', 'pending'), old('a2', 'ann', 'pending'), old('b1', 'bob', 'approved'), old('b2', 'bob', 'pending'));
    const call = w.load('aws-events-crud');
    const review = (id, status, as = 'org') => call('POST', `/aws-events/submissions/${id}/review`, { as, body: { status }, resource: '/aws-events/submissions/{id}/review', params: { id } });
    assert.equal((await call('POST', '/aws-events/e1/submissions', { as: 'ann', body: {}, resource: '/aws-events/{id}/submissions', params: { id: 'e1' } })).status, 409);
    const both = await Promise.all([review('a1', 'approved'), review('a2', 'approved', 'vol')]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    assert.deepEqual(balance(w, 'ann'), [200, 200]);
    const spare = both[0].status === 200 ? 'a2' : 'a1';
    assert.equal((await review(spare, 'rejected')).status, 200);
    assert.equal((await call('POST', '/aws-events/e1/submissions', { as: 'ann', body: {}, resource: '/aws-events/{id}/submissions', params: { id: 'e1' } })).status, 409);
    assert.equal((await review('b2', 'approved')).status, 409);
    assert.deepEqual(balance(w, 'bob'), [0, 0]);
  });
}
