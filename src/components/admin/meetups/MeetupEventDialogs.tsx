import { useAuth } from '@/contexts/AuthContext';
import { getAccess } from '@/lib/access';
import * as React from 'react';
import { useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { CheckCircle, XCircle, Clock, MessageSquare, Copy, Mail, Check, Shield, Loader2, Star } from 'lucide-react';
import { Meetup, type MeetupFeedback } from '@/lib/types';
import { endMeetup, inviteSpeaker } from '@/lib/meetups';
import { format, parseISO } from 'date-fns';
import { toast } from 'sonner';
import { listMeetupFeedback, updateMeetupFeedbackSettings } from '@/lib/meetupFeedback';

// End Event Dialog
export function EndEventDialog({ meetup, onSuccess }: { meetup: Meetup; onSuccess?: () => void }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [endDate, setEndDate] = useState(new Date().toISOString().split('T')[0]);

  const handleEnd = async () => {
    setLoading(true);
    try {
      await endMeetup(meetup.id, endDate);
      const selectedDate = new Date(endDate + 'T23:59:59');
      const now = new Date();
      if (selectedDate <= now) {
        toast.success('Event ended successfully!');
      } else {
        toast.success(`Event scheduled to end on ${format(new Date(endDate), 'MMM d, yyyy')}`);
      }
      setOpen(false);
      onSuccess?.();
    } catch (error) {
      console.error('Error ending meetup:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to end event');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1 text-amber-600 border-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950">
          <XCircle className="h-4 w-4" />
          End Event
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>End Event</DialogTitle>
          <DialogDescription>
            End "{meetup.title}". Choose an end date — if the date is today or in the past, the event will be marked as completed immediately. A future date will schedule automatic completion.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label>End Date</Label>
            <Input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {new Date(endDate + 'T23:59:59') <= new Date()
                ? '⚡ Event will be marked as completed immediately.'
                : `📅 Event will automatically complete on ${format(new Date(endDate), 'MMMM d, yyyy')}.`
              }
            </p>
          </div>
        </div>
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => setOpen(false)} disabled={loading}>
            Cancel
          </Button>
          <Button
            onClick={handleEnd}
            disabled={loading}
            className="gap-1 bg-amber-600 hover:bg-amber-700"
          >
            {loading ? (
              <><Clock className="h-4 w-4 animate-spin" /> Ending...</>
            ) : (
              <><XCircle className="h-4 w-4" /> Confirm End Event</>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// =====================================================
// Feedback admin dialogs
// =====================================================

// Configure feedback (toggle enabled, set attendee points)
export function FeedbackSettingsDialog({
  meetup,
  onSuccess,
  open: externalOpen,
  onOpenChange: externalOnOpenChange,
  hideTrigger = false,
}: {
  meetup: Meetup;
  onSuccess?: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}) {
  const canSetPoints = getAccess(useAuth().user).isAdmin;
  const [internalOpen, setInternalOpen] = useState(false);
  const open = externalOpen !== undefined ? externalOpen : internalOpen;
  const setOpen = externalOnOpenChange ?? setInternalOpen;
  const [enabled, setEnabled] = useState<boolean>(!!meetup.feedbackEnabled);
  const [attendeePoints, setAttendeePoints] = useState<string>(
    meetup.attendeePoints != null ? String(meetup.attendeePoints) : '50'
  );
  const [saving, setSaving] = useState(false);

  // Reset local state when dialog opens with the latest meetup values
  React.useEffect(() => {
    if (open) {
      setEnabled(!!meetup.feedbackEnabled);
      setAttendeePoints(meetup.attendeePoints != null ? String(meetup.attendeePoints) : '50');
    }
  }, [open, meetup.feedbackEnabled, meetup.attendeePoints]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const ap = Number(attendeePoints);
      if (!Number.isFinite(ap) || ap < 0) {
        toast.error('Attendee points must be a non-negative number');
        setSaving(false);
        return;
      }
      await updateMeetupFeedbackSettings(meetup.id, {
        feedbackEnabled: enabled,
        attendeePoints: ap,
      });
      toast.success('Feedback settings updated');
      setOpen(false);
      onSuccess?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to update settings');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {!hideTrigger && (
        <DialogTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className={`gap-1 ${meetup.feedbackEnabled ? 'border-green-500/50 text-green-700 dark:text-green-400' : ''}`}
          >
            <MessageSquare className="h-4 w-4" />
            Feedback {meetup.feedbackEnabled ? 'ON' : 'OFF'}
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Feedback settings</DialogTitle>
          <DialogDescription>
            Control whether attendees can submit feedback for "{meetup.title}". Submitting feedback
            also records attendance and awards points.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <Label className="cursor-pointer">Enable feedback form</Label>
              <p className="text-xs text-muted-foreground mt-1">
                Visible on the public meetup page once the event is completed.
              </p>
            </div>
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </div>
          <div className="space-y-2">
            <Label>Attendee points</Label>
            <Input
              type="number"
              min={0}
              value={attendeePoints}
              disabled={!canSetPoints}
              onChange={(e) => setAttendeePoints(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Awarded automatically when an attendee submits feedback. Also used as the default in
              the CSV mark-attendance dialog.
            </p>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={saving} className="gap-1">
            {saving ? <Clock className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
            Save settings
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// View submitted feedback for a meetup (admin only)
export function ViewFeedbackDialog({
  meetup,
  open: externalOpen,
  onOpenChange: externalOnOpenChange,
  hideTrigger = false,
}: {
  meetup: Meetup;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = externalOpen !== undefined ? externalOpen : internalOpen;
  const setOpen = externalOnOpenChange ?? setInternalOpen;
  const [feedback, setFeedback] = useState<MeetupFeedback[]>([]);
  const [loading, setLoading] = useState(false);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const list = await listMeetupFeedback(meetup.id);
        if (!cancelled) setFeedback(list);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Failed to load feedback');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, meetup.id]);

  const avgRating = feedback.length
    ? (feedback.reduce((sum, f) => sum + (f.rating || 0), 0) / feedback.length).toFixed(1)
    : '0.0';
  const recommendCount = feedback.filter((f) => f.wouldRecommend).length;
  const totalPointsAwarded = feedback.reduce((sum, f) => sum + (f.pointsAwarded || 0), 0);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {!hideTrigger && (
        <DialogTrigger asChild>
          <Button variant="outline" size="sm" className="gap-1">
            <MessageSquare className="h-4 w-4" />
            View Feedback
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Feedback - {meetup.title}</DialogTitle>
          <DialogDescription>
            Submitted feedback also records attendance and awards points automatically.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="p-8 flex items-center justify-center text-muted-foreground gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading feedback...
          </div>
        ) : feedback.length === 0 ? (
          <div className="p-8 text-center text-muted-foreground">
            No feedback has been submitted yet.
          </div>
        ) : (
          <div className="space-y-4">
            {/* Summary */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Card>
                <CardContent className="p-3 text-center">
                  <div className="text-2xl font-bold text-primary">{feedback.length}</div>
                  <p className="text-xs text-muted-foreground">Submissions</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-3 text-center">
                  <div className="text-2xl font-bold text-amber-500">{avgRating}</div>
                  <p className="text-xs text-muted-foreground">Avg rating (1-5)</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-3 text-center">
                  <div className="text-2xl font-bold text-green-600">{recommendCount}</div>
                  <p className="text-xs text-muted-foreground">Would recommend</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-3 text-center">
                  <div className="text-2xl font-bold text-blue-600">+{totalPointsAwarded}</div>
                  <p className="text-xs text-muted-foreground">Points awarded</p>
                </CardContent>
              </Card>
            </div>

            {/* List */}
            <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
              {feedback.map((f) => (
                <Card key={f.id}>
                  <CardContent className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div className="flex items-center gap-3">
                        <Avatar className="h-9 w-9">
                          <AvatarImage src={f.userAvatar} alt={f.userName} />
                          <AvatarFallback>{(f.userName || 'U').charAt(0)}</AvatarFallback>
                        </Avatar>
                        <div>
                          <div className="font-medium">{f.userName || 'Unknown user'}</div>
                          <div className="text-xs text-muted-foreground">{f.userEmail}</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="flex items-center gap-0.5" aria-label={`Rated ${f.rating} of 5`}>
                          {[1, 2, 3, 4, 5].map((n) => (
                            <Star
                              key={n}
                              className={`h-4 w-4 ${
                                n <= (f.rating || 0)
                                  ? 'fill-amber-400 text-amber-400'
                                  : 'text-muted-foreground'
                              }`}
                            />
                          ))}
                        </div>
                        {f.pointsAwarded > 0 ? (
                          <Badge variant="outline" className="text-green-600">
                            +{f.pointsAwarded} pts
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-muted-foreground">
                            already attended
                          </Badge>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                      <span>
                        Submitted {format(parseISO(f.submittedAt), 'PPp')}
                      </span>
                      <span>•</span>
                      <span>
                        {f.wouldRecommend ? 'Would recommend' : 'Would not recommend'}
                      </span>
                    </div>
                    {f.learnings && (
                      <div className="text-sm">
                        <span className="font-medium">Learnings: </span>
                        <span className="text-muted-foreground whitespace-pre-wrap">
                          {f.learnings}
                        </span>
                      </div>
                    )}
                    {f.suggestions && (
                      <div className="text-sm">
                        <span className="font-medium">Suggestions: </span>
                        <span className="text-muted-foreground whitespace-pre-wrap">
                          {f.suggestions}
                        </span>
                      </div>
                    )}
                    {f.favoritePart && (
                      <div className="text-sm">
                        <span className="font-medium">Favorite part: </span>
                        <span className="text-muted-foreground">{f.favoritePart}</span>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// =====================================================
// Invite Speaker dialog (sends a code-of-conduct invitation by email)
// =====================================================
export function InviteSpeakerDialog({
  meetup,
  open,
  onOpenChange,
  onSuccess,
}: {
  meetup: Meetup;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
}) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [loading, setLoading] = useState(false);
  const [lastInviteUrl, setLastInviteUrl] = useState<string | null>(null);

  // Speakers that came through the invitation flow (have an inviteStatus).
  const invitedSpeakers = (meetup.speakers || []).filter((s: any) => !!s.inviteStatus);
  const pendingInvites = invitedSpeakers.filter((s: any) => s.inviteStatus === 'pending');
  const acceptedInvites = invitedSpeakers.filter((s: any) => s.inviteStatus === 'accepted');
  const declinedInvites = invitedSpeakers.filter((s: any) => s.inviteStatus === 'declined');

  const fmtDateTime = (iso?: string) => {
    if (!iso) return '';
    try {
      return format(parseISO(iso), 'MMM d, yyyy h:mm a');
    } catch {
      return iso;
    }
  };

  const reset = () => {
    setEmail('');
    setName('');
    setTopic('');
  };

  const handleInvite = async () => {
    if (!email.trim() || !email.includes('@')) {
      toast.error('Please enter a valid speaker email address');
      return;
    }
    setLoading(true);
    try {
      const res = await inviteSpeaker(meetup.id, {
        email: email.trim(),
        name: name.trim() || undefined,
        topic: topic.trim() || undefined,
      });
      setLastInviteUrl(res.inviteUrl);
      toast.success(
        res.emailSent
          ? 'Invitation email sent to the speaker'
          : 'Invitation created. Email could not be sent — share the link manually.'
      );
      reset();
      onSuccess?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to send invitation');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Mail className="h-5 w-5" /> Invite Speaker
          </DialogTitle>
          <DialogDescription>
            Send an email invitation for &ldquo;{meetup.title}&rdquo;. The speaker must agree to the
            Speaker Code of Conduct before they are added to the session.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Speaker email *</Label>
            <Input
              type="email"
              placeholder="speaker@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label>Speaker name</Label>
            <Input
              placeholder="Optional — used in the email greeting"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label>Proposed topic</Label>
            <Input
              placeholder="Optional"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
            />
          </div>

          <Button onClick={handleInvite} disabled={loading} className="w-full gap-2">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
            Send invitation
          </Button>

          {lastInviteUrl && (
            <div className="rounded-md border bg-muted/50 p-3 text-xs space-y-2">
              <p className="font-medium">Invitation link (share manually if needed):</p>
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate">{lastInviteUrl}</code>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(lastInviteUrl);
                      toast.success('Link copied');
                    } catch {
                      toast.error('Failed to copy');
                    }
                  }}
                >
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}

          {invitedSpeakers.length > 0 && (
            <div className="space-y-3 border-t pt-3">
              <div className="flex items-center justify-between">
                <Label className="text-sm font-semibold">Invitation tracking</Label>
                <span className="text-xs text-muted-foreground">
                  {acceptedInvites.length} accepted · {pendingInvites.length} pending
                  {declinedInvites.length > 0 ? ` · ${declinedInvites.length} declined` : ''}
                </span>
              </div>

              <div className="space-y-2">
                {/* Accepted — show code-of-conduct agreement details */}
                {acceptedInvites.map((s: any, i: number) => (
                  <div key={`acc-${i}`} className="rounded-md border p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{s.name || s.invitedEmail}</p>
                        <p className="text-xs text-muted-foreground truncate">{s.invitedEmail}</p>
                      </div>
                      <Badge variant="default" className="gap-1 shrink-0">
                        <Check className="h-3 w-3" /> Accepted
                      </Badge>
                    </div>
                    <div className="flex items-start gap-1.5 text-xs text-green-700 dark:text-green-400">
                      <Shield className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                      <span>
                        Agreed to Code of Conduct
                        {s.codeOfConductAgreedAt ? ` on ${fmtDateTime(s.codeOfConductAgreedAt)}` : ''}
                        {s.codeOfConductVersion ? ` (v${s.codeOfConductVersion})` : ''}
                      </span>
                    </div>
                  </div>
                ))}

                {/* Pending */}
                {pendingInvites.map((s: any, i: number) => (
                  <div key={`pen-${i}`} className="rounded-md border p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{s.name || s.invitedEmail}</p>
                        <p className="text-xs text-muted-foreground truncate">{s.invitedEmail}</p>
                      </div>
                      <Badge variant="secondary" className="gap-1 shrink-0">
                        <Clock className="h-3 w-3" /> Pending
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span>
                        {s.invitedAt ? `Invited ${fmtDateTime(s.invitedAt)}` : 'Awaiting response'}
                      </span>
                      {s.inviteToken && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 gap-1 px-2 text-xs"
                          onClick={async () => {
                            const url = `${window.location.origin}/speaker-invite/${meetup.id}/${s.inviteToken}`;
                            try {
                              await navigator.clipboard.writeText(url);
                              toast.success('Invite link copied');
                            } catch {
                              toast.error('Failed to copy');
                            }
                          }}
                        >
                          <Copy className="h-3 w-3" /> Copy link
                        </Button>
                      )}
                    </div>
                  </div>
                ))}

                {/* Declined */}
                {declinedInvites.map((s: any, i: number) => (
                  <div key={`dec-${i}`} className="rounded-md border p-3 space-y-1.5 opacity-80">
                    <div className="flex items-center justify-between">
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{s.name || s.invitedEmail}</p>
                        <p className="text-xs text-muted-foreground truncate">{s.invitedEmail}</p>
                      </div>
                      <Badge variant="outline" className="gap-1 shrink-0 text-destructive border-destructive/40">
                        <XCircle className="h-3 w-3" /> Declined
                      </Badge>
                    </div>
                    {s.respondedAt && (
                      <p className="text-xs text-muted-foreground">
                        Declined {fmtDateTime(s.respondedAt)}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
