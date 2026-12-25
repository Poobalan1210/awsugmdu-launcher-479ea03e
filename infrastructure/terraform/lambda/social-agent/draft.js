// Asks the model for one post, then checks it against the event's own facts.
const { readFileSync } = require('fs');
const path = require('path');
const { BedrockRuntimeClient, ConverseCommand } = require('@aws-sdk/client-bedrock-runtime');
const schedule = require('./knowledge/schedule.json');
const { examples } = require('./knowledge/examples.json');

const MODEL_ID = process.env.MODEL_ID || 'us.amazon.ergo-1.0';
const read = (name) => readFileSync(path.join(__dirname, 'knowledge', name), 'utf8');
const INSTRUCTIONS = read('instructions.md');
const STEPS = Object.fromEntries(
  [...read('steps.md').matchAll(/^## (\w+)\n([\s\S]*?)(?=^## |$(?![\s\S]))/gm)].map((m) => [m[1], m[2].trim()]),
);

const bedrock = new BedrockRuntimeClient({ maxAttempts: 4 });

const BANNED = ['unlock', 'supercharge', 'dive into', 'level up', 'game-changer', 'cutting-edge', 'seamless',
  'next frontier', "don't miss out", 'exciting', 'thrilled', 'remainder'];
/** Things a post must not say unless the event details mention them. */
const CLAIMS = [
  [/\bfree\b/i, 'free'],
  [/\bopen to (all|everyone|anyone)\b/i, 'open to everyone'],
  [/\b(limited|few|last) (seats|spots|places)\b|\b(seats|spots|places) (are )?(limited|filling)/i, 'limited seats'],
  [/\bcertificates?\b/i, 'a certificate'],
  [/\brecord(ed|ing)s?\b/i, 'a recording'],
  [/\b(swag|goodies|prizes?)\b/i, 'swag or prizes'],
  [/\bpoints\b/i, 'points'],
  [/\b(laptops?|chargers?|id cards?)\b/i, 'what to bring'],
  [/\b(lunch|snacks?|refreshments|food|breakfast|coffee|tea)\b/i, 'food or drinks'],
  [/\b(parking|wi-?fi)\b/i, 'parking or Wi-Fi'],
];
const unsupported = (text, source) => CLAIMS.filter(([p]) => p.test(text) && !p.test(source)).map(([, claim]) => claim);
const sourceOf = ({ facts, postAt }) => `${valuesIn(facts).join('\n')}\n${postAt}`;
const URLS = /https?:\/\/[^\s)*\]]+/g;
const words = (text) => text.replace(URLS, '').split(/\s+/).filter(Boolean).length;
const numbers = (text) => (text.match(/\d+/g) || []).map(Number);

const valuesIn = (v) => (v && typeof v === 'object' ? Object.values(v).flatMap(valuesIn) : [String(v ?? '')]);

/** What is wrong with a draft, in words both the model and an organiser can act on. */
function problemsIn(text, { channel, step, facts, postAt, daysLeft }) {
  const source = sourceOf({ facts, postAt });
  const problems = [];
  const limit = schedule.wordLimits[channel][step];
  const count = words(text);
  if (count > limit) problems.push(`It has ${count} words, and the limit is ${limit}.`);
  const emojis = (text.match(/\p{Extended_Pictographic}/gu) || []).length;
  if (emojis > schedule.maxEmojis[channel]) problems.push(`It has ${emojis} emojis, and the limit is ${schedule.maxEmojis[channel]}.`);

  const links = (text.match(URLS) || []).map((l) => l.replace(/[.,;:!?/]+$/, ''));
  if (channel === 'instagram') {
    if (links.length) problems.push('Links cannot be tapped in an Instagram caption.');
  } else {
    const known = new Set((source.match(URLS) || []).map((l) => l.replace(/[.,;:!?/]+$/, '')));
    for (const l of links) if (!known.has(l)) problems.push(`This link is not in the event details: ${l}`);
    if (!links.length && step !== 'arrival') problems.push('It has no link.');
  }
  if (channel === 'whatsapp' ? /\*\*|^#+\s/m.test(text) : /\*/.test(text)) problems.push('It has formatting this app does not show.');
  if (channel === 'whatsapp' && /(^|\s)#\w/.test(text)) problems.push('WhatsApp posts do not use hashtags.');
  if (/[\u0B80-\u0BFF]/.test(text)) problems.push('It uses Tamil script. Use English letters.');
  const lower = text.toLowerCase().replace(/’/g, "'");
  const used = BANNED.filter((b) => lower.includes(b));
  if (used.length) problems.push(`It uses words we avoid: ${used.join(', ')}.`);

  const knownNumbers = new Set([...numbers(source), daysLeft, 1]);
  const extra = [...new Set(numbers(text.replace(URLS, '')).filter((n) => !knownNumbers.has(n)))];
  if (extra.length) problems.push(`These numbers are not in the event details: ${extra.join(', ')}.`);
  const weekdays = text.match(/\b(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b/g) || [];
  const wrongDay = weekdays.find((d) => !source.includes(d));
  if (wrongDay) problems.push(`The event details do not mention ${wrongDay}.`);
  // "This Sunday" a week ahead sends people on the wrong day.
  const [closeDay] = text.match(/\bthis (coming )?((mon|tues|wednes|thurs|fri|satur|sun)day|weekend)\b/i) || [];
  if (closeDay && daysLeft > 6) problems.push(`It says "${closeDay}", but the event is ${daysLeft} days after this post.`);
  if (/\btomorrow\b/i.test(text) && daysLeft !== 1) problems.push('It says "tomorrow", but the event is not the day after this post.');
  if (/\byesterday\b/i.test(text) && daysLeft !== -1) problems.push('It says "yesterday", but the event was not the day before this post.');
  for (const claim of unsupported(text, source)) problems.push(`It mentions ${claim}, which is not in the event details.`);
  return problems;
}

/** The model's JSON, or null when the reply cannot be used. */
function parseReply(raw) {
  const json = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
  try {
    const reply = JSON.parse(json);
    if (typeof reply.text !== 'string' || !reply.text.trim()) return null;
    return {
      text: reply.text.trim(),
      personalLine: typeof reply.personalLine === 'string' ? reply.personalLine.trim().slice(0, 300) : '',
      missing: (Array.isArray(reply.missing) ? reply.missing : [])
        .filter((m) => typeof m === 'string' && m.trim()).map((m) => m.trim().slice(0, 300)).slice(0, 8),
    };
  } catch {
    return null;
  }
}

async function ask(messages) {
  const response = await bedrock.send(new ConverseCommand({
    modelId: MODEL_ID,
    system: [{ text: INSTRUCTIONS }],
    messages,
    // Ergo reasons before it answers and rejects `temperature`.
    inferenceConfig: { maxTokens: 12000 },
  }), { abortSignal: AbortSignal.timeout(80 * 1000) });
  return (response.output?.message?.content || []).map((c) => c.text || '').join('');
}

function examplesFor(channel, step) {
  const same = examples.filter((e) => e.channel === channel && e.step === step);
  return (same.length ? same : examples.filter((e) => e.channel === channel)).slice(0, 3).map((e) => e.text);
}

/**
 * Write one post. Always resolves: { text, personalLine, checks }, where checks
 * are the things a person should look at. text is '' if the model failed.
 */
async function writeDraft(brief) {
  const { channel, step, facts, postAt, daysLeft, planNote, current, note } = brief;
  const request = [
    JSON.stringify({
      channel, step, postAt, daysLeft,
      maxWords: schedule.wordLimits[channel][step],
      maxEmojis: schedule.maxEmojis[channel],
      event: facts,
    }, null, 1),
    `What this step is for:\n${STEPS[step]}`,
    `Examples for tone only:\n${examplesFor(channel, step).join('\n---\n') || 'None'}`,
    ...(planNote ? [`What the organisers want in every post for this event (use any facts it contains):\n${planNote}`] : []),
    ...(current ? [`The current text, which an organiser wants rewritten:\n${current}`] : []),
    ...(note ? [`What the organiser asked for (use any facts it contains):\n${note}`] : []),
  ].join('\n\n');
  const messages = [{ role: 'user', content: [{ text: request }] }];
  // Facts organisers type for the agent count as known.
  const context = { ...brief, facts: { ...facts, organiserNotes: [planNote, note].filter(Boolean) } };

  let best = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const raw = await ask(messages);
      const reply = parseReply(raw);
      if (reply) {
        const problems = problemsIn(reply.text, context);
        if (unsupported(reply.personalLine, sourceOf(context)).length) reply.personalLine = '';
        if (!best || problems.length < best.problems.length) best = { ...reply, problems };
        if (!problems.length) break;
        messages.push(
          { role: 'assistant', content: [{ text: raw }] },
          { role: 'user', content: [{ text: `Fix these problems and reply with the whole JSON again:\n- ${problems.join('\n- ')}` }] },
        );
      }
    } catch (error) {
      console.error(`social-agent: ${channel}/${step} attempt ${attempt + 1} failed`, error);
    }
  }
  if (!best) return { text: '', personalLine: '', checks: ['The agent could not write this one. Try Rewrite, or write it yourself.'] };
  return { text: best.text, personalLine: best.personalLine, checks: [...best.problems, ...best.missing] };
}

module.exports = { writeDraft, problemsIn, parseReply, STEPS };
