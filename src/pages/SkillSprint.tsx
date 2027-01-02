import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Header } from '@/components/layout/Header';
import { Footer } from '@/components/layout/Footer';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Rocket, Calendar, Users, Github, MessageSquare, Video, Send, Clock, ExternalLink, ChevronRight, CheckCircle, FileText, Upload, X, Share2, Trophy } from 'lucide-react';
import { toast } from 'sonner';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Sprint, Meetup, Hackathon, SubmissionField } from '@/lib/types';
import { getHackathonsBySprint } from '@/lib/hackathons';
import { getSprintSummaries, getSprint, registerForSprint, submitWork, type SprintSummary } from '@/lib/sprints';
import { getMeetups, getMeetupsBySprint } from '@/lib/meetups';
import { authHref, verifyMeetupHref } from '@/lib/redirect';
import { formatTime } from '@/lib/formatTime';
import { NextEventNotice } from '@/components/common/NextEventNotice';
import { uploadFileToS3 } from '@/lib/s3Upload';
import { format, parseISO } from 'date-fns';
import { generateSprintSubmissionShare, generateSprintShare } from '@/lib/sharing';
import { useAuth } from '@/contexts/AuthContext';
import { DiscussionForum } from '@/components/discussions/DiscussionForum';
import { ShareButton } from '@/components/common/ShareButton';
import { matchesSprintSlug, sprintPath } from '@/lib/sprintSlug';

const participantsOf = (sprint: Pick<Sprint, 'registeredUsers' | 'participants'>) =>
  sprint.registeredUsers?.length ?? sprint.participants ?? 0;

const countOf = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

function SprintCard({ sprint, sessionCount, onSelect }: { sprint: SprintSummary; sessionCount: number; onSelect: () => void }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ y: -5 }}
      transition={{ duration: 0.3 }}
    >
      <Card className="glass-card hover-lift cursor-pointer h-full" onClick={onSelect}>
        <CardContent className="p-6">
          <div className="flex items-start justify-between mb-4">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              {format(parseISO(sprint.startDate), 'MMM yyyy')}
              {sprint.status === 'completed' && <Badge variant="secondary">Ended</Badge>}
            </div>
            <div onClick={(e) => e.stopPropagation()}>
              <ShareButton
                data={generateSprintShare(sprint.title, sprint.id)}
                variant="ghost"
                size="sm"
                className="-mt-1 -mr-2 h-8 px-2 text-muted-foreground hover:text-primary"
              />
            </div>
          </div>
          
          <h3 className="text-xl font-bold mb-2">{sprint.title}</h3>
          
          <p className="text-sm text-muted-foreground mb-4 line-clamp-2">
            {sprint.description}
          </p>
          
          <div className="flex items-center gap-4 text-sm text-muted-foreground mb-4">
            <div className="flex items-center gap-1">
              <Users className="h-4 w-4" />
              {countOf(participantsOf(sprint), 'participant')}
            </div>
            <div className="flex items-center gap-1">
              <Video className="h-4 w-4" />
              {countOf(sessionCount, 'session')}
            </div>
          </div>
          
          <Button size="sm" className="w-full gap-1">
            View Details
            <ChevronRight className="h-4 w-4" />
          </Button>
        </CardContent>
      </Card>
    </motion.div>
  );
}

const URL_FIELDS: SubmissionField[] = [
  { id: 'blogUrl', label: 'AWS Builder Center post', type: 'text', placeholder: 'https://builder.aws.com/...', required: false },
  { id: 'githubUrl', label: 'GitHub Repository URL', type: 'text', placeholder: 'https://github.com/username/project', required: false },
];

const DEFAULT_FIELDS: SubmissionField[] = [
  ...URL_FIELDS,
  { id: 'supportingDocuments', label: 'Supporting Documents', type: 'file', placeholder: 'Screenshots, diagrams, or other supporting materials', required: false },
  { id: 'comments', label: 'Comments', type: 'textarea', placeholder: 'Tell us about what you built and learned...', required: false },
];

function SubmitWorkForm({ sprint, onSuccess }: { sprint: Sprint; onSuccess?: () => void }) {
  const { user } = useAuth();
  const [loading, setLoading] = useState(false);
  const [blogUrl, setBlogUrl] = useState('');
  const [githubUrl, setGithubUrl] = useState('');
  const [comments, setComments] = useState('');
  const [customFields, setCustomFields] = useState<Record<string, any>>({});
  const [supportingFiles, setSupportingFiles] = useState<File[]>([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);

  // The API takes one submission at a time, so show a pending one instead of the form.
  const mine = (sprint.submissions ?? [])
    .filter((s) => s.userId === user?.id)
    .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))[0];
  const pending = mine?.status === 'pending';

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      const newFiles = Array.from(e.target.files);
      setSupportingFiles(prev => [...prev, ...newFiles]);
    }
  };

  const removeFile = (index: number) => {
    setSupportingFiles(prev => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!user) {
      toast.error('Please log in to submit work');
      return;
    }

    // Validate standard fields first or as part of form config
    if (blogUrl) {
      // The API accepts only Builder Center posts.
      const urlPattern = /^https:\/\/builder\.aws\.com\/.+$/;
      if (!urlPattern.test(blogUrl)) {
        toast.error('The blog post has to be on AWS Builder Center (https://builder.aws.com/...)');
        return;
      }
    }

    // Validate GitHub URL
    if (githubUrl) {
      const githubUrlPattern = /^https:\/\/(www\.)?github\.com\/.+\/.+$/;
      if (!githubUrlPattern.test(githubUrl)) {
        toast.error('Please provide a valid GitHub repository URL');
        return;
      }
    }

    // At least one URL is required
    if (!blogUrl && !githubUrl) {
      toast.error('Add your AWS Builder Center post, your GitHub repository, or both');
      return;
    }

    // Validate custom/configured fields
    if (sprint.submissionFormConfig && sprint.submissionFormConfig.length > 0) {
      for (const field of sprint.submissionFormConfig) {
        // Get the value based on field ID (handles both standard and custom fields)
        let value;
        if (field.id === 'blogUrl') value = blogUrl;
        else if (field.id === 'githubUrl') value = githubUrl;
        else if (field.id === 'comments') value = comments;
        else if (field.id === 'supportingDocuments') value = supportingFiles.length > 0;
        else value = customFields[field.id];

        if (field.required && !value && value !== false) {
          toast.error(`Please fill in the required field: ${field.label}`);
          return;
        }
      }
    }

    setLoading(true);
    try {
      // Upload supporting documents if any
      let uploadedDocUrls: string[] = [];
      if (supportingFiles.length > 0) {
        setUploadingFiles(true);
        try {
          uploadedDocUrls = await Promise.all(
            supportingFiles.map(file => uploadFileToS3(file, 'submission-files'))
          );
        } catch (error) {
          console.error('Error uploading files:', error);
          toast.error("Your files couldn't be uploaded, so nothing was submitted. Please try again.");
          return;
        } finally {
          setUploadingFiles(false);
        }
      }

      // Submit work
      await submitWork(sprint.id, {
        userId: user.id,
        userName: user.name,
        userAvatar: user.avatar,
        blogUrl: blogUrl || undefined,
        githubUrl: githubUrl || undefined,
        comments: comments || undefined,
        supportingDocuments: uploadedDocUrls.length > 0 ? uploadedDocUrls : undefined,
        customFields: Object.keys(customFields).length > 0 ? customFields : undefined,
      });

      // Show share option
      const shareData = generateSprintSubmissionShare(user.name, sprint.title, sprint.id);
      toast.success(
        <div className="flex flex-col gap-2">
          <span>Work submitted successfully! Awaiting review.</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              if (navigator.share) {
                navigator.share({ title: shareData.title, text: shareData.text, url: shareData.url }).catch(() => {});
              } else {
                navigator.clipboard.writeText(`${shareData.text} ${shareData.url}`)
                  .then(() => toast.success('Copied. Paste it wherever you want to share it.'))
                  .catch(() => toast.error('Could not copy the text'));
              }
            }}
          >
            <Share2 className="h-3 w-3 mr-1" />
            Share Achievement
          </Button>
        </div>,
        { duration: 5000 }
      );
      
      // Reset form
      setBlogUrl('');
      setGithubUrl('');
      setComments('');
      setCustomFields({});
      setSupportingFiles([]);
      
      if (onSuccess) {
        onSuccess();
      }
    } catch (error) {
      console.error('Submission error:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to submit work');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card className="glass-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Send className="h-5 w-5 text-primary" />
          Submit Your Work
        </CardTitle>
        <CardDescription>
          Add your AWS Builder Center post, your GitHub repository, or both. At least one is needed.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {mine && (
          <div className={`rounded-lg border bg-muted/50 p-4 text-sm ${pending ? '' : 'mb-6'}`}>
            <p className="font-medium">
              {pending ? 'Your work is waiting for review' : mine.status === 'approved' ? `Approved: +${mine.points} points` : 'Your last submission was not approved'}
            </p>
            <p className="text-muted-foreground">
              Sent {format(parseISO(mine.submittedAt), 'MMM d, yyyy')}.{mine.feedback ? ` ${mine.feedback}` : ''}
              {pending ? ' You can submit again once it has been reviewed.' : ''}
            </p>
          </div>
        )}
        {!pending && <form onSubmit={handleSubmit} className="space-y-6">
          {/* Standard and Custom Fields */}
          <div className="space-y-6">
            {(sprint.submissionFormConfig && sprint.submissionFormConfig.length > 0
              // Every submission needs one of the two links, so always offer them.
              ? sprint.submissionFormConfig.some((f) => f.id === 'blogUrl' || f.id === 'githubUrl')
                ? sprint.submissionFormConfig
                : [...URL_FIELDS, ...sprint.submissionFormConfig]
              : DEFAULT_FIELDS
            ).map((field) => (
              <div key={field.id} className="space-y-3">
                <Label htmlFor={field.id}>
                  {field.label} {field.required && <span className="text-destructive">*</span>}
                  {!field.required && <span className="text-muted-foreground text-xs ml-1">(Optional)</span>}
                </Label>
                
                {field.type === 'text' && (
                  <div className="space-y-2">
                    <Input
                      id={field.id}
                      placeholder={field.placeholder}
                      value={field.id === 'blogUrl' ? blogUrl : field.id === 'githubUrl' ? githubUrl : (customFields[field.id] || '')}
                      onChange={(e) => {
                        if (field.id === 'blogUrl') setBlogUrl(e.target.value);
                        else if (field.id === 'githubUrl') setGithubUrl(e.target.value);
                        else setCustomFields({ ...customFields, [field.id]: e.target.value });
                      }}
                      required={field.required}
                    />
                    {field.id === 'blogUrl' && (
                      <p className="text-xs text-muted-foreground">
                        Only posts on AWS Builder Center (builder.aws.com) are accepted
                      </p>
                    )}
                    {field.id === 'githubUrl' && (
                      <p className="text-xs text-muted-foreground">
                        Link to your project repository
                      </p>
                    )}
                  </div>
                )}

                {field.type === 'textarea' && (
                  <Textarea
                    id={field.id}
                    placeholder={field.placeholder}
                    value={field.id === 'comments' ? comments : (customFields[field.id] || '')}
                    onChange={(e) => {
                      if (field.id === 'comments') setComments(e.target.value);
                      else setCustomFields({ ...customFields, [field.id]: e.target.value });
                    }}
                    required={field.required}
                    rows={4}
                  />
                )}

                {field.type === 'file' && (
                 <div className="space-y-3">
                    <div className="flex items-center gap-2">
                      <Input 
                        id={field.id}
                        type="file"
                        multiple
                        onChange={handleFileChange}
                        className="hidden"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => document.getElementById(field.id)?.click()}
                        className="gap-2"
                      >
                        <Upload className="h-4 w-4" />
                        Upload Files
                      </Button>
                      <span className="text-xs text-muted-foreground">
                        {field.placeholder || "Screenshots, diagrams, or other supporting materials"}
                      </span>
                    </div>
                    
                    {supportingFiles.length > 0 && (
                      <div className="space-y-2">
                        {supportingFiles.map((file, index) => (
                          <div key={index} className="flex items-center justify-between p-2 rounded-lg bg-muted/50">
                            <div className="flex items-center gap-2">
                              <FileText className="h-4 w-4 text-muted-foreground" />
                              <span className="text-sm">{file.name}</span>
                              <span className="text-xs text-muted-foreground">
                                ({(file.size / 1024).toFixed(1)} KB)
                              </span>
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => removeFile(index)}
                            >
                              <X className="h-4 w-4" />
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {field.type === 'radio' && field.options && (
                  <RadioGroup
                    value={customFields[field.id] === undefined ? "" : customFields[field.id]}
                    onValueChange={(value) => setCustomFields({ ...customFields, [field.id]: value })}
                    className="flex flex-wrap items-center gap-6"
                  >
                    {field.options.map((option) => (
                      <div key={option} className="flex items-center space-x-2">
                        <RadioGroupItem value={option} id={`${field.id}-${option}`} />
                        <Label htmlFor={`${field.id}-${option}`} className="font-normal cursor-pointer">
                          {option}
                        </Label>
                      </div>
                    ))}
                  </RadioGroup>
                )}

                {field.type === 'select' && field.options && (
                  <select
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                    value={customFields[field.id] || ''}
                    onChange={(e) => setCustomFields({ ...customFields, [field.id]: e.target.value })}
                    required={field.required}
                  >
                    <option value="" disabled>{field.placeholder || "Select an option"}</option>
                    {field.options.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                )}
                
                {field.type === 'checkbox' && (
                  <div className="flex items-center space-x-2">
                    <input
                      type="checkbox"
                      id={field.id}
                      className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
                      checked={!!customFields[field.id]}
                      onChange={(e) => setCustomFields({ ...customFields, [field.id]: e.target.checked })}
                    />
                    <Label htmlFor={field.id} className="font-normal cursor-pointer">
                      {field.placeholder || field.label}
                    </Label>
                  </div>
                )}
              </div>
            ))}
            
          </div>

          <Button type="submit" className="w-full" disabled={loading || uploadingFiles}>
            {loading || uploadingFiles ? (
              <>
                <Clock className="h-4 w-4 mr-2 animate-spin" />
                {uploadingFiles ? 'Uploading files...' : 'Submitting...'}
              </>
            ) : (
              <>
                <Send className="h-4 w-4 mr-2" />
                Submit for Review
              </>
            )}
          </Button>
        </form>}

        {/* Past Submissions */}
        {sprint.submissions && sprint.submissions.length > 0 && (
          <div className="mt-8 pt-8 border-t">
            <h3 className="font-semibold mb-4">Community Submissions</h3>
            <div className="max-h-[500px] overflow-y-auto pr-2 custom-scrollbar">
              <div className="space-y-3">
                {sprint.submissions.map((sub) => (
                  <div key={sub.id} className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
                    <div className="flex items-center gap-3">
                      <Avatar className="h-8 w-8">
                        <AvatarImage src={sub.userAvatar} />
                        <AvatarFallback>{sub.userName.charAt(0)}</AvatarFallback>
                      </Avatar>
                      <div>
                        <p className="font-medium text-sm">{sub.userName}</p>
                        <p className="text-xs text-muted-foreground">
                          {format(parseISO(sub.submittedAt), 'MMM d, yyyy')}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {sub.blogUrl && (
                        <a 
                          href={sub.blogUrl} 
                          target="_blank" 
                          rel="noopener noreferrer"
                          className="text-primary hover:underline"
                        >
                          <FileText className="h-4 w-4" />
                        </a>
                      )}
                      {sub.githubUrl && (
                        <a 
                          href={sub.githubUrl} 
                          target="_blank" 
                          rel="noopener noreferrer"
                          className="text-primary hover:underline"
                        >
                          <Github className="h-4 w-4" />
                        </a>
                      )}
                      <Badge variant={sub.status === 'approved' ? 'default' : 'secondary'}>
                        {sub.status === 'approved' ? `+${sub.points} pts` : sub.status}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Confirms joining. The member's profile already holds their details, so nothing is asked again. */
function JoinSprintDialog({ sprint, open, onOpenChange, onSuccess }: { 
  sprint: Sprint; 
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
}) {
  const { user } = useAuth();
  const [loading, setLoading] = useState(false);

  const handleJoin = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const result = await registerForSprint(sprint.id, user.id);
      toast.success(result.alreadyRegistered ? 'You are already in this sprint' : `You're in ${sprint.title}`);
      onOpenChange(false);
      onSuccess?.();
    } catch (error) {
      console.error('Registration error:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to join sprint');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{user?.meetupVerified ? `Join ${sprint.title}` : 'Verify your Meetup membership first'}</DialogTitle>
          <DialogDescription>
            {user?.meetupVerified
              ? "You'll be able to open the sessions, take part in the discussion and submit your work for points."
              : 'You only do this once. It takes a minute, earns you 100 points, and brings you back to this sprint.'}
          </DialogDescription>
        </DialogHeader>
        {user?.meetupVerified ? (
          <Button onClick={handleJoin} disabled={loading}>
            {loading ? <Clock className="h-4 w-4 mr-2 animate-spin" /> : <Rocket className="h-4 w-4 mr-2" />}
            {loading ? 'Joining...' : 'Join sprint'}
          </Button>
        ) : (
          <Button asChild>
            <Link to={verifyMeetupHref(sprintPath(sprint.title, sprint.id))}>Verify membership</Link>
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SprintDetail({ sprint: initialSprint, onBack, defaultTab = 'sessions' }: { sprint: Sprint; onBack: () => void; defaultTab?: string }) {
  const { user, isAuthenticated } = useAuth();
  const [expandedSession, setExpandedSession] = useState<string | null>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [joinDialogOpen, setJoinDialogOpen] = useState(false);
  const [sprint, setSprint] = useState<Sprint>(initialSprint);
  const [meetupSessions, setMeetupSessions] = useState<Meetup[]>([]);
  const [loadingMeetups, setLoadingMeetups] = useState(true);
  const [linkedHackathons, setLinkedHackathons] = useState<Hackathon[]>([]);
  const isRegistered = user && sprint.registeredUsers && Array.isArray(sprint.registeredUsers) && sprint.registeredUsers.includes(user.id);
  const hasEnded = sprint.status === 'completed';

  // Asked before the form opens, not after it is filled in.
  const openJoin = () => {
    if (isAuthenticated) setJoinDialogOpen(true);
    else navigate(authHref('/login', sprintPath(sprint.title, sprint.id)));
  };

  // Refresh sprint data
  const refreshSprint = async () => {
    try {
      const updatedSprint = await getSprint(sprint.id);
      setSprint(updatedSprint);
      queryClient.invalidateQueries({ queryKey: ['sprint-summaries'] });
    } catch (error) {
      console.error('Error refreshing sprint:', error);
    }
  };

  // Fetch meetup sessions linked to this sprint
  const fetchMeetupSessions = async () => {
    setLoadingMeetups(true);
    try {
      const meetups = await getMeetupsBySprint(sprint.id);
      setMeetupSessions(meetups);
    } catch (error) {
      console.error('Error fetching meetup sessions:', error);
      setMeetupSessions([]);
    } finally {
      setLoadingMeetups(false);
    }
  };

  useEffect(() => {
    fetchMeetupSessions();
  }, [sprint.id]);

  // Surface any hackathon running under this sprint
  useEffect(() => {
    getHackathonsBySprint(sprint.id)
      .then(list => setLinkedHackathons(list.filter(h => h.status !== 'draft')))
      .catch(() => setLinkedHackathons([]));
  }, [sprint.id]);

  // The list leaves out submissions, so the full sprint is loaded here.
  useEffect(() => {
    getSprint(sprint.id).then(setSprint).catch((error) => console.error('Error loading sprint:', error));
  }, [sprint.id]);

  return (
    <motion.div 
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="space-y-8"
    >
      {/* Header */}
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={onBack}>← Back</Button>
        <div className="ml-auto">
          <ShareButton data={generateSprintShare(sprint.title, sprint.id)} />
        </div>
      </div>

      <div className="glass-card p-6 md:p-8 rounded-lg">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-bold">{sprint.title}</h1>
          {hasEnded && <Badge variant="secondary">Ended</Badge>}
        </div>
        <p className="text-muted-foreground mb-6">{sprint.description}</p>
        
        <div className="flex flex-wrap gap-6 text-sm">
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-primary" />
            <span>
              {format(parseISO(sprint.startDate), 'MMM d')} - {format(parseISO(sprint.endDate), 'MMM d, yyyy')}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-primary" />
            <span>{countOf(participantsOf(sprint), 'participant')}</span>
          </div>
          {sprint.githubRepo && (
            <a 
              href={sprint.githubRepo} 
              target="_blank" 
              rel="noopener noreferrer"
              className="flex items-center gap-2 text-primary hover:underline"
            >
              <Github className="h-4 w-4" />
              Starter Code
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>

      </div>

      <JoinSprintDialog 
        sprint={sprint} 
        open={joinDialogOpen} 
        onOpenChange={setJoinDialogOpen}
        onSuccess={refreshSprint}
      />

      {/* Hackathons running under this sprint */}
      {linkedHackathons.length > 0 && (
        <div className="space-y-3">
          {linkedHackathons.map((hackathon) => (
            <Link key={hackathon.id} to={`/hackathons/${hackathon.id}`} className="block group">
              <Card className="glass-card border-primary/30 transition-all group-hover:border-primary/60">
                <CardContent className="p-5 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className="gap-1 text-[10px] border-primary/30 text-primary">
                        <Trophy className="h-3 w-3" />
                        Hackathon
                      </Badge>
                      <h3 className="font-semibold">{hackathon.title}</h3>
                    </div>
                    <p className="text-sm text-muted-foreground line-clamp-1">
                      {hackathon.description}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" className="gap-2 shrink-0">
                    {hackathon.status === 'completed' || hackathon.status === 'judging' ? 'View hackathon' : 'Take part'}
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}

      <Tabs defaultValue={defaultTab} className="space-y-6">
        <TabsList className="grid w-full grid-cols-3 max-w-lg">
          <TabsTrigger value="sessions">Sessions</TabsTrigger>
          <TabsTrigger value="forum">Discussion</TabsTrigger>
          <TabsTrigger value="submit">Submit</TabsTrigger>
        </TabsList>

        {/* Sessions Tab */}
        <TabsContent value="sessions">
          {/* A finished sprint's sessions are open to everyone. */}
          {!isRegistered && !hasEnded ? (
            <Card className="glass-card">
              <CardContent className="p-12 text-center">
                <Rocket className="h-16 w-16 mx-auto mb-4 text-muted-foreground" />
                <h3 className="text-xl font-semibold mb-2">Join Sprint to View Sessions</h3>
                <p className="text-muted-foreground mb-6">
                  Register to access sessions, discussions, and submit your work
                </p>
                <Button size="lg" onClick={openJoin} className="gap-2">
                  <Rocket className="h-4 w-4" />
                  Join Sprint
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              {/* Meetup-based Sessions */}
              {loadingMeetups ? (
                <Card className="glass-card">
                  <CardContent className="p-8 text-center">
                    <Clock className="h-8 w-8 animate-spin mx-auto mb-4 text-muted-foreground" />
                    <p className="text-muted-foreground">Loading sessions...</p>
                  </CardContent>
                </Card>
              ) : meetupSessions.length > 0 ? (
                meetupSessions.map((meetup) => (
                  <Link key={meetup.id} to={`/meetups?id=${meetup.id}`} className="block">
                    <Card className="glass-card hover:shadow-lg transition-shadow cursor-pointer">
                      <CardContent className="p-6">
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex-1">
                            <div className="flex items-center gap-3 mb-3">
                              <h3 className="text-xl font-semibold">{meetup.title}</h3>
                              <Badge variant="outline">
                                <Rocket className="h-3 w-3 mr-1" />
                                Sprint Session
                              </Badge>
                            </div>
                            <p className="text-muted-foreground mb-4">{meetup.description}</p>
                            <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
                              <div className="flex items-center gap-2">
                                <Calendar className="h-4 w-4" />
                                {format(parseISO(meetup.date), 'EEEE, MMM d, yyyy')}
                              </div>
                              <div className="flex items-center gap-2">
                                <Clock className="h-4 w-4" />
                                {formatTime(meetup.time)}
                              </div>
                              {meetup.speakers && meetup.speakers.length > 0 && (
                                <div className="flex items-center gap-2">
                                  <Users className="h-4 w-4" />
                                  {meetup.speakers.map(s => s.name).join(', ')}
                                </div>
                              )}
                            </div>
                          </div>
                          {meetup.image && (
                            <div className="w-32 h-32 rounded-lg overflow-hidden flex-shrink-0">
                              <img loading="lazy" 
                                src={meetup.image} 
                                alt={meetup.title}
                                className="w-full h-full object-cover"
                                onError={(e) => {
                                  (e.target as HTMLImageElement).style.display = 'none';
                                }}
                              />
                            </div>
                          )}
                        </div>
                        <div className="mt-4 pt-4 border-t">
                          <Button variant="outline" className="gap-2">
                            View Details
                            <ChevronRight className="h-4 w-4" />
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  </Link>
                ))
              ) : (
                <Card className="glass-card">
                  <CardContent className="p-8 text-center">
                    <Video className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                    <p className="text-muted-foreground">No sessions scheduled yet!</p>
                    <p className="text-sm text-muted-foreground mt-2">Sessions will be announced soon.</p>
                  </CardContent>
                </Card>
              )}
            </div>
          )}
        </TabsContent>

        {/* Forum Tab */}
        <TabsContent value="forum">
          {!isRegistered ? (
            <Card className="glass-card">
              <CardContent className="p-12 text-center">
                <MessageSquare className="h-16 w-16 mx-auto mb-4 text-muted-foreground" />
                <h3 className="text-xl font-semibold mb-2">Join Sprint to Access Discussions</h3>
                <p className="text-muted-foreground mb-6">
                  Register for this sprint to participate in discussions and connect with other learners
                </p>
                <Button size="lg" onClick={openJoin} className="gap-2">
                  <Rocket className="h-4 w-4" />
                  Join Sprint
                </Button>
              </CardContent>
            </Card>
          ) : (
            <DiscussionForum sprintId={sprint.id} />
          )}
        </TabsContent>

        {/* Submit Tab */}
        <TabsContent value="submit">
          {!isRegistered ? (
            <Card className="glass-card">
              <CardContent className="p-12 text-center">
                <Send className="h-16 w-16 mx-auto mb-4 text-muted-foreground" />
                <h3 className="text-xl font-semibold mb-2">Join Sprint to Submit Work</h3>
                <p className="text-muted-foreground mb-6">
                  Register for this sprint to submit your projects and earn points
                </p>
                <Button size="lg" onClick={openJoin} className="gap-2">
                  <Rocket className="h-4 w-4" />
                  Join Sprint
                </Button>
              </CardContent>
            </Card>
          ) : (
            <SubmitWorkForm sprint={sprint} onSuccess={refreshSprint} />
          )}
        </TabsContent>
      </Tabs>
    </motion.div>
  );
}

export default function SkillSprint() {
  const { sprintId: routeSprintId } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();

  const { data: sprints = [], isLoading: loading, isError, refetch } = useQuery({
    queryKey: ['sprint-summaries'],
    queryFn: getSprintSummaries,
  });
  // Same cache key as the Meetups page. One request covers every sprint's sessions.
  const { data: meetups = [] } = useQuery({ queryKey: ['meetups'], queryFn: () => getMeetups() });
  const sessionCount = (sprintId: string) => meetups.filter((m) => m.sprintId === sprintId).length;

  // The address decides which sprint is open, so shared links and the back
  // button both work. Older links use ?sprint= or ?id=.
  const slugOrId = routeSprintId || params.get('sprint') || params.get('id');
  const selectedSprint = slugOrId
    ? sprints.find((s) => matchesSprintSlug(slugOrId, s.title, s.id)) || sprints.find((s) => s.id === slugOrId)
    : undefined;
  const defaultTab = params.get('post') || params.get('reply') ? 'forum' : 'sessions';
  const openSprint = (sprint: SprintSummary) => navigate(sprintPath(sprint.title, sprint.id));

  const activeSprints = sprints.filter((s) => s.status === 'active');
  const upcomingSprints = sprints.filter((s) => s.status === 'upcoming');
  const completedSprints = sprints.filter((s) => s.status === 'completed');

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      
      <main className="flex-1 container mx-auto px-4 py-8">
        {loading ? (
          <div className="text-center py-12">
            <Clock className="h-8 w-8 animate-spin mx-auto mb-4 text-muted-foreground" />
            <p className="text-muted-foreground">Loading sprints...</p>
          </div>
        ) : isError ? (
          <div className="text-center py-12">
            <p className="text-muted-foreground mb-4">The sprints couldn't be loaded.</p>
            <Button variant="outline" onClick={() => refetch()}>Try again</Button>
          </div>
        ) : (
          <AnimatePresence mode="wait">
            {selectedSprint ? (
              <SprintDetail 
                key={selectedSprint.id}
                sprint={{ ...selectedSprint, submissions: [] }}
                onBack={() => navigate('/skill-sprint')}
                defaultTab={defaultTab}
              />
            ) : (
              <motion.div
                key="list"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
              >
              {/* Hero */}
              <motion.div 
                className="text-center mb-12"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5 }}
              >
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-primary/10 text-primary text-sm font-medium mb-4">
                  <Rocket className="h-4 w-4" />
                  Monthly Hands-on Challenges
                </div>
                <h1 className="text-3xl md:text-4xl font-bold mb-4">Builders Skill Sprint</h1>
                <p className="text-muted-foreground max-w-2xl mx-auto">
                  Each month, dive into a specific AWS theme with virtual sessions, hands-on challenges, 
                  and a supportive community. Build real projects and earn points!
                </p>
              </motion.div>

              {activeSprints.length === 0 && upcomingSprints.length === 0 && (
                <NextEventNotice className="mb-12" title="Our next sprint isn't announced yet" />
              )}

              {/* Active Sprints */}
              {activeSprints.length > 0 && (
                <section className="mb-12">
                  <h2 className="text-2xl font-bold mb-6 flex items-center gap-2">
                    <span className="w-3 h-3 rounded-full bg-green-500 animate-pulse" />
                    Active Sprint
                  </h2>
                  <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
                    {activeSprints.map((sprint, index) => (
                      <motion.div
                        key={sprint.id}
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: index * 0.1 }}
                      >
                        <SprintCard 
                          sprint={sprint}
                          sessionCount={sessionCount(sprint.id)}
                          onSelect={() => openSprint(sprint)}
                        />
                      </motion.div>
                    ))}
                  </div>
                </section>
              )}

              {/* Upcoming Sprints */}
              {upcomingSprints.length > 0 && (
                <section className="mb-12">
                  <h2 className="text-2xl font-bold mb-6">Upcoming Sprints</h2>
                  <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
                    {upcomingSprints.map((sprint, index) => (
                      <motion.div
                        key={sprint.id}
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: index * 0.1 }}
                      >
                        <SprintCard 
                          sprint={sprint}
                          sessionCount={sessionCount(sprint.id)}
                          onSelect={() => openSprint(sprint)}
                        />
                      </motion.div>
                    ))}
                  </div>
                </section>
              )}

              {/* Completed Sprints */}
              {completedSprints.length > 0 && (
                <section>
                  <h2 className="text-2xl font-bold mb-6">Past Sprints</h2>
                  <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
                    {completedSprints.map((sprint, index) => (
                      <motion.div
                        key={sprint.id}
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: index * 0.1 }}
                      >
                        <SprintCard 
                          sprint={sprint}
                          sessionCount={sessionCount(sprint.id)}
                          onSelect={() => openSprint(sprint)}
                        />
                      </motion.div>
                    ))}
                  </div>
                </section>
              )}
            </motion.div>
          )}
        </AnimatePresence>
        )}
      </main>

      <Footer />
    </div>
  );
}
