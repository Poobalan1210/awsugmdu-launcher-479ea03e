// The social calendar's rules, with no AWS calls: what a post may contain, who
// may do what, and how a post moves between statuses.

const STATUS = {
  DRAFT: 'draft',
  IN_REVIEW: 'in_review',
  CHANGES: 'changes_requested',
  APPROVED: 'approved', // "Good to go"
  PUBLISHED: 'published',
};
const OPEN_STATUSES = [STATUS.DRAFT, STATUS.IN_REVIEW, STATUS.CHANGES, STATUS.APPROVED];

const CHANNELS = {
  // Copied into the group by hand, so there is no link to keep afterwards.
  whatsapp: { label: 'WhatsApp', maxText: 4000, needsImage: false },
  linkedin: { label: 'LinkedIn', maxText: 3000, needsImage: false },
  instagram: { label: 'Instagram', maxText: 2200, needsImage: true },
};
const MAX_IMAGES = 10;
const MAX_COMMENT = 2000;
// Comments and history live on the post, and a DynamoDB item stops at 400 KB.
const MAX_COMMENTS = 100;
const MAX_HISTORY = 200;
// A rewrite that has not come back by now has failed, and can be asked for again.
const REWRITE_TIMEOUT_MS = 3 * 60 * 1000;

/** The drafting agent (lambda/social-agent), as shown on posts it writes. */
const AGENT = { id: 'social-agent', name: 'Drafting agent' };

class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}
const bad = (message) => new HttpError(400, message);

function text(value, max, label) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw bad(`${label} must be text.`);
  const s = value.trim();
  if (s.length > max) throw bad(`${label} is too long (${s.length} of ${max} characters).`);
  return s;
}

function httpsUrl(value, label) {
  const s = text(value, 2000, label);
  if (!s) return '';
  try {
    if (new URL(s).protocol === 'https:') return s;
  } catch { /* reported below */ }
  throw bad(`${label} must be a link starting with https://`);
}

function validIso(value) {
  if (value === undefined || value === null || value === '') return null;
  const d = typeof value === 'string' ? new Date(value) : new Date(NaN);
  if (Number.isNaN(d.getTime())) throw bad('That date or time is not valid.');
  return d.toISOString();
}

/** The month a time falls in for the organisers, who are all on Indian time. */
function monthOf(iso) {
  return new Date(new Date(iso).getTime() + 330 * 60 * 1000).toISOString().slice(0, 7);
}

/** The editable part of a post, checked and cleaned. A draft may be incomplete. */
function cleanInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Nothing to save.');
  const title = text(body.title, 200, 'Title');
  if (!title) throw bad('Give the post a title.');

  if (!Array.isArray(body.channels)) throw bad('Choose where to post.');
  const channels = Object.keys(CHANNELS).filter((c) => body.channels.includes(c));
  if (channels.length !== new Set(body.channels).size) throw bad('Unknown channel.');

  const captions = {};
  for (const [id, channel] of Object.entries(CHANNELS)) {
    captions[id] = text(body.captions?.[id], channel.maxText, `${channel.label} text`);
  }

  const rawImages = body.images ?? [];
  if (!Array.isArray(rawImages)) throw bad('Images must be a list.');
  if (rawImages.length > MAX_IMAGES) throw bad(`A post can have at most ${MAX_IMAGES} images.`);
  const images = rawImages.map((image) => {
    const url = httpsUrl(image?.url, 'Image');
    if (!url) throw bad('An image is missing its link.');
    return { url, alt: text(image.alt, 1000, 'Image description') };
  });

  return {
    title,
    channels,
    captions,
    images,
    tagNotes: text(body.tagNotes, 1000, 'People to tag'),
    scheduledAt: validIso(body.scheduledAt),
  };
}

/** What still stops a post being reviewed, in words for the organiser. */
function missingForReview(post) {
  const missing = [];
  if (!post.channels.length) missing.push('Choose at least one channel.');
  if (!post.scheduledAt) missing.push('Choose a date and time.');
  for (const id of post.channels) {
    const { label, needsImage } = CHANNELS[id];
    if (!post.captions[id]) missing.push(`Write the ${label} text.`);
    if (needsImage && !post.images.length) missing.push(`${label} posts need an image.`);
  }
  return missing;
}

/** Did anything a reviewer signs off on change? The title is only for the team. */
function reviewedPartChanged(before, after) {
  const pick = (p) => JSON.stringify([
    p.channels,
    Object.keys(CHANNELS).map((c) => p.captions[c] || ''),
    p.images.map((i) => [i.url, i.alt]),
    p.tagNotes,
    p.scheduledAt,
  ]);
  return pick(before) !== pick(after);
}

function requireStatus(post, allowed, message) {
  if (!allowed.includes(post.status)) throw new HttpError(409, message);
}

function requireLead(actor) {
  if (!actor.isLead) throw new HttpError(403, 'Only a main lead can do that.');
}

/** The change must be based on the version the person was looking at. */
function requireVersion(post, version) {
  if (!Number.isInteger(version)) throw bad('Missing the post version. Reload and try again.');
  if (version !== post.version) {
    throw new HttpError(409, 'Someone else changed this post. Close it and open it again to see the latest.');
  }
}

const person = (actor) => ({ id: actor.id, name: actor.name });

function moved(post, actor, now, action, changes) {
  return {
    ...post,
    ...changes,
    version: post.version + 1,
    updatedAt: now,
    updatedBy: person(actor),
    history: [...post.history, { action, by: person(actor), at: now }].slice(-MAX_HISTORY),
  };
}

function withComment(post, actor, now, id, body, kind) {
  if (post.comments.length >= MAX_COMMENTS) throw bad('This post has reached its comment limit.');
  return { ...post, comments: [...post.comments, { id, by: person(actor), at: now, text: body, kind }] };
}

function requireComplete(post) {
  const missing = missingForReview(post);
  if (missing.length) throw bad(missing.join(' '));
}

function createPost(input, actor, now, id) {
  return {
    id,
    ...cleanInput(input),
    status: STATUS.DRAFT,
    version: 1,
    createdAt: now,
    createdBy: person(actor),
    updatedAt: now,
    updatedBy: person(actor),
    submittedBy: null,
    approvedBy: null,
    approvedAt: null,
    publishedBy: null,
    publishedAt: null,
    links: {},
    comments: [],
    history: [{ action: 'created', by: person(actor), at: now }],
  };
}

const isRewriting = (post, now) =>
  !!post.agent?.rewriting && new Date(now) - new Date(post.agent.rewriting.at) < REWRITE_TIMEOUT_MS;

/** Every change to an existing post: (post, body, actor, now, newId) => next post. */
const ACTIONS = {
  update(post, body, actor, now) {
    requireVersion(post, body.version);
    requireStatus(post, OPEN_STATUSES, 'This post is already published, so it can no longer be edited.');
    const input = cleanInput(body);
    if (post.status !== STATUS.APPROVED || !reviewedPartChanged(post, input)) {
      // A post being reviewed must stay complete enough to approve.
      if (post.status === STATUS.IN_REVIEW || post.status === STATUS.APPROVED) requireComplete(input);
      return moved(post, actor, now, 'edited', input);
    }
    // What was approved is no longer what would be posted.
    requireComplete(input);
    return moved(post, actor, now, 'edited_after_approval', {
      ...input,
      status: STATUS.IN_REVIEW,
      submittedBy: person(actor),
      approvedBy: null,
      approvedAt: null,
    });
  },

  submit(post, body, actor, now) {
    requireVersion(post, body.version);
    requireStatus(post, [STATUS.DRAFT, STATUS.CHANGES], 'This post has already been sent for review.');
    requireComplete(post);
    return moved(post, actor, now, 'submitted', { status: STATUS.IN_REVIEW, submittedBy: person(actor) });
  },

  approve(post, body, actor, now) {
    requireLead(actor);
    requireVersion(post, body.version);
    requireStatus(post, [STATUS.DRAFT, STATUS.IN_REVIEW, STATUS.CHANGES], 'This post is already approved or published.');
    requireComplete(post);
    return moved(post, actor, now, 'approved', {
      status: STATUS.APPROVED,
      approvedBy: person(actor),
      approvedAt: now,
    });
  },

  'request-changes'(post, body, actor, now, newId) {
    requireLead(actor);
    requireVersion(post, body.version);
    requireStatus(post, [STATUS.IN_REVIEW, STATUS.APPROVED], 'Only a post in review or marked good to go can be sent back.');
    const reason = text(body.comment, MAX_COMMENT, 'Comment');
    if (!reason) throw bad('Say what needs to change.');
    const next = moved(post, actor, now, 'changes_requested', {
      status: STATUS.CHANGES,
      approvedBy: null,
      approvedAt: null,
    });
    return withComment(next, actor, now, newId, reason, 'changes_requested');
  },

  publish(post, body, actor, now) {
    requireVersion(post, body.version);
    requireStatus(post, [STATUS.APPROVED], 'Only a post marked good to go can be published.');
    const links = {};
    for (const id of post.channels) {
      const link = httpsUrl(body.links?.[id], `${CHANNELS[id].label} link`);
      if (link) links[id] = link;
    }
    return moved(post, actor, now, 'published', {
      status: STATUS.PUBLISHED,
      publishedBy: person(actor),
      publishedAt: now,
      links,
    });
  },

  // Undo a mistaken "Mark as posted". The content was locked in between, so the
  // approval still stands.
  unpublish(post, body, actor, now) {
    requireVersion(post, body.version);
    requireStatus(post, [STATUS.PUBLISHED], 'This post is not marked as posted.');
    return moved(post, actor, now, 'unpublished', {
      status: STATUS.APPROVED,
      publishedBy: null,
      publishedAt: null,
      links: {},
    });
  },

  // The agent writes the new text a few seconds later: see finishRewrite.
  rewrite(post, body, actor, now, newId) {
    requireVersion(post, body.version);
    requireStatus(post, OPEN_STATUSES, 'This post is already published, so it can no longer be rewritten.');
    if (!post.agent?.meetupId) throw bad('Only posts the agent drafted for an event can be rewritten.');
    if (!post.channels.includes(body.channel)) throw bad('Choose which text to rewrite.');
    if (isRewriting(post, now)) throw new HttpError(409, 'The agent is already rewriting this post.');
    return moved(post, actor, now, 'rewrite_requested', {
      agent: {
        ...post.agent,
        rewriting: { id: newId, at: now, channel: body.channel, note: text(body.note, 500, 'Note') },
      },
    });
  },

  // Leaves the version alone: a comment must not block someone's open edit.
  comments(post, body, actor, now, newId) {
    const comment = text(body.text, MAX_COMMENT, 'Comment');
    if (!comment) throw bad('Write a comment first.');
    return withComment(post, actor, now, newId, comment, 'comment');
  },
};

/** Put the agent's new text in, or, with no draft, only end the rewrite. */
function finishRewrite(post, draft, now) {
  const { rewriting, ...agent } = post.agent;
  if (!draft || !OPEN_STATUSES.includes(post.status)) return moved(post, AGENT, now, 'rewrite_failed', { agent });
  const { channel } = rewriting;
  const backToReview = post.status === STATUS.APPROVED;
  return moved(post, AGENT, now, 'rewritten', {
    captions: { ...post.captions, [channel]: draft.text },
    agent: {
      ...agent,
      checks: { ...agent.checks, [channel]: draft.checks },
      ...(channel === 'whatsapp' ? { personalLine: draft.personalLine } : {}),
    },
    ...(backToReview ? { status: STATUS.IN_REVIEW, submittedBy: AGENT, approvedBy: null, approvedAt: null } : {}),
  });
}

/** How a post is stored. `month` is only for the calendar index; an undated post is left out of it. */
function toItem({ month, scheduledAt, ...post }) {
  return scheduledAt ? { ...post, scheduledAt, month: monthOf(scheduledAt) } : post;
}
function fromItem({ month, rev, ...item }) {
  return { ...item, scheduledAt: item.scheduledAt || null };
}

function checkDelete(post, version, actor) {
  requireVersion(post, version);
  if (!actor.isLead && ![STATUS.DRAFT, STATUS.CHANGES].includes(post.status)) {
    throw new HttpError(403, 'Only a main lead can delete a post that is in review, good to go or published.');
  }
}

module.exports = {
  STATUS, OPEN_STATUSES, CHANNELS, AGENT, HttpError,
  ACTIONS, createPost, checkDelete, missingForReview, moved, withComment, finishRewrite, toItem, fromItem,
};
