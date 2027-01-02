// Lists are read to the last page, and unexpected errors keep their details.
const test = require('node:test');
const assert = require('node:assert/strict');
const { world, T, organiser } = require('./harness');

test('store: every order and item is listed, not only the first page', async () => {
  const w = world();
  w.db.seed(T.users, organiser())
    .seed(T.orders, { id: 'o1', userId: 'a' }, { id: 'o2', userId: 'a' }, { id: 'o3', userId: 'b' })
    .seed(T.items, { id: 'i1', name: 'Mug' }, { id: 'i2', name: 'Cap' });
  w.db.pageSize = 1;
  const call = w.load('store-crud');
  assert.equal((await call('GET', '/store/orders', { as: 'org' })).json.length, 3);
  assert.equal((await call('GET', '/store/items')).json.length, 2);
});

test('an unexpected error is not described to the caller', async () => {
  const w = world();
  w.db.scan = w.db.send = async () => { throw new Error('secret-table does not exist'); };
  const call = w.load('store-crud');
  const r = await call('GET', '/store/items');
  assert.equal(r.status, 500);
  assert.deepEqual(r.json, { message: 'Something went wrong. Please try again.' });
});

test('a message written for the caller still reaches them', () => {
  const { safeMessage, GENERIC } = require('../shared/errors');
  assert.equal(safeMessage(Object.assign(new Error('Please try again.'), { expose: true })), 'Please try again.');
  assert.equal(safeMessage(Object.assign(new Error('Posting is paused'), { statusCode: 503 })), 'Posting is paused');
  assert.equal(safeMessage(new Error('internal detail')), GENERIC);
});
