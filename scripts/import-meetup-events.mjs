#!/usr/bin/env node
/**
 * Import Meetup events (downloaded by fetch-meetup-events.mjs) into the platform.
 *
 * For each event in scripts/meetup-import-mapping.json:
 *   1. upload poster.* to the posters bucket (presigned URL via POST /upload)
 *   2. POST /meetups with title, description, date/time (IST), duration, type + link
 *   3. PATCH /meetups/{id}/publish  -> past events become "completed"
 *   4. POST /meetups/{id}/mark-attendance with the RSVP "Yes" member IDs
 *
 * Dry run by default (prints what it would do). Writes happen only with --apply.
 * Progress is saved to meetup-import/import-state.json so re-runs skip finished
 * steps, and events already on the platform (same Meetup event ID) are skipped.
 *
 * Usage:
 *   node scripts/import-meetup-events.mjs                      # dry run
 *   ADMIN_ID_TOKEN=... node scripts/import-meetup-events.mjs --apply [--only 316016047,316031555] [--skip-attendance]
 *
 * ADMIN_ID_TOKEN is the Cognito ID token of an admin account signed in to awsugmdu.in.
 * NOTE: mark-attendance emails every member it awards points to.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const API = process.env.VITE_API_ENDPOINT || 'https://2q4zt5zl9e.execute-api.us-east-1.amazonaws.com/dev';
const ROOT = path.resolve('meetup-import');
const MAPPING = path.resolve('scripts/meetup-import-mapping.json');
const STATE = path.join(ROOT, 'import-state.json');

const argv = process.argv.slice(2);
const APPLY = argv.includes('--apply');
const SKIP_ATTENDANCE = argv.includes('--skip-attendance');
const ONLY = (argv[argv.indexOf('--only') + 1] || '').split(',').filter(s => /^\d+$/.test(s));
const TOKEN = process.env.ADMIN_ID_TOKEN;

// Points for imported events
const POINTS = { attendeePoints: 25, speakerPoints: 50, volunteerPoints: 50, hostPoints: 50 };

if (APPLY && !TOKEN) {
  console.error('Set ADMIN_ID_TOKEN to an admin Cognito ID token to run with --apply.');
  process.exit(1);
}

async function api(p, { method = 'GET', body } = {}) {
  const res = await fetch(`${API}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(TOKEN && { Authorization: `Bearer ${TOKEN}` }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status}: ${json.error || json.message || res.statusText}`);
  return json;
}

// "2026-08-02T18:30:00+05:30" -> { date: "2026-08-02", time: "18:30" } (Meetup returns IST offsets for this group)
function istDateTime(iso) {
  const d = new Date(new Date(iso).getTime() + 330 * 60000);
  return { date: d.toISOString().slice(0, 10), time: d.toISOString().slice(11, 16) };
}

// ISO 8601 duration "PT1H30M" -> "1 hour 30 mins" (matches existing platform values)
function humanDuration(iso) {
  const m = /PT(?:(\d+)H)?(?:(\d+)M)?/.exec(iso || '');
  if (!m) return undefined;
  const h = +(m[1] || 0), min = +(m[2] || 0);
  return [h && `${h} hour${h > 1 ? 's' : ''}`, min && `${min} mins`].filter(Boolean).join(' ') || undefined;
}

// Meetup descriptions are plain text with single newlines; make each line its own
// markdown paragraph so the platform's markdown renderer keeps the line breaks.
function toMarkdown(text) {
  return (text || '').split('\n').map(l => l.trimEnd()).filter(Boolean).join('\n\n');
}

function shortDescription(text) {
  const first = (text || '').split('\n').map(s => s.trim()).find(Boolean) || '';
  return first.length > 280 ? first.slice(0, 277) + '…' : first;
}

async function uploadPoster(file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  const contentType = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
  const { presignedUrl, publicUrl } = await api('/upload', {
    method: 'POST',
    body: { fileName: `meetup-${path.basename(path.dirname(file))}.${ext}`, contentType, bucketType: 'meetup-posters' },
  });
  const put = await fetch(presignedUrl, {
    method: 'PUT',
    body: await fs.readFile(file),
    headers: { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=31536000, immutable' },
  });
  if (!put.ok) throw new Error(`Poster upload failed: ${put.status} ${put.statusText}`);
  return publicUrl;
}

async function main() {
  const mapping = JSON.parse(await fs.readFile(MAPPING, 'utf8')).events;
  const state = JSON.parse(await fs.readFile(STATE, 'utf8').catch(() => '{}'));
  const save = () => fs.writeFile(STATE, JSON.stringify(state, null, 2));

  const { meetups = [] } = await api('/meetups');
  const onPlatform = new Map(meetups.map(m => [(m.meetupUrl || '').match(/events\/(\d+)/)?.[1], m]).filter(([k]) => k));

  const folders = (await fs.readdir(ROOT, { withFileTypes: true })).filter(d => d.isDirectory()).map(d => d.name).sort();
  console.log(`${APPLY ? 'APPLY' : 'DRY RUN'} — ${folders.length} downloaded events\n`);

  for (const folder of folders) {
    const dir = path.join(ROOT, folder);
    const ev = JSON.parse(await fs.readFile(path.join(dir, 'event.json'), 'utf8'));
    if (ONLY.length && !ONLY.includes(ev.meetupId)) continue;

    const map = mapping[ev.meetupId];
    if (!map) { console.log(`- skip ${folder}: not in mapping`); continue; }

    const s = (state[ev.meetupId] ||= {});
    const existing = onPlatform.get(ev.meetupId);
    if (existing && !s.platformId) s.platformId = existing.id;

    const { date, time } = istDateTime(ev.dateTime);
    const description = await fs.readFile(path.join(dir, 'description.md'), 'utf8').then(t => t.replace(/^# .*\n+/, ''));
    const location = ev.eventType === 'PHYSICAL' && ev.venue ? [ev.venue.name, ev.venue.city].filter(Boolean).join(', ') : undefined;

    const payload = {
      title: ev.title,
      description: shortDescription(description),
      richDescription: toMarkdown(description),
      date, time,
      duration: humanDuration(ev.duration),
      type: map.type,
      location,
      meetupUrl: ev.meetupUrl,
      ...(map.sprintId && { sprintId: map.sprintId }),
      ...(map.certificationGroupId && { certificationGroupId: map.certificationGroupId }),
      ...(map.collegeId && { collegeId: map.collegeId }),
    };

    const link = map.sprintId || map.certificationGroupId || map.collegeId || '—';
    console.log(`#${map.n} ${date} ${time} ${ev.title}\n    type=${map.type} link=${link} duration=${payload.duration} location=${location || 'online'} poster=${ev.posterFile || 'none'} attendees=${ev.rsvpYesMemberIds.length}`);
    if (s.platformId) console.log(`    already on platform: ${s.platformId}`);
    if (!APPLY) continue;

    try {
      if (!s.platformId) {
        if (ev.posterFile && !s.image) { s.image = await uploadPoster(path.join(dir, ev.posterFile)); await save(); }
        const { meetup } = await api('/meetups', { method: 'POST', body: { ...payload, image: s.image } });
        s.platformId = meetup.id; await save();
        console.log(`    ✓ created ${meetup.id}`);
      }
      if (!s.pointsSet) {
        // createMeetup ignores attendeePoints, so set all point values with an update.
        await api(`/meetups/${s.platformId}`, { method: 'PUT', body: POINTS });
        s.pointsSet = true; await save();
        console.log(`    ✓ points set ${JSON.stringify(POINTS)}`);
      }
      if (!s.published) {
        const { meetup } = await api(`/meetups/${s.platformId}/publish`, { method: 'PATCH', body: { publish: true } });
        s.published = meetup.status; await save();
        console.log(`    ✓ published (status: ${meetup.status})`);
      }
      if (!SKIP_ATTENDANCE && !s.attendance && ev.rsvpYesMemberIds.length) {
        const r = await api(`/meetups/${s.platformId}/mark-attendance`, { method: 'POST', body: { memberIds: ev.rsvpYesMemberIds, pointsPerAttendee: POINTS.attendeePoints } });
        s.attendance = r.summary; await save();
        console.log(`    ✓ attendance: ${JSON.stringify(r.summary)}`);
      }
    } catch (err) {
      console.error(`    ✗ ${err.message}`);
      await save();
    }
  }
}

main().catch(err => { console.error(err); process.exit(1); });
