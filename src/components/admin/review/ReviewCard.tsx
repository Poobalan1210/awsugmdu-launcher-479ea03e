import { useState } from 'react';
import { format, formatDistanceToNow, parseISO } from 'date-fns';
import { CheckCircle, ChevronDown, ExternalLink, Loader2, PencilLine, XCircle, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { LinkedText } from '@/components/common/LinkedText';
import { useShowWhenOpened } from '@/hooks/useShowWhenOpened';
import type { ReviewItem, ReviewStatus } from './reviewItems';

/** What a volunteer may give for one submission. The API refuses more. */
const VOLUNTEER_POINTS = 100;

export function ReviewCard({ item, label, icon: Icon, open, onOpenChange, locked, isAdmin, isOwn, onReview }: {
  item: ReviewItem;
  label: string;
  icon: LucideIcon;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A review is being saved, here or in another card. */
  locked: boolean;
  isAdmin: boolean;
  /** Sent by the person looking at it. Volunteers can't review their own. */
  isOwn: boolean;
  onReview: (status: ReviewStatus, points: number, comment: string | undefined) => Promise<void>;
}) {
  const [typedPoints, setTypedPoints] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const card = useShowWhenOpened(open);
  const [saving, setSaving] = useState<ReviewStatus | null>(null);
  const points = typedPoints ?? item.points ?? '0';
  const blocked = isOwn && !isAdmin;
  const sent = Number.isNaN(Date.parse(item.submittedAt)) ? null : parseISO(item.submittedAt);

  const review = async (status: ReviewStatus) => {
    const wanted = points.trim();
    if (status === 'approved' && !/^\d+$/.test(wanted)) return void toast.error('Enter the points to award first. Use 0 to give none.');
    if (status === 'approved' && !isAdmin && Number(wanted) > VOLUNTEER_POINTS) return void toast.error(`Only organisers can give more than ${VOLUNTEER_POINTS} points.`);
    if (status !== 'approved' && item.comment?.neededUnlessApproved && !comment.trim()) return void toast.error('Write a message first, so the member knows what to change.');
    setSaving(status);
    try {
      await onReview(status, status === 'approved' ? Number(wanted) : 0, comment.trim() || undefined);
    } finally {
      setSaving(null);
    }
  };
  const button = (status: ReviewStatus, text: string, StatusIcon: LucideIcon, look: 'default' | 'outline', className = '') => (
    <Button type="button" variant={look} className={`h-11 gap-2 sm:h-10 ${className}`} disabled={locked || blocked} onClick={() => review(status)}>
      {saving === status ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <StatusIcon className="h-4 w-4" aria-hidden="true" />}
      {text}
    </Button>
  );

  return (
    <Card className="glass-card overflow-hidden">
      <Collapsible ref={card} open={open} onOpenChange={onOpenChange} className="scroll-mt-20">
        <CollapsibleTrigger className="group flex min-h-16 w-full items-center gap-3 p-4 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <Avatar className="h-10 w-10 shrink-0">
            <AvatarImage src={item.avatar} alt="" />
            <AvatarFallback>{(item.name || '?').charAt(0)}</AvatarFallback>
          </Avatar>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{item.name}</span>
            <span className="block truncate text-sm text-muted-foreground">{item.title}</span>
            <span className="mt-1 flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="gap-1 font-normal"><Icon className="h-3 w-3" aria-hidden="true" />{label}</Badge>
              {sent && <span className="text-xs text-muted-foreground" title={format(sent, 'PPp')}>{formatDistanceToNow(sent)} ago</span>}
            </span>
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" aria-hidden="true" />
        </CollapsibleTrigger>

        <CollapsibleContent className="border-t">
          <div className="grid grid-cols-1 gap-5 p-4 lg:grid-cols-[1fr_20rem]">
            <div className="min-w-0 space-y-4">
              {!item.links.length && !item.details.length && !item.image && <p className="text-sm text-muted-foreground">Nothing else was sent with this one.</p>}
              {item.links.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {item.links.map(({ label: text, url }, i) => (
                    <Button key={i} asChild variant="outline" size="sm" className="max-w-full gap-2">
                      <a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="truncate">{text}</span></a>
                    </Button>
                  ))}
                </div>
              )}
              {item.details.map(({ label: text, text: value }, i) => (
                <div key={i}>
                  <p className="text-xs font-medium text-muted-foreground">{text}</p>
                  <LinkedText text={value} className="whitespace-pre-wrap text-sm" />
                </div>
              ))}
              {item.image && <img src={item.image} alt={`Sent by ${item.name}`} loading="lazy" className="max-h-72 w-full rounded-md bg-muted/40 object-contain" />}
            </div>

            <div className="space-y-3">
              {blocked && <p className="text-sm text-amber-600">You sent this one, so someone else has to review it.</p>}
              {item.points !== undefined && (
                <div className="space-y-1">
                  <Label htmlFor={`points-${item.key}`}>Points</Label>
                  <Input id={`points-${item.key}`} type="number" inputMode="numeric" min={0} max={isAdmin ? undefined : VOLUNTEER_POINTS} value={points} onChange={(e) => setTypedPoints(e.target.value)} disabled={blocked} />
                </div>
              )}
              {item.pointsNote && <p className="text-xs text-muted-foreground">{item.pointsNote}</p>}
              {item.comment && (
                <div className="space-y-1">
                  <Label htmlFor={`comment-${item.key}`}>{item.comment.label}</Label>
                  <Textarea id={`comment-${item.key}`} rows={2} value={comment} onChange={(e) => setComment(e.target.value)} disabled={blocked} />
                  {item.comment.neededUnlessApproved && <p className="text-xs text-muted-foreground">Needed to reject or ask for changes.</p>}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                {button('rejected', 'Reject', XCircle, 'outline', 'text-destructive hover:text-destructive')}
                {button('approved', 'Approve', CheckCircle, 'default')}
                {item.canAskForChanges && button('needs_revision', 'Ask for changes', PencilLine, 'outline', 'col-span-2')}
              </div>
            </div>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}
