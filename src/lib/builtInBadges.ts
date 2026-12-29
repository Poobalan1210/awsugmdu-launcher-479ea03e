import type { Badge } from './types';

// The badges the platform started with. Members hold these ids, and the API has
// them built in too (badges-crud), so they can't be deleted.
export const builtInBadges: Badge[] = [
  {
    id: 'b1',
    name: 'Sprint Champion',
    description: 'Completed 5 skill sprints',
    icon: '🏆',
    criteria: { type: 'sprints_completed', threshold: 5, description: 'Complete 5 skill sprints' }
  },
  {
    id: 'b2',
    name: 'First Submission',
    description: 'Made your first sprint submission',
    icon: '🚀',
    criteria: { type: 'submissions_approved', threshold: 1, description: 'Get your first submission approved' }
  },
  {
    id: 'b3',
    name: 'AWS Certified',
    description: 'Earned an AWS certification',
    icon: '📜',
    criteria: { type: 'certifications_earned', threshold: 1, description: 'Earn at least 1 AWS certification' }
  },
  {
    id: 'b4',
    name: 'Community Helper',
    description: 'Helped 10 community members',
    icon: '🤝',
    criteria: { type: 'manual', description: 'Awarded for outstanding community support' }
  },
  {
    id: 'b5',
    name: 'Blog Writer',
    description: 'Published 3 technical blogs',
    icon: '✍️',
    criteria: { type: 'submissions_approved', threshold: 3, description: 'Get 3 blog submissions approved' }
  },
  {
    id: 'b6',
    name: 'Early Adopter',
    description: 'Joined in the first month',
    icon: '⭐',
    criteria: { type: 'manual', description: 'Awarded to early community members' }
  },
  {
    id: 'b7',
    name: 'Speaker Star',
    description: 'Delivered 3 sessions',
    icon: '🎤',
    criteria: { type: 'sessions_delivered', threshold: 3, description: 'Deliver 3 speaker sessions' }
  },
  {
    id: 'b8',
    name: 'Security Expert',
    description: 'Completed Security Sprint',
    icon: '🔒',
    criteria: { type: 'sprints_completed', threshold: 1, description: 'Complete the Security Sprint' }
  }
];

export const isBuiltInBadge = (id: string) => builtInBadges.some((badge) => badge.id === id);
