// Turns a meetup into the facts the agent may use. No AWS calls. The dates come
// from the event's social media plan, which the event form makes (src/lib/socialPlan.ts).
const { createHash } = require('crypto');

const SITE_MEETUPS = 'https://www.awsugmdu.in/meetups';

const isOnline = (meetup) => !String(meetup.location || '').trim()
  || /\b(online|virtual|google meet|zoom|youtube)\b/i.test(meetup.location);

function startOf(meetup) {
  const date = String(meetup.date || '').slice(0, 10);
  const time = String(meetup.time || '').slice(0, 5);
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !/^\d\d:\d\d$/.test(time)) return null;
  const start = new Date(`${date}T${time}:00+05:30`);
  return Number.isNaN(start.getTime()) ? null : { date, start };
}

function plainText(html) {
  return String(html || '')
    .replace(/<\/(p|div|h[1-6]|li|ul|ol)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n')
    .trim();
}

const format = (at, options) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', ...options }).format(at);
const spokenTime = (at) => new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit',
}).format(at).replace(/\s/g, ' ');
/** "Sunday, 24 May 2026, 10:00 AM IST" */
const spokenWhen = (at) =>
  `${format(at, { weekday: 'long' })}, ${format(at, { day: 'numeric', month: 'long', year: 'numeric' })}, ${spokenTime(at)} IST`;

// An invited speaker is not announced until they accept.
const speakersOf = (meetup) => (Array.isArray(meetup.speakers) ? meetup.speakers : [])
  .filter((s) => s?.name && (!s.inviteStatus || s.inviteStatus === 'accepted'));

/** Everything the agent may state about the event. */
function factsOf(meetup) {
  const event = startOf(meetup);
  const optional = {
    duration: meetup.duration,
    joinLink: isOnline(meetup) ? meetup.meetingLink : undefined,
    shortDescription: meetup.description,
    details: plainText(meetup.richDescription).slice(0, 5000),
  };
  return {
    title: meetup.title,
    when: event ? spokenWhen(event.start) : '',
    place: isOnline(meetup) ? 'Online' : meetup.location || '',
    speakers: speakersOf(meetup).map((s) => Object.fromEntries(
      ['name', 'designation', 'company', 'topic'].filter((k) => s[k]).map((k) => [k, String(s[k]).trim()]),
    )),
    registrationLink: meetup.meetupUrl || SITE_MEETUPS,
    ...Object.fromEntries(Object.entries(optional).filter(([, v]) => v)),
  };
}

/** Changes only when something the agent writes from changes. */
const factsKey = (meetup) => createHash('sha256')
  .update(JSON.stringify([factsOf(meetup), meetup.socialPlan?.note || ''])).digest('hex').slice(0, 16);

const tagNotesOf = (meetup) => speakersOf(meetup)
  .map((s) => (s.linkedIn ? `${s.name.trim()}: ${s.linkedIn}` : s.name.trim())).join('\n').slice(0, 1000);

const posterOf = (meetup) => (/^https:\/\//.test(meetup.image || '')
  ? [{ url: meetup.image, alt: `Poster for ${meetup.title}`.slice(0, 1000) }] : []);

module.exports = { factsOf, factsKey, posterOf, spokenWhen, startOf, tagNotesOf };
