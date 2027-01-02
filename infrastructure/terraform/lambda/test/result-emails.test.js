// Members hear the result of a review once, and a failing email never fails the review.
const test = require('node:test');
const assert = require('node:assert/strict');
const { world, T, organiser, volunteer, member } = require('./harness');

const mails = (w) => w.sent.filter((s) => s.kind === 'SendEmail').map(({ input }) => ({
  to: input.Destination.ToAddresses.join(), subject: input.Message.Subject.Data, html: input.Message.Body.Html.Data,
}));
const people = [organiser(), volunteer(), member('ann', { name: 'Ann <b>' }), member('bob')];
const sprintWorld = (env) => {
  const w = world({ POINTS_STAGE: 'new', POSTS_STAGE: 'new', REGISTRATIONS_STAGE: 'new', ...env });
  w.db.seed(T.users, ...people).seed(T.sprints, { id: 's1', title: 'Serverless', startDate: '2020-01-01', endDate: '2099-01-01', status: 'active' });
  const call = w.load('sprints-crud');
  const submit = async () => (await call('POST', '/sprints/s1/submit', { as: 'ann', body: { blogUrl: 'https://builder.aws.com/x', comments: 'c' } })).json.submission.id;
  const review = (id, as, body) => call('POST', `/sprints/s1/submissions/${id}/review`, { as, body });
  return { w, submit, review };
};

test('sprint: one email per result, with the feedback made safe', async () => {
  const { w, submit, review } = sprintWorld();
  const first = await submit();
  assert.equal((await review(first, 'ann', { status: 'approved' })).status, 403);
  assert.equal(mails(w).length, 0);
  assert.equal((await review(first, 'vol', { status: 'rejected', feedback: 'Add <script>\nmore' })).status, 200);
  const both = await submit().then((id) => Promise.all([review(id, 'org', { status: 'approved', points: 50 }), review(id, 'vol', { status: 'approved', points: 50 })]));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const [no, yes, ...more] = mails(w);
  assert.equal(more.length, 0);
  assert.deepEqual([no.to, no.subject, yes.to, yes.subject], ['ann@example.com', 'Not approved: Serverless', 'ann@example.com', 'Approved: Serverless']);
  assert.match(no.html, /Add &lt;script&gt;<br>more/);
  assert.match(no.html, /Ann &lt;b&gt;/);
  assert.doesNotMatch(no.html, /earned/);
  assert.match(yes.html, /earned <strong>50 points</);
  assert.match(yes.html, /\/profile\?tab=submissions/);
});

test('a failing email leaves the review saved', async () => {
  const { w, submit, review } = sprintWorld();
  w.failOther = (kind) => (kind.startsWith('SendEmail') ? new Error('SES is down') : null);
  assert.equal((await review(await submit(), 'org', { status: 'approved', points: 50 })).status, 200);
  assert.equal(w.db.item(T.users, 'ann').points, 50);
});

test('spotlight: the private note stays private, and correcting points sends nothing', async () => {
  const w = world({ POINTS_STAGE: 'new' });
  w.db.seed(T.users, ...people);
  const call = w.load('spotlight-crud');
  const { submission } = (await call('POST', '/spotlight', { as: 'ann', body: { title: 'My blog', description: 'd', type: 'blog', url: 'https://x' } })).json;
  const review = (points) => call('POST', `/spotlight/${submission.id}/review`, { as: 'org', body: { status: 'approved', points, adminNotes: 'secret note' } });
  assert.equal((await review(100)).status, 200);
  assert.equal((await review(80)).status, 200);
  assert.deepEqual(mails(w).map((m) => [m.to, m.subject]), [['ann@example.com', 'Approved: My blog']]);
  assert.doesNotMatch(mails(w)[0].html, /secret note/);
});

test('AWS events: a member with no other proof is told they can send another', async () => {
  const w = world({ POINTS_STAGE: 'new' });
  w.db.seed(T.users, ...people).seed(T.events, { id: 'e1', title: 'Summit', points: 200 });
  const call = w.load('aws-events-crud');
  const at = (resource, id) => ({ resource, params: { id } });
  const { id } = (await call('POST', '/aws-events/e1/submissions', { as: 'ann', body: { photoUrl: 'https://proof' }, ...at('/aws-events/{id}/submissions', 'e1') })).json;
  assert.equal((await call('POST', `/aws-events/submissions/${id}/review`, { as: 'org', body: { status: 'rejected' }, ...at('/aws-events/submissions/{id}/review', id) })).status, 200);
  assert.deepEqual(mails(w).map((m) => m.subject), ['Not approved: Summit']);
  assert.match(mails(w)[0].html, /send another photo/);
});

test('hackathon: the whole team hears once, and again only if the result changes', async () => {
  const w = world({ POINTS_STAGE: 'new' });
  w.db.seed(T.users, ...people).seed(T.hackathons, { id: 'h1', title: 'Agents', status: 'judging' })
    .seed(T.teams, { id: 't1', hackathonId: 'h1', name: 'Team', members: [{ userId: 'ann' }, { userId: 'bob' }] })
    .seed(T.hackSubs, { id: 'x1', hackathonId: 'h1', kind: 'team', teamId: 't1', userId: 'ann', status: 'pending' });
  const call = w.load('hackathons-crud');
  const review = async (body) => assert.equal((await call('PUT', '/hackathons/h1/submissions/x1', { as: 'org', body })).status, 200);
  await review({ status: 'approved', points: 100, feedback: 'Great' });
  assert.deepEqual(mails(w).map((m) => m.to).sort(), ['ann@example.com', 'bob@example.com']);
  await review({ status: 'approved', points: 120 });
  assert.equal(mails(w).length, 2);
  await review({ status: 'rejected' });
  assert.equal(mails(w).length, 4);
  assert.doesNotMatch(mails(w)[2].html, /Great/);
});

for (const [lambda, path, table, page, field] of [['colleges-crud', 'colleges', T.colleges, '/college-champs', 'collegeId'], ['cloud-clubs-crud', 'cloud-clubs', T.clubs, '/cloud-clubs', 'clubId']]) {
  test(`${path}: changes needed, then approved, in the group's name`, async () => {
    const w = world();
    w.db.seed(T.users, ...people).seed(table, { id: 'g1', name: 'Group One', totalPoints: 0, members: ['ann'], completedTasks: [] },
      { id: 'k1', type: 'global_task', title: 'Run a workshop', points: 40 },
      { id: 'x1', type: 'task_submission', [field]: 'g1', taskId: 'k1', submittedBy: 'ann', status: 'pending' });
    const call = w.load(lambda);
    const review = async (body) => assert.equal((await call('POST', `/${path}/submissions/x1/review`, { as: 'org', body })).status, 200);
    await review({ status: 'needs_revision', reviewComments: 'Add photos' });
    await review({ status: 'approved', pointsAwarded: 40 });
    assert.deepEqual(mails(w).map((m) => m.subject), ['Changes needed: Run a workshop', 'Approved: Run a workshop']);
    assert.match(mails(w)[0].html, /Add photos/);
    assert.match(mails(w)[1].html, /Group One earned <strong>40 points/);
    assert.ok(mails(w)[1].html.includes(page));
  });
}
