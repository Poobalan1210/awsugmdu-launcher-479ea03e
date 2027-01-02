import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Instagram, Linkedin, Loader2, MessageCircle, MessageSquare, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { SocialPostDialog } from '@/components/admin/social/SocialPostDialog';
import { STATUS_STYLES, StatusBadge } from '@/components/admin/social/status';
import {
  formatIst, getMonthPosts, getOpenPosts, getSocialPost, isOverdue, istDate, istTime, istToday,
  type SocialPost, type SocialStatus,
} from '@/lib/social';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const OPEN_KEY = ['social', 'open'];
const monthKey = (month: string) => ['social', 'month', month];
const REFRESH_MS = 60 * 1000;

const BOARD: { status: SocialStatus; hint: string }[] = [
  { status: 'in_review', hint: 'Waiting for a main lead' },
  { status: 'changes_requested', hint: 'Back with the social media team' },
  { status: 'approved', hint: 'Ready to post' },
  { status: 'draft', hint: 'Not sent for review yet' },
];

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

function monthTitle(month: string): string {
  return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${month}-01T00:00:00Z`));
}

function dayTitle(day: string): string {
  return new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(`${day}T00:00:00Z`));
}

/** Days of the month in Monday-first weeks; null where a week spills outside it. */
function monthCells(month: string): (string | null)[] {
  const [y, m] = month.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const cells: (string | null)[] = [
    ...Array<null>(lead).fill(null),
    ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`),
  ];
  while (cells.length % 7) cells.push(null);
  return cells;
}

const byDate = (a: SocialPost, b: SocialPost) =>
  (a.scheduledAt || '9999').localeCompare(b.scheduledAt || '9999') || a.title.localeCompare(b.title);

function ChannelIcons({ post }: { post: SocialPost }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-muted-foreground">
      {post.channels.includes('whatsapp') && <MessageCircle className="h-3 w-3" aria-label="WhatsApp" />}
      {post.channels.includes('linkedin') && <Linkedin className="h-3 w-3" aria-label="LinkedIn" />}
      {post.channels.includes('instagram') && <Instagram className="h-3 w-3" aria-label="Instagram" />}
    </span>
  );
}

function PostCard({ post, onOpen }: { post: SocialPost; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full gap-3 rounded-lg border bg-background p-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {post.images[0] && <img src={post.images[0].url} alt="" className="h-12 w-12 shrink-0 rounded object-cover" />}
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 break-words text-sm font-medium">{post.title}</span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className={isOverdue(post) ? 'font-medium text-destructive' : ''}>
            {post.scheduledAt ? `${isOverdue(post) ? 'Overdue: ' : ''}${formatIst(post.scheduledAt)}` : 'No date yet'}
          </span>
          <ChannelIcons post={post} />
          {post.comments.length > 0 && (
            <span className="inline-flex items-center gap-1">
              <MessageSquare className="h-3 w-3" aria-label="Comments" />{post.comments.length}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

/** Plan, review and track posts. Leads approve; the social media team writes and publishes. */
export default function SocialTab({ isLead }: { isLead: boolean }) {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [month, setMonth] = useState(() => istToday().slice(0, 7));
  const [dialog, setDialog] = useState<{ post: SocialPost | null; date?: string } | null>(null);
  const [opening, setOpening] = useState(false);

  const open = useQuery({ queryKey: OPEN_KEY, queryFn: getOpenPosts, refetchInterval: REFRESH_MS });
  const monthPosts = useQuery({ queryKey: monthKey(month), queryFn: () => getMonthPosts(month), refetchInterval: REFRESH_MS });
  const failed = open.error || monthPosts.error;

  const byDay = useMemo(() => {
    const days = new Map<string, SocialPost[]>();
    for (const post of [...(monthPosts.data || [])].sort(byDate)) {
      if (!post.scheduledAt) continue;
      const day = istDate(post.scheduledAt);
      days.set(day, [...(days.get(day) || []), post]);
    }
    return days;
  }, [monthPosts.data]);

  /** Put a changed (or deleted) post into every list already loaded. */
  const syncLists = (id: string, post: SocialPost | null) => {
    const replace = (belongs: boolean) => (list?: SocialPost[]) =>
      list && [...list.filter((p) => p.id !== id), ...(post && belongs ? [post] : [])];
    queryClient.setQueryData<SocialPost[]>(OPEN_KEY, replace(!!post && post.status !== 'published'));
    for (const [key] of queryClient.getQueriesData<SocialPost[]>({ queryKey: ['social', 'month'] })) {
      queryClient.setQueryData<SocialPost[]>(
        key, replace(!!post?.scheduledAt && istDate(post.scheduledAt).slice(0, 7) === key[2]),
      );
    }
  };

  /** Lists can be a minute old, so always open the current version. */
  const openPost = async (id: string) => {
    setOpening(true);
    try {
      const post = await getSocialPost(id);
      syncLists(id, post);
      setDialog({ post });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not open the post.');
    } finally {
      setOpening(false);
    }
  };

  // Email links carry the post to open. Drop it once used, so closing sticks.
  const linkedPost = searchParams.get('post');
  useEffect(() => {
    if (!linkedPost) return;
    setSearchParams((params) => {
      params.delete('post');
      return params;
    }, { replace: true });
    openPost(linkedPost);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedPost]);

  const count = (status: SocialStatus) => (open.data || []).filter((p) => p.status === status).length;
  const needsAction = isLead ? count('in_review') : count('changes_requested') + count('approved');
  const today = istToday();
  const cells = monthCells(month);

  return (
    <Card className="glass-card">
      <CardHeader className="flex flex-col gap-4 space-y-0 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <CardTitle className="flex items-center gap-2">
            Social calendar
            {opening && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Opening post" />}
          </CardTitle>
          <CardDescription>
            {isLead
              ? 'Review posts and mark them good to go. All times are Indian time.'
              : 'Write posts, send them for review, and publish the ones marked good to go. All times are Indian time.'}
          </CardDescription>
        </div>
        <Button onClick={() => setDialog({ post: null })} className="shrink-0 gap-2">
          <Plus className="h-4 w-4" /> New post
        </Button>
      </CardHeader>
      <CardContent>
        {failed && (
          <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 p-3 text-sm">
            <span>Could not load the posts. {failed instanceof Error ? failed.message : ''}</span>
            <Button size="sm" variant="outline" onClick={() => { open.refetch(); monthPosts.refetch(); }}>Try again</Button>
          </div>
        )}
        <Tabs defaultValue="calendar">
          <TabsList>
            <TabsTrigger value="calendar">Calendar</TabsTrigger>
            <TabsTrigger value="board" className="gap-2">
              To do
              {needsAction > 0 && <Badge variant="destructive" className="h-5 min-w-5 justify-center px-1">{needsAction}</Badge>}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="calendar" className="space-y-4 pt-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="icon" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button variant="outline" size="icon" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}>
                <ChevronRight className="h-4 w-4" />
              </Button>
              <h3 className="text-lg font-semibold">{monthTitle(month)}</h3>
              {month !== today.slice(0, 7) && (
                <Button variant="ghost" size="sm" onClick={() => setMonth(today.slice(0, 7))}>Today</Button>
              )}
              {monthPosts.isLoading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />}
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground sm:ml-auto">
                {Object.entries(STATUS_STYLES).map(([status, s]) => (
                  <span key={status} className="inline-flex items-center gap-1.5">
                    <span className={`h-2 w-2 rounded-full ${s.dot}`} />{s.label}
                  </span>
                ))}
              </div>
            </div>

            {/* Wide screens: the month grid. */}
            <div className="hidden overflow-hidden rounded-lg border md:block">
              <div className="grid grid-cols-7 border-b bg-muted/50 text-center text-xs font-medium text-muted-foreground">
                {WEEKDAYS.map((d) => <div key={d} className="py-2">{d}</div>)}
              </div>
              <div className="grid grid-cols-7 gap-px bg-border">
                {cells.map((day, i) => (
                  <div key={day || `blank-${i}`} className={`group min-h-28 min-w-0 space-y-1 p-1.5 ${day ? 'bg-background' : 'bg-muted'}`}>
                    {day && (
                      <>
                        <div className="flex items-center justify-between">
                          <span className={`flex h-6 min-w-6 items-center justify-center rounded-full text-xs ${day === today ? 'bg-primary font-semibold text-primary-foreground' : 'text-muted-foreground'}`}>
                            {Number(day.slice(8))}
                          </span>
                          <Button
                            variant="ghost" size="icon" aria-label={`New post on ${dayTitle(day)}`}
                            className="h-6 w-6 opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
                            onClick={() => setDialog({ post: null, date: day })}
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                        {(byDay.get(day) || []).map((post) => (
                          <button
                            key={post.id} type="button" onClick={() => openPost(post.id)}
                            title={`${post.title} (${STATUS_STYLES[post.status].label}${isOverdue(post) ? ', overdue' : ''})`}
                            className={`block w-full rounded border-l-4 bg-muted/60 px-1.5 py-1 text-left text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${STATUS_STYLES[post.status].border}`}
                          >
                            <span className="flex items-center justify-between gap-1">
                              <span className={isOverdue(post) ? 'font-medium text-destructive' : 'text-muted-foreground'}>{istTime(post.scheduledAt!)}</span>
                              <ChannelIcons post={post} />
                            </span>
                            <span className="block truncate font-medium">{post.title}</span>
                            <span className="sr-only">{STATUS_STYLES[post.status].label}</span>
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Phones: only the days that have posts. */}
            <div className="space-y-4 md:hidden">
              {cells.filter((day): day is string => !!day && byDay.has(day)).map((day) => (
                <div key={day} className="space-y-2">
                  <h4 className={`text-sm font-medium ${day === today ? 'text-primary' : 'text-muted-foreground'}`}>
                    {dayTitle(day)}{day === today ? ' (today)' : ''}
                  </h4>
                  {byDay.get(day)!.map((post) => (
                    <div key={post.id} className="space-y-1">
                      <StatusBadge status={post.status} />
                      <PostCard post={post} onOpen={() => openPost(post.id)} />
                    </div>
                  ))}
                </div>
              ))}
              {monthPosts.data && byDay.size === 0 && (
                <p className="py-8 text-center text-sm text-muted-foreground">Nothing planned this month.</p>
              )}
            </div>
          </TabsContent>

          <TabsContent value="board" className="pt-2">
            {open.isLoading ? (
              <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" /></div>
            ) : (
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-4">
                {BOARD.map(({ status, hint }) => {
                  const posts = (open.data || []).filter((p) => p.status === status).sort(byDate);
                  return (
                    <section key={status} className="min-w-0 space-y-3">
                      <div>
                        <h3 className="flex items-center gap-2 text-sm font-semibold">
                          <span className={`h-2 w-2 rounded-full ${STATUS_STYLES[status].dot}`} />
                          {STATUS_STYLES[status].label} ({posts.length})
                        </h3>
                        <p className="text-xs text-muted-foreground">{hint}</p>
                      </div>
                      {posts.map((post) => <PostCard key={post.id} post={post} onOpen={() => openPost(post.id)} />)}
                      {posts.length === 0 && (
                        <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">None</p>
                      )}
                    </section>
                  );
                })}
              </div>
            )}
          </TabsContent>
        </Tabs>
      </CardContent>

      {dialog && (
        <SocialPostDialog
          post={dialog.post}
          initialDate={dialog.date}
          isLead={isLead}
          onChanged={(post) => { syncLists(post.id, post); setDialog({ post }); }}
          onDeleted={(id) => { syncLists(id, null); setDialog(null); }}
          onClose={() => setDialog(null)}
        />
      )}
    </Card>
  );
}
