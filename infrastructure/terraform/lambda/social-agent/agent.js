/**
 * Social drafting agent. Two ways in:
 *  - The meetups table's stream: when an event is saved with a social media
 *    plan, draft each post in the plan into the social calendar. When the event
 *    or its plan changes, bring the posts that are not out yet up to date.
 *  - { task: 'rewrite', postId, rewriteId } from social-crud's Rewrite button.
 *
 * It never publishes. A person reviews every post in the calendar.
 */
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, DeleteCommand, GetCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { unmarshall } = require('@aws-sdk/util-dynamodb');
const { randomUUID } = require('crypto');
const {
  STATUS, OPEN_STATUSES, CHANNELS, AGENT, createPost, missingForReview, moved, withComment, finishRewrite, toItem, fromItem,
} = require('../social-crud/rules');
const { leadEmails } = require('../social-crud/leads');
const { sendEmail, renderEmail, APP_URL } = require('../social-crud/shared/email');
const { factsOf, factsKey, posterOf, spokenWhen, startOf, tagNotesOf } = require('./facts');
const { writeDraft } = require('./draft');

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const POSTS_TABLE = process.env.SOCIAL_POSTS_TABLE_NAME || 'awsug-social-posts';
const MEETUPS_TABLE = process.env.MEETUPS_TABLE_NAME || 'awsug-meetups';
const USERS_TABLE = process.env.USERS_TABLE_NAME || 'awsug-users';
const AT_ONCE = 4; // model calls in flight

const STEP_NAMES = {
  launch: 'Announcement', reason_to_come: 'Why come', few_days: 'Few days to go', day_before: 'Day before',
  arrival: 'Arrival details', one_hour: 'One hour to go', live: 'Live now', thanks: 'Thank you',
};

// ── Stored posts ──────────────────────────────────────────────────

async function getItem(TableName, id) {
  return (await docClient.send(new GetCommand({ TableName, Key: { id }, ConsistentRead: true }))).Item;
}

const isConflict = (error) => error.name === 'ConditionalCheckFailedException';

/** Change the latest version of a post. `change` returns null to leave it alone. */
async function changePost(id, change) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const item = await getItem(POSTS_TABLE, id);
    const next = item && change(fromItem(item));
    if (!next) return null;
    try {
      await docClient.send(new PutCommand({
        TableName: POSTS_TABLE,
        Item: { ...toItem(next), rev: item.rev + 1 },
        ConditionExpression: 'rev = :rev',
        ExpressionAttributeValues: { ':rev': item.rev },
      }));
      return next;
    } catch (error) {
      if (!isConflict(error)) throw error;
    }
  }
  throw new Error(`Post ${id} kept changing.`);
}

// ── Writing ───────────────────────────────────────────────────────

/** Run tasks a few at a time, so one event does not flood the model. */
async function pooled(tasks) {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < tasks.length) {
      const i = next;
      next += 1;
      results[i] = await tasks[i]();
    }
  }));
  return results;
}

function briefFor(meetup, facts, step, channel, at) {
  const { date } = startOf(meetup);
  const postDate = new Date(at.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
  return {
    channel, step, facts,
    planNote: meetup.socialPlan?.note,
    postAt: spokenWhen(at),
    daysLeft: Math.round((Date.parse(date) - Date.parse(postDate)) / 86400000),
  };
}

/** Texts for several posts: [{ step, at, write }] => [{ captions, checks, personalLine }]. */
async function writeAll(meetup, slots) {
  const facts = factsOf(meetup);
  const jobs = slots.flatMap((slot, i) => slot.write.map((channel) => ({ i, channel, slot })));
  const drafts = await pooled(jobs.map(({ channel, slot }) => () =>
    writeDraft(briefFor(meetup, facts, slot.step, channel, slot.at))));
  return slots.map((_, i) => {
    const written = { captions: {}, checks: {}, personalLine: '' };
    jobs.forEach((job, n) => {
      if (job.i !== i) return;
      written.captions[job.channel] = drafts[n].text;
      written.checks[job.channel] = drafts[n].checks;
      if (job.channel === 'whatsapp') written.personalLine = drafts[n].personalLine;
    });
    return written;
  });
}

/** Ready for review, unless something is missing or the event has yet to happen. */
const statusFor = (post, step) =>
  (step === 'thanks' || missingForReview(post).length ? STATUS.DRAFT : STATUS.IN_REVIEW);

const allCaptions = (captions) => Object.fromEntries(Object.keys(CHANNELS).map((c) => [c, captions[c] || '']));

function newPost(id, meetup, slot, written, now) {
  const post = createPost({
    title: `${STEP_NAMES[slot.step]}: ${meetup.title}`.slice(0, 200),
    channels: slot.channels,
    captions: allCaptions(written.captions),
    images: posterOf(meetup),
    tagNotes: tagNotesOf(meetup),
    scheduledAt: slot.at.toISOString(),
  }, AGENT, now, id);
  const status = statusFor(post, slot.step);
  return {
    ...post,
    status,
    submittedBy: status === STATUS.IN_REVIEW ? AGENT : null,
    agent: {
      meetupId: meetup.id, meetupTitle: meetup.title, step: slot.step, factsKey: factsKey(meetup),
      plannedAt: slot.at.toISOString(), plannedChannels: slot.channels, checks: written.checks, personalLine: written.personalLine,
    },
  };
}

const editedByPeople = (post) =>
  post.history.some((h) => h.action.startsWith('edited') && h.by.id !== AGENT.id);

/** Bring a post in line with the plan. The words a person edited are never replaced. */
function updatedPost(post, meetup, slot, written, now) {
  const at = slot.at.toISOString();
  const edited = editedByPeople(post);
  const factsChanged = post.agent.factsKey !== factsKey(meetup);
  // Someone who picked another time or channels in the calendar keeps them, unless the plan itself changed.
  const scheduledAt = post.agent.plannedAt === at ? post.scheduledAt : at;
  const channels = samePlan(post, { ...slot, at: new Date(post.agent.plannedAt) }) ? post.channels : slot.channels;
  // If the agent failed on one, the old text stays, with a note to check it.
  const fresh = Object.entries(written.captions).filter(([c, text]) => text && !(edited && post.captions[c]?.trim()));
  let next = moved(post, AGENT, now, edited ? 'event_changed' : 'redrafted', {
    captions: { ...post.captions, ...Object.fromEntries(fresh) },
    ...(edited ? {} : { tagNotes: tagNotesOf(meetup), submittedBy: AGENT }),
    channels,
    scheduledAt,
    approvedBy: null,
    approvedAt: null,
    agent: {
      ...post.agent,
      meetupTitle: meetup.title,
      factsKey: factsKey(meetup),
      plannedAt: at,
      plannedChannels: slot.channels,
      checks: { ...post.agent.checks, ...written.checks },
      personalLine: written.personalLine || post.agent.personalLine,
    },
  });
  if (edited && factsChanged && next.comments.length < 100) {
    next = withComment(next, AGENT, now, randomUUID(),
      `The event details changed. The text was edited by hand, so I left it alone. Please check it against: ${spokenWhen(startOf(meetup).start)}, ${factsOf(meetup).place}.`, 'comment');
  }
  if (!edited) return { ...next, status: statusFor(next, slot.step) };
  const ready = post.status === STATUS.APPROVED || post.status === STATUS.IN_REVIEW;
  return { ...next, status: ready ? statusFor(next, slot.step) : post.status };
}

/** Take a post out of the calendar if nobody has worked on it. */
async function removeUnused(id) {
  const item = await getItem(POSTS_TABLE, id);
  const waiting = item && (item.status === STATUS.DRAFT || item.status === STATUS.IN_REVIEW);
  if (!waiting || editedByPeople(item) || item.comments.length) return;
  try {
    await docClient.send(new DeleteCommand({
      TableName: POSTS_TABLE, Key: { id }, ConditionExpression: 'rev = :rev', ExpressionAttributeValues: { ':rev': item.rev },
    }));
  } catch (error) {
    if (!isConflict(error)) throw error; // someone just worked on it, so it stays
  }
}

/** The poster often arrives after the event is saved. Returns the posts now ready for review. */
async function updatePoster(ids, meetup, oldImage) {
  const images = posterOf(meetup);
  if (!images.length || meetup.image === oldImage) return [];
  const ready = [];
  for (const id of ids) {
    const changed = await changePost(id, (post) => {
      const replaceable = !post.images.length || (post.images.length === 1 && post.images[0].url === oldImage);
      if (!OPEN_STATUSES.includes(post.status) || !replaceable) return null;
      const now = new Date().toISOString();
      const next = moved(post, AGENT, now, 'poster_changed', { images });
      const wasReady = post.status === STATUS.DRAFT && !editedByPeople(post);
      if (wasReady) return { ...next, status: statusFor(next, post.agent.step), submittedBy: AGENT };
      return post.status === STATUS.APPROVED
        ? { ...next, status: STATUS.IN_REVIEW, approvedBy: null, approvedAt: null } : next;
    });
    if (changed?.status === STATUS.IN_REVIEW) ready.push(id);
  }
  return ready;
}

// ── Events ────────────────────────────────────────────────────────

const postId = (meetupId, step) => `auto-${meetupId}-${step}`;

const planOf = (meetup) => (Array.isArray(meetup?.socialPlan?.posts) ? meetup.socialPlan.posts : [])
  .filter(({ step }) => STEP_NAMES[step]);

/** Is this post still what the plan asks for? */
const samePlan = (post, slot) => post.agent.plannedAt === slot.at.toISOString()
  && [...post.agent.plannedChannels].sort().join() === [...slot.channels].sort().join();

async function handleMeetup(meetup, before) {
  // Drafts count: organisers plan the posts while they set the event up.
  if (!['draft', 'upcoming'].includes(meetup?.status) || !startOf(meetup)) return;
  const plan = planOf(meetup);
  const oldPlan = planOf(before);
  const key = factsKey(meetup);
  const planChanged = JSON.stringify(plan) !== JSON.stringify(oldPlan);
  const posterChanged = meetup.image !== before?.image;
  // Most writes are registrations, which no post mentions.
  if (!planChanged && !posterChanged && factsKey(before) === key) return;

  const dropped = oldPlan.filter((old) => !plan.some((p) => p.step === old.step));
  for (const { step } of dropped) await removeUnused(postId(meetup.id, step));
  if (!plan.length) return;

  const now = Date.now();
  const toCreate = [];
  const toUpdate = [];
  const existingIds = [];
  await Promise.all(plan.map(async ({ step, at: iso, channels }) => {
    const slot = { step, at: new Date(iso), channels };
    const item = await getItem(POSTS_TABLE, postId(meetup.id, step));
    if (!item) {
      // One that was in the plan before and is gone now was deleted by a person.
      if (slot.at > now && !oldPlan.some((old) => old.step === step)) toCreate.push({ ...slot, write: channels });
      return;
    }
    const post = fromItem(item);
    existingIds.push(post.id);
    if (!OPEN_STATUSES.includes(post.status) || (post.agent.factsKey === key && samePlan(post, slot))) return;
    const wanted = [...new Set([...post.channels, ...channels])];
    const write = editedByPeople(post) ? wanted.filter((c) => !post.captions[c]?.trim()) : wanted;
    toUpdate.push({ ...slot, write, id: post.id });
  }));
  const written = await writeAll(meetup, [...toCreate, ...toUpdate]);

  const ready = new Set();
  for (const [i, slot] of toCreate.entries()) {
    const post = newPost(postId(meetup.id, slot.step), meetup, slot, written[i], new Date().toISOString());
    try {
      await docClient.send(new PutCommand({
        TableName: POSTS_TABLE, Item: { ...toItem(post), rev: 1 }, ConditionExpression: 'attribute_not_exists(id)',
      }));
      if (post.status === STATUS.IN_REVIEW) ready.add(post.id);
    } catch (error) {
      if (!isConflict(error)) throw error; // already there from an earlier try
    }
  }
  for (const [i, slot] of toUpdate.entries()) {
    const next = await changePost(slot.id, (post) => (OPEN_STATUSES.includes(post.status)
      ? updatedPost(post, meetup, slot, written[toCreate.length + i], new Date().toISOString()) : null));
    if (next?.status === STATUS.IN_REVIEW) ready.add(next.id);
  }
  if (posterChanged) (await updatePoster(existingIds, meetup, before?.image)).forEach((id) => ready.add(id));

  console.log(`social-agent: ${meetup.id} drafted ${toCreate.length}, updated ${toUpdate.length}, dropped ${dropped.length}`);
  if (toCreate.length || toUpdate.length) await tellLeads(meetup, toCreate.length, toUpdate.length, ready.size);
}

const escapeHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** One email per save, not one per post. A failed email never undoes the drafts. */
async function tellLeads(meetup, created, updated, ready) {
  try {
    const title = meetup.title.replace(/\s+/g, ' ');
    const posts = (n) => `${n} post${n === 1 ? '' : 's'}`;
    const line = created
      ? `The drafting agent wrote ${posts(created)} for ${title}.`
      : `${title} or its social media plan changed, so the drafting agent updated ${posts(updated)}.`;
    const html = renderEmail({
      heading: created ? 'New posts in the social calendar' : 'Posts updated after an event change',
      bodyHtml: `<p>${escapeHtml(line)}</p><p>${posts(ready)} waiting for review. Any others are drafts that still need something, such as a poster.</p>`,
      cta: { label: 'Open the social calendar', url: `${APP_URL}/admin?tab=social` },
    });
    const subject = `${ready ? 'Review needed' : 'Drafts added'}: posts for ${title}`;
    const to = await leadEmails(docClient, USERS_TABLE);
    await Promise.all(to.map((address) => sendEmail({ to: address, subject, html })));
  } catch (error) {
    console.error('social-agent: could not email the leads', error);
  }
}

// ── Rewrite button ────────────────────────────────────────────────

async function rewrite({ postId: id, rewriteId }) {
  const item = await getItem(POSTS_TABLE, id);
  const request = item?.agent?.rewriting;
  if (request?.id !== rewriteId) return; // finished, replaced or deleted
  const post = fromItem(item);
  let draft = null;
  try {
    const meetup = await getItem(MEETUPS_TABLE, post.agent.meetupId);
    if (meetup && startOf(meetup)) {
      draft = await writeDraft({
        ...briefFor(meetup, factsOf(meetup), post.agent.step, request.channel, new Date(post.scheduledAt || post.agent.plannedAt)),
        current: post.captions[request.channel],
        note: request.note,
      });
    }
  } catch (error) {
    console.error(`social-agent: rewrite of ${id} failed`, error);
  }
  await changePost(id, (latest) => (latest.agent?.rewriting?.id === rewriteId
    ? finishRewrite(latest, draft?.text ? draft : null, new Date().toISOString()) : null));
}

exports.handler = async (event) => {
  if (event.task === 'rewrite') return rewrite(event);
  for (const { dynamodb } of event.Records || []) {
    const before = dynamodb.OldImage && unmarshall(dynamodb.OldImage);
    if (dynamodb.NewImage) await handleMeetup(unmarshall(dynamodb.NewImage), before);
    else for (const { step } of planOf(before)) await removeUnused(postId(before.id, step)); // event deleted
  }
  return undefined;
};
