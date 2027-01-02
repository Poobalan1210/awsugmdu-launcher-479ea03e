import type { AWSEvent, AWSEventSubmission, Hackathon, HackathonSubmission, SpotlightSubmission, Sprint, SubmissionField, User } from '@/lib/types';
import type { Group, GroupApi, GroupTask, GroupTaskSubmission } from '@/lib/groups';
import { reviewSubmission } from '@/lib/sprints';
import { reviewSpotlight } from '@/lib/spotlight';
import { reviewEventSubmission } from '@/lib/awsEvents';
import { reviewHackathonSubmission } from '@/lib/hackathons';

export type ReviewStatus = 'approved' | 'rejected' | 'needs_revision';
export type ReviewKind = 'sprints' | 'hackathons' | 'aws-events' | 'spotlight' | 'college-champs' | 'cloud-clubs';

/** One piece of work to review, whichever program it is from. */
export interface ReviewItem {
  /** Unique across every program. */
  key: string;
  kind: ReviewKind;
  userId?: string;
  name: string;
  avatar?: string;
  /** What it is for, such as the sprint. */
  title: string;
  submittedAt: string;
  details: { label: string; text: string }[];
  links: { label: string; url: string }[];
  image?: string;
  /** Filled in, and can be changed. Left out: `pointsNote` says what is given. */
  points?: string;
  pointsNote?: string;
  /** Left out: this kind has no comment. */
  comment?: { label: string; neededUnlessApproved?: boolean };
  canAskForChanges?: boolean;
  save: (status: ReviewStatus, points: number, comment: string | undefined) => Promise<unknown>;
}

const toMember = { label: 'Message to the member (optional)' };

const links = (list: [string, string | undefined][]) =>
  list.filter((l): l is [string, string] => /^https?:\/\//i.test(l[1] ?? '')).map(([label, url]) => ({ label, url }));
const files = (urls: string[] | undefined): [string, string][] => (urls ?? []).map((url, i) => [`File ${i + 1}`, url]);

/** The answers to a form the organisers built, with the questions as they are now. */
function answers(fields: Record<string, unknown> | undefined, form: SubmissionField[] | undefined) {
  return Object.entries(fields ?? {})
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => ({
      label: form?.find((f) => f.id === key)?.label || key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()),
      text: typeof value === 'boolean' ? (value ? 'Yes' : 'No') : Array.isArray(value) ? value.join(', ') : String(value),
    }));
}

export const sprintItems = (sprints: Sprint[], me: User | null): ReviewItem[] => sprints.flatMap((sprint) =>
  (sprint.submissions || []).filter((s) => s.status === 'pending').map((s) => {
    const form = sprint.submissionFormConfig;
    const fields = { ...s.customFields };
    const asksKiro = Object.keys(fields).some((k) => `${k} ${form?.find((f) => f.id === k)?.label ?? ''}`.toLowerCase().includes('kiro'));
    if (s.isFirstTimeKiro !== undefined && !asksKiro) fields.isFirstTimeKiro = s.isFirstTimeKiro;
    return {
      key: `sprints:${s.id}`, kind: 'sprints', userId: s.userId, name: s.userName, avatar: s.userAvatar, title: sprint.title, submittedAt: s.submittedAt,
      details: [...answers(fields, form), ...(s.comments ? [{ label: 'Comments', text: s.comments }] : [])],
      links: links([['Blog post', s.blogUrl], ['GitHub', s.githubUrl], ...files(s.supportingDocuments)]),
      points: String(s.points || 100),
      comment: toMember,
      save: (status, points, feedback) => reviewSubmission(sprint.id, {
        submissionId: s.id, status: status as 'approved' | 'rejected', points, feedback, reviewedBy: me?.id || '', reviewerName: me?.name,
      }),
    } satisfies ReviewItem;
  }));

export const spotlightItems = (submissions: SpotlightSubmission[], me: User | null): ReviewItem[] =>
  submissions.filter((s) => s.status === 'pending').map((s) => ({
    key: `spotlight:${s.id}`, kind: 'spotlight', userId: s.userId, name: s.userName, avatar: s.userAvatar, title: s.title, submittedAt: s.submittedAt,
    details: [{ label: `Description (${s.type})`, text: s.description }, ...(s.tags?.length ? [{ label: 'Tags', text: s.tags.join(', ') }] : [])],
    links: links([['Open the work', s.url]]),
    image: s.imageUrl,
    points: '100',
    comment: { label: 'Private note, only for organisers (optional)' },
    save: (status, points, adminNotes) => reviewSpotlight(s.id, {
      status: status as 'approved' | 'rejected', points, adminNotes, reviewedBy: me?.id || '', reviewerName: me?.name,
    }),
  }));

export const proofItems = (proofs: AWSEventSubmission[], events: AWSEvent[] | undefined, me: User | null): ReviewItem[] => proofs.map((s) => {
  const event = events?.find((e) => e.id === s.eventId);
  return {
    key: `aws-events:${s.id}`, kind: 'aws-events', userId: s.userId, name: s.userName, avatar: s.userAvatar,
    title: event?.title || (events ? 'Deleted event' : 'AWS event'), submittedAt: s.submittedAt,
    details: [],
    links: links([['LinkedIn post', s.linkedInUrl], ['Open the photo', s.photoUrl]]),
    image: s.photoUrl,
    pointsNote: event ? `Approving gives the event's ${event.points} points.` : events ? 'This event was deleted, so you can only reject this proof.' : "Approving gives the event's points.",
    save: (status) => reviewEventSubmission(s.id, status as 'approved' | 'rejected', me?.name || 'Admin', me?.id || ''),
  };
});

export const hackathonItems = (submissions: HackathonSubmission[], hackathons: Hackathon[] | undefined, me: User | null): ReviewItem[] => submissions.map((s) => {
  const hackathon = hackathons?.find((h) => h.id === s.hackathonId);
  return {
    key: `hackathons:${s.id}`, kind: 'hackathons', userId: s.userId, name: s.teamName || s.userName, avatar: s.userAvatar,
    title: [hackathon?.title || 'Hackathon', s.projectName].filter(Boolean).join(' · '), submittedAt: s.submittedAt,
    details: [...(s.track ? [{ label: 'Track', text: s.track }] : []), ...answers(s.customFields, hackathon?.submissionFormConfig)],
    links: links(files(s.supportingDocuments)),
    points: String(s.points || 100),
    pointsNote: s.kind === 'team' ? 'Each member of the team gets these points.' : undefined,
    comment: { label: s.kind === 'team' ? 'Message to the team (optional)' : toMember.label },
    save: (status, points, feedback) => reviewHackathonSubmission(s.hackathonId, s.id, {
      status: status as 'approved' | 'rejected', points, feedback, reviewedBy: me?.id || '', reviewerName: me?.name,
    }),
  };
});

export const groupItems = (kind: 'college-champs' | 'cloud-clubs', api: Pick<GroupApi, 'reviewSubmission'>, submissions: GroupTaskSubmission[], tasks: GroupTask[] | undefined, groups: Group[] | undefined): ReviewItem[] =>
  submissions.filter((s) => s.status === 'pending').map((s) => {
    const task = tasks?.find((t) => t.id === s.taskId);
    const group = groups?.find((g) => g.id === (s.collegeId ?? s.clubId));
    return {
      key: `${kind}:${s.id}`, kind, userId: s.submittedBy, name: s.submittedByName,
      title: [task?.title || 'Task', group?.shortName || group?.name].filter(Boolean).join(' · '), submittedAt: s.submittedAt,
      details: [...(task?.description ? [{ label: 'The task', text: task.description }] : []), ...(s.comments ? [{ label: 'Comments', text: s.comments }] : [])],
      links: links([[s.fileName || 'Attachment', s.fileUrl]]),
      points: task ? String(task.points) : '',
      pointsNote: kind === 'college-champs' ? 'The points go to the college.' : 'The points go to the club.',
      comment: { label: 'Message to the member', neededUnlessApproved: true },
      canAskForChanges: true,
      save: (status, points, comments) => api.reviewSubmission(s.id, status, comments, status === 'approved' ? points || undefined : undefined),
    };
  });
