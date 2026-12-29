const test = require('node:test');
const assert = require('node:assert/strict');
const { world, T, organiser, member } = require('./harness');

const circle = (extra = {}) => ({ id: 'c1', name: 'General', level: 'General', description: 'd', owners: ['own'], members: ['own'], messages: [], scheduledSessions: [], updatedAt: 'x', ...extra });
const message = (id, userId, extra = {}) => ({ id, groupId: 'c1', userId, userName: userId, content: id, createdAt: `2026-01-01T00:00:0${id.slice(-1)}.000Z`, replies: [], likes: 0, likedBy: [], ...extra });
const people = [organiser(), member('own'), member('ann'), member('bob'), member('cat')];

// The API must behave the same wherever messages are stored.
for (const posts of ['old', 'new']) {
  for (const registrations of ['dual', 'read-new', 'new']) {
    const setUp = async (extra) => {
      const w = world({ POSTS_STAGE: posts, REGISTRATIONS_STAGE: registrations });
      w.db.seed(T.users, ...people).seed(T.circles, circle(extra));
      w.db.seed(T.registrations, { eventKey: 'circle#c1', userId: 'own', registeredAt: '0' });
      return { w, call: w.load('circles-crud') };
    };
    const name = (s) => `[posts ${posts}, registrations ${registrations}] ${s}`;

    test(name('posting, replying, liking and deleting'), async () => {
      const { call } = await setUp();
      const posted = await call('POST', '/circles/c1/messages', { as: 'ann', body: { content: 'hello', userId: 'bob', userName: 'Fake', isPinned: true } });
      assert.equal(posted.status, 201);
      const { message: m } = posted.json;
      assert.deepEqual([m.userId, m.userName, m.isPinned], ['ann', 'Name ann', false], 'the author is the caller, and members cannot pin');
      const at = `/circles/c1/messages/${m.id}`;
      const r = await call('POST', `${at}/replies`, { as: 'bob', body: { content: 'hi' } });
      assert.equal(r.status, 201);
      const reply = r.json.reply.id;
      assert.equal((await call('POST', `${at}/replies/${reply}/like`, { as: 'ann' })).json.liked, true);
      assert.equal((await call('POST', `${at}/like`, { as: 'bob' })).json.liked, true);
      assert.equal((await call('POST', `${at}/like`, { as: 'cat' })).json.liked, true);
      const unliked = await call('POST', `${at}/like`, { as: 'bob' });
      assert.equal(unliked.json.liked, false);
      const [seen] = unliked.json.group.messages;
      assert.deepEqual([seen.likes, seen.likedBy, seen.replies[0].likes, seen.replies[0].likedBy], [1, ['cat'], 1, ['ann']]);

      assert.equal((await call('PUT', at, { as: 'bob', body: { content: 'x' } })).status, 403);
      assert.equal((await call('PUT', at, { as: 'ann', body: { isPinned: true } })).status, 403);
      assert.equal((await call('PUT', at, { as: 'own', body: { isPinned: true } })).json.group.messages[0].isPinned, true);
      assert.equal((await call('PUT', at, { as: 'ann', body: { content: 'edited' } })).json.group.messages[0].content, 'edited');
      assert.equal((await call('DELETE', `${at}/replies/${reply}`, { as: 'ann' })).status, 403);
      assert.equal((await call('DELETE', `${at}/replies/${reply}`, { as: 'org' })).json.group.messages[0].replies.length, 0);
      assert.equal((await call('DELETE', at, { as: 'ann' })).json.group.messageCount, 0);
      assert.equal((await call('POST', `${at}/like`, { as: 'ann' })).status, 404);
    });

    test(name('twenty people acting at once lose nothing'), async () => {
      const { w, call } = await setUp();
      const ids = Array.from({ length: 20 }, (_, i) => `m${i}`);
      w.db.seed(T.users, ...ids.map((i) => member(i)));
      const { message: m } = (await call('POST', '/circles/c1/messages', { as: 'ann', body: { content: 'x' } })).json;
      const results = await Promise.all(ids.flatMap((u) => [
        call('POST', `/circles/c1/messages/${m.id}/replies`, { as: u, body: { content: u } }),
        call('POST', '/circles/c1/join', { as: u }),
        call('POST', '/circles/c1/messages', { as: u, body: { content: u } }),
      ]));
      assert.ok(results.every((r) => r.status < 300), JSON.stringify(results.find((r) => r.status >= 300)?.json));
      const { group } = (await call('GET', '/circles/c1', { as: 'ann' })).json;
      assert.equal(group.messages.length, 21);
      assert.equal(group.messages.find((x) => x.id === m.id).replies.length, 20);
      assert.equal(new Set(group.members).size, 21);
      assert.equal(group.members.length, 21);
    });

    test(name('messages are for signed-in members only'), async () => {
      const { call } = await setUp();
      await call('POST', '/circles/c1/messages', { as: 'ann', body: { content: 'secret' } });
      for (const url of ['/circles/c1', '/circles', '/circles?view=summary']) {
        const r = await call('GET', url);
        assert.equal(r.status, 200);
        assert.ok(!r.res.body.includes('secret'), url);
        assert.equal((r.json.group || r.json.groups[0]).messageCount, 1);
      }
      assert.equal((await call('POST', '/circles/c1/messages', { body: { content: 'x' } })).status, 401);
    });

    test(name('leaving, and joining twice'), async () => {
      const { call } = await setUp();
      assert.deepEqual((await call('POST', '/circles/c1/join', { as: 'ann' })).json.group.members, ['own', 'ann']);
      assert.equal((await call('POST', '/circles/c1/join', { as: 'ann' })).status, 400);
      assert.equal((await call('POST', '/circles/c1/leave', { as: 'own' })).status, 400);
      assert.deepEqual((await call('POST', '/circles/c1/leave', { as: 'ann' })).json.group.members, ['own']);
    });
  }

  test(`[posts ${posts}] pages through messages, with pinned ones first`, async () => {
    const w = world({ POSTS_STAGE: posts });
    const all = Array.from({ length: 7 }, (_, i) => message(`msg-${i}`, 'ann', { isPinned: i === 1 }));
    w.db.seed(T.users, ...people).seed(T.circles, circle({ messages: posts === 'old' ? all : [], messageCount: 7 }));
    if (posts === 'new') for (const { replies, likedBy, ...m } of all) w.db.seed(T.posts, { ...m, threadKey: 'circle#c1', postKey: m.id, ...(m.isPinned ? { pinnedIn: 'circle#c1' } : {}) });
    const call = w.load('circles-crud');
    const ids = (r) => r.json.group.messages.map((m) => m.id);
    const first = await call('GET', '/circles/c1?limit=3', { as: 'ann' });
    assert.deepEqual(ids(first), ['msg-1', 'msg-4', 'msg-5', 'msg-6']);
    const second = await call('GET', `/circles/c1?limit=3&before=${first.json.group.olderThan}`, { as: 'ann' });
    assert.deepEqual(ids(second), ['msg-1', 'msg-2', 'msg-3']);
    const third = await call('GET', `/circles/c1?limit=3&before=${second.json.group.olderThan}`, { as: 'ann' });
    assert.deepEqual(ids(third), ['msg-0']);
    assert.equal(third.json.group.olderThan, null);
    assert.equal(ids(await call('GET', '/circles/c1', { as: 'ann' })).length, 7);
  });
}

test('while messages are being moved, reading works and posting says why not', async () => {
  const w = world({ POSTS_STAGE: 'paused' });
  w.db.seed(T.users, ...people).seed(T.circles, circle({ messages: [message('msg-1', 'ann')] }));
  const call = w.load('circles-crud');
  assert.equal((await call('GET', '/circles/c1', { as: 'ann' })).json.group.messages.length, 1);
  const r = await call('POST', '/circles/c1/messages', { as: 'ann', body: { content: 'x' } });
  assert.equal(r.status, 503);
  assert.match(r.json.error, /paused/);
});

test('sessions are for circle owners and organisers', async () => {
  const w = world();
  w.db.seed(T.users, ...people).seed(T.circles, circle());
  const call = w.load('circles-crud');
  const body = { title: 't', description: 'd', date: '2026-01-01', time: '10:00', hostId: 'h', hostName: 'H' };
  assert.equal((await call('POST', '/circles/c1/sessions', { as: 'ann', body })).status, 403);
  const made = await call('POST', '/circles/c1/sessions', { as: 'own', body });
  assert.equal(made.status, 201);
  assert.equal((await call('DELETE', `/circles/c1/sessions/${made.json.session.id}`, { as: 'org' })).json.group.scheduledSessions.length, 0);
});
