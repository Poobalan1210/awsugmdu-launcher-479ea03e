import type { User as UserType } from '@/lib/types';
import * as React from 'react';
import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { CheckCircle, XCircle, Clock, ExternalLink, Trash2, FileText, Video, Check, ChevronDown, Loader2, Star, Code2, Sparkles } from 'lucide-react';
import { reviewSpotlight, deleteSpotlight } from '@/lib/spotlight';
import { SpotlightSubmission } from '@/lib/types';
import { toast } from 'sonner';
import { confirmAction } from '@/lib/confirm';
import { LoadFailed } from '@/components/common/LoadFailed';

const spotlightTypeConfig: Record<string, { label: string; icon: typeof Code2; color: string }> = {
  project: { label: 'Project', icon: Code2, color: 'text-violet-400' },
  blog: { label: 'Blog', icon: FileText, color: 'text-sky-400' },
  video: { label: 'Video', icon: Video, color: 'text-rose-400' },
  other: { label: 'Other', icon: Sparkles, color: 'text-amber-400' },
};

/** For an approved entry: change what it earned. */
function PointsCorrection({ submission, onSaved }: { submission: SpotlightSubmission; onSaved: () => void }) {
  const [value, setValue] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  if (value === null) {
    return (
      <Button variant="ghost" size="sm" className="h-7 text-[10px]" onClick={() => setValue(String(submission.points || 0))}>
        <Star className="h-3 w-3 mr-1" /> Change points
      </Button>
    );
  }
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await reviewSpotlight(submission.id, { status: 'approved', points: Number(value), reviewedBy: '' });
      toast.success(`${submission.userName} now has ${Number(value)} points for this entry`);
      setValue(null);
      onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to change the points');
    } finally {
      setSaving(false);
    }
  };
  return (
    <form onSubmit={save} className="flex items-center gap-2">
      <Input
        type="number" min={0} max={1000} step={1} required autoFocus
        aria-label={`Points for ${submission.title}`}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="h-8 w-24 text-xs font-bold"
      />
      <Button type="submit" size="sm" className="h-8 text-xs" disabled={saving}>Save</Button>
      <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setValue(null)}>Cancel</Button>
    </form>
  );
}

/** What most entries are given. Filled in, and can be changed. */
const USUAL_POINTS = '100';

export function SpotlightManagementTab({
  spotlightSubmissions,
  pendingSpotlights,
  approvedSpotlights,
  rejectedSpotlights,
  loading,
  failed,
  onRefresh,
  authUser,
  canDelete,
}: {
  spotlightSubmissions: SpotlightSubmission[];
  pendingSpotlights: SpotlightSubmission[];
  approvedSpotlights: SpotlightSubmission[];
  rejectedSpotlights: SpotlightSubmission[];
  loading: boolean;
  failed: boolean;
  onRefresh: () => void;
  authUser: UserType | null;
  /** Organisers. Volunteers can review but not remove or change points. */
  canDelete: boolean;
}) {
  const [reviewPoints, setReviewPoints] = useState<Record<string, string>>({});
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [showNotes, setShowNotes] = useState<Record<string, boolean>>({});
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  const pointsFor = (id: string) => reviewPoints[id] ?? USUAL_POINTS;

  const handleReview = async (id: string, status: 'approved' | 'rejected') => {
    const typed = pointsFor(id).trim();
    if (status === 'approved' && !/^\d+$/.test(typed)) {
      toast.error('Enter the points to award first. Use 0 to give none.');
      return;
    }
    setActionLoading(id);
    try {
      const pts = status === 'approved' ? Number(typed) : 0;
      await reviewSpotlight(id, {
        status,
        points: pts,
        adminNotes: reviewNotes[id] || undefined,
        reviewedBy: authUser?.id || '',
        reviewerName: authUser?.name,
      });
      toast.success(`Spotlight ${status}${pts > 0 ? ` with ${pts} points` : ''}`);
      onRefresh();
    } catch (error: any) {
      toast.error(error.message || 'Failed to review');
    } finally {
      setActionLoading(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (!await confirmAction({ title: 'Delete this spotlight submission?', description: "This can't be undone.", confirmLabel: 'Delete', destructive: true })) return;
    try {
      await deleteSpotlight(id);
      toast.success('Spotlight deleted');
      onRefresh();
    } catch (error: any) {
      toast.error(error.message || 'Failed to delete');
    }
  };

  const renderSpotlightCard = (sub: SpotlightSubmission, showActions: boolean) => {
    const config = spotlightTypeConfig[sub.type] || spotlightTypeConfig.other;
    const Icon = config.icon;

    return (
      <Card key={sub.id} className="glass-card overflow-hidden border-border/40 hover:border-primary/30 transition-all duration-300">
        <CardContent className="p-0">
          <div className="flex flex-col lg:flex-row">
            {/* Image / Type preview */}
            <div className="lg:w-48 h-32 lg:h-auto flex-shrink-0 relative overflow-hidden bg-muted/30">
              {sub.imageUrl ? (
                <img loading="lazy" src={sub.imageUrl} alt={sub.title} className="w-full h-full object-cover" />
              ) : (
                <div className="flex items-center justify-center h-full">
                  <Icon className={`h-12 w-12 ${config.color} opacity-40`} />
                </div>
              )}
              <div className="absolute top-2 left-2">
                <Badge className={`bg-background/80 backdrop-blur-sm border-border/50 ${config.color} gap-1 py-0.5 px-2 text-[10px] font-bold uppercase tracking-wider`}>
                  <Icon className="h-3 w-3" />
                  {config.label}
                </Badge>
              </div>
            </div>

            {/* Info */}
            <div className="flex-1 p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="font-bold text-sm truncate">{sub.title}</h4>
                  <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{sub.description}</p>
                </div>
                <Badge
                  className={`capitalize font-semibold text-[10px] px-2 py-0.5 rounded-full flex-shrink-0 ${sub.status === 'approved' ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20' :
                      sub.status === 'rejected' ? 'bg-destructive/10 text-destructive border-destructive/20' :
                        'bg-amber-500/10 text-amber-500 border-amber-500/20'
                    }`}
                >
                  {sub.status}
                </Badge>
              </div>

              {/* Tags */}
              {sub.tags && sub.tags.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {sub.tags.map((tag) => (
                    <span key={tag} className="text-[10px] font-semibold uppercase tracking-wider bg-muted/50 text-muted-foreground px-1.5 py-0.5 rounded-full border border-border/40">
                      #{tag}
                    </span>
                  ))}
                </div>
              )}

              {/* User & Link */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Avatar className="h-6 w-6 border border-border/50">
                    <AvatarImage src={sub.userAvatar} />
                    <AvatarFallback className="text-[9px] bg-primary/10 text-primary font-bold">{sub.userName.charAt(0)}</AvatarFallback>
                  </Avatar>
                  <span className="text-xs text-muted-foreground">{sub.userName}</span>
                  <span className="text-[10px] text-muted-foreground/60">
                    {new Date(sub.submittedAt).toLocaleDateString()}
                  </span>
                </div>
                <a href={sub.url} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline flex items-center gap-1">
                  <ExternalLink className="h-3 w-3" /> View
                </a>
              </div>

              {/* Review result info */}
              {sub.status !== 'pending' && (
                <div className="text-[10px] text-muted-foreground flex items-center gap-3 pt-1 border-t border-border/30">
                  {sub.points > 0 && <span className="font-bold text-amber-500">⭐ {sub.points} pts</span>}
                  {sub.reviewerName && <span>Reviewed by {sub.reviewerName}</span>}
                  {sub.adminNotes && <span className="italic">&ldquo;{sub.adminNotes}&rdquo;</span>}
                </div>
              )}

              {/* Action buttons for pending submissions */}
              {showActions && sub.status === 'pending' && (
                <div className="pt-3 border-t border-border/30 space-y-3">
                  {/* Points */}
                  <div className="flex items-center gap-3">
                    <Label className="text-[11px] font-bold min-w-fit">Award Points</Label>
                    <div className="relative flex-1 max-w-[140px]">
                      <Input
                        type="number"
                        aria-label={`Points for ${sub.title}`}
                        placeholder="Points"
                        value={pointsFor(sub.id)}
                        onChange={(e) => setReviewPoints({ ...reviewPoints, [sub.id]: e.target.value })}
                        className="h-8 text-xs pl-7 font-bold"
                        min={0}
                        max={1000}
                      />
                      <Star className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-amber-500" />
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className={`h-6 text-[10px] font-bold ${showNotes[sub.id] ? 'text-primary' : 'text-muted-foreground'}`}
                      onClick={() => setShowNotes({ ...showNotes, [sub.id]: !showNotes[sub.id] })}
                    >
                      {showNotes[sub.id] ? 'Cancel' : 'Add Note +'}
                    </Button>
                  </div>
                  {/* Notes */}
                  <AnimatePresence>
                    {showNotes[sub.id] && (
                      <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
                        <Textarea
                          placeholder="Admin notes..."
                          value={reviewNotes[sub.id] || ''}
                          onChange={(e) => setReviewNotes({ ...reviewNotes, [sub.id]: e.target.value })}
                          className="text-xs min-h-[60px] resize-none"
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>
                  {/* Buttons */}
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      size="sm"
                      variant="destructive"
                      className="h-9 text-xs font-bold"
                      disabled={actionLoading === sub.id}
                      onClick={() => handleReview(sub.id, 'rejected')}
                    >
                      {actionLoading === sub.id ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <XCircle className="h-3.5 w-3.5 mr-1" />}
                      Reject
                    </Button>
                    <Button
                      size="sm"
                      className="h-9 text-xs font-bold bg-[#f97316] hover:bg-[#ea580c] text-white"
                      disabled={actionLoading === sub.id}
                      onClick={() => handleReview(sub.id, 'approved')}
                    >
                      {actionLoading === sub.id ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <CheckCircle className="h-3.5 w-3.5 mr-1" />}
                      Approve
                    </Button>
                  </div>
                </div>
              )}

              {/* Delete button for reviewed submissions */}
              {canDelete && sub.status !== 'pending' && (
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  {sub.status === 'approved' && <PointsCorrection submission={sub} onSaved={onRefresh} />}
                  <Button variant="ghost" size="sm" className="h-7 text-[10px] text-destructive hover:text-destructive" onClick={() => handleDelete(sub.id)}>
                    <Trash2 className="h-3 w-3 mr-1" /> Remove
                  </Button>
                </div>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
    );
  };

  if (loading) {
    return (
      <div className="text-center py-12">
        <Clock className="h-8 w-8 animate-spin mx-auto mb-4 text-muted-foreground" />
        <p className="text-muted-foreground">Loading spotlight submissions...</p>
      </div>
    );
  }

  if (failed && spotlightSubmissions.length === 0) return <LoadFailed what="The spotlight submissions" onRetry={onRefresh} />;

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold flex items-center gap-2">
          <Star className="h-5 w-5 text-amber-500" />
          Community Spotlight Management
        </h2>
        <Badge variant="outline" className="shrink-0 whitespace-nowrap text-xs">{spotlightSubmissions.length} total</Badge>
      </div>

      {/* Pending */}
      <div className="space-y-4">
        <h3 className="text-sm font-bold flex items-center gap-2 uppercase tracking-wide text-amber-500">
          <Clock className="h-4 w-4" />
          Pending Review ({pendingSpotlights.length})
        </h3>
        {pendingSpotlights.length === 0 ? (
          <div className="bg-muted/30 rounded-lg py-8 text-center">
            <Check className="h-8 w-8 text-emerald-500 mx-auto mb-2" />
            <p className="text-sm text-muted-foreground">All spotlight submissions have been reviewed.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {pendingSpotlights.map((sub) => renderSpotlightCard(sub, true))}
          </div>
        )}
      </div>

      {/* Approved */}
      <Collapsible defaultOpen={false}>
        <CollapsibleTrigger asChild>
          <Button variant="ghost" className="w-full flex justify-between items-center py-4 border-t rounded-none hover:bg-muted/50 group">
            <div className="flex items-center gap-2 font-semibold text-sm uppercase tracking-wide text-emerald-500">
              <CheckCircle className="h-4 w-4" />
              Approved ({approvedSpotlights.length})
            </div>
            <ChevronDown className="h-4 w-4 transition-transform duration-200 group-data-[state=open]:rotate-180" />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-4 pt-4 max-h-[500px] overflow-y-auto pr-2 custom-scrollbar">
          {approvedSpotlights.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-4">No approved spotlights yet.</p>
          ) : (
            approvedSpotlights.map((sub) => renderSpotlightCard(sub, false))
          )}
        </CollapsibleContent>
      </Collapsible>

      {/* Rejected */}
      <Collapsible defaultOpen={false}>
        <CollapsibleTrigger asChild>
          <Button variant="ghost" className="w-full flex justify-between items-center py-4 border-t rounded-none hover:bg-muted/50 group">
            <div className="flex items-center gap-2 font-semibold text-sm uppercase tracking-wide text-destructive">
              <XCircle className="h-4 w-4" />
              Rejected ({rejectedSpotlights.length})
            </div>
            <ChevronDown className="h-4 w-4 transition-transform duration-200 group-data-[state=open]:rotate-180" />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-4 pt-4 max-h-[500px] overflow-y-auto pr-2 custom-scrollbar">
          {rejectedSpotlights.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-4">No rejected submissions.</p>
          ) : (
            rejectedSpotlights.map((sub) => renderSpotlightCard(sub, false))
          )}
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
