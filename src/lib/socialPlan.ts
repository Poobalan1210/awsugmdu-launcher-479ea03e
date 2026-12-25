import schedule from '../../infrastructure/terraform/lambda/social-agent/knowledge/schedule.json' with { type: 'json' };
import type { SocialChannel } from './social';

/**
 * The social media plan on an event: which posts to make and when. The event
 * form suggests it from schedule.json, people change it, and the drafting agent
 * (lambda/social-agent) writes exactly the posts it lists.
 */
export interface SocialPlanPost {
  step: string;
  at: string;
  channels: SocialChannel[];
}

export interface SocialPlan {
  posts: SocialPlanPost[];
  /** What the organiser wants the agent to know or do in every post. */
  note: string;
}

/** The parts of an event the plan depends on. */
export interface PlanEvent {
  date: string;
  time: string;
  type: string;
  location?: string;
  endDate?: string;
}

export interface SuggestedPost extends SocialPlanPost {
  /** Part of the usual plan for this kind of event. */
  usual: boolean;
}

interface Step { step: string; daysBefore?: number; time?: string; minutesBefore?: number; channels: string[] }

export const STEP_LABELS: Record<string, string> = {
  launch: 'Announcement', reason_to_come: 'Why come', few_days: 'Few days to go', day_before: 'Day before',
  arrival: 'Arrival details', one_hour: 'One hour to go', live: 'Live now', thanks: 'Thank you',
};

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const IST_OFFSET = 330 * MINUTE;
const DAY_OPENS = 8 * 60; // nothing is suggested before 08:00 or after 21:00
const DAY_CLOSES = 21 * 60;

const ist = (date: string, time: string) => new Date(`${date}T${time}:00+05:30`);
const istClock = (at: Date) => new Date(at.getTime() + IST_OFFSET);
const istMinutes = (at: Date) => istClock(at).getUTCHours() * 60 + istClock(at).getUTCMinutes();
const shiftDate = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 24 * HOUR).toISOString().slice(0, 10);

/** The nearest time on the same day that is not too early or too late. */
function allowed(at: Date): Date {
  const minutes = istMinutes(at);
  return new Date(at.getTime() + (Math.min(Math.max(minutes, DAY_OPENS), DAY_CLOSES) - minutes) * MINUTE);
}

/** The next full hour at least an hour away, moved to the morning if it is late. */
function nextSlot(now: Date): Date {
  const at = new Date(Math.ceil((now.getTime() + HOUR + IST_OFFSET) / HOUR) * HOUR - IST_OFFSET);
  if (istMinutes(at) > DAY_CLOSES) return ist(shiftDate(istClock(at).toISOString().slice(0, 10), 1), '08:00');
  return allowed(at);
}

function scheduleFor(event: PlanEvent): Step[] {
  const types = schedule.eventTypes as Record<string, { steps: Step[] }>;
  const online = isOnline(event);
  if (event.type === 'circles') return types.circle.steps;
  if (event.type === 'college-champ' || event.type === 'cloud-club') return types.college.steps;
  return event.type === 'in-person' || event.type === 'hybrid' || !online ? types.in_person.steps : types.online_sprint.steps;
}

const isOnline = ({ location }: PlanEvent) =>
  !location?.trim() || /\b(online|virtual|google meet|zoom|youtube)\b/i.test(location);

/** Channels the agent has a word limit for, so can write this step for. */
export const channelsFor = (step: string) =>
  (Object.keys(schedule.wordLimits) as SocialChannel[]).filter((c) => step in schedule.wordLimits[c]);

/** Every post that still makes sense for the event, in order. Times are never in the past. */
export function suggestPosts(event: PlanEvent, now = new Date()): SuggestedPost[] {
  if (!/^\d{4}-\d\d-\d\d$/.test(event.date) || !/^\d\d:\d\d/.test(event.time)) return [];
  const start = ist(event.date, event.time.slice(0, 5));
  if (Number.isNaN(start.getTime()) || start <= now) return [];
  const lastDay = event.endDate && event.endDate > event.date ? event.endDate : event.date;
  const soon = new Date(now.getTime() + 30 * MINUTE);
  const usualSteps = scheduleFor(event);
  const { in_person, online_sprint } = schedule.eventTypes as Record<string, { steps: Step[] }>;
  let lateLaunch: Date | null = null;
  const posts: SuggestedPost[] = [];

  for (const step of Object.keys(STEP_LABELS)) {
    if (step === 'arrival' && isOnline(event)) continue;
    const usualStep = usualSteps.find((s) => s.step === step);
    const { time, minutesBefore, channels, ...rest } =
      (usualStep || [...in_person.steps, ...online_sprint.steps].find((s) => s.step === step))!;
    // Added to a shorter plan, "why come" goes between the announcement and "few days to go".
    const daysBefore = step === 'reason_to_come' && !usualStep ? 5 : rest.daysBefore;
    const exact = daysBefore === undefined
      ? new Date(start.getTime() - minutesBefore! * MINUTE)
      : ist(shiftDate(daysBefore < 0 ? lastDay : event.date, -daysBefore), time!);
    let at = allowed(exact);
    let usual = !!usualStep;

    if (step === 'launch' && at < soon) {
      at = nextSlot(now);
      lateLaunch = at;
      if (at.getTime() > start.getTime() - 2 * HOUR) continue;
    }
    if (at < soon) continue;
    // "In an hour" and "live now" are only true at their own time.
    if ((step === 'one_hour' || step === 'live') && at.getTime() !== exact.getTime()) continue;
    if (step !== 'live' && step !== 'thanks' && at >= start) continue;
    // Nothing goes out before the event is announced.
    if (!usualStep && posts[0]?.step === 'launch' && at.toISOString() <= posts[0].at) continue;
    // Late start: do not follow the announcement with a reminder the same day.
    if (lateLaunch && ['reason_to_come', 'few_days', 'day_before'].includes(step)
      && at.getTime() < lateLaunch.getTime() + 12 * HOUR) usual = false;
    posts.push({ step, at: at.toISOString(), channels: channels as SocialChannel[], usual });
  }
  return posts;
}
