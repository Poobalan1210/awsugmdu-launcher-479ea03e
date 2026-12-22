#!/usr/bin/env node
/**
 * Sync from Meetup, run from an organiser's computer.
 *
 * The server normally does this itself, every night and from the admin
 * console's "Sync from Meetup" button: it reads the group's public Meetup
 * calendar feed and adds new events as DRAFT meetups. This script is the
 * fallback for when Meetup refuses the feed to our AWS server. It reads the
 * same feed here, with the same parser (lambda/meetups-crud/meetup-feed.js),
 * and sends the events to POST /meetups/sync-meetup, which creates the drafts.
 * Nothing is published and no attendance is marked, so no member is emailed or
 * given points. Safe to run again: events already on the platform are skipped.
 *
 * Usage:
 *   npm run sync-meetup               # add new events as drafts
 *   npm run sync-meetup -- --dry-run  # only list what would be added
 *
 * Needs your sign-in token: in the admin console, Meetups tab, click
 * "Sync from Meetup", open "If Meetup refuses our server" and click
 * "Copy sign-in token", then paste it when asked (or set ADMIN_ID_TOKEN).
 * It is valid for about an hour.
 */
import readline from 'node:readline';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { fetchFeedEvents, feedUrl } = require(path.join(here, '../infrastructure/terraform/lambda/meetups-crud/meetup-feed.js'));

const GROUP = process.env.MEETUP_GROUP_URLNAME || 'aws-user-group-madurai';
const API = process.env.VITE_API_ENDPOINT || 'https://2q4zt5zl9e.execute-api.us-east-1.amazonaws.com/dev';
const DRY_RUN = process.argv.slice(2).includes('--dry-run');

/** Meetup event ids already linked from a meetup on the site. */
async function platformMeetupIds() {
  const res = await fetch(`${API}/meetups`);
  if (!res.ok) throw new Error(`GET /meetups -> HTTP ${res.status}`);
  const json = await res.json();
  const ids = new Set();
  for (const m of json.meetups || []) {
    const id = String(m.meetupUrl || '').match(/events\/([A-Za-z0-9]+)/)?.[1];
    if (id) ids.add(id);
  }
  return ids;
}

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    process.stdout.write(question);
    rl._writeToOutput = () => {}; // don't echo the token
    rl.question('', (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer.trim()); });
  });
}

async function postSync(token, events) {
  const res = await fetch(`${API}/meetups/sync-meetup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ events }),
  });
  const json = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) {
    throw new Error(`${json.error || json.message || 'Not allowed'} (HTTP ${res.status}). Copy a fresh sign-in token from the admin console and try again.`);
  }
  if (!res.ok) throw new Error(`Sync failed (HTTP ${res.status}): ${json.error || json.message || res.statusText}`);
  return json;
}

async function main() {
  console.log(`Reading ${feedUrl(GROUP)} ...`);
  const [feed, onSite] = await Promise.all([fetchFeedEvents(GROUP), platformMeetupIds()]);
  // Published meetups only: the site's public list leaves drafts out, and the
  // server skips events it already has as drafts.
  const missing = feed.filter((e) => !onSite.has(e.id));
  console.log(`${feed.length} upcoming event(s) on Meetup, ${feed.length - missing.length} already published on the site.`);
  if (!missing.length) { console.log('Already up to date.'); return; }
  for (const e of missing) console.log(`  + ${e.dateTime.slice(0, 10)}  ${e.title}`);
  if (DRY_RUN) { console.log('\nDry run: nothing was sent.'); return; }

  const token = process.env.ADMIN_ID_TOKEN || await askHidden('\nPaste your sign-in token (from the admin console): ');
  if (!token) throw new Error('No sign-in token given.');

  // The server adds a few drafts per request and says how many are left.
  let created = 0;
  let already = 0;
  const failed = [];
  let pending = missing;
  while (pending.length) {
    const r = await postSync(token, pending);
    created += r.created.length;
    already = r.alreadyOnPlatform;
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
  if (!created && !failed.length && already) console.log('Those events are already on the site as drafts.');
  console.log(`\nAdded ${created} draft(s). Review them in the admin console (Meetups → Draft): set the type, links and poster, then publish.`);
  if (failed.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`\n${error.message}`);
  process.exit(1);
});
