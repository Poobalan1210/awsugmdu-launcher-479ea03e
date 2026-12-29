// The other tests are only as good as the fake database, so check it first.
const test = require('node:test');
const assert = require('node:assert/strict');
const { FakeDynamo } = require('./fake-dynamo');

class UpdateCommand { constructor(i) { this.input = i; } }
class TransactWriteCommand { constructor(i) { this.input = i; } }
class QueryCommand { constructor(i) { this.input = i; } }
const db = () => new FakeDynamo({ t: { hash: 'id' }, r: { hash: 'h', range: 's' } }).seed('t', { id: 'a', n: 1, tags: ['x'], deep: [{ id: 'd0', l: [] }] });
const update = (d, input) => d.send(new UpdateCommand({ TableName: 't', Key: { id: 'a' }, ReturnValues: 'ALL_NEW', ...input }));

test('updates read the item as it was before the update', async () => {
  const r = await update(db(), { UpdateExpression: 'SET n = n + :1, m = n REMOVE tags[0]', ExpressionAttributeValues: { ':1': 1 } });
  assert.deepEqual(r.Attributes, { id: 'a', n: 2, m: 1, tags: [], deep: [{ id: 'd0', l: [] }] });
});
test('nested paths, list_append and conditions on list elements', async () => {
  const r = await update(db(), {
    UpdateExpression: 'SET deep[0].l = list_append(deep[0].l, :v)', ConditionExpression: 'deep[0].id = :d AND NOT contains(deep[0].l, :u)',
    ExpressionAttributeValues: { ':v': ['u'], ':u': 'u', ':d': 'd0' },
  });
  assert.deepEqual(r.Attributes.deep, [{ id: 'd0', l: ['u'] }]);
});
test('rejects reserved words, unused values and missing attributes', async () => {
  await assert.rejects(update(db(), { UpdateExpression: 'SET status = :s', ExpressionAttributeValues: { ':s': 1 } }), /reserved/);
  await assert.rejects(update(db(), { UpdateExpression: 'SET n = :s', ExpressionAttributeValues: { ':s': 1, ':x': 1 } }), /unused/);
  await assert.rejects(update(db(), { UpdateExpression: 'SET n = nope + :s', ExpressionAttributeValues: { ':s': 1 } }), /does not exist/);
  await assert.rejects(update(db(), { UpdateExpression: 'SET tags = :s, tags[0] = :s', ExpressionAttributeValues: { ':s': 1 } }), /overlap/);
});
test('a transaction is all or nothing', async () => {
  const d = db();
  await assert.rejects(d.send(new TransactWriteCommand({ TransactItems: [
    { Put: { TableName: 't', Item: { id: 'b' } } },
    { Put: { TableName: 't', Item: { id: 'a' }, ConditionExpression: 'attribute_not_exists(id)' } },
  ] })), (e) => e.CancellationReasons[0].Code === 'None' && e.CancellationReasons[1].Code === 'ConditionalCheckFailed');
  assert.equal(d.item('t', 'b'), undefined);
});
test('queries need the key, sort by the range key and page', async () => {
  const d = db().seed('r', { h: '1', s: 'b' }, { h: '1', s: 'a' }, { h: '1', s: 'c' }, { h: '2', s: 'a' });
  const q = (i) => d.send(new QueryCommand({ TableName: 'r', KeyConditionExpression: 'h = :h', ExpressionAttributeValues: { ':h': '1' }, ...i }));
  const first = await q({ Limit: 2 });
  assert.deepEqual(first.Items.map((i) => i.s), ['a', 'b']);
  assert.deepEqual((await q({ ExclusiveStartKey: first.LastEvaluatedKey })).Items.map((i) => i.s), ['c']);
  await assert.rejects(q({ KeyConditionExpression: 'x = :h' }), /key schema/);
});
