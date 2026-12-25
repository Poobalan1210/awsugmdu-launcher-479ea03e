import type { Badge } from '@/data/mockData';

/** Things this site keeps a record of, so it can tell who has met a badge's rule. */
export type BadgeMeasure = 'approvedSubmissions' | 'approvedBlogs' | 'sprintsCompleted' | 'sessionsDelivered' | 'points';

export interface BadgeRule { measure: BadgeMeasure; threshold: number }

// The API describes the built-in badges' rules in words only. AWS Certified (b3)
// and Security Expert (b8) are left out: nothing here records those.
const BUILT_IN: Record<string, BadgeRule> = {
  b1: { measure: 'sprintsCompleted', threshold: 5 },
  b2: { measure: 'approvedSubmissions', threshold: 1 },
  b5: { measure: 'approvedBlogs', threshold: 3 },
  b7: { measure: 'sessionsDelivered', threshold: 3 },
};

const MEASURE_OF: Partial<Record<Badge['criteria']['type'], BadgeMeasure>> = {
  submissions_approved: 'approvedSubmissions',
  sprints_completed: 'sprintsCompleted',
  sessions_delivered: 'sessionsDelivered',
  points_earned: 'points',
};

/** The rule this site can check for a badge, if there is one. */
export function badgeRule(badge: Badge): BadgeRule | undefined {
  if (/^b\d+$/.test(badge.id)) return BUILT_IN[badge.id];
  const measure = MEASURE_OF[badge.criteria.type];
  return measure && badge.criteria.threshold ? { measure, threshold: badge.criteria.threshold } : undefined;
}
