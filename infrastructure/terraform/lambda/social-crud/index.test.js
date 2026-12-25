// Run with: npm test (in this folder). AWS is replaced by an in-memory table.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

let posts;
let users;
let emails;
let beforePut = null;
let invoked = [];
let lambdaDown = false;

class Command { constructor(input) { this.input = input; } }
const names = ['GetCommand', 'PutCommand', 'DeleteCommand', 'QueryCommand', 'ScanCommand'];
const commands = Object.fromEntries(names.map((n) => [n, { [n]: class extends Command {} }[n]]));

function checkRev(input) {
  if (!input.ConditionExpression) return;
  const key = input.Key?.id ?? input.Item.id;
  if (posts.get(key)?.rev !== input.ExpressionAttributeValues[':rev']) {
    throw Object.assign(new Error('condition'), { name: 'ConditionalCheckFailedException' });
  }
}
async function send(command) {
  const { input } = command;
  switch (command.constructor.name) {
    case 'GetCommand':
      return { Item: structuredClone(input.Key.userId ? users.get(input.Key.userId) : posts.get(input.Key.id)) };
    case 'PutCommand': {
      const hook = beforePut;
      beforePut = null;
      if (hook) await hook();
      checkRev(input);
      posts.set(input.Item.id, structuredClone(input.Item));
      return {};
    }
    case 'DeleteCommand': checkRev(input); posts.delete(input.Key.id); return {};
    case 'QueryCommand': {
      const [field] = Object.values(input.ExpressionAttributeNames);
      const [value] = Object.values(input.ExpressionAttributeValues);
      return { Items: [...posts.values()].filter((p) => p[field] === value).map((p) => structuredClone(p)) };
    }
    case 'ScanCommand': return { Items: [...users.values()] };
    default: throw new Error(command.constructor.name);
  }
}
const fakes = {
  '@aws-sdk/client-dynamodb': { DynamoDBClient: class {} },
  '@aws-sdk/lib-dynamodb': { ...commands, DynamoDBDocumentClient: { from: () => ({ send }) } },
  '@aws-sdk/client-lambda': {
    LambdaClient: class { async send(c) { if (lambdaDown) throw new Error('down'); invoked.push(JSON.parse(c.input.Payload)); } },
    InvokeCommand: Command,
  },
  '@aws-sdk/client-ses': {
    SESClient: class { async send(c) { emails.push(c.input); } },
    SendEmailCommand: Command,
  },
};
const load = Module._load;
Module._load = (request, ...rest) => fakes[request] || load(request, ...rest);

process.env.ADMIN_EMAILS = 'boss@example.com';
const { handleRequest, handler } = require('./index');

const as = (id) => ({ sub: id, email: users.get(id)?.email, email_verified: true });
async function call(who, method, path, body, query) {
  const r = await handleRequest({
    httpMethod: method,
    path: `/dev/social/${path}`,
    queryStringParameters: query || null,
    body: body === undefined ? null : JSON.stringify(body),
    verifiedClaims: who ? as(who) : null,
  });
  return { status: r.statusCode, ...JSON.parse(r.body) };
}
const full = {
  title: 'December meetup',
  channels: ['linkedin', 'instagram'],
  captions: { linkedin: 'Join us', instagram: 'Join us #aws' },
  images: [{ url: 'https://cdn.example.com/a.jpg', alt: 'Poster' }],
  tagNotes: '',
  scheduledAt: '2026-12-28T04:30:00.000Z',
};
const create = async (extra = {}) => (await call('team', 'POST', 'posts', { ...full, ...extra })).post;
const act = (who, post, action, body = {}) =>
  call(who, 'POST', `posts/${post.id}/${action}`, { version: post.version, ...body });
const sentTo = () => emails.map((e) => e.Destination.ToAddresses).flat().sort();

test.beforeEach(() => {
  posts = new Map();
  emails = [];
  beforePut = null;
  invoked = [];
  lambdaDown = false;
  const user = (userId, ...roles) => [userId, {
    userId, name: userId, email: `${userId}@example.com`, roles: roles.map((role) => ({ role })),
  }];
  users = new Map([
    user('lead', 'organiser'), user('lead2', 'admin'), user('team', 'social_media'),
    user('team2', 'judge', 'social_media'), user('member', 'member'), user('volunteer', 'volunteer'),
  ]);
});

test('only leads and the team get in', async () => {
  assert.equal((await call(null, 'GET', 'posts', undefined, { view: 'open' })).status, 401);
  for (const who of ['member', 'volunteer']) {
    assert.equal((await call(who, 'GET', 'posts', undefined, { view: 'open' })).status, 403);
    assert.equal((await call(who, 'POST', 'posts', full)).status, 403);
  }
  for (const who of ['lead', 'team', 'team2']) {
    assert.equal((await call(who, 'GET', 'posts', undefined, { view: 'open' })).status, 200);
  }
});

test('an unverified token is treated as signed out', async () => {
  const token = ['{"alg":"none"}', '{"sub":"lead"}', ''].map((s) => Buffer.from(s).toString('base64url')).join('.');
  const r = await handler({
    httpMethod: 'GET', path: '/social/posts', headers: { Authorization: `Bearer ${token}` }, verifiedClaims: { sub: 'lead' },
  });
  assert.equal(r.statusCode, 401);
});

test('draft to review to good to go to published', async () => {
  let post = await create();
  assert.equal(post.status, 'draft');
  assert.equal((await act('team', post, 'publish')).status, 409);

  post = (await act('team', post, 'submit')).post;
  assert.equal(post.status, 'in_review');
  assert.deepEqual(sentTo(), ['boss@example.com', 'lead2@example.com', 'lead@example.com']);
  assert.equal((await act('team', post, 'approve')).status, 403);
  assert.equal((await act('team', post, 'request-changes', { comment: 'x' })).status, 403);
  assert.equal((await act('team', post, 'publish')).status, 409);

  emails = [];
  post = (await act('lead', post, 'approve')).post;
  assert.equal(post.status, 'approved');
  assert.equal(post.approvedBy.id, 'lead');
  assert.deepEqual(sentTo(), ['team@example.com']);

  assert.equal((await act('team', post, 'publish', { links: { linkedin: 'javascript:alert(1)' } })).status, 400);
  post = (await act('team2', post, 'publish', { links: { linkedin: 'https://linkedin.com/x' } })).post;
  assert.equal(post.status, 'published');
  assert.deepEqual(post.links, { linkedin: 'https://linkedin.com/x' });
  assert.equal((await call('lead', 'PUT', `posts/${post.id}`, { ...full, version: post.version })).status, 409);

  post = (await act('team', post, 'unpublish')).post;
  assert.equal(post.status, 'approved');
  assert.equal(post.publishedAt, null);
});

test('status cannot be set through create or edit', async () => {
  const post = await create({ status: 'approved', approvedBy: { id: 'lead' } });
  assert.equal(post.status, 'draft');
  assert.equal(post.approvedBy, null);
  const edited = (await call('team', 'PUT', `posts/${post.id}`, { ...full, status: 'approved', version: 1 })).post;
  assert.equal(edited.status, 'draft');
});

test('changing an approved post sends it back to review; a new title does not', async () => {
  for (const change of [
    { captions: { ...full.captions, linkedin: 'New' } },
    { images: [{ url: 'https://cdn.example.com/b.jpg', alt: 'Poster' }] },
    { scheduledAt: '2026-12-29T04:30:00.000Z' },
    { channels: ['linkedin'] },
    { tagNotes: '@someone' },
  ]) {
    const post = (await act('lead', await create(), 'approve')).post;
    emails = [];
    const r = await call('team', 'PUT', `posts/${post.id}`, { ...full, ...change, version: post.version });
    assert.equal(r.post.status, 'in_review', JSON.stringify(change));
    assert.equal(r.post.approvedBy, null);
    assert.equal(sentTo().length, 3);
  }
  const post = (await act('lead', await create(), 'approve')).post;
  const r = await call('team', 'PUT', `posts/${post.id}`, { ...full, title: 'Renamed', version: post.version });
  assert.equal(r.post.status, 'approved');
});

test('a lead cannot approve a version they have not seen', async () => {
  const seen = (await act('team', await create(), 'submit')).post;
  await call('team', 'PUT', `posts/${seen.id}`, { ...full, captions: { linkedin: 'Sneaky', instagram: 'x' }, version: seen.version });
  assert.equal((await act('lead', seen, 'approve')).status, 409);
});

test('an edit landing in the middle of an approval blocks it', async () => {
  const post = (await act('team', await create(), 'submit')).post;
  beforePut = async () => {
    await call('team', 'PUT', `posts/${post.id}`, { ...full, tagNotes: 'changed', version: post.version });
  };
  assert.equal((await act('lead', post, 'approve')).status, 409);
  assert.equal(posts.get(post.id).status, 'in_review');
});

test('two comments at once are both kept, and do not block an open edit', async () => {
  const post = await create();
  beforePut = () => call('lead', 'POST', `posts/${post.id}/comments`, { text: 'first' });
  assert.equal((await call('team', 'POST', `posts/${post.id}/comments`, { text: 'second' })).status, 200);
  assert.deepEqual(posts.get(post.id).comments.map((c) => c.text), ['first', 'second']);
  assert.equal((await call('team', 'PUT', `posts/${post.id}`, { ...full, version: post.version })).status, 200);
});

test('requesting changes needs a reason, which becomes a comment', async () => {
  let post = (await act('team', await create(), 'submit')).post;
  assert.equal((await act('lead', post, 'request-changes', { comment: ' ' })).status, 400);
  emails = [];
  post = (await act('lead', post, 'request-changes', { comment: '<b>Fix</b> the date' })).post;
  assert.equal(post.status, 'changes_requested');
  assert.equal(post.comments[0].text, '<b>Fix</b> the date');
  assert.deepEqual(sentTo(), ['team@example.com']);
  assert.ok(!emails[0].Message.Body.Html.Data.includes('<b>Fix'));
  assert.equal((await act('team', post, 'submit')).post.status, 'in_review');
});

test('incomplete posts can be saved but not reviewed', async () => {
  for (const gap of [
    { channels: [] }, { scheduledAt: null }, { images: [] }, { captions: { linkedin: 'x', instagram: '' } },
  ]) {
    const post = await create(gap);
    assert.equal(post.status, 'draft');
    assert.equal((await act('team', post, 'submit')).status, 400, JSON.stringify(gap));
    assert.equal((await act('lead', post, 'approve')).status, 400);
  }
  const linkedinOnly = await create({ channels: ['linkedin'], images: [] });
  assert.equal((await act('team', linkedinOnly, 'submit')).status, 200);
});

test('bad input is refused', async () => {
  for (const wrong of [
    { title: '' }, { channels: ['twitter'] }, { images: [{ url: 'http://x.com/a.jpg' }] },
    { images: [{ url: 'javascript:alert(1)' }] }, { scheduledAt: 'soon' }, { captions: { linkedin: 'x'.repeat(3001) } },
  ]) {
    assert.equal((await call('team', 'POST', 'posts', { ...full, ...wrong })).status, 400, JSON.stringify(wrong).slice(0, 80));
  }
  const post = await create();
  for (const action of ['update', 'constructor', 'nope']) assert.equal((await act('lead', post, action)).status, 404);
});

test('months follow Indian time, and undated posts only show as open', async () => {
  // 31 Dec 19:00 UTC is already 1 January in India.
  await create({ scheduledAt: '2026-12-31T19:00:00.000Z' });
  await create({ scheduledAt: null });
  const count = async (query) => (await call('team', 'GET', 'posts', undefined, query)).posts.length;
  assert.equal(await count({ month: '2026-12' }), 0);
  assert.equal(await count({ month: '2027-01' }), 1);
  assert.equal(await count({ view: 'open' }), 2);
  const { posts: [first] } = await call('team', 'GET', 'posts', undefined, { month: '2027-01' });
  assert.equal('rev' in first || 'month' in first, false);
});

test('the team can delete drafts, only leads can delete the rest', async () => {
  const draft = await create();
  assert.equal((await call('team', 'DELETE', `posts/${draft.id}`, undefined, { version: '1' })).status, 200);
  const post = (await act('team', await create(), 'submit')).post;
  const query = { version: String(post.version) };
  assert.equal((await call('team', 'DELETE', `posts/${post.id}`, undefined, query)).status, 403);
  assert.equal((await call('lead', 'DELETE', `posts/${post.id}`, undefined, { version: '1' })).status, 409);
  assert.equal((await call('lead', 'DELETE', `posts/${post.id}`, undefined, query)).status, 200);
  assert.equal((await call('lead', 'GET', `posts/${post.id}`)).status, 404);
});

test('WhatsApp needs text but no image or link', async () => {
  const post = await create({ channels: ['whatsapp'], images: [], captions: { whatsapp: 'Vaanga!' } });
  const approved = (await act('lead', post, 'approve')).post;
  assert.equal(approved.status, 'approved');
  assert.equal((await act('team', approved, 'publish')).post.status, 'published');
});

/** A stored post as the drafting agent leaves it. */
const agentPost = (extra = {}) => {
  const post = {
    ...full, id: 'auto-m1-launch', status: 'in_review', version: 1, comments: [], history: [], links: {},
    captions: { ...full.captions, whatsapp: 'Hi' }, createdBy: { id: 'social-agent', name: 'Drafting agent' },
    agent: { meetupId: 'm1', step: 'launch', checks: {}, personalLine: '' }, month: '2026-12', rev: 1, ...extra,
  };
  posts.set(post.id, post);
  return post;
};

test('a rewrite is handed to the agent once, and only for its own posts', async () => {
  const post = agentPost();
  assert.equal((await act('member', post, 'rewrite', { channel: 'linkedin' })).status, 403);
  assert.equal((await act('team', post, 'rewrite', { channel: 'whatsapp' })).status, 400); // not one of its channels
  const r = await act('team', post, 'rewrite', { channel: 'linkedin', note: 'Shorter' });
  assert.equal(r.status, 200);
  assert.deepEqual(invoked, [{ task: 'rewrite', postId: post.id, rewriteId: r.post.agent.rewriting.id }]);
  assert.equal(r.post.agent.rewriting.note, 'Shorter');
  assert.equal((await act('team', r.post, 'rewrite', { channel: 'linkedin' })).status, 409);
  assert.equal((await act('team', await create(), 'rewrite', { channel: 'linkedin' })).status, 400);
});

test('a rewrite that never came back can be asked for again', async () => {
  const post = agentPost({ agent: { meetupId: 'm1', rewriting: { id: 'old', at: '2020-01-01T00:00:00.000Z', channel: 'linkedin' } } });
  assert.equal((await act('team', post, 'rewrite', { channel: 'linkedin' })).status, 200);
});

test('if the agent cannot be reached the post is not left waiting', async () => {
  lambdaDown = true;
  const post = agentPost();
  assert.equal((await act('team', post, 'rewrite', { channel: 'linkedin' })).status, 502);
  assert.equal(posts.get(post.id).agent.rewriting, undefined);
  assert.equal(posts.get(post.id).captions.linkedin, 'Join us');
});

test('the whole team hears about agent posts', async () => {
  await act('lead', agentPost(), 'approve');
  assert.deepEqual(sentTo(), ['team2@example.com', 'team@example.com']);
});
