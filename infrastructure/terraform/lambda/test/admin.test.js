// What organisers do in Admin: cancel orders, correct points, move sprints, manage AWS events.
const test = require('node:test');
const assert = require('node:assert/strict');
const { world, T, organiser, volunteer, member } = require('./harness');

const balance = (w, id) => { const u = w.db.item(T.users, id); return [u.points, u.redeemablePoints]; };
const at = async (iso, run) => {
  const Real = Date;
  const ms = Real.parse(iso);
  global.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [ms])); } static now() { return ms; } };
  try { return await run(); } finally { global.Date = Real; }
};

for (const stage of ['dual', 'read-new', 'new']) {
  const name = (s) => `[${stage}] ${s}`;
  const status = (call, id, body, as = 'org') => call('PATCH', `/store/orders/${id}/status`, { as, body, params: { id } });

  test(name('store: cancelling returns the points and the stock once'), async () => {
    const w = world({ POINTS_STAGE: stage });
    w.db.seed(T.users, organiser(), member('ann', { points: 300, redeemablePoints: 300 }))
      .seed(T.items, { id: 'i', name: 'Mug', points: 100, inStock: true, itemType: 'physical', quantity: 1 });
    const call = w.load('store-crud');
    const bought = await call('POST', '/store/items/i/redeem', { as: 'ann', body: { fulfillmentMethod: 'pickup', shippingAddress: { name: 'Ann', phone: '9876543210' } }, params: { id: 'i' } });
    assert.equal(bought.status, 200, bought.res.body);
    const { id } = bought.json.order;
    assert.deepEqual([balance(w, 'ann'), w.db.item(T.items, 'i').quantity, w.db.item(T.items, 'i').inStock], [[300, 200], 0, false]);
    assert.equal((await status(call, id, { status: 'cancelled' }, 'ann')).status, 403);
    const both = await Promise.all([status(call, id, { status: 'cancelled' }), status(call, id, { status: 'cancelled' })]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    assert.deepEqual([balance(w, 'ann'), w.db.item(T.items, 'i').quantity, w.db.item(T.items, 'i').inStock], [[300, 300], 1, true]);
    assert.equal(w.db.item(T.orders, id).refundedPoints, 100);
    assert.equal((await status(call, id, { status: 'processing' })).status, 409, 'it stays cancelled');
    assert.equal((await call('PATCH', `/store/orders/${id}/assign-code`, { as: 'org', body: { code: 'X' }, params: { id } })).status, 409);
    assert.equal(w.db.item(T.orders, id).status, 'cancelled');
    assert.equal((await status(call, 'nope', { status: 'cancelled' })).status, 404);
    assert.equal((await status(call, 'nope', { status: 'processing' })).status, 404);
  });

  test(name('store: prizes and organisers\' orders give no points back, and sent ones can\'t be cancelled'), async () => {
    const w = world({ POINTS_STAGE: stage });
    const order = (id, extra) => ({ id, userId: 'ann', itemId: 'i', itemName: 'Mug', itemType: 'physical', points: 100, status: 'pending', ...extra });
    w.db.seed(T.users, organiser(), member('ann', { points: 300, redeemablePoints: 50 }))
      .seed(T.items, { id: 'i', name: 'Mug', points: 100, inStock: false, itemType: 'physical', quantity: 4 })
      .seed(T.orders, order('prize', { prizeCode: 'P' }), order('sent', { status: 'completed' }), order('gone', { userId: 'left' }), order('noitem', { itemId: 'deleted' }));
    const call = w.load('store-crud');
    assert.equal((await status(call, 'prize', { status: 'cancelled' })).json.refundedPoints, 0);
    assert.equal((await status(call, 'sent', { status: 'cancelled' })).status, 409);
    const made = await call('POST', '/store/orders', { as: 'org', body: { userId: 'ann', itemId: 'i', itemName: 'Mug', itemType: 'physical', points: 100 } });
    assert.equal((await status(call, made.json.id, { status: 'cancelled' })).status, 200);
    assert.deepEqual(balance(w, 'ann'), [300, 50]);
    assert.equal((await status(call, 'gone', { status: 'cancelled' })).status, 200, 'the member deleted their account');
    assert.deepEqual([w.db.item(T.items, 'i').quantity, w.db.item(T.items, 'i').inStock], [7, false], 'an item taken off sale stays off sale');
    assert.equal((await status(call, 'noitem', { status: 'cancelled' })).status, 200);
    assert.deepEqual(balance(w, 'ann'), [300, 150]);
  });

  test(name('spotlight: an organiser can correct the points of an approved entry'), async () => {
    const w = world({ POINTS_STAGE: stage });
    w.db.seed(T.users, organiser(), volunteer(), member('ann'))
      .seed(T.spotlight, { id: 's', userId: 'ann', title: 'Work', status: 'pending', submittedAt: '2026-01-01T00:00:00.000Z' });
    const call = w.load('spotlight-crud');
    const review = (as, points, state = 'approved') => call('POST', '/spotlight/s/review', { as, body: { status: state, points } });
    assert.equal((await review('org', 0)).status, 200);
    const { reviewedAt } = w.db.item(T.spotlight, 's');
    assert.equal((await review('vol', 50)).status, 400, 'organisers only');
    assert.equal((await review('org', undefined)).status, 400);
    assert.equal((await review('org', -5)).status, 400);
    assert.equal((await review('org', 0, 'rejected')).status, 400);
    const both = await Promise.all([review('org', 50), review('org', 50)]);
    assert.ok(both.every((r) => [200, 409].includes(r.status)));
    assert.deepEqual(balance(w, 'ann'), [50, 50]);
    assert.equal((await review('org', 20)).json.submission.points, 20);
    assert.deepEqual(balance(w, 'ann'), [20, 20]);
    assert.equal(w.db.item(T.spotlight, 's').reviewedAt, reviewedAt, 'it is listed no longer than before');
    // Points already spent are not taken below zero.
    w.db.seed(T.users, { ...w.db.item(T.users, 'ann'), redeemablePoints: 5 });
    assert.equal((await review('org', 0)).status, 200);
    assert.deepEqual(balance(w, 'ann'), [0, 0]);
  });
}

test('AWS events: edited safely, and not deleted while proofs wait', async () => {
  const w = world();
  w.db.seed(T.users, organiser(), member('ann')).seed(T.events, { id: 'e1', title: 'Summit', date: '2026-04-29', points: 20 })
    .seed(T.eventSubs, { id: 'p1', eventId: 'e1', userId: 'ann', status: 'pending', submittedAt: 'x' }, { id: 'p2', eventId: 'gone', userId: 'ann', status: 'pending', submittedAt: 'x' });
  const call = w.load('aws-events-crud');
  const one = (method, id, body) => call(method, `/aws-events/${id}`, { as: 'org', body, resource: '/aws-events/{id}', params: { id } });
  const review = (id, status) => call('POST', `/aws-events/submissions/${id}/review`, { as: 'org', body: { status }, resource: '/aws-events/submissions/{id}/review', params: { id } });
  assert.deepEqual((await one('PUT', 'e1', { points: 30, createdAt: 'never' })).json, { id: 'e1', title: 'Summit', date: '2026-04-29', points: 30 });
  assert.equal((await one('PUT', 'e1', { points: -1 })).status, 400);
  assert.equal((await one('PUT', 'e1', {})).status, 400);
  assert.equal((await one('PUT', 'missing', { title: 'x' })).status, 404);
  assert.equal(w.db.item(T.events, 'missing'), undefined);
  const refused = await one('DELETE', 'e1');
  assert.deepEqual([refused.status, refused.json.message], [409, '1 proof is still waiting for this event. Review it first.']);
  assert.equal((await review('p1', 'approved')).status, 200);
  assert.deepEqual(balance(w, 'ann'), [30, 30]);
  assert.equal((await one('DELETE', 'e1')).status, 200);
  assert.equal((await review('p2', 'approved')).status, 409, 'its points are not known');
  assert.equal((await review('p2', 'rejected')).status, 200);
});

test('sprints last from midnight to midnight in India, and can be moved', async () => {
  const w = world();
  w.db.seed(T.users, organiser()).seed(T.sprints, { id: 's1', title: 'S', startDate: '2026-12-01', endDate: '2026-12-31', status: 'upcoming', sessions: [], updatedAt: 'x' });
  const call = w.load('sprints-crud');
  const now = async (iso) => at(iso, async () => (await call('GET', '/sprints/s1')).json.sprint.status);
  assert.equal(await now('2026-11-30T23:59:00+05:30'), 'upcoming');
  assert.equal(await now('2026-12-01T00:01:00+05:30'), 'active');
  assert.equal(await now('2026-12-31T23:59:00+05:30'), 'active');
  assert.equal(await now('2027-01-01T00:01:00+05:30'), 'completed');
  await at('2027-01-01T00:01:00+05:30', async () => {
    const move = (body) => call('PUT', '/sprints/s1', { as: 'org', body });
    assert.equal((await move({ startDate: '2027-02-01' })).status, 400, 'it would end before it starts');
    const moved = await move({ startDate: '2027-01-01', endDate: '2027-01-31' });
    assert.deepEqual([moved.status, moved.json.sprint.startDate, moved.json.sprint.endDate, moved.json.sprint.status], [200, '2027-01-01', '2027-01-31', 'active']);
    assert.equal((await move({ title: 'T' })).json.sprint.endDate, '2027-01-31');
  });
});
