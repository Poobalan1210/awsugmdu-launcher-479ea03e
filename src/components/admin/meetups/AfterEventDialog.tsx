import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Circle, ListChecks } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { EventPhotosDialog } from '@/components/meetups/PostEventUploads';
import { useAuth } from '@/contexts/AuthContext';
import { getAccess } from '@/lib/access';
import type { Meetup } from '@/lib/types';
import { MarkAttendanceDialog } from './MarkAttendanceDialog';
import { EndEventDialog, FeedbackSettingsDialog, ViewFeedbackDialog } from './MeetupEventDialogs';

/** What is left to do once an event is over, each step opening its usual dialog. */
export function AfterEventDialog({ meetup, onSuccess }: { meetup: Meetup; onSuccess: () => void }) {
  const { isAdmin } = getAccess(useAuth().user);
  const [step, setStep] = useState<'attendance' | 'photos' | 'feedback' | 'responses' | null>(null);
  const ended = meetup.status === 'completed';
  const attended = meetup.attendedUsers?.length ?? 0;
  const photos = meetup.eventPhotos?.length ?? 0;
  const dialog = (name: typeof step) => ({ open: step === name, onOpenChange: (open: boolean) => setStep(open ? name : null), hideTrigger: true });
  const open = (name: typeof step, label: string) => <Button size="sm" variant="outline" onClick={() => setStep(name)}>{label}</Button>;

  const steps = [
    { title: 'End the event', done: ended, text: ended ? 'The event is marked as completed.' : 'Feedback and session points start once it is ended.', action: !ended && <EndEventDialog meetup={meetup} onSuccess={onSuccess} /> },
    { title: 'Mark attendance', done: attended > 0, text: attended ? `${attended} ${attended === 1 ? 'member' : 'members'} marked. You can add more.` : 'Upload the attendee file from Meetup. Members get their points.', action: open('attendance', attended ? 'Add more' : 'Mark') },
    ...(isAdmin ? [{ title: 'Add photos', done: photos > 0, text: photos ? `${photos} ${photos === 1 ? 'photo' : 'photos'} on the event page.` : 'They show on the event page.', action: open('photos', photos ? 'Add more' : 'Add') }] : []),
    { title: 'Collect feedback', done: !!meetup.feedbackEnabled, text: meetup.feedbackEnabled ? 'The feedback form is open.' : 'The feedback form is off.', action: <>{open('feedback', meetup.feedbackEnabled ? 'Settings' : 'Turn on')}{open('responses', 'Answers')}</> },
  ];
  const finished = steps.filter((s) => s.done).length;

  return (
    <>
      <Dialog>
        <DialogTrigger asChild>
          <Button variant="outline" size="sm" className={`gap-1 ${finished === steps.length ? 'border-green-500/50 text-green-700 dark:text-green-400' : ''}`}>
            <ListChecks className="h-4 w-4" aria-hidden="true" />
            After the event ({finished} of {steps.length})
          </Button>
        </DialogTrigger>
        <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
          <DialogHeader>
            <DialogTitle>After the event</DialogTitle>
            <DialogDescription>{meetup.title}</DialogDescription>
          </DialogHeader>
          <ol className="divide-y">
            {steps.map(({ title, done, text, action }) => (
              <li key={title} className="flex flex-wrap items-center gap-3 py-4">
                {done ? <CheckCircle2 className="h-5 w-5 shrink-0 text-green-600" aria-label="Done" /> : <Circle className="h-5 w-5 shrink-0 text-muted-foreground" aria-label="Not done" />}
                <div className="min-w-40 flex-1">
                  <p className="font-medium">{title}</p>
                  <p className="text-sm text-muted-foreground">{text}</p>
                </div>
                <div className="flex flex-wrap gap-2">{action}</div>
              </li>
            ))}
          </ol>
          {isAdmin && (
            <p className="border-t pt-4 text-sm text-muted-foreground">
              Speakers may have earned a badge. <Link to="/admin?tab=badges" className="text-primary hover:underline">See who is ready for one</Link>
            </p>
          )}
        </DialogContent>
      </Dialog>

      {step === 'attendance' && <MarkAttendanceDialog meetup={meetup} onSuccess={onSuccess} {...dialog('attendance')} />}
      {step === 'photos' && <EventPhotosDialog meetup={meetup} onUploaded={onSuccess} {...dialog('photos')} />}
      {step === 'feedback' && <FeedbackSettingsDialog meetup={meetup} onSuccess={onSuccess} {...dialog('feedback')} />}
      {step === 'responses' && <ViewFeedbackDialog meetup={meetup} {...dialog('responses')} />}
    </>
  );
}
