import { useRef, useState } from 'react';
import { formatDistanceToNow, parseISO } from 'date-fns';
import { AlertCircle, Check, ChevronRight, Loader2, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ShowMoreButton } from '@/components/common/ShowMoreButton';
import { ReviewCard } from './ReviewCard';
import type { ReviewItem, ReviewKind, ReviewStatus } from './reviewItems';

export interface ReviewSource {
  kind: ReviewKind;
  label: string;
  icon: LucideIcon;
  items: ReviewItem[];
  loading?: boolean;
  failed?: boolean;
  refresh: () => Promise<unknown>;
}

/** Work that needs more than a yes or no, so it opens in its own tab. */
export interface InboxRow {
  tab: string;
  label: string;
  icon: LucideIcon;
  /** When each waiting item came in. Its length is the count. */
  waitingSince: (string | undefined)[];
  loading?: boolean;
  failed?: boolean;
  /** How long it has waited means nothing for a draft. */
  hideAge?: boolean;
}

const STEP = 20;
/** Keeps a double click on Approve from landing on the card that opens next. */
const SETTLE_MS = 600;
const RESULT: Record<ReviewStatus, string> = { approved: 'Approved', rejected: 'Rejected', needs_revision: 'Changes asked for' };

function oldest(dates: (string | undefined)[]): string | null {
  const first = dates.filter((d): d is string => !!d && !Number.isNaN(Date.parse(d))).sort()[0];
  return first ? formatDistanceToNow(parseISO(first)) : null;
}

/** Every submission waiting for a review, from every program, in one list. */
export function ReviewInbox({ sources, rows, userId, isAdmin, onOpen }: {
  sources: ReviewSource[];
  rows: InboxRow[];
  userId?: string;
  isAdmin: boolean;
  onOpen: (tab: string) => void;
}) {
  const [filter, setFilter] = useState<ReviewKind | null>(null);
  const [shown, setShown] = useState(STEP);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  // Set at once, before the buttons are seen to be locked.
  const busy = useRef(false);
  // Reviewed here, and hidden at once rather than when its list has reloaded.
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());

  const waiting = sources.map((source) => ({ ...source, items: source.items.filter((item) => !done.has(item.key)) }));
  const withWork = waiting.filter((source) => source.items.length > 0);
  // A kind that has just been finished shows everything again.
  const active = withWork.find((source) => source.kind === filter)?.kind ?? null;
  const items = withWork.filter((source) => !active || source.kind === active).flatMap((source) => source.items)
    .sort((a, b) => String(a.submittedAt).localeCompare(String(b.submittedAt)));
  const total = withWork.reduce((sum, source) => sum + source.items.length, 0);
  const loading = sources.some((source) => source.loading);
  const failed = sources.filter((source) => source.failed);
  const otherWork = rows.filter((row) => row.waitingSince.length > 0 || row.loading || row.failed);

  const handleReview = async (item: ReviewItem, status: ReviewStatus, points: number, comment: string | undefined) => {
    if (busy.current) return;
    busy.current = true;
    const { refresh } = sources.find((source) => source.kind === item.kind)!;
    setLocked(true);
    try {
      await item.save(status, points, comment);
      // At the top, so it doesn't cover the next card's buttons.
      toast.success(`${RESULT[status]}: ${item.name}`, { position: 'top-center' });
      const at = items.findIndex((i) => i.key === item.key);
      setOpenKey((items[at + 1] ?? items[at - 1])?.key ?? null);
      setDone((before) => new Set(before).add(item.key));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The review was not saved');
    } finally {
      // Also after a failure: someone else may have just reviewed it.
      void refresh();
      setTimeout(() => { busy.current = false; setLocked(false); }, SETTLE_MS);
    }
  };

  return (
    <section aria-labelledby="inbox-title" className="space-y-4">
      <div>
        <h2 id="inbox-title" className="text-xl font-semibold">Waiting for you</h2>
        {total > 0 && <p className="text-sm text-muted-foreground">The longest-waiting first. The next one opens after each review.</p>}
      </div>

      {withWork.length > 1 && (
        <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
          {[{ kind: null, label: 'All', count: total }, ...withWork.map((source) => ({ kind: source.kind, label: source.label, count: source.items.length }))].map(({ kind, label, count }) => (
            <Button key={label} type="button" size="sm" variant={active === kind ? 'secondary' : 'outline'} aria-pressed={active === kind} onClick={() => { setFilter(kind); setShown(STEP); setOpenKey(null); }}>
              {label} ({count})
            </Button>
          ))}
        </div>
      )}

      {failed.map((source) => (
        <div key={source.kind} role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 p-3 text-sm">
          <AlertCircle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
          <span className="flex-1">{source.label} could not be loaded.</span>
          <Button type="button" size="sm" variant="outline" onClick={() => void source.refresh()}>Try again</Button>
        </div>
      ))}

      {items.slice(0, shown).map((item) => {
        const { label, icon } = sources.find((source) => source.kind === item.kind)!;
        return (
          <ReviewCard
            key={item.key} item={item} label={label} icon={icon}
            open={openKey === item.key} onOpenChange={(open) => setOpenKey(open ? item.key : null)}
            locked={locked} isAdmin={isAdmin} isOwn={!!userId && item.userId === userId}
            onReview={(status, points, comment) => handleReview(item, status, points, comment)}
          />
        );
      })}
      <ShowMoreButton shown={shown} total={items.length} onMore={() => setShown(shown + STEP)} label="submissions" />

      {loading && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Checking for more…</p>}
      {!loading && total === 0 && failed.length === 0 && (
        <div className="rounded-lg bg-muted/30 py-12 text-center">
          <Check className="mx-auto mb-2 h-8 w-8 text-emerald-500" aria-hidden="true" />
          <p className="text-muted-foreground">No submissions are waiting. You're all caught up.</p>
        </div>
      )}

      {otherWork.length > 0 && (
        <div className="space-y-3 pt-4">
          <h3 className="font-semibold">Also waiting</h3>
          <Card className="glass-card divide-y overflow-hidden">
            {otherWork.map(({ tab, label, icon: Icon, waitingSince, loading: counting, failed: uncounted, hideAge }) => {
              const age = hideAge ? null : oldest(waitingSince);
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => onOpen(tab)}
                  className="flex min-h-16 w-full items-center gap-3 p-4 text-left transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{label}</span>
                    {uncounted
                      ? <span className="block text-sm text-destructive">Couldn't be counted. Open it to check.</span>
                      : age && <span className="block text-sm text-muted-foreground">Oldest has waited {age}</span>}
                  </span>
                  {counting && !waitingSince.length
                    ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Counting" />
                    : !uncounted && <Badge variant="destructive">{waitingSince.length}</Badge>}
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
              );
            })}
          </Card>
        </div>
      )}
    </section>
  );
}
