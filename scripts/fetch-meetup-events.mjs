#!/usr/bin/env node
/**
 * Fetch past Meetup events that are not yet on the platform, and download
 * their poster, description and RSVP member IDs for review/import.
 *
 * Usage:
 *   node scripts/fetch-meetup-events.mjs [--since 2026-08-03] [--out meetup-import]
 *
 * Output (per event): <out>/<date>_<meetupId>/
 *   poster.<ext>     featured event photo (high-res)
 *   description.md   event description as written on Meetup
 *   event.json       metadata + RSVP "YES" member IDs
 * Plus <out>/index.json summarising all events.
 *
 * Uses Meetup's public GraphQL endpoint (no login) and the platform's public
 * GET /meetups to skip events that already exist (matched by meetupUrl).
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const GROUP = 'aws-user-group-madurai';
const GQL = 'https://www.meetup.com/gql2';
const PLATFORM_API = process.env.VITE_API_ENDPOINT || 'https://2q4zt5zl9e.execute-api.us-east-1.amazonaws.com/dev';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => (a.startsWith('--') ? [...acc, [a.slice(2), arr[i + 1]]] : acc), [])
);
const SINCE = args.since || null;
const OUT = path.resolve(args.out || 'meetup-import');

async function gql(query, variables = {}) {
  const res = await fetch(GQL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'awsugmdu-sync/1.0' },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (json.errors) throw new Error(JSON.stringify(json.errors));
  return json.data;
}

async function listPastEvents() {
  const events = [];
  let after = null;
  do {
    const data = await gql(
      `query($u:String!,$after:String){ groupByUrlname(urlname:$u){ events(status: PAST, first: 50, sort: DESC, after: $after){
         pageInfo{ hasNextPage endCursor } edges{ node{ id title dateTime } } } } }`,
      { u: GROUP, after }
    );
    const page = data.groupByUrlname.events;
    events.push(...page.edges.map(e => e.node));
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    // Results are newest first: stop paging once we're past --since.
    if (SINCE && events.at(-1)?.dateTime.slice(0, 10) < SINCE) after = null;
  } while (after);
  return SINCE ? events.filter(e => e.dateTime.slice(0, 10) >= SINCE) : events;
}

async function getEventDetail(id) {
  const data = await gql(
    `query($id:ID!){ event(id:$id){ id title description dateTime endTime duration eventType eventUrl
       featuredEventPhoto{ highResUrl baseUrl id }
       venues{ name address city }
       rsvps(first: 500){ totalCount edges{ node{ status member{ id name } } } } } }`,
    { id }
  );
  return data.event;
}

async function platformMeetupIds() {
  const res = await fetch(`${PLATFORM_API}/meetups`);
  const { meetups = [] } = await res.json();
  return new Set(meetups.map(m => (m.meetupUrl || '').match(/events\/(\d+)/)?.[1]).filter(Boolean));
}

async function main() {
  const existing = await platformMeetupIds();
  const past = await listPastEvents();
  const missing = past.filter(e => !existing.has(e.id));
  console.log(`Meetup past events: ${past.length}, already on platform: ${past.length - missing.length}, to fetch: ${missing.length}`);

  await fs.mkdir(OUT, { recursive: true });
  const index = [];

  for (const { id } of missing) {
    const ev = await getEventDetail(id);
    const date = ev.dateTime.slice(0, 10);
    const dir = path.join(OUT, `${date}_${id}`);
    await fs.mkdir(dir, { recursive: true });

    let posterFile = null;
    const photoUrl = ev.featuredEventPhoto?.highResUrl;
    if (photoUrl) {
      const r = await fetch(photoUrl);
      const type = r.headers.get('content-type') || '';
      if (r.ok && type.startsWith('image/')) {
        const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpeg';
        posterFile = `poster.${ext}`;
        await fs.writeFile(path.join(dir, posterFile), Buffer.from(await r.arrayBuffer()));
      }
    }

    await fs.writeFile(path.join(dir, 'description.md'), `# ${ev.title.trim()}\n\n${ev.description || ''}\n`);

    const rsvpYes = ev.rsvps.edges.filter(e => e.node.status === 'YES').map(e => e.node.member);
    const meta = {
      meetupId: ev.id,
      title: ev.title.trim(),
      meetupUrl: ev.eventUrl,
      dateTime: ev.dateTime,
      endTime: ev.endTime,
      duration: ev.duration,
      eventType: ev.eventType,
      venue: ev.venues?.[0] || null,
      posterFile,
      posterSourceUrl: photoUrl || null,
      rsvpTotal: ev.rsvps.totalCount,
      rsvpYesMemberIds: rsvpYes.map(m => m.id),
      rsvpYes,
    };
    await fs.writeFile(path.join(dir, 'event.json'), JSON.stringify(meta, null, 2));
    index.push({ folder: path.basename(dir), ...meta, rsvpYes: undefined, rsvpYesMemberIds: undefined, rsvpYesCount: rsvpYes.length });
    console.log(`✓ ${date} ${ev.title.trim()}  poster:${posterFile ? 'yes' : 'NO'}  rsvpYes:${rsvpYes.length}/${ev.rsvps.totalCount}`);
  }

  index.sort((a, b) => a.dateTime.localeCompare(b.dateTime));
  await fs.writeFile(path.join(OUT, 'index.json'), JSON.stringify(index, null, 2));
  console.log(`\nSaved to ${OUT}`);
}

main().catch(err => { console.error(err); process.exit(1); });
