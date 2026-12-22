// Reads a Meetup group's public calendar feed
// (https://www.meetup.com/<group>/events/ical/), the feed Meetup publishes for
// calendar apps. It needs no sign-in and no Meetup Pro, unlike Meetup's API.
//
// The feed lists the group's upcoming events, so "Sync from Meetup" picks an
// event up once it is announced, not after it has happened. It carries the
// title, description, start and end, location and link, but no poster.
//
// Events come back in the shape meetup-sync.js takes:
//   { id, title, description, dateTime (ISO, UTC), duration (ISO 8601),
//     eventType ('PHYSICAL' | 'ONLINE'), eventUrl, venue: { name, city } }

const FEED_TIMEOUT_MS = 10000;
const DEFAULT_TZ = 'Asia/Kolkata';

function feedUrl(group) {
  return `https://www.meetup.com/${encodeURIComponent(group)}/events/ical/`;
}

async function fetchFeedEvents(group) {
  const res = await fetch(feedUrl(group), {
    headers: { 'user-agent': 'awsugmdu-sync/1.0 (+https://www.awsugmdu.in)', accept: 'text/calendar' },
    signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
  });
  if (!res.ok) {
    const error = new Error(`Meetup's calendar feed returned HTTP ${res.status}`);
    error.feedStatus = res.status;
    throw error;
  }
  const text = await res.text();
  if (!text.includes('BEGIN:VCALENDAR')) throw new Error("Meetup's calendar feed did not return a calendar");
  return parseCalendar(text);
}

/** Unfold continuation lines and split into { name, params, value }. */
function contentLines(text) {
  const unfolded = text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
  const lines = [];
  for (const raw of unfolded.split('\n')) {
    if (!raw) continue;
    // NAME;PARAM=x;PARAM="y:z":VALUE. The first colon outside quotes ends the name part.
    let i = 0, quoted = false;
    for (; i < raw.length; i++) {
      if (raw[i] === '"') quoted = !quoted;
      else if (raw[i] === ':' && !quoted) break;
    }
    if (i >= raw.length) continue;
    const [name, ...paramParts] = raw.slice(0, i).split(';');
    const params = {};
    for (const p of paramParts) {
      const eq = p.indexOf('=');
      if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
    }
    lines.push({ name: name.toUpperCase(), params, value: raw.slice(i + 1) });
  }
  return lines;
}

function unescapeText(v) {
  return (v || '').replace(/\\([\\;,nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));
}

/** Offset of `tz` from UTC at instant `ms`, in milliseconds. */
function tzOffsetMs(ms, tz) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms));
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms;
}

/** A DTSTART/DTEND value as a UTC instant (ms), or NaN. */
function parseDate({ value, params }, calendarTz) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value || '');
  if (!m) return NaN;
  const [, y, mo, d, h = '00', mi = '00', s = '00', z] = m;
  const wall = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s);
  if (z) return wall;
  let tz = params.TZID || calendarTz || DEFAULT_TZ;
  try { tzOffsetMs(wall, tz); } catch { tz = DEFAULT_TZ; }
  // Wall-clock time in `tz` -> UTC; a second pass settles daylight-saving edges.
  let t = wall - tzOffsetMs(wall, tz);
  const again = tzOffsetMs(t, tz);
  if (wall - again !== t) t = wall - again;
  return t;
}

function isoDuration(ms) {
  const mins = Math.round(ms / 60000);
  if (!(mins > 0)) return undefined;
  const h = Math.floor(mins / 60), m = mins % 60;
  return `PT${h ? `${h}H` : ''}${m ? `${m}M` : ''}`;
}

/** Meetup event id from the event link or the UID (event_<id>@meetup.com). */
function eventId(url, uid) {
  return (/\/events\/([A-Za-z0-9]+)/.exec(url || '') || /^event_([A-Za-z0-9]+)@/.exec(uid || '') || [])[1];
}

/**
 * Meetup's descriptions can open with the group name and close with the event
 * link. Drop those so the draft starts with the event's own text.
 */
function cleanDescription(text, groupName, url) {
  const lines = text.split('\n');
  if (groupName && lines[0]?.trim() === groupName) lines.shift();
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  if (url && lines.at(-1)?.trim().replace(/\/$/, '') === url.replace(/\/$/, '')) lines.pop();
  return lines.join('\n').trim();
}

function parseCalendar(text) {
  const lines = contentLines(text);
  const calendarTz = lines.find((l) => l.name === 'X-WR-TIMEZONE')?.value;
  const groupName = unescapeText(lines.find((l) => l.name === 'X-WR-CALNAME' || l.name === 'NAME')?.value);

  const events = [];
  let cur = null;
  for (const line of lines) {
    if (line.name === 'BEGIN' && line.value === 'VEVENT') { cur = {}; continue; }
    if (line.name === 'END' && line.value === 'VEVENT') {
      if (cur) events.push(cur);
      cur = null;
      continue;
    }
    if (cur && !(line.name in cur)) cur[line.name] = line;
  }

  const out = [];
  for (const e of events) {
    if (/^CANCELLED$/i.test(e.STATUS?.value || '')) continue;
    const url = (e.URL?.value || '').trim();
    const id = eventId(url, e.UID?.value);
    const start = e.DTSTART ? parseDate(e.DTSTART, calendarTz) : NaN;
    const title = unescapeText(e.SUMMARY?.value).trim();
    if (!id || !title || Number.isNaN(start)) continue;
    const end = e.DTEND ? parseDate(e.DTEND, calendarTz) : NaN;
    const location = unescapeText(e.LOCATION?.value).trim();
    const online = !location || /\bonline\b/i.test(location);
    out.push({
      id,
      title,
      description: cleanDescription(unescapeText(e.DESCRIPTION?.value), groupName, url),
      dateTime: new Date(start).toISOString(),
      duration: Number.isNaN(end) ? undefined : isoDuration(end - start),
      eventType: online ? 'ONLINE' : 'PHYSICAL',
      eventUrl: url || `https://www.meetup.com/events/${id}/`,
      venue: online ? undefined : { name: location, city: '' },
    });
  }
  return out;
}

module.exports = { fetchFeedEvents, parseCalendar, feedUrl };
