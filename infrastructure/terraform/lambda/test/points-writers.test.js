const test = require('node:test');
const assert = require('node:assert/strict');
const { world, token, T, organiser, volunteer, member } = require('./harness');

const balance = (w, id) => { const u = w.db.item(T.users, id); return [u.points, u.redeemablePoints]; };
/** A balance always equals its ledger rows plus what the member started with. */
const ledgerSum = (w, id) => w.db.all(T.ledger).filter((r) => r.userId === id).reduce(([p, s], r) => [p + r.points, s + r.spendable], [0, 0]);
const rich = (id, points = 100, extra = {}) => member(id, { points, redeemablePoints: points, ...extra });

for (const stage of ['dual', 'read-new', 'new']) {
  const name = (s) => `[${stage}] ${s}`;
  const env = { POINTS_STAGE: stage, REGISTRATIONS_STAGE: stage };

  test(name('store: two redeems at once cannot spend the same points or take the same code'), async () => {
    const w = world(env);
    w.db.seed(T.users, organiser(), rich('ann'), rich('bob', 100, { redeemablePoints: undefined }))
      .seed(T.items, { id: 'i', name: 'Voucher', points: 60, inStock: true, itemType: 'virtual', availableCodes: ['A', 'B', 'C'] });
    const call = w.load('store-crud');
    const redeem = (as, body = {}) => call('POST', '/store/items/i/redeem', { as, body, params: { id: 'i' } });
    assert.equal((await redeem(undefined)).status, 401);
    assert.equal((await redeem('ann', { userId: 'bob' })).status, 403);
    const tries = await Promise.all([redeem('ann'), redeem('ann')]);
    assert.equal(tries.filter((r) => r.status === 200).length, 1);
    assert.equal((await redeem('bob')).status, 200);
    assert.deepEqual([balance(w, 'ann'), balance(w, 'bob')], [[100, 40], [100, 40]]);
    assert.deepEqual(ledgerSum(w, 'ann'), [0, -60]);
    assert.equal((await redeem('ann')).status, 400);
    const orders = w.db.all(T.orders);
    assert.deepEqual([orders.length, new Set(orders.map((o) => o.code)).size, w.db.item(T.items, 'i').availableCodes.length], [2, 2, 1]);

    assert.doesNotMatch((await call('GET', '/store/items')).res.body, /availableCodes":\[/);
    assert.match((await call('GET', '/store/items', { as: 'org' })).res.body, /"C"/);
    assert.equal((await call('GET', '/store/items', { as: token('org', { exp: 1 }) })).status, 401, 'an expired admin is told to sign in');
    assert.equal((await call('GET', '/store/orders?userId=bob', { as: 'ann' })).status, 403);
    assert.equal((await call('GET', '/store/orders', { as: 'ann' })).json.length ?? (await call('GET', '/store/orders', { as: 'ann' })).json.orders.length, 1);
    assert.equal((await call('POST', '/store/items', { as: 'ann', body: {} })).status, 403);
  });

  test(name('hackathon: every member is paid once, revised exactly, and taken back when removed'), async () => {
    const w = world(env);
    w.db.seed(T.users, organiser(), member('jud', { roles: [{ role: 'judge' }] }), rich('ann', 0), rich('bob', 0), rich('cat', 0))
      .seed(T.hackathons, { id: 'h', title: 'H', status: 'active' })
      .seed(T.teams, { id: 't', hackathonId: 'h', leadUserId: 'ann', members: ['ann', 'bob', 'gone'].map((userId) => ({ userId })) })
      .seed(T.hackSubs, { id: 's', hackathonId: 'h', kind: 'team', teamId: 't', userId: 'ann', status: 'pending', points: 0 });
    const call = w.load('hackathons-crud');
    const at = '/hackathons/h/submissions/s';
    const review = (as, body) => call('PUT', at, { as, body });
    assert.equal((await review('cat', { status: 'approved', points: 5 })).status, 403);
    const both = await Promise.all([review('jud', { status: 'approved', points: 50 }), review('org', { status: 'approved', points: 50 })]);
    assert.deepEqual(both.map((r) => r.status), [200, 200], JSON.stringify(both.map((r) => r.json)));
    assert.deepEqual(['ann', 'bob', 'cat'].map((u) => balance(w, u)), [[50, 50], [50, 50], [0, 0]]);
    assert.deepEqual(both[1].json.recipients, ['ann', 'bob']);
    assert.equal((await review('org', { status: 'approved', points: 80 })).status, 200);
    assert.deepEqual(balance(w, 'bob'), [80, 80]);
    // Bob has since spent most of it: taking it back stops at zero.
    w.db.seed(T.users, { ...w.db.item(T.users, 'bob'), redeemablePoints: 10 });
    assert.equal((await review('org', { status: 'rejected', points: 80 })).status, 200);
    assert.deepEqual([balance(w, 'ann'), balance(w, 'bob')], [[0, 0], [0, 0]]);
    await review('org', { status: 'approved', points: 30 });
    assert.equal((await call('DELETE', at, { as: 'org' })).status, 200);
    assert.deepEqual([balance(w, 'ann'), balance(w, 'bob')], [[0, 0], [0, 0]]);
    assert.equal(w.db.item(T.hackSubs, 's'), undefined);
    assert.deepEqual(ledgerSum(w, 'ann'), [0, 0]);
  });

  test(name('campaign prize: adds to the total, never to what can be spent'), async () => {
    const w = world(env);
    const prize = { code: 'KU-1', tier: 'stickers', item: 'Sticker sheet', points: 150, place: 40, status: 'issued', itemId: 'st' };
    w.db.seed(T.users, rich('ann', 20, { redeemablePoints: undefined })).seed(T.items, { id: 'st', name: 'Stickers', quantity: 5, inStock: true, points: 150 })
      .seed(T.participation, { campaignId: 'kiro-university', userId: 'ann', prize });
    const call = w.load('campaign-crud');
    const body = { fulfillmentMethod: 'pickup', shippingAddress: { name: 'Ann', phone: '9876543210' } };
    const claim = (as) => call('POST', '/campaign/kiro-university/prize/claim', { as, body });
    assert.equal((await claim(undefined)).status, 401);
    assert.equal((await claim('bob')).status, 404);
    const both = await Promise.all([claim('ann'), claim('ann')]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], JSON.stringify(both.map((r) => r.json)));
    assert.deepEqual([balance(w, 'ann'), w.db.all(T.orders).length, w.db.item(T.items, 'st').quantity], [[170, 20], 1, 4]);
  });

  test(name('Builder Center: several articles at once, on a profile from before redeemable points'), async () => {
    const w = world(env);
    const ids = ['3AAAAAAAAAAAAAAAAAAAAAAAAA1', '3AAAAAAAAAAAAAAAAAAAAAAAAA2', '3AAAAAAAAAAAAAAAAAAAAAAAAA3'];
    w.db.seed(T.users, rich('ann', 100, { redeemablePoints: undefined }))
      .seed(T.builder, { userId: '__settings__', itemKey: 'config', claimsOpen: true, pointsPerArticle: 50 },
        ...ids.map((contentId) => ({ userId: 'ann', itemKey: `article#${contentId}`, kind: 'article', contentId, title: 'Post', contentType: 'article', status: 'suggested' })));
    const r = await w.load('builder-center-crud')('POST', '/builder-center/me/claim', { as: 'ann', body: { contentIds: ids } });
    assert.deepEqual(r.json.results?.map((x) => x.status), ['claimed', 'claimed', 'claimed'], JSON.stringify(r.json));
    assert.deepEqual(balance(w, 'ann'), [250, 250]);
  });

  test(name('Builder Center: an article pays once, whoever claims it'), async () => {
    const w = world(env);
    const article = (userId) => ({ userId, itemKey: 'article#3AAAAAAAAAAAAAAAAAAAAAAAAA1', kind: 'article', contentId: '3AAAAAAAAAAAAAAAAAAAAAAAAA1', title: 'Post', contentType: 'article', status: 'suggested', url: 'https://builder.aws.com/content/a1' });
    w.db.seed(T.users, organiser(), rich('ann', 0), rich('bob', 0))
      .seed(T.builder, { userId: '__settings__', itemKey: 'config', claimsOpen: true, pointsPerArticle: 50 }, article('ann'), article('bob'));
    const call = w.load('builder-center-crud');
    const claim = (as) => call('POST', '/builder-center/me/claim', { as, body: { contentIds: ['3AAAAAAAAAAAAAAAAAAAAAAAAA1'] } });
    assert.equal((await claim(undefined)).status, 401);
    const all = await Promise.all([claim('ann'), claim('ann'), claim('bob')]);
    assert.ok(all.every((r) => r.status === 200), JSON.stringify(all.map((r) => r.json)));
    const [ann, bob] = [balance(w, 'ann'), balance(w, 'bob')];
    assert.equal(w.db.all(T.ledger).length, 1);
    assert.ok(ann[0] + bob[0] > 0 && ann[0] * bob[0] === 0, 'exactly one of them is paid');
    assert.equal((await call('PUT', '/builder-center/admin/settings', { as: 'ann', body: {} })).status, 403);
    assert.equal((await call('GET', '/builder-center/admin/settings', { as: 'org' })).status, 200);
  });
}

for (const [lambda, base, keys] of [
  ['colleges-crud', '/colleges', { table: T.colleges, one: 'college', many: 'colleges', idField: 'collegeId', lead: 'champsLead', user: 'champCollegeId' }],
  ['cloud-clubs-crud', '/cloud-clubs', { table: T.clubs, one: 'club', many: 'cloudClubs', idField: 'clubId', lead: 'clubLead', user: 'cloudClubId' }],
]) {
  test(`${lambda}: groups, tasks, work and points`, async () => {
    const w = world();
    w.db.seed(T.users, organiser(), volunteer(), member('ann'), member('bob'), member('cat'));
    const call = w.load(lambda);
    const group = { id: 'g', name: 'G', shortName: 'g', location: 'Madurai', [keys.lead]: 'Ann', [`${keys.lead}Id`]: 'ann' };
    assert.equal((await call('POST', base, { as: 'vol', body: group })).status, 403);
    const made = await call('POST', base, { as: 'org', body: group });
    assert.deepEqual([made.status, made.json[keys.one].members, made.json[keys.one].rank], [201, ['ann'], 1]);
    assert.equal((await call('POST', base, { as: 'org', body: group })).status, 409);
    assert.deepEqual([w.db.item(T.users, 'ann')[keys.user], w.db.item(T.users, 'ann').roles.map((r) => r.role)], ['g', ['champ']]);
    await Promise.all(['bob', 'ann', 'cat'].map((userId) => call('POST', `${base}/g/members`, { as: 'org', body: { userId } })));
    assert.equal((await call('DELETE', `${base}/g/members`, { as: 'org', body: { userId: 'cat' } })).json[keys.one].members.length, 2);

    const { task } = (await call('POST', `${base}/tasks`, { as: 'org', body: { title: 't', description: 'd', points: 10, category: 'event' } })).json;
    assert.equal(task.type, undefined);
    assert.equal((await call('GET', `${base}/tasks`)).json.tasks.length, 1);
    assert.equal((await call('GET', base)).json[keys.many].length, 1, 'tasks are not listed as groups');
    assert.equal((await call('GET', `${base}/${task.id}`)).status, 404);
    const sent = await call('POST', `${base}/g/tasks/${task.id}/submit`, { as: 'bob', body: { comments: 'done', submittedBy: 'ann', submittedByName: 'Fake' } });
    assert.deepEqual([sent.json.submission.submittedBy, sent.json.submission.submittedByName, sent.json.submission[keys.idField]], ['bob', 'Name bob', 'g']);
    const count = async (as) => (await call('GET', `${base}/submissions`, { as })).json.submissions?.length;
    assert.deepEqual([await count(undefined), await count('cat'), await count('ann'), await count('vol')], [undefined, 0, 1, 1]);

    const review = (as) => call('POST', `${base}/submissions/${sent.json.submission.id}/review`, { as, body: { status: 'approved', pointsAwarded: 25, reviewedBy: 'fake' } });
    assert.equal((await review('ann')).status, 403);
    const add = (points) => call('PUT', `${base}/g`, { as: 'org', body: { addPoints: { points, reason: 'r' } } });
    const all = await Promise.all([review('vol'), review('org'), add(5), add(7)]);
    assert.deepEqual(all.map((r) => r.status).sort(), [200, 200, 200, 409]);
    const g = (await call('GET', `${base}/g`)).json;
    assert.deepEqual([g.totalPoints, g.completedTasks.length, g.pointActivities.length], [37, 1, 2]);
    assert.equal(w.db.item(T.users, 'bob').activities.length, 1);
    assert.equal((await call('POST', `${base}/g/tasks`, { as: 'org', body: { taskId: task.id } })).status, 400);
    assert.equal((await call('POST', `${base}/g/assign-tasks`, { as: 'org', body: { taskIds: ['x'] } })).json[keys.one].assignedTaskIds.length, 1);
    assert.equal((await call('DELETE', `${base}/g`, { as: 'org' })).status, 200);
    assert.equal((await call('PUT', `${base}/g`, { as: 'org', body: { name: 'x' } })).status, 404);
  });
}
