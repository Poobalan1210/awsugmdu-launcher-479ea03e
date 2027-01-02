import { useEffect, useId, useRef, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { ChevronDown, Loader2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import SocialPlanFields from '@/components/admin/social/SocialPlanFields';
import { MeetupPeopleManager } from '@/components/admin/shared/AdminShared';
import { listCircles } from '@/lib/circles';
import { getAllCloudClubs } from '@/lib/cloudClubs';
import { getAllColleges } from '@/lib/colleges';
import { getHackathons } from '@/lib/hackathons';
import { uploadFileToS3 } from '@/lib/s3Upload';
import type { SocialPlan } from '@/lib/socialPlan';
import { getSprintSummaries } from '@/lib/sprints';
import type { Meetup, MeetupType, User } from '@/lib/types';

export interface EventForm {
  title: string;
  description: string;
  richDescription: string;
  date: string;
  time: string;
  duration: string;
  type: MeetupType;
  location: string;
  meetingLink: string;
  meetupUrl: string;
  image: string;
  maxAttendees: string;
  sprintId: string;
  certificationGroupId: string;
  collegeId: string;
  cloudClubId: string;
  hackathonId: string;
  sessionPoints: string;
  speakerPoints: string;
  volunteerPoints: string;
  hostPoints: string;
  endDate: string;
}
export interface EventPeople {
  speakers?: Meetup['speakers'];
  hosts?: Meetup['hosts'];
  volunteers?: Meetup['volunteers'];
}

/** Radix Select forbids empty values. */
const NO_HACKATHON = '__no_hackathon__';

const TYPES: [MeetupType, string][] = [
  ['virtual', 'Virtual Meetup'], ['in-person', 'In-Person Meetup'], ['hybrid', 'Hybrid Meetup'], ['skill-sprint', 'Skill Sprint Session'],
  ['circles', 'Circles Session'], ['college-champ', 'College Champ Session'], ['cloud-club', 'Cloud Club Session'], ['hackathon', 'Hackathon Event'],
];

interface Choice { id: string; name: string }
type LinkField = 'sprintId' | 'certificationGroupId' | 'collegeId' | 'cloudClubId';
/** The program some types belong to, which has to be chosen. */
const PROGRAMS: Partial<Record<MeetupType, { field: LinkField; label: string; load: () => Promise<Choice[]> }>> = {
  'skill-sprint': { field: 'sprintId', label: 'sprint', load: async () => (await getSprintSummaries()).map((s) => ({ id: s.id, name: `${s.title} (${format(parseISO(s.startDate), 'MMM yyyy')})` })) },
  circles: { field: 'certificationGroupId', label: 'circle group', load: async () => (await listCircles()).map((c) => ({ id: c.id, name: `${c.name} (${c.level})` })) },
  'college-champ': { field: 'collegeId', label: 'college', load: async () => (await getAllColleges()).map((c) => ({ id: c.id, name: `${c.name} (${c.shortName})` })) },
  'cloud-club': { field: 'cloudClubId', label: 'cloud club', load: async () => (await getAllCloudClubs()).map((c) => ({ id: c.id, name: `${c.name} (${c.shortName})` })) },
};

/** What is still missing, or null. The browser checks the other required fields. */
export function missingProgram(form: EventForm): string | null {
  const program = PROGRAMS[form.type];
  return program && !form[program.field] ? `Please select a ${program.label} for this session` : null;
}

/** The fields of an event. What every event needs comes first, the rest is folded away. */
export function EventFields({ form, onChange, people, onPeopleChange, plan, onPlanChange, allUsers, canSetPoints, posterRequired = false }: {
  form: EventForm;
  onChange: (update: (form: EventForm) => EventForm) => void;
  people: EventPeople;
  onPeopleChange: (people: EventPeople) => void;
  plan: SocialPlan | null;
  onPlanChange: (plan: SocialPlan | null) => void;
  allUsers: User[];
  canSetPoints: boolean;
  posterRequired?: boolean;
}) {
  const id = useId();
  const [showMore, setShowMore] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [programs, setPrograms] = useState<{ type: MeetupType; choices: Choice[]; failed?: boolean } | null>(null);
  const [hackathons, setHackathons] = useState<Choice[] | null>(null);

  const set = (changes: Partial<EventForm>) => onChange((current) => ({ ...current, ...changes }));
  const program = PROGRAMS[form.type];

  useEffect(() => {
    const wanted = PROGRAMS[form.type];
    if (!wanted) return;
    let current = true;
    setPrograms(null);
    wanted.load()
      .then((choices) => { if (current) setPrograms({ type: form.type, choices }); })
      .catch((error) => {
        console.error(`Could not load the list for ${form.type}:`, error);
        if (current) setPrograms({ type: form.type, choices: [], failed: true });
      });
    return () => { current = false; };
  }, [form.type]);

  useEffect(() => {
    getHackathons().then((list) => setHackathons(list.map((h) => ({ id: h.id, name: h.title })))).catch((error) => {
      console.error('Error loading hackathons:', error);
      toast.error('Could not load the hackathons.');
    });
  }, []);

  const input = (field: keyof EventForm, label: string, props: React.ComponentProps<typeof Input> = {}, hint?: string) => (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={`${id}-${field}`}>{label}{props.required && ' *'}</Label>
      <Input id={`${id}-${field}`} value={form[field]} onChange={(e) => set({ [field]: e.target.value })} {...props} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );

  const uploadPoster = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast.error('File size must be less than 5MB');
      return;
    }
    setUploading(true);
    try {
      set({ image: await uploadFileToS3(file, 'meetup-posters') });
      toast.success('Image uploaded successfully!');
    } catch (error) {
      console.error('Upload error:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to upload image');
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const count = (n: number | undefined, one: string) => n ? `${n} ${one}${n === 1 ? '' : 's'}` : '';
  const filledIn = [
    count(people.speakers?.length, 'speaker'), count(people.hosts?.length, 'host'), count(people.volunteers?.length, 'volunteer'),
    form.hackathonId && 'hackathon', form.endDate && 'end date', form.maxAttendees && `up to ${form.maxAttendees} people`,
    form.richDescription && 'full description', plan && 'social posts',
  ].filter(Boolean).join(', ');

  const choices = programs?.type === form.type ? programs : null;
  const chosen = program ? form[program.field] : '';

  return (
    <>
      {input('title', 'Title', { required: true, placeholder: 'e.g., AWS Community Day' })}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`${id}-type`}>Event type *</Label>
          <Select
            value={form.type}
            onValueChange={(type: MeetupType) => {
              const keep = PROGRAMS[type]?.field;
              set({
                type,
                sprintId: keep === 'sprintId' ? form.sprintId : '', certificationGroupId: keep === 'certificationGroupId' ? form.certificationGroupId : '',
                collegeId: keep === 'collegeId' ? form.collegeId : '', cloudClubId: keep === 'cloudClubId' ? form.cloudClubId : '',
              });
            }}
          >
            <SelectTrigger id={`${id}-type`}><SelectValue /></SelectTrigger>
            <SelectContent>{TYPES.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {program && (
          <div className="min-w-0 space-y-2">
            <Label htmlFor={`${id}-program`} className="capitalize">{program.label} *</Label>
            <Select value={chosen} onValueChange={(value) => set({ [program.field]: value })}>
              <SelectTrigger id={`${id}-program`}><SelectValue placeholder={choices ? `Choose a ${program.label}` : 'Loading…'} /></SelectTrigger>
              <SelectContent>
                {(choices?.choices ?? []).map((choice) => <SelectItem key={choice.id} value={choice.id}>{choice.name}</SelectItem>)}
                {choices?.choices.length === 0 && <SelectItem value="none" disabled>None available</SelectItem>}
              </SelectContent>
            </Select>
            {choices?.failed && <p className="text-xs text-destructive">The list could not be loaded. Close this and try again.</p>}
            {choices && !choices.failed && choices.choices.length === 0 && <p className="text-xs text-amber-600">There is no {program.label} yet. Create one first.</p>}
          </div>
        )}
      </div>

      {(form.type === 'college-champ' || form.type === 'cloud-club') && input('sessionPoints', 'Session points', {
        type: 'number', min: 0, required: true, disabled: !canSetPoints, placeholder: 'e.g., 100',
      }, `Added to the ${form.type === 'college-champ' ? "college's" : "cloud club's"} total when this session is completed.`)}

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        {input('date', 'Date', { type: 'date', required: true })}
        {input('time', 'Time', { type: 'time', required: true })}
        <div className="col-span-2 sm:col-span-1">{input('duration', 'Duration', { placeholder: 'e.g., 2 hours' })}</div>
      </div>

      {['in-person', 'hybrid', 'hackathon'].includes(form.type) && input('location', 'Location', { placeholder: 'e.g., Tech Hub, Madurai' })}
      {form.type !== 'in-person' && input('meetingLink', 'Meeting link', { placeholder: 'https://meet.example.com/...' }, 'After the event, replace it with the recording link.')}
      {input('meetupUrl', 'Meetup.com link', { required: true, placeholder: 'https://www.meetup.com/...' })}

      <div className="space-y-2">
        <Label htmlFor={`${id}-description`}>Short description *</Label>
        <Textarea id={`${id}-description`} rows={3} required value={form.description} onChange={(e) => set({ description: e.target.value })} placeholder="Brief description of the event..." />
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${id}-image`}>Poster{posterRequired && ' *'}</Label>
        <div className="flex gap-2">
          <Input id={`${id}-image`} value={form.image} onChange={(e) => set({ image: e.target.value })} placeholder="Upload a file or paste an image link" className="flex-1" />
          <input ref={fileInput} type="file" accept="image/*" className="hidden" aria-label="Poster file" onChange={(e) => uploadPoster(e.target.files?.[0])} />
          <Button type="button" variant="outline" className="gap-2" onClick={() => fileInput.current?.click()} disabled={uploading}>
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Upload className="h-4 w-4" aria-hidden="true" />}
            Upload
          </Button>
        </div>
        {form.image && <img key={form.image} src={form.image} alt="Poster preview" className="h-40 w-full rounded-lg border object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
      </div>

      {/* Hidden rather than taken away: the social plan keeps following the event's
          date, and a wrong number in here still stops the form, which opens it. */}
      <div className="rounded-lg border" onInvalidCapture={() => setShowMore(true)}>
        <button type="button" aria-expanded={showMore} aria-controls={`${id}-more`} onClick={() => setShowMore(!showMore)} className="flex min-h-14 w-full items-center gap-3 rounded-lg p-3 text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="min-w-0 flex-1">
            <span className="block font-medium">More options</span>
            <span className="block text-sm text-muted-foreground">{filledIn ? `Added: ${filledIn}` : 'Speakers and hosts, points, limits, full description, social posts'}</span>
          </span>
          <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${showMore ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
        <div id={`${id}-more`} hidden={!showMore} className={showMore ? 'space-y-6 border-t p-3' : undefined}>
          <div className="space-y-4">
            <h3 className="text-lg font-semibold">Event team</h3>
            <MeetupPeopleManager meetupData={people} onUpdate={onPeopleChange} allUsers={allUsers} />
          </div>

          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {input('maxAttendees', 'Max attendees', { type: 'number', min: 1, placeholder: 'e.g., 100' })}
            {input('speakerPoints', 'Speaker points', { type: 'number', min: 0, disabled: !canSetPoints })}
            {input('volunteerPoints', 'Volunteer points', { type: 'number', min: 0, disabled: !canSetPoints })}
            {input('hostPoints', 'Host points', { type: 'number', min: 0, disabled: !canSetPoints })}
          </div>

          {input('endDate', 'End date', { type: 'date' }, 'If set, the event is marked as completed on this date. Leave it empty to end the event yourself.')}

          <div className="space-y-2">
            <Label htmlFor={`${id}-hackathon`}>Part of a hackathon</Label>
            <Select value={form.hackathonId || NO_HACKATHON} onValueChange={(value) => set({ hackathonId: value === NO_HACKATHON ? '' : value })}>
              <SelectTrigger id={`${id}-hackathon`}><SelectValue placeholder="Loading…" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_HACKATHON}>Not part of a hackathon</SelectItem>
                {(hackathons ?? []).map((h) => <SelectItem key={h.id} value={h.id}>{h.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Any type of event can also show on a hackathon's page.</p>
          </div>

          <div className="space-y-2">
            <Label htmlFor={`${id}-rich`}>Full description</Label>
            <Textarea id={`${id}-rich`} rows={8} value={form.richDescription} onChange={(e) => set({ richDescription: e.target.value })} className="font-mono text-sm" />
            <p className="text-xs text-muted-foreground">Shown on the event's page. You can use Markdown or HTML.</p>
          </div>

          <SocialPlanFields event={form} value={plan} onChange={onPlanChange} />
        </div>
      </div>
    </>
  );
}
