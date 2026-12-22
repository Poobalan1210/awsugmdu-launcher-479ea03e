// "Sync from Meetup".
//
// Reads the group's public Meetup calendar feed (meetup-feed.js) and creates
// the events not yet on the platform as DRAFT meetups with the same title,
// description, date, duration and location. Meetup's API needs Meetup Pro
// and its website's own endpoint refuses other callers, so the feed is the
// one open source. It lists upcoming events, so an event is picked up once it
// is announced. Nothing is published and no attendance is marked, so no
// member is emailed or awarded points: an organiser reviews each draft (type,
// sprint/circle/college link, speakers, poster) and publishes it as before.
//
// Runs on a daily schedule, from the admin console's "Sync from Meetup"
// button, and from scripts/sync-meetup.mjs, which reads the feed on an
// organiser's computer and sends the events here in case Meetup ever refuses
// the feed to AWS.
//
// Safe to run repeatedly: an event is skipped when any meetup already links
// to it, and a draft's id is derived from the Meetup event id with a
// create-only write, so two runs at once cannot create duplicates.

const { ScanCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { fetchFeedEvents } = require('./meetup-feed');

const GROUP = process.env.MEETUP_GROUP_URLNAME || 'aws-user-group-madurai';

const POSTERS_BUCKET = process.env.MEETUP_POSTERS_BUCKET || '';
const POSTERS_CDN = process.env.CLOUDFRONT_MEETUP_POSTERS_DOMAIN || '';

// API Gateway gives a request 29 seconds and each new event costs a poster
// copy, so one request creates at most this many drafts and reports how many
// are left; the script sends the rest in further requests.
const MAX_PER_RUN = 8;
const MAX_EVENTS_PER_REQUEST = 100;

const s3 = new S3Client({});

class BadRequest extends Error {
  constructor(message) { super(message); this.statusCode = 400; }
}

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

function isMeetupHost(url, suffixes) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && suffixes.some((s) => u.hostname === s || u.hostname.endsWith(`.${s}`));
  } catch {
    return false;
  }
}

/**
 * Check one event sent by scripts/sync-meetup.mjs. Only Meetup links are
 * kept, and the poster is fetched only from Meetup's image hosts.
 */
function cleanEvent(e) {
  const id = String(e?.id ?? '');
  if (!/^[A-Za-z0-9]{1,40}$/.test(id)) throw new BadRequest('Each event needs its Meetup event id.');
  const title = str(e.title, 300).trim();
  if (!title) throw new BadRequest(`Event ${id} has no title.`);
  if (Number.isNaN(Date.parse(e.dateTime))) throw new BadRequest(`Event ${id} has no valid dateTime.`);
  const eventUrl = str(e.eventUrl, 500);
  if (!isMeetupHost(eventUrl, ['meetup.com']) || !new RegExp(`/events/${id}(/|$)`).test(eventUrl)) {
    throw new BadRequest(`Event ${id} needs its meetup.com event link.`);
  }
  const posterUrl = str(e.posterUrl, 1000);
  return {
    id,
    title,
    description: str(e.description, 20000),
    dateTime: e.dateTime,
    duration: str(e.duration, 40),
    eventType: str(e.eventType, 40),
    eventUrl,
    posterUrl: isMeetupHost(posterUrl, ['meetupstatic.com', 'meetup.com']) ? posterUrl : undefined,
    venue: e.venue ? { name: str(e.venue.name, 300), city: str(e.venue.city, 100) } : undefined,
  };
}

/** Meetup event id -> true for every meetup already linked on the platform. */
async function linkedMeetupIds(docClient, table) {
  const ids = new Set();
  const dates = [];
  let ExclusiveStartKey;
  do {
    const page = await docClient.send(new ScanCommand({
      TableName: table,
      ProjectionExpression: 'meetupUrl, #d',
      ExpressionAttributeNames: { '#d': 'date' },
      ExclusiveStartKey,
    }));
    for (const m of page.Items || []) {
      const id = String(m.meetupUrl || '').match(/events\/([A-Za-z0-9]+)/)?.[1];
      if (id) { ids.add(id); if (m.date) dates.push(m.date); }
    }
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  dates.sort();
  return { ids, latestLinkedDate: dates.at(-1) || null };
}

// Same conversions as scripts/import-meetup-events.mjs, so synced drafts match
// the events imported by hand.
function istDateTime(iso) {
  const d = new Date(new Date(iso).getTime() + 330 * 60000);
  return { date: d.toISOString().slice(0, 10), time: d.toISOString().slice(11, 16) };
}

function humanDuration(iso) {
  const m = /PT(?:(\d+)H)?(?:(\d+)M)?/.exec(iso || '');
  if (!m) return undefined;
  const h = +(m[1] || 0), min = +(m[2] || 0);
  return [h && `${h} hour${h > 1 ? 's' : ''}`, min && `${min} mins`].filter(Boolean).join(' ') || undefined;
}

function toMarkdown(text) {
  return (text || '').split('\n').map((l) => l.trimEnd()).filter(Boolean).join('\n\n');
}

function shortDescription(text) {
  const first = (text || '').split('\n').map((s) => s.trim()).find(Boolean) || '';
  // Count characters, not UTF-16 units: Meetup titles often use styled
  // letters (𝐀𝐧𝐲) that a plain slice would cut in half.
  const chars = Array.from(first);
  return chars.length > 280 ? chars.slice(0, 277).join('') + '…' : first;
}

/** Copy the Meetup poster into our bucket; fall back to Meetup's own URL. */
async function copyPoster(url, meetupId) {
  if (!url) return undefined;
  if (!POSTERS_BUCKET) return url;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const type = r.headers.get('content-type') || '';
    if (!r.ok || !type.startsWith('image/')) return url;
    const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpeg';
    const key = `posters/${Date.now()}-meetup-${meetupId}.${ext}`;
    await s3.send(new PutObjectCommand({
      Bucket: POSTERS_BUCKET,
      Key: key,
      Body: Buffer.from(await r.arrayBuffer()),
      ContentType: type,
      CacheControl: 'public, max-age=31536000, immutable',
    }));
    return POSTERS_CDN
      ? `https://${POSTERS_CDN}/${key}`
      : `https://${POSTERS_BUCKET}.s3.${process.env.AWS_REGION}.amazonaws.com/${key}`;
  } catch (error) {
    console.error('Poster copy failed, keeping Meetup URL:', error.message);
    return url;
  }
}

function isValidDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
}

/**
 * POST /meetups/sync-meetup
 *   {}            read Meetup's calendar feed here
 *   { events: [{ id, title, description, dateTime, duration, eventType,
 *     eventUrl, posterUrl, venue: { name, city } }] }
 *                 events read by scripts/sync-meetup.mjs
 * Also run by the daily schedule with no body.
 */
async function syncFromMeetup({ docClient, table, body }) {
  if (body?.events === undefined) {
    let events;
    try {
      events = await fetchFeedEvents(GROUP);
    } catch (error) {
      const e = new Error(`Could not read Meetup's calendar (${error.message}). Run "npm run sync-meetup" on your computer instead.`);
      e.statusCode = 502;
      throw e;
    }
    body = { ...body, events };
  }
  if (!Array.isArray(body.events)) throw new BadRequest('"events" must be a list.');
  if (body.events.length > MAX_EVENTS_PER_REQUEST) {
    throw new BadRequest(`Send at most ${MAX_EVENTS_PER_REQUEST} events per request.`);
  }
  const past = body.events.map(cleanEvent);
  const since = isValidDate(body.since) ? body.since : null;

  const { ids: linked } = await linkedMeetupIds(docClient, table);
  const missing = past
    .filter((e) => !linked.has(e.id))
    .sort((a, b) => Date.parse(a.dateTime) - Date.parse(b.dateTime)); // oldest first
  const batch = missing.slice(0, MAX_PER_RUN);

  const created = [];
  const failed = [];
  for (const ev of batch) {
    const meetupId = ev.id;
    try {
      const { date, time } = istDateTime(ev.dateTime);
      const physical = ev.eventType === 'PHYSICAL';
      const venue = ev.venue;
      const now = new Date().toISOString();
      const meetup = {
        id: `meetup-mu-${ev.id}`,
        title: ev.title.trim(),
        description: shortDescription(ev.description),
        richDescription: toMarkdown(ev.description),
        date,
        time,
        ...(humanDuration(ev.duration) ? { duration: humanDuration(ev.duration) } : {}),
        // A sensible default the organiser changes on review when the event
        // belongs to a sprint, circle or college.
        type: physical ? 'in-person' : 'virtual',
        ...(physical && venue ? { location: [venue.name, venue.city].filter(Boolean).join(', ') } : {}),
        meetupUrl: ev.eventUrl,
        status: 'draft',
        attendees: 0,
        registeredUsers: [],
        speakerPoints: 0,
        volunteerPoints: 0,
        hostPoints: 0,
        speakers: [],
        hosts: [],
        volunteers: [],
        syncedFromMeetup: true,
        createdAt: now,
        updatedAt: now,
      };
      const image = await copyPoster(ev.posterUrl, ev.id);
      if (image) meetup.image = image;

      await docClient.send(new PutCommand({
        TableName: table,
        Item: meetup,
        ConditionExpression: 'attribute_not_exists(id)',
      }));
      created.push({ id: meetup.id, title: meetup.title, date });
    } catch (error) {
      if (error.name === 'ConditionalCheckFailedException') continue; // another click made it
      console.error(`Sync failed for Meetup event ${meetupId}:`, error.message);
      failed.push({ meetupId, error: error.message });
    }
  }

  return {
    since,
    checked: past.length,
    alreadyOnPlatform: past.length - missing.length,
    created,
    failed,
    remaining: Math.max(0, missing.length - batch.length),
  };
}

module.exports = { syncFromMeetup, MAX_PER_RUN, BadRequest };
