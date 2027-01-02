import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import { Award, FileText, Loader2, Rocket, Sparkles, Swords, type LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getAccess } from '@/lib/access';
import { getAWSEvents, getMyEventSubmissions } from '@/lib/awsEvents';
import { getHackathons, getHackathonSubmissions } from '@/lib/hackathons';
import { sprintPath } from '@/lib/sprintSlug';
import { getSpotlightSubmissions } from '@/lib/spotlight';
import type { Sprint, User } from '@/lib/types';

interface Entry {
  id: string;
  program: string;
  icon: LucideIcon;
  title: string;
  submittedAt: string;
  status: 'pending' | 'approved' | 'rejected';
  points: number;
  feedback?: string;
  to: string;
}

const STATUS = {
  pending: { label: 'Waiting for review', variant: 'secondary' },
  approved: { label: 'Approved', variant: 'default' },
  rejected: { label: 'Not approved', variant: 'destructive' },
} as const;

/** The member's hackathon work, their team's included. */
async function getMyHackathonEntries(user: User): Promise<Entry[]> {
  const { isAdmin, isJudge } = getAccess(user);
  const hackathons = (await getHackathons()).filter((h) => h.status !== 'draft');
  const lists = await Promise.all(hackathons.map(async (hackathon) => {
    const submissions = await getHackathonSubmissions(hackathon.id);
    return submissions
      .filter((s) => s.userId === user.id || s.awardedTo?.includes(user.id)
        // Members are only sent their own and their team's work, and everyone's
        // approved work once it is over. Reviewers are sent it all.
        || (!isAdmin && !isJudge && s.status !== 'approved'))
      .map((s): Entry => ({
        id: s.id,
        program: 'Hackathon',
        icon: Swords,
        title: s.projectName ? `${s.projectName} · ${hackathon.title}` : hackathon.title,
        submittedAt: s.submittedAt,
        status: s.status,
        points: s.awardedPoints ?? s.points,
        feedback: s.feedback,
        to: `/hackathons/${hackathon.id}`,
      }));
  }));
  return lists.flat();
}

async function getMySpotlightEntries(user: User): Promise<Entry[]> {
  return (await getSpotlightSubmissions(undefined, user.id)).map((s) => ({
    id: s.id,
    program: 'Spotlight',
    icon: Sparkles,
    title: s.title,
    submittedAt: s.submittedAt,
    status: s.status,
    points: s.points,
    // The reviewer's note on these is for organisers only.
    to: `/community-spotlight?id=${s.id}`,
  }));
}

async function getMyEventEntries(): Promise<Entry[]> {
  const mine = await getMyEventSubmissions();
  if (!mine.length) return [];
  const events = await getAWSEvents();
  return mine.map((s) => {
    const event = events.find((e) => e.id === s.eventId);
    return {
      id: s.id,
      program: 'AWS Event',
      icon: Award,
      title: event?.title ?? 'AWS event',
      submittedAt: s.submittedAt,
      status: s.status,
      points: event?.points ?? 0,
      to: '/aws-events',
    };
  });
}

/** Everything the signed-in member has handed in, in any program, newest first. */
export function MySubmissions({ user, sprints }: { user: User; sprints: Sprint[] }) {
  const hackathons = useQuery({ queryKey: ['my-submissions', user.id, 'hackathons'], queryFn: () => getMyHackathonEntries(user) });
  const spotlight = useQuery({ queryKey: ['my-submissions', user.id, 'spotlight'], queryFn: () => getMySpotlightEntries(user) });
  const events = useQuery({ queryKey: ['my-submissions', user.id, 'events'], queryFn: getMyEventEntries });
  const others = [hackathons, spotlight, events];

  const sprintEntries = sprints.flatMap((sprint) =>
    (sprint.submissions || []).filter((s) => s.userId === user.id).map((s): Entry => ({
      id: s.id,
      program: 'Sprint',
      icon: Rocket,
      title: sprint.title,
      submittedAt: s.submittedAt,
      status: s.status,
      points: s.points,
      feedback: s.feedback,
      to: sprintPath(sprint.title, sprint.id),
    })));
  const entries = [...sprintEntries, ...others.flatMap((q) => q.data ?? [])]
    .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
  const loading = others.some((q) => q.isLoading);
  const failed = others.filter((q) => q.isError);

  return (
    <Card className="glass-card">
      <CardHeader className="p-4 sm:p-6">
        <CardTitle className="flex items-center gap-2">
          <FileText className="h-5 w-5 text-primary" aria-hidden="true" />
          Your Submissions
        </CardTitle>
        <CardDescription>Everything you've handed in, and what the reviewers said</CardDescription>
      </CardHeader>
      <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0">
        {failed.length > 0 && (
          <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 p-3 text-sm">
            Some of your submissions couldn't be loaded.
            <Button size="sm" variant="outline" onClick={() => failed.forEach((q) => q.refetch())}>Try again</Button>
          </div>
        )}
        {entries.length > 0 && (
          <ul className="space-y-3">
            {entries.map(({ id, program, icon: Icon, title, submittedAt, status, points, feedback, to }) => (
              <li key={`${program}-${id}`} className="rounded-lg border p-3 sm:p-4">
                <div className="flex items-start gap-3">
                  <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <Link to={to} className="font-medium [overflow-wrap:anywhere] hover:underline">{title}</Link>
                    <p className="text-sm text-muted-foreground">{program} · {format(parseISO(submittedAt), 'MMM d, yyyy')}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Badge variant={STATUS[status].variant}>{STATUS[status].label}</Badge>
                    {status === 'approved' && points > 0 && <span className="text-sm font-semibold text-primary">+{points} points</span>}
                  </div>
                </div>
                {feedback && (
                  <p className="mt-3 rounded-md bg-muted/50 p-3 text-sm [overflow-wrap:anywhere]">
                    <span className="font-medium">Reviewer's note:</span> {feedback}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        {loading ? (
          <div className="flex justify-center py-6" role="status" aria-label="Loading your submissions">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : entries.length === 0 && failed.length === 0 && (
          <div className="py-8 text-center">
            <FileText className="mx-auto mb-4 h-12 w-12 text-muted-foreground" aria-hidden="true" />
            <p className="text-muted-foreground">No submissions yet.</p>
            <Button asChild className="mt-4"><Link to="/skill-sprint">Join a Sprint</Link></Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
