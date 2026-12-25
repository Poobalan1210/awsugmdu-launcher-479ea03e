import type { AgentConfig } from '@/lib/circles';

/**
 * The single effective role resolved onto the signed-in User by AuthContext.
 * Narrower than CommunityRole: only the roles the UI gates behaviour on.
 */
export type UserRole = 'organiser' | 'speaker' | 'member' | 'admin' | 'judge';

// Extended roles for community management
export type CommunityRole = 'member' | 'volunteer' | 'organiser' | 'champ' | 'cloud_club_captain' | 'speaker' | 'mentor' | 'judge' | 'social_media' | 'admin';

export interface UserRoleAssignment {
  id: string;
  userId: string;
  role: CommunityRole;
  assignedAt: string;
  assignedBy: string;
}

// Activity tracking for points
export interface PointActivity {
  id: string;
  userId: string;
  points: number;
  reason: string;
  type: 'adhoc' | 'submission' | 'badge' | 'event' | 'signup' | 'meetup_verification' | 'coupon' | 'builder_center';
  awardedBy?: string;
  awardedAt: string;
}

// Role metadata for display
export const communityRoles: { value: CommunityRole; label: string; description: string; color: string; icon: string }[] = [
  { value: 'member', label: 'Member', description: 'Community member with basic access', color: 'bg-gray-500', icon: '👤' },
  { value: 'volunteer', label: 'Volunteer', description: 'Helps with event organization and community activities', color: 'bg-blue-500', icon: '🙋' },
  { value: 'champ', label: 'Champ Lead', description: 'College champion leading student initiatives', color: 'bg-amber-500', icon: '🏆' },
  { value: 'cloud_club_captain', label: 'Cloud Club Captain', description: 'Leads college cloud clubs and student initiatives', color: 'bg-emerald-500', icon: '☁️' },
  { value: 'speaker', label: 'Speaker', description: 'Delivers sessions and talks at events', color: 'bg-rose-500', icon: '🎤' },
  { value: 'mentor', label: 'Mentor', description: 'Guides hackathon teams and individual builders', color: 'bg-teal-500', icon: '🧭' },
  { value: 'judge', label: 'Judge', description: 'Reviews hackathon submissions and awards points', color: 'bg-indigo-500', icon: '⚖️' },
  { value: 'social_media', label: 'Social Media Team', description: 'Writes and publishes posts in the social calendar', color: 'bg-pink-500', icon: '📣' },
  { value: 'organiser', label: 'Organiser', description: 'Organizes and manages community events with admin access', color: 'bg-purple-600', icon: '👑' },
  { value: 'admin', label: 'Admin', description: 'Full administrative access to the platform (legacy)', color: 'bg-red-600', icon: '⚙️' },
];

export interface User {
  id: string;
  name: string;
  email: string;
  avatar: string;
  points: number;
  redeemablePoints: number;
  rank: number;
  badges: Badge[];
  joinedDate: string;
  bio?: string;
  role: UserRole;
  /** Every assigned community role. `role` above keeps only the broadest one. */
  communityRoles?: string[];
  designation?: string;
  company?: string;
  linkedIn?: string;
  github?: string;
  twitter?: string;
  /** AWS Builder Center alias, set by the Builder Center flow, not the profile form. */
  builderCenterAlias?: string;
  activities?: UserActivity[];
  meetupVerified?: boolean;
  meetupVerificationStatus?: 'pending' | 'approved' | 'rejected';
  meetupEmail?: string;
  pointActivities?: PointActivity[];
  userId?: string;
  // When true, the user is excluded from the public leaderboard
  hideFromLeaderboard?: boolean;
}

export interface UserActivity {
  type: 'meetup_attended' | 'meetup_organized' | 'sprint_completed' | 'submission_approved' | 'badge_earned' | 'certification_earned' | 'store_redeemed';
  meetupId?: string;
  meetupTitle?: string;
  sprintId?: string;
  sprintTitle?: string;
  points: number;
  timestamp: string;
  description?: string;
  role?: string;
  itemId?: string;
  itemName?: string;
  /** Store redemptions since orders started recording it. */
  orderId?: string;
  /** A prize claimed with this coupon, so no points were spent. */
  prizeCode?: string;
}

// Badge criteria types for auto-awarding
export type BadgeCriteriaType =
  | 'manual' // Only awarded manually by admins
  | 'sprints_completed' // Complete X sprints
  | 'meetups_attended' // Attend X meetups
  | 'submissions_approved' // Get X submissions approved
  | 'points_earned' // Earn X total points
  | 'sessions_delivered' // Deliver X speaker sessions
  | 'certifications_earned'; // Earn X certifications

export interface BadgeCriteria {
  type: BadgeCriteriaType;
  threshold?: number; // e.g., complete 5 sprints, attend 3 meetups
  description: string; // Human-readable criteria description
}

export interface SubmissionField {
  id: string;
  label: string;
  type: 'text' | 'textarea' | 'radio' | 'checkbox' | 'select' | 'file';
  options?: string[];
  optionsRaw?: string; // Temporary storage for comma-separated options during editing
  required: boolean;
  placeholder?: string;
}

export interface Badge {
  id: string;
  name: string;
  description: string;
  /** Emoji character used as the badge icon (used when imageUrl is not set) */
  icon: string;
  /** Optional uploaded image URL — takes priority over icon when present */
  imageUrl?: string;
  /** Only on a badge a member holds. */
  earnedDate?: string;
  criteria: BadgeCriteria;
}

export interface Sprint {
  id: string;
  title: string;
  theme: string;
  description: string;
  startDate: string;
  endDate: string;
  status: 'upcoming' | 'active' | 'completed';
  participants: number;
  sessions: Session[]; // Deprecated - keeping for backward compatibility
  submissions: Submission[];
  githubRepo?: string;
  registeredUsers: string[];
  submissionFormConfig?: SubmissionField[];
}

export interface SessionPerson {
  userId?: string;
  name: string;
  photo?: string;
  designation?: string;
  company?: string;
  email?: string;
  linkedIn?: string;
}

export interface Session {
  id: string;
  title: string;
  speaker: string;
  speakerId?: string;
  speakerPhoto?: string;
  speakerDesignation?: string;
  speakerCompany?: string;
  speakerBio?: string;
  speakerLinkedIn?: string;
  hosts?: SessionPerson[];
  speakers?: SessionPerson[];
  volunteers?: SessionPerson[];
  date: string;
  time: string;
  duration?: string;
  description: string;
  richDescription?: string; // HTML/Markdown content for rich text display
  agenda?: string[];
  meetingLink?: string;
  meetupUrl?: string; // External meetup.com registration link
  recordingUrl?: string;
  youtubeUrl?: string; // YouTube video link for past sessions
  slidesUrl?: string;
  posterImage?: string;
  registeredUsers?: string[]; // Users registered for this specific session
}

export interface Submission {
  id: string;
  sprintId: string;
  userId: string;
  userName: string;
  userAvatar?: string;
  blogUrl?: string;
  githubUrl?: string;
  repoUrl?: string;
  description?: string;
  comments?: string;
  supportingDocuments?: string[];
  isFirstTimeKiro?: boolean;
  customFields?: Record<string, any>;
  submittedAt: string;
  points: number;
  status: 'pending' | 'approved' | 'rejected';
  feedback?: string;
  reviewedBy?: string;
  reviewerName?: string;
  reviewedAt?: string;
}

// ---------------------------------------------------------------------------
// Hackathons
//
// Standalone recurring program. Optionally linked to a Sprint (hackathon run as
// part of a sprint) and to Meetups (kickoff / demo day / check-in sessions) via
// Meetup.hackathonId, mirroring the existing sprintId/collegeId/cloudClubId
// linkage convention.
//
// Teams, mentors and submissions live in their own DynamoDB tables rather than
// nested on the hackathon item, to stay clear of the 400KB per-item ceiling
// that already constrains Sprint.
// ---------------------------------------------------------------------------

export type HackathonStatus = 'draft' | 'upcoming' | 'registration' | 'active' | 'judging' | 'completed';

/** How a builder gets onto a team. Configured per hackathon by an admin. */
export type TeamJoinPolicy =
  | 'invite_only'  // only the lead can invite
  | 'request'      // anyone may request, lead approves or rejects
  | 'open';        // anyone may join instantly while the team has room

/** A person attached to a hackathon or team. Denormalised, matching SessionPerson. */
export interface HackathonPerson {
  userId?: string;
  name: string;
  email?: string;
  photo?: string;
  designation?: string;
  company?: string;
  linkedIn?: string;
  /** Mentor-only: free-text areas of expertise shown to teams. */
  expertise?: string[];
}

export type HackathonResourceType =
  | 'doc' | 'video' | 'repo' | 'slides' | 'dataset' | 'workshop' | 'link';

export interface HackathonResource {
  id: string;
  title: string;
  description?: string;
  type: HackathonResourceType;
  url: string;
  /** When true, only registered participants see this resource. */
  registeredOnly?: boolean;
  /** Optional grouping label, e.g. "Getting started", "AI/ML track". */
  category?: string;
  addedAt: string;
  addedBy?: string;
}

export type TeamMemberRole = 'lead' | 'member';

/**
 * Self-declared experience level. An enum rather than free text so team browsing
 * can show a team's experience spread and builders can filter on it.
 */
export type MemberExperienceLevel = 'beginner' | 'intermediate' | 'advanced';

/**
 * What a builder tells the team about themselves when joining.
 *
 * Captured per hackathon rather than pulled from the user profile: what someone
 * wants to work on is event-specific, and profile fields go stale. Prefilled
 * from the profile where possible so the form starts half-answered.
 */
export interface MemberProfile {
  experienceLevel?: MemberExperienceLevel;
  /** Chosen from Hackathon.skillOptions, with free entry allowed. */
  skills?: string[];
  /** One-line note, e.g. "happy to do frontend, want to learn Bedrock". */
  note?: string;
}

export interface TeamMember extends MemberProfile {
  userId: string;
  name: string;
  email?: string;
  avatar?: string;
  role: TeamMemberRole;
  joinedAt: string;
  /** Denormalised from the user profile at join time, for display on rosters. */
  designation?: string;
  company?: string;
}

export type TeamInviteStatus = 'pending' | 'accepted' | 'declined' | 'expired';

/** An invite sent by a team lead to an email address. Delivered via SES. */
export interface TeamInvite {
  id: string;
  email: string;
  /** Resolved if the invitee already has an account at invite time. */
  userId?: string;
  invitedBy: string;
  invitedByName: string;
  /** Single-use token embedded in the emailed accept link. */
  token: string;
  status: TeamInviteStatus;
  invitedAt: string;
  respondedAt?: string;
  expiresAt: string;
}

export type JoinRequestStatus = 'pending' | 'approved' | 'rejected';

/**
 * A builder asking to join a team. The team lead approves or rejects.
 *
 * Extends MemberProfile so the lead can judge fit from the request itself, and
 * so the details carry straight onto the TeamMember record on approval without
 * asking again.
 */
export interface TeamJoinRequest extends MemberProfile {
  id: string;
  userId: string;
  userName: string;
  userEmail?: string;
  userAvatar?: string;
  message?: string;
  status: JoinRequestStatus;
  requestedAt: string;
  respondedAt?: string;
  respondedBy?: string;
}

export interface HackathonTeam {
  id: string;
  hackathonId: string;
  name: string;
  description?: string;
  /** Shareable code used for direct joins, independent of email invites. */
  joinCode: string;
  leadUserId: string;
  members: TeamMember[];
  invites: TeamInvite[];
  joinRequests: TeamJoinRequest[];
  /** Mentors assigned to this team, drawn from the hackathon mentor pool. */
  mentors: HackathonPerson[];
  projectName?: string;
  /** Track or problem statement the team picked, when the hackathon defines them. */
  track?: string;
  lookingForMembers?: boolean;
  /**
   * Skills the lead is still looking for. This is what makes team browsing
   * actionable — otherwise a reader has to infer gaps from the roster.
   */
  lookingForSkills?: string[];
  createdAt: string;
  updatedAt?: string;
}

export type HackathonSubmissionKind = 'team' | 'individual';

export interface HackathonSubmission {
  id: string;
  hackathonId: string;
  kind: HackathonSubmissionKind;
  /** Set when kind is 'team'. */
  teamId?: string;
  teamName?: string;
  /** The user who submitted (team lead for team submissions). */
  userId: string;
  userName: string;
  userAvatar?: string;
  projectName?: string;
  track?: string;
  /** Values keyed by SubmissionField.id, same contract as Submission.customFields. */
  customFields?: Record<string, any>;
  supportingDocuments?: string[];
  submittedAt: string;
  updatedAt?: string;
  points: number;
  status: 'pending' | 'approved' | 'rejected';
  feedback?: string;
  reviewedBy?: string;
  reviewerName?: string;
  reviewedAt?: string;
  /**
   * Ledger of points actually credited to profiles for this submission, so a
   * revised decision reverses exactly what was granted and re-approving the same
   * amount can't double-credit. Maintained server-side.
   */
  awardedPoints?: number;
  awardedTo?: string[];
}

export interface HackathonTeamConfig {
  minSize: number;
  maxSize: number;
  joinPolicy: TeamJoinPolicy;
  /** Allow solo participants to submit without forming a team. */
  allowIndividuals: boolean;
  /** Let participants request a mentor from the pool. */
  allowMentorRequests: boolean;
  /**
   * Require experience level and at least one skill when joining a team.
   * Off by default: making it mandatory adds friction at the moment someone is
   * trying to join, and a form full of "n/a" is worse than an empty one.
   */
  requireMemberProfile?: boolean;
}

/**
 * Starter kit served from a private GitHub repo. Organisers receive the full
 * config; everyone else only receives `{ enabled: true }` when a kit is offered,
 * since the repo is fetched server-side.
 */
export interface HackathonKit {
  enabled: boolean;
  /** owner/repo of the private GitHub repo. Organisers only. */
  repo?: string;
  /** Branch or tag to package. Defaults to main. Organisers only. */
  ref?: string;
  /** Teams can generate a Decider Cloud API key (one per team) from the kit card. */
  apiKeys?: boolean;
}

export interface Hackathon {
  id: string;
  title: string;
  theme?: string;
  description: string;
  richDescription?: string;
  /** Problem statements or tracks participants pick from. */
  tracks?: string[];
  /**
   * Skill vocabulary offered when joining a team, and in the browse filter.
   * Admin-configurable per hackathon because a GenAI event and a serverless one
   * need different options, and free text alone produces
   * "React"/"react"/"ReactJS" that can't be filtered.
   */
  skillOptions?: string[];
  rules?: string;
  prizes?: string;
  startDate: string;
  endDate: string;
  /** Team formation and registration close here. Defaults to startDate. */
  registrationDeadline?: string;
  /** Submissions close here. Defaults to endDate. */
  submissionDeadline?: string;
  status: HackathonStatus;
  bannerImage?: string;
  /**
   * Where the conversation actually happens — a WhatsApp group or Discord invite
   * link. The platform deliberately doesn't host chat: it's the durable place
   * people find the link, not the place they talk.
   *
   * Withheld from unregistered callers server-side, since a group invite link
   * shouldn't be public.
   */
  chatUrl?: string;
  /** Downloadable starter kit for signed-in, Meetup-verified members. */
  kit?: HackathonKit;
  /** Optional link to the parent sprint this hackathon runs under. */
  sprintId?: string;
  teamConfig: HackathonTeamConfig;
  mentors: HackathonPerson[];
  resources: HackathonResource[];
  /** Admin-built dynamic submission form, same contract as Sprint.submissionFormConfig. */
  submissionFormConfig?: SubmissionField[];
  registeredUsers: string[];
  /** Mentors assigned directly to solo participants, keyed by userId. */
  individualMentors?: Record<string, HackathonPerson>;
  participants: number;
  teamCount?: number;
  submissionCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export type SpotlightType = 'project' | 'blog' | 'video' | 'other';
export type SpotlightStatus = 'pending' | 'approved' | 'rejected';

export interface SpotlightSubmission {
  id: string;
  userId: string;
  userName: string;
  userAvatar?: string;
  title: string;
  description: string;
  type: SpotlightType;
  url: string;
  imageUrl?: string;
  tags: string[];
  status: SpotlightStatus;
  points: number;
  submittedAt: string;
  reviewedBy?: string;
  reviewerName?: string;
  reviewedAt?: string;
  adminNotes?: string;
  /** When the submission went live. Derived by the API for approved submissions. */
  publishedAt?: string;
  /** End of the public listing window. Derived by the API for approved submissions. */
  expiresAt?: string;
  /** True once an approved submission has rotated out of the public spotlight. */
  expired?: boolean;
}

export interface AWSEvent {
  id: string;
  title: string;
  description: string;
  date: string;
  points: number;
  createdAt?: string;
}

export interface AWSEventSubmission {
  id: string;
  eventId: string;
  userId: string;
  userName: string;
  userAvatar?: string;
  linkedInUrl: string;
  photoUrl: string;
  status: 'pending' | 'approved' | 'rejected';
  submittedAt: string;
  reviewedBy?: string;
  reviewerName?: string;
  reviewedAt?: string;
}

export type MeetupType = 'virtual' | 'in-person' | 'hybrid' | 'skill-sprint' | 'circles' | 'college-champ' | 'cloud-club' | 'hackathon';

export interface Meetup {
  id: string;
  title: string;
  description: string;
  richDescription?: string; // HTML content for rich text display
  date: string;
  time: string;
  type: MeetupType;
  location?: string;
  meetingLink?: string;
  meetupUrl?: string; // External meetup.com registration link
  status: 'upcoming' | 'ongoing' | 'completed' | 'draft';
  attendees: number;
  maxAttendees?: number;
  registeredUsers: string[];
  attendedUsers?: string[]; // Users who actually attended (marked by admin)
  speakers: MeetupSpeaker[];
  hosts?: MeetupPerson[];
  volunteers?: MeetupPerson[];
  image?: string;
  duration?: string;
  endDate?: string; // Date when the event ends/ended (ISO date string)
  sprintId?: string; // Link to sprint if type is 'skill-sprint'
  collegeId?: string; // Link to college if type is 'college-champ'
  cloudClubId?: string; // Link to cloud club if type is 'cloud-club'
  hackathonId?: string; // Link to hackathon if type is 'hackathon'
  sessionPoints?: number; // Total points awarded to college for this session
  speakerPoints?: number;
  volunteerPoints?: number;
  hostPoints?: number;
  attendeePoints?: number; // Points awarded per attendee (used by both feedback flow and CSV markAttendance)
  feedbackEnabled?: boolean; // Admin toggle - when true, post-event feedback form is visible to attendees
  eventPhotos?: string[]; // URLs of post-event photos
  eventReport?: { url: string; fileName: string }; // Post-event report (for college-champ sessions)
  socialPlan?: import('@/lib/socialPlan').SocialPlan; // Social posts to write (organisers only)
}

export interface MeetupPerson {
  userId?: string;
  name: string;
  photo?: string;
  designation?: string;
  company?: string;
  email?: string;
  linkedIn?: string;
}

export interface MeetupSpeaker {
  id: string;
  uniqueLink?: string;
  userId?: string;
  name: string;
  photo: string;
  designation: string;
  company?: string;
  topic: string;
  bio?: string;
  linkedIn?: string;
  sessionDetails?: string;
  // Speaker invitation + code-of-conduct flow
  inviteStatus?: 'pending' | 'accepted' | 'declined';
  inviteToken?: string;
  invitedEmail?: string;
  invitedAt?: string;
  respondedAt?: string;
  codeOfConductAgreedAt?: string;
  codeOfConductVersion?: string;
}

export interface MeetupFeedback {
  id: string;
  meetupId: string;
  userId: string;
  userName: string;
  userEmail: string;
  userAvatar?: string;
  rating: number; // 1..5
  wouldRecommend: boolean;
  learnings: string;
  suggestions: string;
  favoritePart?: string;
  submittedAt: string;
  pointsAwarded: number;
  pointActivityId?: string | null;
}

export interface Event {
  id: string;
  title: string;
  description: string;
  date: string;
  time?: string;
  type: MeetupType;
  category: 'sprint' | 'workshop' | 'meetup' | 'certification' | 'champs';
  attendees: number;
  image?: string;
  linkedEventId?: string;
}

export interface ForumPost {
  id: string;
  sprintId: string;
  userId: string;
  userName: string;
  userAvatar: string;
  title: string;
  content: string;
  createdAt: string;
  replies: ForumReply[];
  likes: number;
}

export interface ForumReply {
  id: string;
  postId: string;
  userId: string;
  userName: string;
  userAvatar: string;
  content: string;
  createdAt: string;
  likes: number;
}

export interface Circle {
  id: string;
  name: string;
  level: 'General' | 'Foundational' | 'Associate' | 'Professional' | 'Specialty' | 'AI-Curated';
  description: string;
  members: string[];
  owners: string[];
  color: string;
  scheduledSessions: GroupSession[];
  messages: GroupMessage[];
  // Set when the circle is run by an AI agent (broadcast channel). Shape mirrors
  // AgentConfig in src/lib/circles.ts, which is what the API actually returns.
  agentConfig?: AgentConfig | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface GroupSession {
  id: string;
  groupId: string;
  title: string;
  description: string;
  date: string;
  time: string;
  hostId: string;
  hostName: string;
  meetingLink?: string;
}

export interface GroupMessage {
  id: string;
  groupId: string;
  userId: string;
  userName: string;
  userAvatar: string;
  content: string;
  createdAt: string;
  replies: GroupReply[];
  likes: number;
  likedBy?: string[];
  isPinned?: boolean;
  digestRunId?: string;
  isDigestLead?: boolean;
  isJobPost?: boolean;
}

export interface GroupReply {
  id: string;
  messageId: string;
  userId: string;
  userName: string;
  userAvatar: string;
  content: string;
  createdAt: string;
  likes: number;
  likedBy?: string[];
  isPinned?: boolean;
}

// Criteria type labels for display
export const criteriaTypeLabels: Record<BadgeCriteriaType, string> = {
  manual: 'Manual Award',
  sprints_completed: 'Sprints Completed',
  meetups_attended: 'Meetups Attended',
  submissions_approved: 'Submissions Approved',
  points_earned: 'Points Earned',
  sessions_delivered: 'Sessions Delivered',
  certifications_earned: 'Certifications Earned'
};
