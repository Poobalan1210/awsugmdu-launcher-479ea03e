import { useAuth } from '@/contexts/AuthContext';
import { getAccess } from '@/lib/access';
import * as React from 'react';
import { useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from '@/components/ui/dialog';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { Calendar, Users, XCircle, Clock, Rocket, MessageSquare, Link2, Copy, Mail, Edit, Trash2, Eye, User, ClipboardCheck, Loader2, Sparkles, MoreHorizontal, RefreshCw } from 'lucide-react';
import { User as UserType, Meetup } from '@/lib/types';
import { publishMeetup, getMeetups, deleteMeetup, getActiveSpeakers, isEventOpen, syncFromMeetup } from '@/lib/meetups';
import { fetchAuthSession } from 'aws-amplify/auth';
import { format, parseISO } from 'date-fns';
import { toast } from 'sonner';
import { ShowMoreButton } from '@/components/common/ShowMoreButton';
import { LoadFailed } from '@/components/common/LoadFailed';
import { confirmAction } from '@/lib/confirm';
import { AfterEventDialog } from '@/components/admin/meetups/AfterEventDialog';
import { MarkAttendanceDialog } from '@/components/admin/meetups/MarkAttendanceDialog';
import { CreateMeetupDialog, EditMeetupDialog } from '@/components/admin/meetups/MeetupFormDialogs';
import { EndEventDialog, FeedbackSettingsDialog, ViewFeedbackDialog, InviteSpeakerDialog } from '@/components/admin/meetups/MeetupEventDialogs';

// =====================================================
// Meetup row actions (compact, organised)
// =====================================================
function MeetupRowActions({
  meetup,
  onPublish,
  onDelete,
  onSuccess,
  allUsers = [],
}: {
  meetup: Meetup;
  onPublish: (meetup: Meetup, publish: boolean) => void;
  onDelete: (meetup: Meetup) => void;
  onSuccess: () => void;
  allUsers?: UserType[];
}) {
  const { isAdmin } = getAccess(useAuth().user);
  // Centralised dialog state so menu items can open the right dialog
  const [editOpen, setEditOpen] = useState(false);
  const [attendanceOpen, setAttendanceOpen] = useState(false);
  const [feedbackSettingsOpen, setFeedbackSettingsOpen] = useState(false);
  const [feedbackListOpen, setFeedbackListOpen] = useState(false);
  const [inviteSpeakerOpen, setInviteSpeakerOpen] = useState(false);
  const [duplicating, setDuplicating] = useState(false);

  const isDraft = meetup.status === 'draft';
  const isUpcoming = meetup.status === 'upcoming';
  const isCompleted = meetup.status === 'completed';
  const showAttendance = isUpcoming || isCompleted;
  const showFeedback = isUpcoming || isCompleted;
  // Over, whether or not it was ended: the checklist has both of these then.
  const isOver = showFeedback && !isEventOpen(meetup);

  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* Primary lifecycle action */}
      {isDraft && (
        <Button
          variant="default"
          size="sm"
          className="gap-1"
          onClick={() => onPublish(meetup, true)}
        >
          <Rocket className="h-4 w-4" />
          Publish
        </Button>
      )}
      {isOver && <AfterEventDialog meetup={meetup} onSuccess={onSuccess} />}
      {isUpcoming && !isOver && (
        <EndEventDialog meetup={meetup} onSuccess={onSuccess} />
      )}

      {/* View public page */}
      <Button
        variant="outline"
        size="sm"
        className="gap-1"
        onClick={() => window.open(`/meetups?id=${meetup.id}`, '_blank')}
        title="View public meetup page"
      >
        <Eye className="h-4 w-4" />
        View
      </Button>

      {/* Copy shareable link to the public event page */}
      <Button
        variant="outline"
        size="sm"
        className="gap-1"
        onClick={async () => {
          const shareUrl = `${window.location.origin}/meetups?id=${meetup.id}`;
          try {
            await navigator.clipboard.writeText(shareUrl);
            toast.success('Event link copied to clipboard!');
          } catch {
            toast.error('Failed to copy link');
          }
        }}
        title="Copy shareable event link"
      >
        <Link2 className="h-4 w-4" />
        Share link
      </Button>

      {/* Quick feedback toggle for meetups still to come */}
      {showFeedback && !isOver && (
        <Button
          variant="outline"
          size="sm"
          className={`gap-1 ${
            meetup.feedbackEnabled
              ? 'border-green-500/50 text-green-700 dark:text-green-400'
              : ''
          }`}
          onClick={() => setFeedbackSettingsOpen(true)}
          title="Feedback form settings"
        >
          <MessageSquare className="h-4 w-4" />
          Feedback {meetup.feedbackEnabled ? 'ON' : 'OFF'}
        </Button>
      )}

      {/* Everything else under one kebab menu */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="gap-1" title="More actions">
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel>Manage meetup</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => setEditOpen(true)}>
            <Edit className="h-4 w-4 mr-2" />
            Edit details
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDuplicating(true)}>
            <Copy className="h-4 w-4 mr-2" />
            Duplicate event
          </DropdownMenuItem>

          <DropdownMenuItem onSelect={() => setInviteSpeakerOpen(true)}>
            <Mail className="h-4 w-4 mr-2" />
            Invite speaker
          </DropdownMenuItem>

          {isUpcoming && (
            <DropdownMenuItem onSelect={() => onPublish(meetup, false)}>
              <XCircle className="h-4 w-4 mr-2" />
              Unpublish
            </DropdownMenuItem>
          )}

          {showAttendance && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Attendance & feedback</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => setAttendanceOpen(true)}>
                <ClipboardCheck className="h-4 w-4 mr-2" />
                Mark attendance (CSV)
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setFeedbackListOpen(true)}>
                <MessageSquare className="h-4 w-4 mr-2" />
                View feedback submissions
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setFeedbackSettingsOpen(true)}>
                <Sparkles className="h-4 w-4 mr-2" />
                Feedback settings
              </DropdownMenuItem>
            </>
          )}

          {isAdmin && <DropdownMenuSeparator />}
          {isAdmin && <DropdownMenuItem
            onSelect={() => onDelete(meetup)}
            className="text-destructive focus:text-destructive"
          >
            <Trash2 className="h-4 w-4 mr-2" />
            Delete meetup
          </DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Mounted only while open, so each starts from the meetup as it is now */}
      {editOpen && (
        <EditMeetupDialog
          meetup={meetup}
          onSuccess={onSuccess}
          allUsers={allUsers}
          open={editOpen}
          onOpenChange={setEditOpen}
          hideTrigger
        />
      )}
      {duplicating && <CreateMeetupDialog copyOf={meetup} allUsers={allUsers} onSuccess={onSuccess} onClose={() => setDuplicating(false)} />}
      {inviteSpeakerOpen && (
        <InviteSpeakerDialog
          meetup={meetup}
          open={inviteSpeakerOpen}
          onOpenChange={setInviteSpeakerOpen}
          onSuccess={onSuccess}
        />
      )}
      {showAttendance && attendanceOpen && (
        <MarkAttendanceDialog
          meetup={meetup}
          onSuccess={onSuccess}
          open={attendanceOpen}
          onOpenChange={setAttendanceOpen}
          hideTrigger
        />
      )}
      {showFeedback && (
        <>
          {feedbackSettingsOpen && (
            <FeedbackSettingsDialog
              meetup={meetup}
              onSuccess={onSuccess}
              open={feedbackSettingsOpen}
              onOpenChange={setFeedbackSettingsOpen}
              hideTrigger
            />
          )}
          <ViewFeedbackDialog
            meetup={meetup}
            open={feedbackListOpen}
            onOpenChange={setFeedbackListOpen}
            hideTrigger
          />
        </>
      )}
    </div>
  );
}

// New events on the group's public Meetup calendar feed become drafts to
// review: nothing is published and no attendance is marked, so members get
// no email or points. The server also does this once a day on its own. If
// Meetup ever refuses the feed to our server, an organiser can run
// scripts/sync-meetup.mjs instead, which needs their sign-in token.
function SyncFromMeetupDialog({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [changed, setChanged] = useState(false);
  const [showFallback, setShowFallback] = useState(false);
  const command = 'npm run sync-meetup';

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${what} copied`);
    } catch {
      toast.error(`Could not copy the ${what.toLowerCase()}`);
    }
  };

  const copyToken = async () => {
    try {
      const session = await fetchAuthSession();
      const token = session.tokens?.idToken?.toString();
      if (!token) throw new Error('Not signed in');
      await copy(token, 'Sign-in token');
    } catch {
      toast.error('Could not read your sign-in token. Sign in again and retry.');
    }
  };

  const syncNow = async () => {
    setSyncing(true);
    try {
      const result = await syncFromMeetup();
      const created = result.created.length;
      if (created > 0) {
        setChanged(true);
        toast.success(`Added ${created} Meetup event${created === 1 ? '' : 's'} as draft${created === 1 ? '' : 's'}. Review the type, links and poster, then publish.`);
      } else if (result.failed.length === 0) {
        toast.success(result.checked === 0
          ? 'Already up to date: no upcoming events on Meetup.'
          : `Already up to date (${result.checked} upcoming Meetup event${result.checked === 1 ? '' : 's'} checked).`);
      }
      if (result.remaining > 0) {
        toast.info(`${result.remaining} more event${result.remaining === 1 ? '' : 's'} to add. Click Sync now again.`);
      }
      if (result.failed.length > 0) {
        toast.error(`${result.failed.length} event${result.failed.length === 1 ? '' : 's'} could not be added: ${result.failed[0].error}`);
      }
    } catch (error) {
      setShowFallback(true);
      toast.error(error instanceof Error ? error.message : 'Sync from Meetup failed');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o && (changed || showFallback)) { setChanged(false); onDone(); } }}>
      <DialogTrigger asChild>
        <Button variant="outline" className="gap-2">
          <RefreshCw className="h-4 w-4" />
          Sync from Meetup
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Sync from Meetup</DialogTitle>
          <DialogDescription>
            Adds upcoming events from the group&apos;s Meetup calendar as drafts. Nothing is published and no one is
            emailed or given points. This also runs on its own every night.
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          Meetup&apos;s calendar has no posters, so add one to each draft before publishing.
        </p>
        <Button className="gap-2 self-start" onClick={syncNow} disabled={syncing}>
          {syncing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          {syncing ? 'Syncing…' : 'Sync now'}
        </Button>
        <Collapsible open={showFallback} onOpenChange={setShowFallback}>
          <CollapsibleTrigger asChild>
            <Button variant="link" className="h-auto p-0 text-xs">If Meetup refuses our server</Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ol className="mt-2 list-decimal space-y-3 pl-5 text-sm">
              <li>
                In a terminal, in the website&apos;s project folder, run:
                <div className="mt-1 flex items-center gap-2">
                  <code className="flex-1 rounded bg-muted px-2 py-1 font-mono text-xs">{command}</code>
                  <Button size="sm" variant="ghost" onClick={() => copy(command, 'Command')}><Copy className="h-4 w-4" /></Button>
                </div>
              </li>
              <li>
                When it asks for your sign-in token, paste it. It is valid for about an hour; keep it to yourself.
                <div className="mt-1">
                  <Button size="sm" variant="outline" className="gap-2" onClick={copyToken}><Copy className="h-4 w-4" />Copy sign-in token</Button>
                </div>
              </li>
              <li>Close this dialog to see the new drafts.</li>
            </ol>
          </CollapsibleContent>
        </Collapsible>
      </DialogContent>
    </Dialog>
  );
}

const MEETUP_STEP = 15;

export function MeetupsManagementTab({ allUsers = [] }: { allUsers?: UserType[] }) {
  const { isAdmin } = getAccess(useAuth().user);
  const [meetups, setMeetups] = useState<Meetup[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [filterStatus, setFilterStatus] = useState<'all' | 'draft' | 'upcoming' | 'completed'>('all');
  const [shown, setShown] = useState(MEETUP_STEP);
  const loadMeetups = async () => {
    // Once there is a list it stays up while it refreshes. Taking it down
    // closed the open dialog, with its attendance results or invite link.
    const refreshing = meetups.length > 0;
    try {
      if (!refreshing) setLoading(true);
      const allMeetups = await getMeetups();
      setMeetups(allMeetups);
      setLoadFailed(false);
    } catch (error) {
      console.error('Error loading meetups:', error);
      toast.error(refreshing ? 'The list could not be refreshed. Reload the page to see the latest.' : 'Failed to load meetups');
      if (!refreshing) setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  React.useEffect(() => {
    loadMeetups();
  }, []);

  const handlePublish = async (meetup: Meetup, publish: boolean) => {
    try {
      await publishMeetup(meetup.id, publish);
      toast.success(publish ? 'Meetup published successfully!' : 'Meetup unpublished');
      loadMeetups();
    } catch (error) {
      console.error('Error publishing meetup:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to publish meetup');
    }
  };

  const handleDelete = async (meetup: Meetup) => {
    if (!await confirmAction({ title: `Delete "${meetup.title}"?`, description: "This can't be undone.", confirmLabel: 'Delete', destructive: true })) {
      return;
    }

    try {
      await deleteMeetup(meetup.id);
      toast.success('Meetup deleted successfully!');
      loadMeetups();
    } catch (error) {
      console.error('Error deleting meetup:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to delete meetup');
    }
  };

  const filteredMeetups = filterStatus === 'all'
    ? meetups
    : meetups.filter(m => m.status === filterStatus);

  const draftMeetups = meetups.filter(m => m.status === 'draft');
  const upcomingMeetups = meetups.filter(m => m.status === 'upcoming');
  const completedMeetups = meetups.filter(m => m.status === 'completed');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h2 className="text-xl font-semibold">Manage Meetups</h2>
        <div className="flex flex-wrap gap-2">
          {isAdmin && <SyncFromMeetupDialog onDone={() => { setFilterStatus('draft'); loadMeetups(); }} />}
          <CreateMeetupDialog onSuccess={loadMeetups} allUsers={allUsers} />
        </div>
      </div>

      {/* Stats. On phones the filter buttons below show the same numbers. */}
      <div className="hidden md:grid md:grid-cols-4 gap-4">
        <Card className="glass-card">
          <CardContent className="p-4 text-center">
            <div className="text-3xl font-bold text-primary">{draftMeetups.length}</div>
            <p className="text-sm text-muted-foreground">Draft</p>
          </CardContent>
        </Card>
        <Card className="glass-card">
          <CardContent className="p-4 text-center">
            <div className="text-3xl font-bold text-green-500">{upcomingMeetups.length}</div>
            <p className="text-sm text-muted-foreground">Upcoming</p>
          </CardContent>
        </Card>
        <Card className="glass-card">
          <CardContent className="p-4 text-center">
            <div className="text-3xl font-bold text-amber-500">{completedMeetups.length}</div>
            <p className="text-sm text-muted-foreground">Completed</p>
          </CardContent>
        </Card>
        <Card className="glass-card">
          <CardContent className="p-4 text-center">
            <div className="text-3xl font-bold text-blue-500">{meetups.length}</div>
            <p className="text-sm text-muted-foreground">Total</p>
          </CardContent>
        </Card>
      </div>

      {/* Filter */}
      <div className="flex flex-wrap gap-2">
        <Button
          variant={filterStatus === 'all' ? 'default' : 'outline'}
          size="sm"
          onClick={() => setFilterStatus('all')}
        >
          All
        </Button>
        <Button
          variant={filterStatus === 'draft' ? 'default' : 'outline'}
          size="sm"
          onClick={() => setFilterStatus('draft')}
        >
          Draft ({draftMeetups.length})
        </Button>
        <Button
          variant={filterStatus === 'upcoming' ? 'default' : 'outline'}
          size="sm"
          onClick={() => setFilterStatus('upcoming')}
        >
          Upcoming ({upcomingMeetups.length})
        </Button>
        <Button
          variant={filterStatus === 'completed' ? 'default' : 'outline'}
          size="sm"
          onClick={() => setFilterStatus('completed')}
        >
          Completed ({completedMeetups.length})
        </Button>
      </div>

      {/* Meetups List */}
      {loading ? (
        <Card className="glass-card">
          <CardContent className="p-12 text-center">
            <p className="text-muted-foreground">Loading meetups...</p>
          </CardContent>
        </Card>
      ) : loadFailed ? (
        <LoadFailed what="The meetups" onRetry={loadMeetups} />
      ) : filteredMeetups.length === 0 ? (
        <Card className="glass-card">
          <CardContent className="p-12 text-center">
            <Calendar className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
            <h3 className="text-lg font-semibold mb-2">No Meetups Found</h3>
            <p className="text-muted-foreground">
              {filterStatus === 'all'
                ? 'Create your first meetup to get started!'
                : `No ${filterStatus} meetups found.`}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {filteredMeetups.slice(0, shown).map(meetup => (
            <Card key={meetup.id} className="glass-card">
              <CardContent className="p-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-2 flex-wrap">
                      <h3 className="font-semibold text-lg">{meetup.title}</h3>
                      <Badge
                        variant={
                          meetup.status === 'upcoming' ? 'default' :
                            meetup.status === 'draft' ? 'secondary' :
                              'outline'
                        }
                        className="capitalize"
                      >
                        {meetup.status}
                      </Badge>
                      <Badge variant="outline" className="capitalize">
                        {meetup.type}
                      </Badge>
                      {meetup.feedbackEnabled && (
                        <Badge variant="outline" className="border-green-500/50 text-green-700 dark:text-green-400 gap-1">
                          <MessageSquare className="h-3 w-3" />
                          Feedback open
                        </Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Calendar className="h-4 w-4" />
                        {format(parseISO(meetup.date), 'MMM d, yyyy')} at {meetup.time}
                      </span>
                      <span className="flex items-center gap-1">
                        <Users className="h-4 w-4" />
                        {meetup.attendees}/{meetup.maxAttendees || '∞'} attendees
                      </span>
                      {getActiveSpeakers(meetup.speakers).length > 0 && (
                        <span className="flex items-center gap-1">
                          <User className="h-4 w-4" />
                          {getActiveSpeakers(meetup.speakers).length} speakers
                        </span>
                      )}
                      {meetup.endDate && (
                        <span className="flex items-center gap-1 text-amber-600">
                          <Clock className="h-4 w-4" />
                          {!isEventOpen(meetup)
                            ? `Ended ${format(parseISO(meetup.endDate), 'MMM d, yyyy')}`
                            : `Ends ${format(parseISO(meetup.endDate), 'MMM d, yyyy')}`
                          }
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 md:flex-shrink-0">
                    <MeetupRowActions
                      meetup={meetup}
                      onPublish={handlePublish}
                      onDelete={handleDelete}
                      onSuccess={loadMeetups}
                      allUsers={allUsers}
                    />
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
          <ShowMoreButton shown={shown} total={filteredMeetups.length} onMore={() => setShown(shown + MEETUP_STEP)} label="events" />
        </div>
      )}
    </div>
  );
}
