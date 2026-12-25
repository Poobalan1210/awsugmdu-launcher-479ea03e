// Run with: npm test (in this folder). AWS and the model are replaced by fakes.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

let tables;
let emails;
let asked;
let answer;
let duringModel = null;

const named = (n) => ({ [n]: class { constructor(input) { this.input = input; } } }[n]);
const conflict = () => Object.assign(new Error('condition'), { name: 'ConditionalCheckFailedException' });
async function send({ constructor: { name }, input }) {
  const table = tables[input.TableName];
  if (name === 'GetCommand') return { Item: structuredClone(table.get(input.Key.id)) };
  if (name === 'ScanCommand') return { Items: [...table.values()] };
  if (name === 'DeleteCommand') { table.delete(input.Key.id); return {}; }
  const old = table.get(input.Item.id);
  if (input.ConditionExpression === 'attribute_not_exists(id)' ? old : old?.rev !== input.ExpressionAttributeValues[':rev']) throw conflict();
  table.set(input.Item.id, structuredClone(input.Item));
  return {};
}
const fakes = {
  '@aws-sdk/client-dynamodb': { DynamoDBClient: class {} },
  '@aws-sdk/lib-dynamodb': {
    DynamoDBDocumentClient: { from: () => ({ send }) },
    ...Object.fromEntries(['GetCommand', 'PutCommand', 'ScanCommand', 'DeleteCommand'].map((n) => [n, named(n)])),
  },
  '@aws-sdk/util-dynamodb': { unmarshall: (x) => x },
  '@aws-sdk/client-bedrock-runtime': {
    ConverseCommand: named('ConverseCommand'),
    BedrockRuntimeClient: class {
      async send({ input }) {
        asked.push(input);
        const hook = duringModel; duringModel = null;
        if (hook) hook();
        const request = JSON.parse(input.messages[0].content[0].text.split('\n\nWhat this step')[0]);
        const text = answer(request, input.messages.length);
        return { output: { message: { content: [{ reasoningContent: {} }, { text }] } } };
      }
    },
  },
  '@aws-sdk/client-ses': { SESClient: class { async send(c) { emails.push(c.input); } }, SendEmailCommand: named('SendEmailCommand') },
};
const load = Module._load;
Module._load = (request, ...rest) => fakes[request] || load(request, ...rest);
process.env.ADMIN_EMAILS = 'boss@example.com';

const { handler } = require('./agent');
const { factsOf } = require('./facts');
// The event form's own code, so the tests cover what organisers really save.
const { suggestPosts, channelsFor } = require('../../../../src/lib/socialPlan.ts');
const { problemsIn, STEPS } = require('./draft');
const schedule = require('./knowledge/schedule.json');

const LINK = 'https://www.meetup.com/aws-user-group-madurai/events/1/';
const meetup = (extra = {}) => ({
  id: 'm1', title: 'Builders Skill Sprint', type: 'skill-sprint', status: 'upcoming', date: '2099-05-24', time: '10:00',
  description: 'Agents', richDescription: '<p>Build an <b>agent</b> &amp; ship it.</p>', meetupUrl: LINK, image: 'https://cdn.example.com/p.png',
  speakers: [{ name: 'Asha', designation: 'Engineer', linkedIn: 'https://linkedin.com/in/asha' }, { name: 'Invited', inviteStatus: 'pending' }],
  registeredUsers: [], ...extra,
});
const usual = (m, now = new Date()) => suggestPosts(m, now).filter((p) => p.usual);
/** An event saved with the usual plan. */
const planned = (extra = {}, note = '') => {
  const m = meetup(extra);
  return { ...m, socialPlan: { posts: usual(m).map(({ step, at, channels }) => ({ step, at, channels })), note } };
};
const good = ({ channel, event }) => JSON.stringify({
  text: `Come build an agent.\n${channel === 'instagram' ? 'Register at awsugmdu.in' : event.registrationLink}`,
  personalLine: 'Who is in?', missing: ['No recording details.'],
});
const run = (NewImage, OldImage) => handler({ Records: [{ dynamodb: { NewImage, OldImage } }] });
const posts = () => tables['awsug-social-posts'];
const post = (step) => posts().get(`auto-m1-${step}`);
const steps = (m, now) => usual(m, new Date(now)).map((p) => [p.step, p.at]);

test.beforeEach(() => {
  tables = { 'awsug-social-posts': new Map(), 'awsug-meetups': new Map(), 'awsug-users': new Map([['u', { userId: 'u', email: 'lead@example.com', roles: [{ role: 'organiser' }] }]]) };
  emails = []; asked = []; answer = good; duringModel = null;
});

test('the knowledge files fit together', () => {
  for (const { steps: list } of Object.values(schedule.eventTypes)) {
    for (const { step, channels } of list) {
      assert.ok(STEPS[step], step);
      for (const c of channels) assert.ok(schedule.wordLimits[c][step], `${c} ${step}`);
    }
  }
});

test('dates for an online sprint, in Indian time', () => {
  assert.deepEqual(steps(meetup(), '2099-05-01T00:00:00Z'), [
    ['launch', '2099-05-17T04:30:00.000Z'], ['few_days', '2099-05-21T04:30:00.000Z'],
    ['day_before', '2099-05-23T04:30:00.000Z'], ['one_hour', '2099-05-24T03:30:00.000Z'],
    ['live', '2099-05-24T04:30:00.000Z'], ['thanks', '2099-05-25T04:30:00.000Z'],
  ]);
});

test('published late: launch at the next allowed hour, no second post the same day', () => {
  // 22:40 the night before the "3 days to go" post is due.
  assert.deepEqual(steps(meetup(), '2099-05-20T17:10:00Z').map(([s, t]) => [s, t]).slice(0, 2), [
    ['launch', '2099-05-21T02:30:00.000Z'], ['day_before', '2099-05-23T04:30:00.000Z'],
  ]);
  // An hour before it starts there is nothing left but the live and thank-you posts.
  assert.deepEqual(steps(meetup(), '2099-05-24T03:20:00Z').map(([s]) => s), ['live', 'thanks']);
  assert.deepEqual(steps(meetup(), '2099-05-24T05:00:00Z'), []);
});

test('nothing is planned at night, and "in an hour" is never wrong', () => {
  const early = steps(meetup({ time: '08:30' }), '2099-05-01T00:00:00Z').map(([s]) => s);
  assert.ok(!early.includes('one_hour') && early.includes('live'));
  const arrival = steps(meetup({ type: 'in-person', location: 'StartupTN', time: '09:30' }), '2099-05-01T00:00:00Z').find(([s]) => s === 'arrival');
  assert.equal(arrival[1], '2099-05-24T02:30:00.000Z');
  assert.ok(!steps(meetup({ time: '21:30' }), '2099-05-01T00:00:00Z').some(([s]) => s === 'live'));
});

test('the usual plan depends on the kind of event, and other posts can be added', () => {
  const names = (extra) => steps(meetup(extra), '2099-05-01T00:00:00Z').map(([s]) => s).join();
  assert.match(names({ location: 'StartupTN Madurai' }), /reason_to_come.*arrival/);
  assert.equal(names({ type: 'circles' }), 'launch,one_hour');
  assert.equal(names({ type: 'college-champ', location: 'A college' }), 'thanks');
  assert.equal(names({ time: '' }), '');
  const all = suggestPosts(meetup({ type: 'college-champ', location: 'A college' }), new Date('2099-05-01T00:00:00Z'));
  assert.equal(all.length, 8);
  // Added posts never share a time with, or come before, the announcement.
  for (const type of ['skill-sprint', 'circles']) {
    const list = suggestPosts(meetup({ type }), new Date('2099-05-01T00:00:00Z'));
    assert.ok(list.slice(1).every((p) => p.at > list[0].at), type);
  }
  for (const p of all) assert.ok(p.channels.every((c) => channelsFor(p.step).includes(c)));
});

test('facts leave out speakers who have not accepted', () => {
  const facts = factsOf(meetup());
  assert.deepEqual(facts.speakers, [{ name: 'Asha', designation: 'Engineer' }]);
  assert.equal(facts.when, 'Sunday, 24 May 2099, 10:00 AM IST');
  assert.equal(facts.details, 'Build an agent & ship it.');
  assert.equal(factsOf(meetup({ time: '12:15' })).when.includes('12:15 PM'), true);
});

test('checks catch what past posts got wrong', () => {
  const context = { channel: 'whatsapp', step: 'day_before', facts: factsOf(meetup()), postAt: 'Saturday, 23 May 2099, 10:00 AM IST', daysLeft: 1 };
  const found = (text, extra) => problemsIn(text, { ...context, ...extra }).join(' ');
  assert.equal(found(`*Tomorrow*, 10 AM. ${LINK}`), '');
  assert.match(found(`See you Tuesday ${LINK}`), /Tuesday/);
  assert.match(found(`It runs 3 hours ${LINK}`), /numbers.*3/);
  assert.match(found(`It's free! ${LINK}`), /free/);
  assert.match(found(`Seats are limited. ${LINK}`), /limited seats/);
  assert.match(found('Join https://meet.google.com/made-up'), /not in the event details/);
  assert.match(found(`Bring your laptop! ${LINK}`), /what to bring/);
  assert.equal(found(`Bring your laptop! ${LINK}`, { facts: factsOf(meetup({ description: 'Bring a laptop' })) }), '');
  assert.match(found(`This Sunday! ${LINK}`, { daysLeft: 7 }), /7 days after/);
  assert.equal(found(`This Sunday! ${LINK}`, { daysLeft: 3 }), '');
  assert.match(found(`Tomorrow! ${LINK}`, { daysLeft: 3 }), /tomorrow/);
  assert.match(found('Join us'), /no link/);
  assert.match(found(`${'word '.repeat(70)}${LINK}`), /70 words/);
  assert.match(found(`வணக்கம் ${LINK}`), /Tamil script/);
  assert.match(found(`Hi ${LINK}`, { channel: 'instagram' }), /Instagram/);
});

test('saving an event with a plan fills the calendar for review', async () => {
  await run(planned({ status: 'draft' }));
  assert.deepEqual([...posts().keys()].sort(), ['day_before', 'few_days', 'launch', 'live', 'one_hour', 'thanks'].map((s) => `auto-m1-${s}`));
  const launch = post('launch');
  assert.equal(launch.status, 'in_review');
  assert.equal(launch.month, '2099-05');
  assert.ok(launch.captions.whatsapp.includes(LINK) && launch.captions.linkedin && launch.captions.instagram);
  assert.deepEqual(launch.images.map((i) => i.url), ['https://cdn.example.com/p.png']);
  assert.equal(launch.tagNotes, 'Asha: https://linkedin.com/in/asha');
  assert.equal(launch.agent.personalLine, 'Who is in?');
  assert.deepEqual(launch.agent.checks.whatsapp, ['No recording details.']);
  assert.equal(post('thanks').status, 'draft'); // cannot be true before the event
  assert.deepEqual(emails.flatMap((e) => e.Destination.ToAddresses).sort(), ['boss@example.com', 'lead@example.com']);
  const count = asked.length;
  await run(planned({ status: 'draft' })); // the stream may deliver twice
  await run(planned(), planned({ status: 'draft' })); // publishing changes nothing
  assert.equal(asked.length, count);
  assert.equal(posts().size, 6);
});

test('only the chosen posts and channels are written, with the note', async () => {
  const at = '2099-05-20T12:00:00.000Z';
  await run(meetup({ socialPlan: { posts: [{ step: 'launch', at, channels: ['linkedin'] }, { step: 'few_days', at: '2020-01-01T00:00:00.000Z', channels: ['whatsapp'] }], note: 'Mention the 5 prizes' } }), meetup());
  assert.deepEqual([...posts().keys()], ['auto-m1-launch']); // the other time has passed
  assert.equal(asked.length, 1);
  assert.match(asked[0].messages[0].content[0].text, /Mention the 5 prizes/);
  assert.equal(post('launch').scheduledAt, at);
  assert.deepEqual(post('launch').channels, ['linkedin']);
});

test('no plan, registrations and finished events do nothing', async () => {
  await run(meetup(), meetup({ status: 'draft' }));
  await run(planned({ status: 'completed' }), planned());
  await run(planned({ registeredUsers: ['x'] }), planned());
  assert.equal(posts().size + asked.length + emails.length, 0);
});

test('deleting an event removes its drafts, except ones people worked on', async () => {
  await run(planned());
  post('launch').status = 'published';
  post('live').comments.push({ text: 'Nice' });
  await handler({ Records: [{ dynamodb: { OldImage: planned() } }] });
  assert.deepEqual([...posts().keys()].sort(), ['auto-m1-launch', 'auto-m1-live']);
});

test('changing the plan adds, moves and removes posts', async () => {
  const first = planned();
  await run(first);
  post('few_days').history.push({ action: 'edited', by: { id: 'team' }, at: '' });
  const calls = asked.length;
  const launch = { step: 'launch', at: '2099-05-16T06:00:00.000Z', channels: ['whatsapp'] };
  const next = { ...first, socialPlan: { note: '', posts: [launch, { step: 'reason_to_come', at: '2099-05-18T06:00:00.000Z', channels: ['whatsapp'] }] } };
  await run(next, first);
  assert.deepEqual([...posts().keys()].sort(), ['few_days', 'launch', 'reason_to_come'].map((s) => `auto-m1-${s}`)); // the edited one stays
  assert.equal(post('launch').scheduledAt, launch.at);
  assert.deepEqual(post('launch').channels, ['whatsapp']);
  assert.ok(asked.length > calls);
  await run(meetup(), next); // plan turned off
  assert.deepEqual([...posts().keys()], ['auto-m1-few_days']);
});

test('without a poster, Instagram posts wait as drafts until one is added', async () => {
  const bare = planned({ image: undefined });
  await run(bare);
  assert.equal(post('launch').status, 'draft');
  assert.equal(post('few_days').status, 'in_review'); // WhatsApp only
  const calls = asked.length;
  await run(planned(), bare);
  assert.equal(post('launch').status, 'in_review');
  assert.equal(post('launch').images.length, 1);
  assert.equal(asked.length, calls); // the words did not need rewriting
});

test('a changed event redrafts untouched posts, and keeps what people wrote', async () => {
  await run(planned());
  const edited = post('launch');
  Object.assign(edited, { status: 'approved', captions: { ...edited.captions, whatsapp: 'My words' }, history: [...edited.history, { action: 'edited', by: { id: 'team' }, at: '' }] });
  post('few_days').status = 'approved';
  Object.assign(post('one_hour'), { status: 'published' });
  answer = (r) => good(r).replace('Come build', 'New time! Come build');
  await run(planned({ time: '11:00' }), planned());

  assert.equal(post('launch').captions.whatsapp, 'My words');
  assert.equal(post('launch').status, 'in_review');
  assert.match(post('launch').comments[0].text, /11:00 AM/);
  assert.match(post('few_days').captions.whatsapp, /^New time/);
  assert.equal(post('few_days').status, 'in_review');
  assert.equal(post('few_days').approvedBy, null);
  assert.equal(post('live').scheduledAt, '2099-05-24T05:30:00.000Z');
  assert.doesNotMatch(post('one_hour').captions.whatsapp, /New time/);
});

test('the email counts posts that a new poster made ready', async () => {
  const bare = planned({ image: undefined });
  await run(bare);
  emails = [];
  await run(planned({ title: 'New title' }), bare);
  assert.match(emails[0].Message.Subject.Data, /^Review needed/);
});

test('a time picked in the calendar survives other changes', async () => {
  await run(planned());
  post('launch').scheduledAt = '2099-05-15T06:00:00.000Z';
  await run(planned({ title: 'New title' }), planned());
  assert.equal(post('launch').scheduledAt, '2099-05-15T06:00:00.000Z');
});

test('a deleted post stays deleted when the event changes', async () => {
  await run(planned());
  posts().delete('auto-m1-few_days');
  await run(planned({ time: '11:00' }), planned());
  assert.equal(post('few_days'), undefined);
});

test('an edit made while the agent is writing wins', async () => {
  await run(planned());
  duringModel = () => {
    const p = post('live');
    Object.assign(p, { rev: p.rev + 1, captions: { ...p.captions, whatsapp: 'Mine' }, history: [...p.history, { action: 'edited', by: { id: 'team' }, at: '' }] });
  };
  await run(planned({ time: '11:00' }), planned());
  assert.equal(post('live').captions.whatsapp, 'Mine');
});

test('a problem is sent back to the model once, then shown to people', async () => {
  answer = (r, turns) => (turns === 1 ? JSON.stringify({ text: `Free! ${LINK}`, missing: [] }) : good(r));
  await run(planned({ type: 'circles' }));
  assert.doesNotMatch(post('one_hour').captions.whatsapp, /Free/);
  posts().clear();
  answer = () => JSON.stringify({ text: `Free! ${LINK}`, missing: [] });
  await run(planned({ type: 'circles' }));
  assert.match(post('one_hour').agent.checks.whatsapp[0], /free/);
});

test('if the model fails, the post is still there, marked as not written', async () => {
  answer = () => 'Sorry, no.';
  await run(planned());
  assert.equal(posts().size, 6);
  assert.equal(post('launch').status, 'draft');
  assert.match(post('launch').agent.checks.whatsapp[0], /could not write/);
});

test('rewrite replaces one text, and an approved post is reviewed again', async () => {
  await run(planned());
  tables['awsug-meetups'].set('m1', planned());
  const before = post('launch').captions.linkedin;
  const ask = (id) => {
    post('launch').status = 'approved';
    post('launch').agent.rewriting = { id, at: new Date().toISOString(), channel: 'whatsapp', note: 'Mention the 5 prizes' };
    return handler({ task: 'rewrite', postId: 'auto-m1-launch', rewriteId: 'r1' });
  };
  answer = () => JSON.stringify({ text: `5 prizes to win ${LINK}`, personalLine: 'New line', missing: [] });
  await ask('r1');
  assert.match(post('launch').captions.whatsapp, /^5 prizes/);
  assert.deepEqual(post('launch').agent.checks.whatsapp, []); // the note counts as a fact
  assert.equal(post('launch').captions.linkedin, before);
  assert.equal(post('launch').status, 'in_review');
  assert.equal(post('launch').agent.rewriting, undefined);
  const calls = asked.length;
  await ask('r2'); // a repeat of an old request
  assert.equal(asked.length, calls);

  post('launch').agent.rewriting.id = 'r1';
  answer = () => 'no';
  await handler({ task: 'rewrite', postId: 'auto-m1-launch', rewriteId: 'r1' });
  assert.match(post('launch').captions.whatsapp, /^5 prizes/);
  assert.equal(post('launch').status, 'approved');
  assert.equal(post('launch').agent.rewriting, undefined);
});
