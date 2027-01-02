import * as React from 'react';
import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Loader2, Plus, Calendar, CheckCircle, XCircle, ExternalLink, Image as ImageIcon } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getAWSEvents, createAWSEvent, updateAWSEvent, deleteAWSEvent, getPendingEventSubmissions, reviewEventSubmission } from '@/lib/awsEvents';
import { toast } from 'sonner';
import { format, parseISO } from 'date-fns';
import { useAuth } from '@/contexts/AuthContext';
import { confirmAction } from '@/lib/confirm';
import type { AWSEvent } from '@/lib/types';
import { LoadFailed } from '@/components/common/LoadFailed';

const emptyEvent = { title: '', description: '', date: '', points: '100' };
const eventForm = (event?: AWSEvent) => (event
  ? { title: event.title, description: event.description || '', date: event.date, points: String(event.points ?? 0) }
  : emptyEvent);

/** Creates an event, or edits the one it is given. */
function EventDialog({ event, onSaved }: { event?: AWSEvent; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formData, setFormData] = useState(() => eventForm(event));

  const handleOpenChange = (next: boolean) => {
    // An edit always starts from the event as it is now.
    if (next && event) setFormData(eventForm(event));
    setOpen(next);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      const data = {
        title: formData.title.trim(),
        description: formData.description,
        date: formData.date,
        points: parseInt(formData.points, 10) || 0,
      };
      if (event) await updateAWSEvent(event.id, data);
      else await createAWSEvent(data);
      toast.success(event ? 'Event updated' : 'AWS Event created successfully!');
      setOpen(false);
      if (!event) setFormData(emptyEvent);
      onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to save the event');
      console.error(error);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        {event
          ? <Button variant="outline" size="sm" aria-label={`Edit ${event.title}`}>Edit</Button>
          : <Button className="gap-2"><Plus className="h-4 w-4" /> Create AWS Event</Button>}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{event ? 'Edit AWS Event' : 'Create Official AWS Event'}</DialogTitle>
          <DialogDescription>
            {event
              ? 'New points apply to proofs approved from now on. Points already given stay the same.'
              : 'Add a new official AWS event that participants can claim attendance for.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label>Event Title</Label>
            <Input 
              value={formData.title} 
              onChange={e => setFormData(p => ({ ...p, title: e.target.value }))} 
              placeholder="e.g., AWS Summit 2025" 
              required 
            />
          </div>
          <div className="space-y-2">
            <Label>Description</Label>
            <Textarea 
              value={formData.description} 
              onChange={e => setFormData(p => ({ ...p, description: e.target.value }))} 
              placeholder="Brief description of the event..." 
              required 
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Date</Label>
              <Input 
                type="date" 
                value={formData.date} 
                onChange={e => setFormData(p => ({ ...p, date: e.target.value }))} 
                required 
              />
            </div>
            <div className="space-y-2">
              <Label>Points to Award</Label>
              <Input 
                type="number" 
                value={formData.points} 
                onChange={e => setFormData(p => ({ ...p, points: e.target.value }))} 
                min="0" 
                required 
              />
            </div>
          </div>
          <div className="pt-4 flex justify-end">
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              {event ? 'Save' : 'Create Event'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function AWSEventsTab() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [reviewing, setReviewing] = useState<string | null>(null);

  const { data: events, isLoading: loadingEvents, isError: eventsFailed, refetch: reloadEvents } = useQuery({
    queryKey: ['admin-aws-events'],
    queryFn: getAWSEvents,
  });

  const { data: submissions, isLoading: loadingSubmissions, isError: submissionsFailed, refetch: reloadSubmissions } = useQuery({
    queryKey: ['admin-aws-submissions'],
    queryFn: getPendingEventSubmissions,
  });

  // Opens on the proofs when any are waiting. Decided once, so finishing them
  // doesn't switch tabs.
  const [tab, setTab] = useState<string | null>(null);
  useEffect(() => {
    if (submissions) setTab((current) => current ?? (submissions.length > 0 ? 'proofs' : 'events'));
  }, [submissions]);

  const handleReview = async (submissionId: string, status: 'approved' | 'rejected') => {
    setReviewing(submissionId);
    try {
      await reviewEventSubmission(submissionId, status, user?.name || 'Admin', user?.id || 'admin1');
      toast.success(`Submission ${status} successfully!`);
      await queryClient.invalidateQueries({ queryKey: ['admin-aws-submissions'] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to review submission');
      console.error(error);
    } finally {
      setReviewing(null);
    }
  };

  const handleDeleteEvent = async (id: string) => {
    const waiting = (submissions ?? []).filter((s) => s.eventId === id).length;
    if (waiting) {
      toast.error(`${waiting} ${waiting === 1 ? 'proof is' : 'proofs are'} still waiting for this event. Review ${waiting === 1 ? 'it' : 'them'} first.`);
      return;
    }
    if (!await confirmAction({ title: 'Delete this event?', description: "Members keep the points they earned. This can't be undone.", confirmLabel: 'Delete', destructive: true })) return;
    try {
      await deleteAWSEvent(id);
      toast.success('Event deleted');
      queryClient.invalidateQueries({ queryKey: ['admin-aws-events'] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to delete event');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap justify-between items-center gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Official AWS Events</h2>
          <p className="text-muted-foreground">
            Manage official AWS events and review attendance proofs for points.
          </p>
        </div>
        <EventDialog onSaved={() => queryClient.invalidateQueries({ queryKey: ['admin-aws-events'] })} />
      </div>

      <Tabs value={tab ?? 'events'} onValueChange={setTab} className="w-full">
        <TabsList>
          <TabsTrigger value="events">Manage Events</TabsTrigger>
          <TabsTrigger value="proofs" className="relative">
            Review Proofs
            {submissions && submissions.length > 0 && (
              <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-destructive text-[10px] text-destructive-foreground">
                {submissions.length}
              </span>
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="events" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Configured Events</CardTitle>
              <CardDescription>Events available for participants to claim attendance.</CardDescription>
            </CardHeader>
            <CardContent>
              {loadingEvents ? (
                <div className="flex justify-center p-8"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>
              ) : eventsFailed && !events ? (
                <LoadFailed what="The events" onRetry={() => reloadEvents()} />
              ) : events && events.length > 0 ? (
                <div className="space-y-4">
                  {events.map((event) => (
                    <div key={event.id} className="flex flex-wrap justify-between items-center gap-3 p-4 border rounded-lg bg-card">
                      <div>
                        <h4 className="font-semibold text-lg">{event.title}</h4>
                        <div className="flex gap-4 text-sm text-muted-foreground mt-1">
                          <span className="flex items-center"><Calendar className="h-4 w-4 mr-1" /> {format(parseISO(event.date), 'PP')}</span>
                          <span className="text-primary font-medium">+{event.points} Points</span>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <EventDialog event={event} onSaved={() => queryClient.invalidateQueries({ queryKey: ['admin-aws-events'] })} />
                        <Button variant="destructive" size="sm" aria-label={`Delete ${event.title}`} onClick={() => handleDeleteEvent(event.id)}>
                          Delete
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-center p-8 text-muted-foreground">
                  No events configured yet. Create one to get started.
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="proofs" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Pending Attendance Proofs</CardTitle>
              <CardDescription>Review and approve participant submissions.</CardDescription>
            </CardHeader>
            <CardContent>
              {loadingSubmissions ? (
                <div className="flex justify-center p-8"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>
              ) : submissionsFailed && !submissions ? (
                <LoadFailed what="The proofs" onRetry={() => reloadSubmissions()} />
              ) : submissions && submissions.length > 0 ? (
                <div className="space-y-6">
                  {submissions.map((sub) => {
                    // Find the event title to display
                    const eventTitle = events?.find(e => e.id === sub.eventId)?.title || (events ? 'Deleted event' : 'Event name not loaded');
                    
                    return (
                      <div key={sub.id} className="p-4 border rounded-lg bg-card flex flex-col md:flex-row gap-6">
                        {/* User Info & Event */}
                        <div className="flex-1 space-y-2">
                          <div className="flex items-center gap-2">
                            <img src={sub.userAvatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${sub.userName}`} alt="Avatar" className="w-8 h-8 rounded-full border" />
                            <span className="font-medium">{sub.userName}</span>
                          </div>
                          <p className="text-sm">Submitted for: <strong className="text-primary">{eventTitle}</strong></p>
                          <div className="text-xs text-muted-foreground pt-2">
                            Submitted at: {format(parseISO(sub.submittedAt), 'PPp')}
                          </div>
                          
                          <div className="mt-4 flex flex-wrap gap-2">
                            <Button 
                              variant="outline" 
                              className="flex-1 text-green-600 hover:text-green-700 hover:bg-green-50"
                              disabled={reviewing !== null}
                              onClick={() => handleReview(sub.id, 'approved')}
                            >
                              <CheckCircle className="h-4 w-4 mr-2" />
                              Approve & Award
                            </Button>
                            <Button 
                              variant="outline" 
                              className="flex-1 text-red-600 hover:text-red-700 hover:bg-red-50"
                              disabled={reviewing !== null}
                              onClick={() => handleReview(sub.id, 'rejected')}
                            >
                              <XCircle className="h-4 w-4 mr-2" />
                              Reject
                            </Button>
                          </div>
                        </div>

                        {/* Proof Content */}
                        <div className="flex-1 space-y-4">
                          <a 
                            href={sub.linkedInUrl} 
                            target="_blank" 
                            rel="noopener noreferrer"
                            className="flex items-center gap-2 p-3 bg-blue-50/50 text-blue-700 border border-blue-200 rounded-md hover:bg-blue-50 transition-colors"
                          >
                            <ExternalLink className="h-4 w-4" />
                            <span className="text-sm font-medium line-clamp-1">{sub.linkedInUrl}</span>
                          </a>

                          <div className="border rounded-md overflow-hidden bg-muted/20">
                            <div className="p-2 bg-muted flex items-center gap-2 text-xs font-medium text-muted-foreground">
                              <ImageIcon className="h-4 w-4" />
                              Uploaded Photo
                            </div>
                            <div className="p-2">
                              <a href={sub.photoUrl} target="_blank" rel="noopener noreferrer">
                                <img loading="lazy"
                                  src={sub.photoUrl} 
                                  alt="Proof" 
                                  className="max-h-48 w-full object-contain bg-black/5 rounded cursor-pointer hover:opacity-90 transition-opacity" 
                                />
                              </a>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-center p-8 text-muted-foreground">
                  No pending proofs to review.
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
