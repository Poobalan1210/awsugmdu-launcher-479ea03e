import * as React from 'react';
import { useState } from 'react';
import { Edit, Plus, Video } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from '@/components/ui/dialog';
import { EventFields, missingProgram, type EventForm, type EventPeople } from '@/components/admin/meetups/EventFields';
import { useAuth } from '@/contexts/AuthContext';
import { getAccess } from '@/lib/access';
import { createMeetup, updateMeetup, CreateMeetupData, UpdateMeetupData } from '@/lib/meetups';
import type { SocialPlan } from '@/lib/socialPlan';
import type { Meetup, User as UserType } from '@/lib/types';
import { normalizeUrl } from '@/lib/utils';

const AGENT_WRITING = 'The agent is writing the posts. They will be in the Social tab in about a minute.';

/** An empty event, or an empty session of the given sprint. */
const emptyMeetup = (sprintId = ''): EventForm => ({
  title: '',
  description: '',
  richDescription: '',
  date: '',
  time: '',
  duration: '',
  type: sprintId ? 'skill-sprint' : 'virtual',
  location: '',
  meetingLink: '',
  meetupUrl: '',
  image: '',
  maxAttendees: '',
  sprintId,
  certificationGroupId: '',
  collegeId: '',
  cloudClubId: '',
  hackathonId: '',
  sessionPoints: '',
  speakerPoints: '100',
  volunteerPoints: '75',
  hostPoints: '50',
  endDate: ''
});

/** An event as the form shows it. */
const formOf = (meetup: Meetup): EventForm => ({
  title: meetup.title,
  description: meetup.description,
  richDescription: meetup.richDescription || '',
  date: meetup.date,
  time: meetup.time,
  duration: meetup.duration || '',
  type: meetup.type,
  location: meetup.location || '',
  meetingLink: meetup.meetingLink || '',
  meetupUrl: meetup.meetupUrl || '',
  image: meetup.image || '',
  maxAttendees: meetup.maxAttendees?.toString() || '',
  sprintId: meetup.sprintId || '',
  certificationGroupId: (meetup as Meetup & { certificationGroupId?: string }).certificationGroupId || '',
  collegeId: meetup.collegeId || '',
  cloudClubId: meetup.cloudClubId || '',
  hackathonId: meetup.hackathonId || '',
  sessionPoints: meetup.sessionPoints?.toString() || '',
  speakerPoints: meetup.speakerPoints?.toString() || '100',
  volunteerPoints: meetup.volunteerPoints?.toString() || '75',
  hostPoints: meetup.hostPoints?.toString() || '50',
  endDate: meetup.endDate || ''
});

/**
 * A new event like an earlier one. What belongs to that one day is left out:
 * its date, its links (the meeting link may be a recording by now), and its
 * speakers, whose invitations are their own. Only organisers set points, so
 * for anyone else they start at the usual ones.
 */
const copyOfMeetup = (meetup: Meetup, canSetPoints: boolean): EventForm => {
  const { sessionPoints, speakerPoints, volunteerPoints, hostPoints } = emptyMeetup();
  return {
    ...formOf(meetup),
    date: '', endDate: '', meetingLink: '', meetupUrl: '',
    ...(!canSetPoints && { sessionPoints, speakerPoints, volunteerPoints, hostPoints }),
  };
};

export function CreateMeetupDialog({ onSuccess, allUsers = [], sprint, copyOf, onClose }: {
  onSuccess?: () => void;
  allUsers?: UserType[];
  /** Opens as a new session of this sprint. Sprint pages list their sessions from the meetups. */
  sprint?: { id: string; title: string };
  /** Opens at once, filled in from this event. There is no button then. */
  copyOf?: Meetup;
  onClose?: () => void;
}) {
  const canSetPoints = getAccess(useAuth().user).isAdmin;
  const [open, setOpenState] = useState(!!copyOf);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    if (!next) onClose?.();
  };
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState(() => copyOf ? copyOfMeetup(copyOf, canSetPoints) : emptyMeetup(sprint?.id));

  const [socialPlan, setSocialPlan] = useState<SocialPlan | null>(null);
  const [peopleData, setPeopleData] = useState<EventPeople>({
    speakers: [],
    hosts: copyOf?.hosts ?? [],
    volunteers: copyOf?.volunteers ?? []
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const missing = missingProgram(formData)
      ?? (sprint && !formData.image ? 'Please add a poster image for this session' : null);
    if (missing) {
      toast.error(missing);
      return;
    }

    setLoading(true);

    try {
      const meetupData: CreateMeetupData = {
        title: formData.title,
        description: formData.description,
        richDescription: formData.richDescription || undefined,
        date: formData.date,
        time: formData.time,
        duration: formData.duration || undefined,
        type: formData.type,
        location: formData.location || undefined,
        meetingLink: normalizeUrl(formData.meetingLink),
        meetupUrl: formData.meetupUrl || undefined,
        image: formData.image || undefined,
        maxAttendees: formData.maxAttendees ? parseInt(formData.maxAttendees) : undefined,
        speakerPoints: parseInt(formData.speakerPoints) || 0,
        volunteerPoints: parseInt(formData.volunteerPoints) || 0,
        hostPoints: parseInt(formData.hostPoints) || 0,
        speakers: peopleData.speakers,
        hosts: peopleData.hosts,
        volunteers: peopleData.volunteers,
        sprintId: (formData.type === 'skill-sprint' && formData.sprintId) ? formData.sprintId : undefined,
        certificationGroupId: (formData.type === 'circles' && formData.certificationGroupId) ? formData.certificationGroupId : undefined,
        collegeId: (formData.type === 'college-champ' && formData.collegeId) ? formData.collegeId : undefined,
        cloudClubId: (formData.type === 'cloud-club' && formData.cloudClubId) ? formData.cloudClubId : undefined,
        // Not gated on type — any event can also belong to a hackathon.
        hackathonId: formData.hackathonId || undefined,
        sessionPoints: ((formData.type === 'college-champ' || formData.type === 'cloud-club') && formData.sessionPoints) ? parseInt(formData.sessionPoints) : undefined,
        endDate: formData.endDate || undefined,
        socialPlan: socialPlan || undefined
      };

      await createMeetup(meetupData);
      const notes = [
        (sprint || copyOf) && 'It is a draft. Publish it from the Meetups tab to show it to members.',
        socialPlan?.posts.length && AGENT_WRITING,
      ].filter(Boolean).join(' ');
      toast.success(sprint ? 'Session created' : 'Meetup created successfully!', notes ? { description: notes } : undefined);
      setOpen(false);
      onSuccess?.();

      // Reset form
      setSocialPlan(null);
      setFormData(emptyMeetup(sprint?.id));
      setPeopleData({
        speakers: [],
        hosts: [],
        volunteers: []
      });
    } catch (error) {
      console.error('Error creating meetup:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to create meetup');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {!copyOf && <DialogTrigger asChild>
        {sprint ? (
          <Button type="button" variant="outline" size="sm" className="gap-1">
            <Video className="h-4 w-4" /> Add Session
          </Button>
        ) : (
          <Button className="gap-2"><Plus className="h-4 w-4" />Create Meetup</Button>
        )}
      </DialogTrigger>}
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{copyOf ? 'Duplicate Event' : sprint ? `Add Session to ${sprint.title}` : 'Create New Meetup'}</DialogTitle>
          <DialogDescription>
            {copyOf ? `Copied from "${copyOf.title}". Add the new date, links and speakers, and check the poster. It is created as a draft.` : sprint
              ? 'The session is created as a draft meetup. Once published, it shows on the sprint page.'
              : 'Schedule a new meetup for the community. The event will be created as a draft.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <EventFields
            form={formData} onChange={setFormData}
            people={peopleData} onPeopleChange={setPeopleData}
            plan={socialPlan} onPlanChange={setSocialPlan}
            allUsers={allUsers} canSetPoints={canSetPoints} posterRequired={!!sprint}
          />

          <div className="flex gap-2 pt-4 border-t">
            <Button type="submit" className="flex-1" disabled={loading}>
              {loading ? 'Creating...' : 'Create Meetup'}
            </Button>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ================== MEETUPS MANAGEMENT ==================

export function EditMeetupDialog({
  meetup,
  onSuccess,
  allUsers = [],
  open: externalOpen,
  onOpenChange: externalOnOpenChange,
  hideTrigger = false,
}: {
  meetup: Meetup;
  onSuccess?: () => void;
  allUsers?: UserType[];
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}) {
  const canSetPoints = getAccess(useAuth().user).isAdmin;
  const [internalOpen, setInternalOpen] = useState(false);
  const open = externalOpen !== undefined ? externalOpen : internalOpen;
  const setOpen = externalOnOpenChange ?? setInternalOpen;
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState(() => formOf(meetup));

  const [socialPlan, setSocialPlan] = useState<SocialPlan | null>(meetup.socialPlan || null);
  const [peopleData, setPeopleData] = useState<EventPeople>({
    speakers: meetup.speakers || [],
    hosts: meetup.hosts || [],
    volunteers: meetup.volunteers || []
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const missing = missingProgram(formData);
    if (missing) {
      toast.error(missing);
      return;
    }

    setLoading(true);

    try {
      const updateData: UpdateMeetupData = {
        title: formData.title,
        description: formData.description,
        richDescription: formData.richDescription || undefined,
        date: formData.date,
        time: formData.time,
        duration: formData.duration || undefined,
        type: formData.type,
        location: formData.location || undefined,
        meetingLink: normalizeUrl(formData.meetingLink),
        meetupUrl: formData.meetupUrl || undefined,
        image: formData.image || undefined,
        maxAttendees: formData.maxAttendees ? parseInt(formData.maxAttendees) : undefined,
        speakerPoints: parseInt(formData.speakerPoints) || 0,
        volunteerPoints: parseInt(formData.volunteerPoints) || 0,
        hostPoints: parseInt(formData.hostPoints) || 0,
        speakers: peopleData.speakers,
        hosts: peopleData.hosts,
        volunteers: peopleData.volunteers,
        // Linkage fields: send the value for the matching type, null otherwise
        // so the backend removes any stale linkage when the type changes.
        // Not gated on type — any event can also belong to a hackathon.
        hackathonId: formData.hackathonId || null,
        sprintId: formData.type === 'skill-sprint' ? (formData.sprintId || null) : null,
        certificationGroupId: formData.type === 'circles' ? (formData.certificationGroupId || null) : null,
        collegeId: formData.type === 'college-champ' ? (formData.collegeId || null) : null,
        cloudClubId: formData.type === 'cloud-club' ? (formData.cloudClubId || null) : null,
        sessionPoints: ((formData.type === 'college-champ' || formData.type === 'cloud-club') && formData.sessionPoints)
          ? parseInt(formData.sessionPoints)
          : undefined,
        endDate: formData.endDate || undefined,
        socialPlan
      };

      await updateMeetup(meetup.id, updateData);
      const planChanged = JSON.stringify(socialPlan?.posts || []) !== JSON.stringify(meetup.socialPlan?.posts || [])
        || (socialPlan?.note || '') !== (meetup.socialPlan?.note || '');
      toast.success('Meetup updated successfully!', socialPlan?.posts.length && planChanged ? { description: AGENT_WRITING } : undefined);
      setOpen(false);
      onSuccess?.();
    } catch (error) {
      console.error('Error updating meetup:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to update meetup');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {!hideTrigger && (
        <DialogTrigger asChild>
          <Button variant="outline" size="sm" className="gap-1">
            <Edit className="h-4 w-4" />
            Edit
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Meetup</DialogTitle>
          <DialogDescription>
            Update meetup details and description.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <EventFields
            form={formData} onChange={setFormData}
            people={peopleData} onPeopleChange={setPeopleData}
            plan={socialPlan} onPlanChange={setSocialPlan}
            allUsers={allUsers} canSetPoints={canSetPoints}
          />

          <div className="flex gap-2 pt-4 border-t">
            <Button type="submit" className="flex-1" disabled={loading}>
              {loading ? 'Updating...' : 'Update Meetup'}
            </Button>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
