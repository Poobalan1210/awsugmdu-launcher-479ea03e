import { callApi } from './api';

/**
 * Social media calendar: the team writes posts, main leads review them, and the
 * team publishes the ones marked good to go. The rules are enforced by the
 * social-crud Lambda; the checks here only decide what to show.
 */

export type SocialChannel = 'whatsapp' | 'linkedin' | 'instagram';
export type SocialStatus = 'draft' | 'in_review' | 'changes_requested' | 'approved' | 'published';

export interface SocialPerson {
  id: string;
  name: string;
}

export interface SocialImage {
  url: string;
  alt: string;
}

/** The part of a post people edit. */
export interface SocialPostInput {
  title: string;
  channels: SocialChannel[];
  captions: Record<SocialChannel, string>;
  images: SocialImage[];
  tagNotes: string;
  scheduledAt: string | null;
}

export interface SocialComment {
  id: string;
  by: SocialPerson;
  at: string;
  text: string;
  kind: 'comment' | 'changes_requested';
}

/** On posts the drafting agent wrote for an event. */
export interface SocialAgentInfo {
  meetupId: string;
  meetupTitle: string;
  step: string;
  /** Per channel, what a person should check before approving. */
  checks: Partial<Record<SocialChannel, string[]>>;
  /** A line to adapt and send with the WhatsApp message. */
  personalLine: string;
  rewriting?: { id: string; at: string; channel: SocialChannel };
}

export interface SocialPost extends SocialPostInput {
  id: string;
  status: SocialStatus;
  version: number;
  createdAt: string;
  createdBy: SocialPerson;
  updatedAt: string;
  updatedBy: SocialPerson;
  submittedBy: SocialPerson | null;
  approvedBy: SocialPerson | null;
  approvedAt: string | null;
  publishedBy: SocialPerson | null;
  publishedAt: string | null;
  links: Partial<Record<SocialChannel, string>>;
  comments: SocialComment[];
  agent?: SocialAgentInfo;
  history: { action: string; by: SocialPerson; at: string }[];
}

/** Limits mirror rules.js in the Lambda. */
export const CHANNELS: Record<SocialChannel, { label: string; maxText: number; needsImage: boolean }> = {
  whatsapp: { label: 'WhatsApp', maxText: 4000, needsImage: false },
  linkedin: { label: 'LinkedIn', maxText: 3000, needsImage: false },
  instagram: { label: 'Instagram', maxText: 2200, needsImage: true },
};
export const CHANNEL_IDS = Object.keys(CHANNELS) as SocialChannel[];
export const MAX_IMAGES = 10;

// ── API ───────────────────────────────────────────────────────────

const postPath = (id: string) => `/social/posts/${encodeURIComponent(id)}`;

/** Everything not published yet, dated or not. */
export async function getOpenPosts(): Promise<SocialPost[]> {
  return (await callApi<{ posts: SocialPost[] }>('/social/posts?view=open')).posts;
}

/** Everything dated in one month (YYYY-MM, Indian time), published included. */
export async function getMonthPosts(month: string): Promise<SocialPost[]> {
  return (await callApi<{ posts: SocialPost[] }>(`/social/posts?month=${month}`)).posts;
}

export async function getSocialPost(id: string): Promise<SocialPost> {
  return (await callApi<{ post: SocialPost }>(postPath(id))).post;
}

export async function createSocialPost(input: SocialPostInput): Promise<SocialPost> {
  return (await callApi<{ post: SocialPost }>('/social/posts', { method: 'POST', body: JSON.stringify(input) })).post;
}

export async function updateSocialPost(post: SocialPost, input: SocialPostInput): Promise<SocialPost> {
  return (await callApi<{ post: SocialPost }>(postPath(post.id), {
    method: 'PUT',
    body: JSON.stringify({ ...input, version: post.version }),
  })).post;
}

export type SocialAction = 'submit' | 'approve' | 'request-changes' | 'publish' | 'unpublish';

export async function runSocialAction(
  post: SocialPost,
  action: SocialAction,
  extra: { comment?: string; links?: SocialPost['links'] } = {},
): Promise<SocialPost> {
  return (await callApi<{ post: SocialPost }>(`${postPath(post.id)}/${action}`, {
    method: 'POST',
    body: JSON.stringify({ ...extra, version: post.version }),
  })).post;
}

/** Ask the agent for a new version of one text. It arrives a little later, on the post itself. */
export async function rewriteSocialText(post: SocialPost, channel: SocialChannel, note: string): Promise<SocialPost> {
  return (await callApi<{ post: SocialPost }>(`${postPath(post.id)}/rewrite`, {
    method: 'POST',
    body: JSON.stringify({ version: post.version, channel, note }),
  })).post;
}

const REWRITE_TIMEOUT_MS = 3 * 60 * 1000; // as in rules.js

export const rewritingChannel = (post: SocialPost | null): SocialChannel | null =>
  post?.agent?.rewriting && Date.now() - new Date(post.agent.rewriting.at).getTime() < REWRITE_TIMEOUT_MS
    ? post.agent.rewriting.channel : null;

export async function addSocialComment(id: string, text: string): Promise<SocialPost> {
  return (await callApi<{ post: SocialPost }>(`${postPath(id)}/comments`, {
    method: 'POST',
    body: JSON.stringify({ text }),
  })).post;
}

export async function deleteSocialPost(post: SocialPost): Promise<void> {
  await callApi(`${postPath(post.id)}?version=${post.version}`, { method: 'DELETE' });
}

// ── Indian time ───────────────────────────────────────────────────
// Posts are planned in Indian time whatever the browser's own zone is.

const IST_OFFSET_MS = 330 * 60 * 1000;
const istClock = (iso: string) => new Date(new Date(iso).getTime() + IST_OFFSET_MS).toISOString();

/** YYYY-MM-DD in Indian time. */
export const istDate = (iso: string) => istClock(iso).slice(0, 10);
/** HH:mm in Indian time. */
export const istTime = (iso: string) => istClock(iso).slice(11, 16);
export const fromIst = (date: string, time: string) => new Date(`${date}T${time}:00+05:30`).toISOString();
export const istToday = () => istDate(new Date().toISOString());

export function formatIst(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  }).format(new Date(iso));
}

/** Past its time, and still waiting for review or not marked as posted. */
export const isOverdue = (post: SocialPost) =>
  (post.status === 'approved' || post.status === 'in_review') && !!post.scheduledAt && new Date(post.scheduledAt).getTime() < Date.now();

/** What still stops a post being reviewed. Mirrors missingForReview in the Lambda. */
export function missingForReview(input: SocialPostInput): string[] {
  const missing: string[] = [];
  if (!input.channels.length) missing.push('Choose at least one channel.');
  if (!input.scheduledAt) missing.push('Choose a date and time.');
  for (const id of input.channels) {
    if (!input.captions[id].trim()) missing.push(`Write the ${CHANNELS[id].label} text.`);
    if (CHANNELS[id].needsImage && !input.images.length) missing.push(`${CHANNELS[id].label} posts need an image.`);
  }
  return missing;
}
