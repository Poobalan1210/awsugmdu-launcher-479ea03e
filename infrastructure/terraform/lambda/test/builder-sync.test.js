// The weekly read of the Builder Center feed, against a feed with the real one's rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const { world, T } = require('./harness');

const articles = Array.from({ length: 45 }, (_, i) => ({ articleId: `/content/${String(i).padStart(27, 'a')}`, author: { alias: `author${i}` }, title: `Article ${i}`, likesCount: i, status: 'live' }));
/** At most 20 articles a page, as the real feed answers since December 2026. */
function feed(asked) {
  global.fetch = async (url) => {
    const q = new URL(url).searchParams; const size = Number(q.get('pageSize')); const from = Number(q.get('cursor') || 0);
    asked.push(size);
    if (!(size >= 1 && size <= 20)) return { ok: false, status: 400, json: async () => ({}) };
    const next = from + size;
    return { ok: true, status: 200, json: async () => ({ articles: articles.slice(from, next), cursor: next < articles.length ? String(next) : null }) };
  };
}
const context = (ms) => ({ getRemainingTimeInMillis: () => ms, invokedFunctionArn: 'arn:sync:live' });
const state = (w) => w.db.all(T.builder).find((i) => i.runId);

test('the sync reads every page of the feed', async () => {
  const w = world(); const { module } = w.load('builder-center-crud'); const asked = [];
  feed(asked);
  const r = await module.handler({ task: 'sync' }, context(900000));
  assert.equal(r.done, true);
  assert.equal(asked.length, 3);
  assert.equal(w.db.all(T.feed).length, 45);
  assert.equal(state(w).status, 'done');
});

test('a sync that runs out of time continues in a new run', async () => {
  const w = world(); const { module } = w.load('builder-center-crud'); const asked = [];
  feed(asked);
  let left = 2;
  const r = await module.handler({ task: 'sync' }, { ...context(0), getRemainingTimeInMillis: () => (left-- > 0 ? 900000 : 1000) });
  assert.equal(r.continued, true);
  const next = JSON.parse(Buffer.from(w.sent.find((s) => s.kind === 'Invoke').input.Payload).toString());
  assert.equal((await module.handler(next, context(900000))).done, true);
  assert.equal(asked.length, 3, 'no page is read twice');
  assert.equal(w.db.all(T.feed).length, 45);
});

test('a failed sync is recorded and counts as a failed run', async () => {
  const w = world(); const { module } = w.load('builder-center-crud');
  global.fetch = async () => ({ ok: false, status: 400, json: async () => ({}) });
  await assert.rejects(module.handler({ task: 'sync' }, context(900000)), /answered 400/);
  assert.equal(state(w).status, 'failed');
});
