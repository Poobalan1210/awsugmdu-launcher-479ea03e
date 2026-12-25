import { useMemo, useState } from 'react';
import { Award, ChevronDown, Loader2 } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Pager } from '@/components/common/Pager';
import { badgeRule, type BadgeMeasure } from '@/lib/badgeRules';
import type { Badge as BadgeType, Meetup, Sprint, User } from '@/data/mockData';

const PAGE_SIZE = 10;

type Counts = Map<string, number>;

/** What each member has done so far. */
function countProgress(users: User[], sprints: Sprint[], meetups: Meetup[]): Record<BadgeMeasure, Counts> {
  const submissions: Counts = new Map();
  const blogs: Counts = new Map();
  const completed: Counts = new Map();
  const sessions: Counts = new Map();
  const add = (counts: Counts, id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);

  for (const sprint of sprints) {
    const approved = (sprint.submissions ?? []).filter((s) => s.status === 'approved');
    approved.forEach((s) => {
      add(submissions, s.userId);
      if (s.blogUrl) add(blogs, s.userId);
    });
    new Set(approved.map((s) => s.userId)).forEach((id) => add(completed, id));
  }
  for (const meetup of meetups) {
    if (meetup.status !== 'completed') continue;
    new Set((meetup.speakers ?? []).flatMap((s) => s.userId ?? [])).forEach((id) => add(sessions, id));
  }

  return {
    approvedSubmissions: submissions,
    approvedBlogs: blogs,
    sprintsCompleted: completed,
    sessionsDelivered: sessions,
    points: new Map(users.map((u) => [u.id, u.points || 0])),
  };
}

/** "5 sprints completed" */
const PROGRESS_LABEL: Record<BadgeMeasure, (count: number) => string> = {
  approvedSubmissions: (n) => `${n} approved ${n === 1 ? 'submission' : 'submissions'}`,
  approvedBlogs: (n) => `${n} approved blog ${n === 1 ? 'post' : 'posts'}`,
  sprintsCompleted: (n) => `${n} ${n === 1 ? 'sprint' : 'sprints'} completed`,
  sessionsDelivered: (n) => `${n} ${n === 1 ? 'session' : 'sessions'} delivered`,
  points: (n) => `${n.toLocaleString()} points`,
};

interface BadgeCandidatesProps {
  badges: BadgeType[];
  users: User[];
  sprints: Sprint[];
  meetups: Meetup[];
  /** Award after confirming. Resolves once done or cancelled. */
  onAward: (badge: BadgeType, user: User) => Promise<void>;
}

/** Members who meet a badge's rule and don't have the badge. An organiser awards each one. */
export function BadgeCandidates({ badges, users, sprints, meetups, onAward }: BadgeCandidatesProps) {
  const progress = useMemo(() => countProgress(users, sprints, meetups), [users, sprints, meetups]);

  const groups = badges.flatMap((badge) => {
    const rule = badgeRule(badge);
    if (!rule) return [];
    const counts = progress[rule.measure];
    const members = users
      .map((user) => ({ user, count: counts.get(user.id) ?? 0 }))
      .filter(({ user, count }) => count >= rule.threshold && !(user.badges ?? []).some((b) => b.id === badge.id))
      .sort((a, b) => b.count - a.count);
    return members.length > 0 ? [{ badge, members, measure: rule.measure }] : [];
  });

  if (groups.length === 0) return null;

  return (
    <Card className="glass-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <Award className="h-5 w-5 text-primary" aria-hidden="true" />
          Ready to award
        </CardTitle>
        <CardDescription>
          These members meet a badge's rule and don't have it yet. Badges aren't sent automatically.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {groups.map((group) => <CandidateGroup key={group.badge.id} {...group} onAward={onAward} />)}
      </CardContent>
    </Card>
  );
}

function CandidateGroup({ badge, members, measure, onAward }: {
  badge: BadgeType;
  measure: BadgeMeasure;
  members: { user: User; count: number }[];
  onAward: BadgeCandidatesProps['onAward'];
}) {
  const [page, setPage] = useState(0);
  const [awardingId, setAwardingId] = useState<string | null>(null);
  // Awarding someone removes them, which can empty the last page.
  const lastPage = Math.max(0, Math.ceil(members.length / PAGE_SIZE) - 1);
  const current = Math.min(page, lastPage);

  const award = async (user: User) => {
    setAwardingId(user.id);
    try {
      await onAward(badge, user);
    } finally {
      setAwardingId(null);
    }
  };

  return (
    <Collapsible className="rounded-lg border">
      <CollapsibleTrigger className="group flex w-full items-center gap-3 p-3 text-left hover:bg-muted/50">
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{badge.name}</span>
          <span className="block text-xs text-muted-foreground">{badge.criteria.description}</span>
        </span>
        <Badge variant="secondary">{members.length}</Badge>
        <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-data-[state=open]:rotate-180" aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t p-3">
        <ul className="space-y-1">
          {members.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(({ user, count }) => (
            <li key={user.id} className="flex items-center gap-3 rounded-md p-2 hover:bg-muted/50">
              <Avatar className="h-8 w-8">
                <AvatarImage src={user.avatar} alt="" />
                <AvatarFallback className="text-xs">{user.name.charAt(0)}</AvatarFallback>
              </Avatar>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{user.name}</span>
                <span className="block text-xs text-muted-foreground">
                  {PROGRESS_LABEL[measure](count)}
                </span>
              </span>
              <Button
                size="sm"
                variant="outline"
                aria-label={`Award ${badge.name} to ${user.name}`}
                disabled={awardingId !== null}
                onClick={() => award(user)}
              >
                {awardingId === user.id ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Award'}
              </Button>
            </li>
          ))}
        </ul>
        <Pager page={current} pageSize={PAGE_SIZE} total={members.length} onPageChange={setPage} label="members" />
      </CollapsibleContent>
    </Collapsible>
  );
}
