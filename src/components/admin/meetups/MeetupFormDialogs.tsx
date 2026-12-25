import { useAuth } from '@/contexts/AuthContext';
import { getAccess } from '@/lib/access';
import * as React from 'react';
import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, Clock, Edit, Upload } from 'lucide-react';
import { User as UserType, Meetup, MeetupType, Hackathon } from '@/lib/types';
import { createMeetup, updateMeetup, CreateMeetupData, UpdateMeetupData } from '@/lib/meetups';
import { getSprintSummaries, type SprintSummary } from '@/lib/sprints';
import { uploadFileToS3 } from '@/lib/s3Upload';
import { listCircles, Circle } from '@/lib/circles';
import { College } from '@/lib/colleges';
import { format, parseISO } from 'date-fns';
import { toast } from 'sonner';
import SocialPlanFields from '@/components/admin/social/SocialPlanFields';
import type { SocialPlan } from '@/lib/socialPlan';
import { getHackathons } from '@/lib/hackathons';
import { MeetupPeopleManager } from '@/components/admin/shared/AdminShared';
import { normalizeUrl } from '@/lib/utils';

/** Sentinel for the "no hackathon" option; Radix Select forbids empty values. */
const NO_HACKATHON = '__no_hackathon__';

const AGENT_WRITING = 'The agent is writing the posts. They will be in the Social tab in about a minute.';

export function CreateMeetupDialog({ onSuccess, allUsers = [] }: { onSuccess?: () => void; allUsers?: UserType[] }) {
  const canSetPoints = getAccess(useAuth().user).isAdmin;
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [sprints, setSprints] = useState<SprintSummary[]>([]);
  const [certificationGroups, setCertificationGroups] = useState<Circle[]>([]);
  const [colleges, setColleges] = useState<College[]>([]);
  const [cloudClubs, setCloudClubs] = useState<any[]>([]);
  const [hackathons, setHackathons] = useState<Hackathon[]>([]);
  const [formData, setFormData] = useState({
    title: '',
    description: '',
    richDescription: '',
    date: '',
    time: '',
    duration: '',
    type: 'virtual' as MeetupType,
    location: '',
    meetingLink: '',
    meetupUrl: '',
    image: '',
    maxAttendees: '',
    sprintId: '',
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

  const [socialPlan, setSocialPlan] = useState<SocialPlan | null>(null);
  const [peopleData, setPeopleData] = useState<{
    speakers?: any[];
    hosts?: any[];
    volunteers?: any[];
  }>({
    speakers: [],
    hosts: [],
    volunteers: []
  });

  // Load sprints and certification groups when dialog opens
  useEffect(() => {
    if (open) {
      loadSprints();
      loadCertificationGroups();
      loadColleges();
      loadCloudClubs();
      loadHackathons();
    }
  }, [open]);

  const loadSprints = async () => {
    try {
      const allSprints = await getSprintSummaries();
      setSprints(allSprints);
    } catch (error) {
      console.error('Error loading sprints:', error);
    }
  };

  const loadHackathons = async () => {
    try {
      setHackathons(await getHackathons());
    } catch (error) {
      // Surfaced rather than swallowed: an empty dropdown is indistinguishable
      // from a failed fetch, which makes a missing backend look like a UI bug.
      console.error('Error loading hackathons:', error);
      toast.error('Could not load hackathons. Is the hackathons API deployed?');
    }
  };

  const loadCertificationGroups = async () => {
    try {
      const groups = await listCircles();
      setCertificationGroups(groups);
    } catch (error) {
      console.error('Error loading circles:', error);
    }
  };

  const loadColleges = async () => {
    try {
      const { getAllColleges } = await import('@/lib/colleges');
      const allColleges = await getAllColleges();
      setColleges(allColleges);
    } catch (error) {
      console.error('Error loading colleges:', error);
    }
  };

  const loadCloudClubs = async () => {
    try {
      const { getAllCloudClubs } = await import('@/lib/cloudClubs');
      const allClubs = await getAllCloudClubs();
      setCloudClubs(allClubs);
    } catch (error) {
      console.error('Error loading cloud clubs:', error);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Validate sprint selection if type is skill-sprint
    if (formData.type === 'skill-sprint' && !formData.sprintId) {
      toast.error('Please select a sprint for this session');
      return;
    }

    // Validate certification group selection if type is circles
    if (formData.type === 'circles' && !formData.certificationGroupId) {
      toast.error('Please select a circle group for this session');
      return;
    }

    // Validate college selection if type is college-champ
    if (formData.type === 'college-champ' && !formData.collegeId) {
      toast.error('Please select a college for this session');
      return;
    }

    // Validate cloud club selection if type is cloud-club
    if (formData.type === 'cloud-club' && !formData.cloudClubId) {
      toast.error('Please select a cloud club for this session');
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
      toast.success('Meetup created successfully!', socialPlan?.posts.length ? { description: AGENT_WRITING } : undefined);
      setOpen(false);
      onSuccess?.();

      // Reset form
      setSocialPlan(null);
      setFormData({
        title: '',
        description: '',
        richDescription: '',
        date: '',
        time: '',
        duration: '',
        type: 'virtual',
        location: '',
        meetingLink: '',
        meetupUrl: '',
        image: '',
        maxAttendees: '',
        sprintId: '',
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
      <DialogTrigger asChild>
        <Button className="gap-2"><Plus className="h-4 w-4" />Create Meetup</Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Create New Meetup</DialogTitle>
          <DialogDescription>
            Schedule a new meetup for the community. The event will be created as a draft.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label>Title *</Label>
            <Input
              placeholder="e.g., AWS Community Day"
              value={formData.title}
              onChange={(e) => setFormData({ ...formData, title: e.target.value })}
              required
            />
          </div>

          {/* Event Type */}
          <div className="space-y-2">
            <Label>Event Type *</Label>
            <Select
              value={formData.type}
              onValueChange={(value: MeetupType) =>
                setFormData({
                  ...formData,
                  type: value,
                  sprintId: value !== 'skill-sprint' ? '' : formData.sprintId,
                  certificationGroupId: value !== 'circles' ? '' : formData.certificationGroupId,
                  collegeId: value !== 'college-champ' ? '' : formData.collegeId,
                  cloudClubId: value !== 'cloud-club' ? '' : formData.cloudClubId
                })
              }
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="virtual">Virtual Meetup</SelectItem>
                <SelectItem value="in-person">In-Person Meetup</SelectItem>
                <SelectItem value="skill-sprint">Skill Sprint Session</SelectItem>
                <SelectItem value="circles">Circles Session</SelectItem>
                <SelectItem value="college-champ">College Champ Session</SelectItem>
                <SelectItem value="cloud-club">Cloud Club Session</SelectItem>
                <SelectItem value="hackathon">Hackathon Event</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {formData.type === 'skill-sprint' && 'This session will be linked to a sprint'}
              {formData.type === 'circles' && 'This session will be part of the circles program'}
              {formData.type === 'college-champ' && 'This session will be part of the college champ program'}
              {formData.type === 'cloud-club' && 'This session will be part of the cloud club program'}
              {formData.type === 'hackathon' && 'A standalone hackathon event such as a kickoff or demo day'}
              {formData.type === 'virtual' && 'A virtual community meetup event'}
              {formData.type === 'in-person' && 'An in-person community meetup event'}
            </p>
          </div>

          {/* Hackathon linkage — intentionally available for every event type so a
              college champ or cloud club event can also belong to a hackathon. */}
          <div className="space-y-2">
            <Label>Part of a hackathon (optional)</Label>
            <Select
              value={formData.hackathonId || NO_HACKATHON}
              onValueChange={(value) =>
                setFormData({ ...formData, hackathonId: value === NO_HACKATHON ? '' : value })
              }
            >
              <SelectTrigger>
                <SelectValue placeholder="Not part of a hackathon" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_HACKATHON}>Not part of a hackathon</SelectItem>
                {hackathons.map((hackathon) => (
                  <SelectItem key={hackathon.id} value={hackathon.id}>
                    {hackathon.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {hackathons.length === 0 ? (
              <p className="text-xs text-amber-600">
                No hackathons found. Create one in the Hackathons tab first, then it will
                appear here.
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                Links this event to a hackathon. It shows up on the hackathon page and works
                alongside the event type above.
              </p>
            )}
          </div>

          {/* Sprint Selection - Only show if type is skill-sprint */}
          {formData.type === 'skill-sprint' && (
            <div className="space-y-2">
              <Label>Select Sprint *</Label>
              <Select
                value={formData.sprintId}
                onValueChange={(value) => setFormData({ ...formData, sprintId: value })}
                required
              >
                <SelectTrigger>
                  <SelectValue placeholder="Choose a sprint..." />
                </SelectTrigger>
                <SelectContent>
                  {sprints.length === 0 ? (
                    <SelectItem value="none" disabled>No sprints available</SelectItem>
                  ) : (
                    sprints.map((sprint) => (
                      <SelectItem key={sprint.id} value={sprint.id}>
                        {sprint.title} ({format(parseISO(sprint.startDate), 'MMM yyyy')})
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
              {sprints.length === 0 && (
                <p className="text-xs text-amber-600">
                  ⚠️ No sprints found. Please create a sprint first before adding sprint sessions.
                </p>
              )}
            </div>
          )}

          {/* Certification Group Selection - Only show if type is circles */}
          {formData.type === 'circles' && (
            <div className="space-y-2">
              <Label>Select Circle Group *</Label>
              <Select
                value={formData.certificationGroupId}
                onValueChange={(value) => setFormData({ ...formData, certificationGroupId: value })}
                required
              >
                <SelectTrigger>
                  <SelectValue placeholder="Choose a circle group..." />
                </SelectTrigger>
                <SelectContent>
                  {certificationGroups.length === 0 ? (
                    <SelectItem value="none" disabled>No circle groups available</SelectItem>
                  ) : (
                    certificationGroups.map((group) => (
                      <SelectItem key={group.id} value={group.id}>
                        {group.name} ({group.level})
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
              {certificationGroups.length === 0 && (
                <p className="text-xs text-amber-600">
                  ⚠️ No circle groups found. Please create a circle group first.
                </p>
              )}
            </div>
          )}

          {/* College Selection - Only show if type is college-champ */}
          {formData.type === 'college-champ' && (
            <>
              <div className="space-y-2">
                <Label>Select College *</Label>
                <Select
                  value={formData.collegeId}
                  onValueChange={(value) => setFormData({ ...formData, collegeId: value })}
                  required
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Choose a college..." />
                  </SelectTrigger>
                  <SelectContent>
                    {colleges.length === 0 ? (
                      <SelectItem value="none" disabled>No colleges available</SelectItem>
                    ) : (
                      colleges.map((college) => (
                        <SelectItem key={college.id} value={college.id}>
                          {college.name} ({college.shortName})
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
                {colleges.length === 0 && (
                  <p className="text-xs text-amber-600">
                    ⚠️ No colleges found. Please register a college first.
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label>Session Points *</Label>
                <Input
                  type="number"
                  placeholder="e.g., 100"
                  value={formData.sessionPoints}
                disabled={!canSetPoints}
                  onChange={(e) => setFormData({ ...formData, sessionPoints: e.target.value })}
                  min="0"
                  required
                />
                <p className="text-xs text-muted-foreground">
                  Points awarded to the college's total score when this session is completed.
                </p>
              </div>
            </>
          )}

          {/* Cloud Club Selection - Only show if type is cloud-club */}
          {formData.type === 'cloud-club' && (
            <>
              <div className="space-y-2">
                <Label>Select Cloud Club *</Label>
                <Select
                  value={formData.cloudClubId}
                  onValueChange={(value) => setFormData({ ...formData, cloudClubId: value })}
                  required
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Choose a cloud club..." />
                  </SelectTrigger>
                  <SelectContent>
                    {cloudClubs.length === 0 ? (
                      <SelectItem value="none" disabled>No cloud clubs available</SelectItem>
                    ) : (
                      cloudClubs.map((club) => (
                        <SelectItem key={club.id} value={club.id}>
                          {club.name} ({club.shortName})
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
                {cloudClubs.length === 0 && (
                  <p className="text-xs text-amber-600">
                    ⚠️ No cloud clubs found. Please register a cloud club first.
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label>Session Points *</Label>
                <Input
                  type="number"
                  placeholder="e.g., 100"
                  value={formData.sessionPoints}
                disabled={!canSetPoints}
                  onChange={(e) => setFormData({ ...formData, sessionPoints: e.target.value })}
                  min="0"
                  required
                />
                <p className="text-xs text-muted-foreground">
                  Points awarded to the cloud club's total score when this session is completed.
                </p>
              </div>
            </>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Date *</Label>
              <Input
                type="date"
                value={formData.date}
                onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                required
              />
            </div>
            <div className="space-y-2">
              <Label>Time *</Label>
              <Input
                type="time"
                value={formData.time}
                onChange={(e) => setFormData({ ...formData, time: e.target.value })}
                required
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label>Duration</Label>
            <Input
              placeholder="e.g., 2 hours"
              value={formData.duration}
              onChange={(e) => setFormData({ ...formData, duration: e.target.value })}
            />
          </div>

          <div className="space-y-2">
            <Label>End Date (Optional)</Label>
            <Input
              type="date"
              value={formData.endDate}
              onChange={(e) => setFormData({ ...formData, endDate: e.target.value })}
            />
            <p className="text-xs text-muted-foreground">
              If set, the event will automatically be marked as completed on this date. Leave empty for manual control.
            </p>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="space-y-2">
              <Label>Max Attendees</Label>
              <Input
                type="number"
                placeholder="e.g., 100"
                value={formData.maxAttendees}
                onChange={(e) => setFormData({ ...formData, maxAttendees: e.target.value })}
                min="1"
              />
            </div>
            <div className="space-y-2">
              <Label>Speaker Points</Label>
              <Input
                type="number"
                value={formData.speakerPoints}
                disabled={!canSetPoints}
                onChange={(e) => setFormData({ ...formData, speakerPoints: e.target.value })}
                min="0"
              />
            </div>
            <div className="space-y-2">
              <Label>Volunteer Pts</Label>
              <Input
                type="number"
                value={formData.volunteerPoints}
                disabled={!canSetPoints}
                onChange={(e) => setFormData({ ...formData, volunteerPoints: e.target.value })}
                min="0"
              />
            </div>
            <div className="space-y-2">
              <Label>Host Points</Label>
              <Input
                type="number"
                value={formData.hostPoints}
                disabled={!canSetPoints}
                onChange={(e) => setFormData({ ...formData, hostPoints: e.target.value })}
                min="0"
              />
            </div>
          </div>

          {/* Location - show for in-person events */}
          {formData.type === 'in-person' && (
            <div className="space-y-2">
              <Label>Location</Label>
              <Input
                placeholder="e.g., Tech Hub, Bangalore"
                value={formData.location}
                onChange={(e) => setFormData({ ...formData, location: e.target.value })}
              />
            </div>
          )}

          {/* Meeting Link - show for virtual events */}
          {(formData.type === 'virtual' || formData.type === 'skill-sprint' || formData.type === 'circles' || formData.type === 'college-champ' || formData.type === 'cloud-club') && (
            <div className="space-y-2">
              <Label>Meeting Link</Label>
              <Input
                placeholder="https://meet.example.com/..."
                value={formData.meetingLink}
                onChange={(e) => setFormData({ ...formData, meetingLink: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">
                Use meeting link for live events. After the event, replace with YouTube recording link.
              </p>
            </div>
          )}

          <div className="space-y-2">
            <Label>Event Poster Image</Label>
            <div className="flex gap-2">
              <Input
                value={formData.image}
                onChange={(e) => setFormData({ ...formData, image: e.target.value })}
                placeholder="https://example.com/poster.jpg or upload file"
                className="flex-1"
              />
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;

                  // Validate file size (max 5MB)
                  if (file.size > 5 * 1024 * 1024) {
                    toast.error('File size must be less than 5MB');
                    return;
                  }

                  setUploadingImage(true);
                  try {
                    const imageUrl = await uploadFileToS3(file, 'meetup-posters');
                    setFormData({ ...formData, image: imageUrl });
                    toast.success('Image uploaded successfully!');
                  } catch (error) {
                    console.error('Upload error:', error);
                    toast.error(error instanceof Error ? error.message : 'Failed to upload image');
                  } finally {
                    setUploadingImage(false);
                    if (fileInputRef.current) {
                      fileInputRef.current.value = '';
                    }
                  }
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingImage}
              >
                {uploadingImage ? (
                  <Clock className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
              </Button>
            </div>
            {formData.image && (
              <div className="mt-2">
                <img
                  src={formData.image}
                  alt="Poster preview"
                  className="w-full h-40 object-cover rounded-lg border"
                  onError={(e) => {
                    (e.target as HTMLImageElement).style.display = 'none';
                  }}
                />
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Upload an image file or paste an image URL. Supported formats: JPEG, PNG, GIF, WebP (max 5MB)
            </p>
          </div>

          <div className="space-y-2">
            <Label>Meetup URL *</Label>
            <Input
              placeholder="https://www.meetup.com/..."
              value={formData.meetupUrl}
              onChange={(e) => setFormData({ ...formData, meetupUrl: e.target.value })}
              required
            />
          </div>

          {/* People Management */}
          <div className="space-y-4 border-t pt-6">
            <h3 className="font-semibold text-lg">Event Team</h3>
            <MeetupPeopleManager
              meetupData={peopleData}
              onUpdate={setPeopleData}
              allUsers={allUsers}
            />
          </div>

          <div className="space-y-2">
            <Label>Short Description *</Label>
            <Textarea
              rows={3}
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              placeholder="Brief description of the meetup..."
              required
            />
          </div>

          <div className="space-y-2">
            <Label>Rich Description (Markdown/HTML)</Label>
            <Textarea
              rows={8}
              value={formData.richDescription}
              onChange={(e) => setFormData({ ...formData, richDescription: e.target.value })}
              placeholder="Detailed description with markdown or HTML formatting..."
              className="font-mono text-sm"
            />
            <p className="text-xs text-muted-foreground">
              Supports Markdown and HTML. This will be displayed on the meetup detail page.
            </p>
          </div>

          <SocialPlanFields event={formData} value={socialPlan} onChange={setSocialPlan} />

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
  const [uploadingImage, setUploadingImage] = useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [sprints, setSprints] = useState<SprintSummary[]>([]);
  const [certificationGroups, setCertificationGroups] = useState<Circle[]>([]);
  const [colleges, setColleges] = useState<College[]>([]);
  const [cloudClubs, setCloudClubs] = useState<any[]>([]);
  const [hackathons, setHackathons] = useState<Hackathon[]>([]);
  const [formData, setFormData] = useState({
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
    certificationGroupId: (meetup as any).certificationGroupId || '',
    collegeId: meetup.collegeId || '',
    cloudClubId: meetup.cloudClubId || '',
    hackathonId: meetup.hackathonId || '',
    sessionPoints: meetup.sessionPoints?.toString() || '',
    speakerPoints: meetup.speakerPoints?.toString() || '100',
    volunteerPoints: meetup.volunteerPoints?.toString() || '75',
    hostPoints: meetup.hostPoints?.toString() || '50',
    endDate: meetup.endDate || ''
  });

  const [socialPlan, setSocialPlan] = useState<SocialPlan | null>(meetup.socialPlan || null);
  const [peopleData, setPeopleData] = useState<{
    speakers?: any[];
    hosts?: any[];
    volunteers?: any[];
  }>({
    speakers: meetup.speakers || [],
    hosts: meetup.hosts || [],
    volunteers: meetup.volunteers || []
  });

  // Load reference data (sprints, circles, colleges, cloud clubs) when dialog opens
  useEffect(() => {
    if (!open) return;
    (async () => {
      try {
        const allSprints = await getSprintSummaries();
        setSprints(allSprints);
      } catch (error) {
        console.error('Error loading sprints:', error);
      }
      try {
        const groups = await listCircles();
        setCertificationGroups(groups);
      } catch (error) {
        console.error('Error loading circles:', error);
      }
      try {
        const { getAllColleges } = await import('@/lib/colleges');
        setColleges(await getAllColleges());
      } catch (error) {
        console.error('Error loading colleges:', error);
      }
      try {
        const { getAllCloudClubs } = await import('@/lib/cloudClubs');
        setCloudClubs(await getAllCloudClubs());
      } catch (error) {
        console.error('Error loading cloud clubs:', error);
      }
      try {
        setHackathons(await getHackathons());
      } catch (error) {
        console.error('Error loading hackathons:', error);
      }
    })();
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Validate type-specific linkage selections
    if (formData.type === 'skill-sprint' && !formData.sprintId) {
      toast.error('Please select a sprint for this session');
      return;
    }
    if (formData.type === 'circles' && !formData.certificationGroupId) {
      toast.error('Please select a circle group for this session');
      return;
    }
    if (formData.type === 'college-champ' && !formData.collegeId) {
      toast.error('Please select a college for this session');
      return;
    }
    if (formData.type === 'cloud-club' && !formData.cloudClubId) {
      toast.error('Please select a cloud club for this session');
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
          <div className="space-y-2">
            <Label>Title *</Label>
            <Input
              placeholder="e.g., AWS Community Day"
              value={formData.title}
              onChange={(e) => setFormData({ ...formData, title: e.target.value })}
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Date *</Label>
              <Input
                type="date"
                value={formData.date}
                onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                required
              />
            </div>
            <div className="space-y-2">
              <Label>Time *</Label>
              <Input
                type="time"
                value={formData.time}
                onChange={(e) => setFormData({ ...formData, time: e.target.value })}
                required
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label>End Date (Optional)</Label>
            <Input
              type="date"
              value={formData.endDate}
              onChange={(e) => setFormData({ ...formData, endDate: e.target.value })}
            />
            <p className="text-xs text-muted-foreground">
              If set, the event will automatically be marked as completed on this date.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Event Type *</Label>
              <Select
                value={formData.type}
                onValueChange={(value: MeetupType) =>
                  setFormData({
                    ...formData,
                    type: value,
                    sprintId: value !== 'skill-sprint' ? '' : formData.sprintId,
                    certificationGroupId: value !== 'circles' ? '' : formData.certificationGroupId,
                    collegeId: value !== 'college-champ' ? '' : formData.collegeId,
                    cloudClubId: value !== 'cloud-club' ? '' : formData.cloudClubId
                  })
                }
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="virtual">Virtual Meetup</SelectItem>
                  <SelectItem value="in-person">In-Person Meetup</SelectItem>
                  <SelectItem value="hybrid">Hybrid</SelectItem>
                  <SelectItem value="skill-sprint">Skill Sprint Session</SelectItem>
                  <SelectItem value="circles">Circles Session</SelectItem>
                  <SelectItem value="college-champ">College Champ Session</SelectItem>
                  <SelectItem value="cloud-club">Cloud Club Session</SelectItem>
                  <SelectItem value="hackathon">Hackathon Event</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Part of a hackathon (optional)</Label>
              <Select
                value={formData.hackathonId || NO_HACKATHON}
                onValueChange={(value) =>
                  setFormData({ ...formData, hackathonId: value === NO_HACKATHON ? '' : value })
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder="Not part of a hackathon" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_HACKATHON}>Not part of a hackathon</SelectItem>
                  {hackathons.map((hackathon) => (
                    <SelectItem key={hackathon.id} value={hackathon.id}>
                      {hackathon.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {hackathons.length === 0 && (
                <p className="text-xs text-amber-600">
                  No hackathons found. Create one in the Hackathons tab first.
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label>Duration</Label>
              <Input
                placeholder="e.g., 2 hours"
                value={formData.duration}
                onChange={(e) => setFormData({ ...formData, duration: e.target.value })}
              />
            </div>
            <div className="col-span-2 grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="space-y-2">
                <Label>Max Attendees</Label>
                <Input
                  type="number"
                  placeholder="e.g., 100"
                  value={formData.maxAttendees}
                  onChange={(e) => setFormData({ ...formData, maxAttendees: e.target.value })}
                  min="1"
                />
              </div>
              <div className="space-y-2">
                <Label>Speaker Pts</Label>
                <Input
                  type="number"
                  value={formData.speakerPoints}
                disabled={!canSetPoints}
                  onChange={(e) => setFormData({ ...formData, speakerPoints: e.target.value })}
                  min="0"
                />
              </div>
              <div className="space-y-2">
                <Label>Volunteer Pts</Label>
                <Input
                  type="number"
                  value={formData.volunteerPoints}
                disabled={!canSetPoints}
                  onChange={(e) => setFormData({ ...formData, volunteerPoints: e.target.value })}
                  min="0"
                />
              </div>
              <div className="space-y-2">
                <Label>Host Pts</Label>
                <Input
                  type="number"
                  value={formData.hostPoints}
                disabled={!canSetPoints}
                  onChange={(e) => setFormData({ ...formData, hostPoints: e.target.value })}
                  min="0"
                />
              </div>
            </div>
          </div>

          {/* Sprint Selection - Only show if type is skill-sprint */}
          {formData.type === 'skill-sprint' && (
            <div className="space-y-2">
              <Label>Select Sprint *</Label>
              <Select
                value={formData.sprintId}
                onValueChange={(value) => setFormData({ ...formData, sprintId: value })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Choose a sprint..." />
                </SelectTrigger>
                <SelectContent>
                  {sprints.length === 0 ? (
                    <SelectItem value="none" disabled>No sprints available</SelectItem>
                  ) : (
                    sprints.map((sprint) => (
                      <SelectItem key={sprint.id} value={sprint.id}>
                        {sprint.title} ({format(parseISO(sprint.startDate), 'MMM yyyy')})
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Circle Group Selection - Only show if type is circles */}
          {formData.type === 'circles' && (
            <div className="space-y-2">
              <Label>Select Circle Group *</Label>
              <Select
                value={formData.certificationGroupId}
                onValueChange={(value) => setFormData({ ...formData, certificationGroupId: value })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Choose a circle group..." />
                </SelectTrigger>
                <SelectContent>
                  {certificationGroups.length === 0 ? (
                    <SelectItem value="none" disabled>No circle groups available</SelectItem>
                  ) : (
                    certificationGroups.map((group) => (
                      <SelectItem key={group.id} value={group.id}>
                        {group.name} ({group.level})
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* College Selection - Only show if type is college-champ */}
          {formData.type === 'college-champ' && (
            <>
              <div className="space-y-2">
                <Label>Select College *</Label>
                <Select
                  value={formData.collegeId}
                  onValueChange={(value) => setFormData({ ...formData, collegeId: value })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Choose a college..." />
                  </SelectTrigger>
                  <SelectContent>
                    {colleges.length === 0 ? (
                      <SelectItem value="none" disabled>No colleges available</SelectItem>
                    ) : (
                      colleges.map((college) => (
                        <SelectItem key={college.id} value={college.id}>
                          {college.name} ({college.shortName})
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Session Points *</Label>
                <Input
                  type="number"
                  placeholder="e.g., 100"
                  value={formData.sessionPoints}
                disabled={!canSetPoints}
                  onChange={(e) => setFormData({ ...formData, sessionPoints: e.target.value })}
                  min="0"
                />
                <p className="text-xs text-muted-foreground">
                  Points awarded to the college's total score when this session is completed.
                </p>
              </div>
            </>
          )}

          {/* Cloud Club Selection - Only show if type is cloud-club */}
          {formData.type === 'cloud-club' && (
            <>
              <div className="space-y-2">
                <Label>Select Cloud Club *</Label>
                <Select
                  value={formData.cloudClubId}
                  onValueChange={(value) => setFormData({ ...formData, cloudClubId: value })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Choose a cloud club..." />
                  </SelectTrigger>
                  <SelectContent>
                    {cloudClubs.length === 0 ? (
                      <SelectItem value="none" disabled>No cloud clubs available</SelectItem>
                    ) : (
                      cloudClubs.map((club) => (
                        <SelectItem key={club.id} value={club.id}>
                          {club.name} ({club.shortName})
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Session Points *</Label>
                <Input
                  type="number"
                  placeholder="e.g., 100"
                  value={formData.sessionPoints}
                disabled={!canSetPoints}
                  onChange={(e) => setFormData({ ...formData, sessionPoints: e.target.value })}
                  min="0"
                />
                <p className="text-xs text-muted-foreground">
                  Points awarded to the cloud club's total score when this session is completed.
                </p>
              </div>
            </>
          )}

          <div className="space-y-2">
            <Label>Event Poster Image</Label>
            <div className="flex gap-2">
              <Input
                value={formData.image}
                onChange={(e) => setFormData({ ...formData, image: e.target.value })}
                placeholder="https://example.com/poster.jpg or upload file"
                className="flex-1"
              />
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;

                  // Validate file size (max 5MB)
                  if (file.size > 5 * 1024 * 1024) {
                    toast.error('File size must be less than 5MB');
                    return;
                  }

                  setUploadingImage(true);
                  try {
                    const imageUrl = await uploadFileToS3(file, 'meetup-posters');
                    setFormData({ ...formData, image: imageUrl });
                    toast.success('Image uploaded successfully!');
                  } catch (error) {
                    console.error('Upload error:', error);
                    toast.error(error instanceof Error ? error.message : 'Failed to upload image');
                  } finally {
                    setUploadingImage(false);
                    if (fileInputRef.current) {
                      fileInputRef.current.value = '';
                    }
                  }
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingImage}
              >
                {uploadingImage ? (
                  <Clock className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
              </Button>
            </div>
            {formData.image && (
              <div className="mt-2">
                <img
                  src={formData.image}
                  alt="Poster preview"
                  className="w-full h-40 object-cover rounded-lg border"
                  onError={(e) => {
                    (e.target as HTMLImageElement).style.display = 'none';
                  }}
                />
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Upload an image file or paste an image URL. Supported formats: JPEG, PNG, GIF, WebP (max 5MB)
            </p>
          </div>

          <div className="space-y-2">
            <Label>Meetup URL *</Label>
            <Input
              placeholder="https://www.meetup.com/..."
              value={formData.meetupUrl}
              onChange={(e) => setFormData({ ...formData, meetupUrl: e.target.value })}
              required
            />
          </div>

          {(formData.type === 'in-person' || formData.type === 'hybrid') && (
            <div className="space-y-2">
              <Label>Location</Label>
              <Input
                placeholder="e.g., Tech Hub, Bangalore"
                value={formData.location}
                onChange={(e) => setFormData({ ...formData, location: e.target.value })}
              />
            </div>
          )}

          {(formData.type === 'virtual' || formData.type === 'hybrid' || formData.type === 'skill-sprint' || formData.type === 'circles' || formData.type === 'college-champ' || formData.type === 'cloud-club') && (
            <div className="space-y-2">
              <Label>Meeting Link</Label>
              <Input
                placeholder="https://meet.example.com/..."
                value={formData.meetingLink}
                onChange={(e) => setFormData({ ...formData, meetingLink: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">
                Use meeting link for live events. After the event, replace with YouTube recording link.
              </p>
            </div>
          )}

          {/* People Management */}
          <div className="space-y-4 border-t pt-6">
            <h3 className="font-semibold text-lg">Event Team</h3>
            <MeetupPeopleManager
              meetupData={peopleData}
              onUpdate={setPeopleData}
              allUsers={allUsers}
            />
          </div>

          <div className="space-y-2">
            <Label>Short Description *</Label>
            <Textarea
              rows={3}
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              placeholder="Brief description of the meetup..."
              required
            />
          </div>

          <div className="space-y-2">
            <Label>Rich Description (Markdown/HTML)</Label>
            <Textarea
              rows={8}
              value={formData.richDescription}
              onChange={(e) => setFormData({ ...formData, richDescription: e.target.value })}
              placeholder="Detailed description with markdown or HTML formatting..."
              className="font-mono text-sm"
            />
            <p className="text-xs text-muted-foreground">
              Supports Markdown and HTML. This will be displayed on the meetup detail page.
            </p>
          </div>

          <SocialPlanFields event={formData} value={socialPlan} onChange={setSocialPlan} />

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
