#!/usr/bin/env node
/**
 * Sync from Meetup: add the group's new past Meetup events to the platform as
 * DRAFT meetups, for an organiser to review and publish.
 *
 * Meetup refuses requests from our AWS servers (HTTP 403) and its official API
 * needs Meetup Pro, so this runs on an organiser's computer: it reads the
 * events from Meetup here and sends them to POST /meetups/sync-meetup, which
 * creates the drafts (lambda/meetups-crud/meetup-sync.js). Nothing is
 * published and no attendance is marked, so no member is emailed or given
 * points. Safe to run again: events already on the platform are skipped.
 *
 * Usage:
 *   npm run sync-meetup                        # events since the newest one on the site
 *   npm run sync-meetup -- --since 2026-10-01  # or from a date
 *   npm run sync-meetup -- --dry-run           # only list what would be added
 *
 * Needs your sign-in token: in the admin console, Meetups tab, click
 * "Sync from Meetup" and then "Copy sign-in token", and paste it when asked
 * (or set ADMIN_ID_TOKEN). It is valid for about an hour.
 */
import readline from 'node:readline';

const GROUP = process.env.MEETUP_GROUP_URLNAME || 'aws-user-group-madurai';
const GQL = 'https://www.meetup.com/gql2';
const API = process.env.VITE_API_ENDPOINT || 'https://2q4zt5zl9e.execute-api.us-east-1.amazonaws.com/dev';
const DEFAULT_LOOKBACK_DAYS = 30;

const argv = process.argv.slice(2);
const DRY_RUN = argv.includes('--dry-run');
const sinceIdx = argv.indexOf('--since');
const SINCE_ARG = sinceIdx >= 0 ? argv[sinceIdx + 1] : null;
if (SINCE_ARG && !/^\d{4}-\d{2}-\d{2}$/.test(SINCE_ARG)) {
  console.error('--since needs a date like 2026-10-01');
  process.exit(1);
}

async function gql(query, variables) {
  const res = await fetch(GQL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'awsugmdu-sync/1.0' },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`Meetup returned HTTP ${res.status}`);
  const json = await res.json();
  if (json.errors?.length) throw new Error(`Meetup error: ${json.errors[0]?.message || 'unknown'}`);
  return json.data;
}

/** Past events on or after `since`, newest first. */
async function listPastEvents(since) {
  const events = [];
  let after = null;
  do {
    const data = await gql(
      `query($u:String!,$after:String){ groupByUrlname(urlname:$u){ events(status: PAST, first: 50, sort: DESC, after: $after){
         pageInfo{ hasNextPage endCursor } edges{ node{ id title dateTime } } } } }`,
      { u: GROUP, after },
    );
    const page = data.groupByUrlname?.events;
    if (!page) throw new Error(`Meetup has no group "${GROUP}"`);
    events.push(...page.edges.map((e) => e.node));
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    if (events.at(-1)?.dateTime.slice(0, 10) < since) after = null;
  } while (after);
  return events.filter((e) => e.dateTime.slice(0, 10) >= since);
}

async function getEventDetail(id) {
  const data = await gql(
    `query($id:ID!){ event(id:$id){ id title description dateTime duration eventType eventUrl
       featuredEventPhoto{ highResUrl } venues{ name city } } }`,
    { id },
  );
  const ev = data.event;
  if (!ev) throw new Error(`Meetup has no event ${id}`);
  return {
    id: ev.id,
    title: ev.title,
    description: ev.description,
    dateTime: ev.dateTime,
    duration: ev.duration,
    eventType: ev.eventType,
    eventUrl: ev.eventUrl,
    posterUrl: ev.featuredEventPhoto?.highResUrl,
    venue: ev.venues?.[0] ? { name: ev.venues[0].name, city: ev.venues[0].city } : undefined,
  };
}

/** Meetup event ids already on the site, and the newest such meetup's date. */
async function platformMeetups() {
  const res = await fetch(`${API}/meetups`);
  if (!res.ok) throw new Error(`GET /meetups -> HTTP ${res.status}`);
  const json = await res.json();
  const ids = new Set();
  const dates = [];
  for (const m of json.meetups || []) {
    const id = String(m.meetupUrl || '').match(/events\/(\d+)/)?.[1];
    if (id) { ids.add(id); if (m.date) dates.push(m.date); }
  }
  return { ids, newest: dates.sort().at(-1) || null };
}

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    process.stdout.write(question);
    rl._writeToOutput = () => {}; // don't echo the token
    rl.question('', (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer.trim()); });
  });
}

async function postSync(token, since, events) {
  const res = await fetch(`${API}/meetups/sync-meetup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ since, events }),
  });
  const json = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) {
    throw new Error(`${json.error || json.message || 'Not allowed'} (HTTP ${res.status}). Copy a fresh sign-in token from the admin console and try again.`);
  }
  if (!res.ok) throw new Error(`Sync failed (HTTP ${res.status}): ${json.error || json.message || res.statusText}`);
  return json;
}

async function main() {
  const site = await platformMeetups();
  const since = SINCE_ARG
    || site.newest
    || new Date(Date.now() - DEFAULT_LOOKBACK_DAYS * 86400000).toISOString().slice(0, 10);

  console.log(`Reading past events of ${GROUP} on Meetup since ${since} ...`);
  const past = await listPastEvents(since);
  const missing = past.filter((e) => !site.ids.has(e.id));
  console.log(`${past.length} event(s) on Meetup, ${past.length - missing.length} already on the site.`);
  if (!missing.length) { console.log('Already up to date.'); return; }

  const events = [];
  for (const e of missing) {
    console.log(`  + ${e.dateTime.slice(0, 10)}  ${e.title}`);
    events.push(await getEventDetail(e.id));
  }
  if (DRY_RUN) { console.log('\nDry run: nothing was sent.'); return; }

  const token = process.env.ADMIN_ID_TOKEN || await askHidden('\nPaste your sign-in token (from the admin console): ');
  if (!token) throw new Error('No sign-in token given.');

  // The server adds a few drafts per request and says how many are left.
  let created = 0;
  const failed = [];
  let pending = events;
  while (pending.length) {
    const r = await postSync(token, since, pending);
    created += r.created.length;
    for (const c of r.created) console.log(`  ✓ draft added: ${c.date}  ${c.title}`);
    failed.push(...r.failed);
    if (!r.remaining) break;
    // Send only what the server has not handled yet.
    const done = new Set([...r.created.map((c) => c.id.replace('meetup-mu-', '')), ...r.failed.map((f) => f.meetupId)]);
    const next = pending.filter((e) => !done.has(e.id));
    if (next.length === pending.length) break; // no progress: stop rather than loop
    pending = next;
  }
  for (const f of failed) console.log(`  ✗ Meetup event ${f.meetupId}: ${f.error}`);
  console.log(`\nAdded ${created} draft(s). Review them in the admin console (Meetups → Draft), set the type and links, then publish.`);
  if (failed.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`\n${error.message}`);
  process.exit(1);
});
