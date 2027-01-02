import { useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Loader2, Send, Sparkles, Trash2, Undo2, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { uploadFileToS3 } from '@/lib/s3Upload';
import {
  CHANNELS, CHANNEL_IDS, MAX_IMAGES, addSocialComment, createSocialPost, deleteSocialPost, formatIst, fromIst,
  getSocialPost, istDate, istTime, missingForReview, rewriteSocialText, rewritingChannel, runSocialAction, updateSocialPost,
  type SocialAction, type SocialChannel, type SocialImage, type SocialPost, type SocialPostInput,
} from '@/lib/social';
import { StatusBadge } from './status';
import { confirmAction } from '@/lib/confirm';

const MAX_IMAGE_MB = 8;
const IMAGE_TYPES = ['image/jpeg', 'image/png'];
const DEFAULT_TIME = '10:00';

const HISTORY_LABELS: Record<string, string> = {
  created: 'created the post',
  edited: 'edited the post',
  edited_after_approval: 'edited it after approval, so it went back to review',
  submitted: 'sent it for review',
  approved: 'marked it good to go',
  changes_requested: 'asked for changes',
  published: 'marked it as posted',
  unpublished: 'marked it as not posted',
  rewrite_requested: 'asked the agent for a rewrite',
  rewritten: 'rewrote a text',
  rewrite_failed: 'could not finish the rewrite',
  redrafted: 'wrote it again because the event changed',
  event_changed: 'noticed that the event changed',
  poster_changed: 'added the new event poster',
};

interface Form extends Omit<SocialPostInput, 'scheduledAt'> {
  date: string;
  time: string;
}

function toForm(post: SocialPost | null, initialDate?: string): Form {
  return {
    title: post?.title || '',
    channels: post?.channels || [...CHANNEL_IDS],
    captions: {
      whatsapp: post?.captions.whatsapp || '',
      linkedin: post?.captions.linkedin || '',
      instagram: post?.captions.instagram || '',
    },
    images: post?.images || [],
    tagNotes: post?.tagNotes || '',
    date: post?.scheduledAt ? istDate(post.scheduledAt) : post ? '' : initialDate || '',
    time: post?.scheduledAt ? istTime(post.scheduledAt) : DEFAULT_TIME,
  };
}

function toInput({ date, time, ...rest }: Form): SocialPostInput {
  return { ...rest, scheduledAt: date && time ? fromIst(date, time) : null };
}

interface Props {
  /** null for a new post. */
  post: SocialPost | null;
  initialDate?: string;
  isLead: boolean;
  onChanged: (post: SocialPost) => void;
  onDeleted: (id: string) => void;
  onClose: () => void;
}

export function SocialPostDialog({ post, initialDate, isLead, onChanged, onDeleted, onClose }: Props) {
  const [form, setForm] = useState(() => toForm(post, initialDate));
  const [saved, setSaved] = useState(form);
  const [busy, setBusy] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [links, setLinks] = useState<SocialPost['links']>({});
  const [rewriteFor, setRewriteFor] = useState<SocialChannel | null>(null);
  const [rewriteNote, setRewriteNote] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  const status = post?.status || 'draft';
  const locked = status === 'published';
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const missing = missingForReview(toInput(form));
  const canDelete = !!post && (isLead || status === 'draft' || status === 'changes_requested');
  const set = (changes: Partial<Form>) => setForm((f) => ({ ...f, ...changes }));

  /** One thing at a time, with errors shown rather than lost. */
  const run = async (name: string, task: () => Promise<void>) => {
    setBusy(name);
    try {
      await task();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const accept = (next: SocialPost) => {
    const nextForm = toForm(next);
    setForm(nextForm);
    setSaved(nextForm);
    onChanged(next);
  };

  // The agent takes a few seconds, so look for its text until it arrives.
  const rewriting = rewritingChannel(post);
  const rewriteId = rewriting && post?.agent?.rewriting?.id;
  useEffect(() => {
    if (!post || !rewriteId) return;
    const timer = setInterval(async () => {
      try {
        const next = await getSocialPost(post.id);
        if (next.agent?.rewriting?.id === rewriteId && rewritingChannel(next)) return;
        clearInterval(timer);
        accept(next);
        if (next.history.at(-1)?.action === 'rewritten') toast.success('The new text is ready');
        else toast.error('The agent could not rewrite it. Please try again.');
      } catch { /* the next look may work */ }
    }, 3000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post?.id, rewriteId]);

  const waiting = !!busy || !!rewriting;

  const save = async (): Promise<SocialPost> => {
    const next = post ? await updateSocialPost(post, toInput(form)) : await createSocialPost(toInput(form));
    accept(next);
    return next;
  };

  const handleSave = () => run('save', async () => {
    const wasApproved = status === 'approved';
    const next = await save();
    toast.success(wasApproved && next.status === 'in_review' ? 'Saved. It needs to be reviewed again.' : 'Saved');
  });

  const act = (action: SocialAction, message: string, extra?: { comment?: string; links?: SocialPost['links'] }) =>
    run(action, async () => {
      // Sending for review or approving covers what is on screen, so save it first.
      const current = dirty || !post ? await save() : post;
      accept(await runSocialAction(current, action, extra));
      toast.success(message);
    });

  const handleRewrite = (channel: SocialChannel) => run('rewrite', async () => {
    const current = dirty ? await save() : post!;
    try {
      accept(await rewriteSocialText(current, channel, rewriteNote));
      setRewriteFor(null);
      setRewriteNote('');
    } catch (error) {
      accept(await getSocialPost(current.id)); // the failed try changed the version
      throw error;
    }
  });

  const handleRequestChanges = () => {
    if (!comment.trim()) {
      toast.error('Write what needs to change in the comment box first.');
      return;
    }
    run('request-changes', async () => {
      accept(await runSocialAction(post!, 'request-changes', { comment }));
      setComment('');
      toast.success('Sent back with your comment');
    });
  };

  const handleComment = () => run('comment', async () => {
    onChanged(await addSocialComment(post!.id, comment));
    setComment('');
  });

  const handleDelete = async () => {
    if (!await confirmAction({ title: `Delete "${post!.title}"?`, description: "This can't be undone.", confirmLabel: 'Delete', destructive: true })) return;
    run('delete', async () => {
      await deleteSocialPost(post!);
      toast.success('Post deleted');
      onDeleted(post!.id);
    });
  };

  const handleFiles = (files: File[]) => run('upload', async () => {
    const room = MAX_IMAGES - form.images.length;
    if (files.length > room) toast.error(`A post can have at most ${MAX_IMAGES} images.`);
    const usable = files.slice(0, room).filter((file) => {
      const problem = !IMAGE_TYPES.includes(file.type) ? 'is not a JPG or PNG'
        : file.size > MAX_IMAGE_MB * 1024 * 1024 ? `is larger than ${MAX_IMAGE_MB} MB` : null;
      if (problem) toast.error(`${file.name} ${problem}.`);
      return !problem;
    });
    const results = await Promise.allSettled(usable.map((file) => uploadFileToS3(file, 'meetup-posters')));
    const added: SocialImage[] = results.flatMap((r) => (r.status === 'fulfilled' ? [{ url: r.value, alt: '' }] : []));
    if (added.length) setForm((f) => ({ ...f, images: [...f.images, ...added] }));
    results.forEach((r, i) => {
      if (r.status === 'rejected') toast.error(`${usable[i].name}: ${r.reason instanceof Error ? r.reason.message : 'could not be uploaded.'}`);
    });
  });

  const setImageAlt = (index: number, alt: string) =>
    set({ images: form.images.map((image, i) => (i === index ? { ...image, alt } : image)) });

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success('Copied');
    } catch {
      toast.error('Could not copy. Select the text and copy it instead.');
    }
  };

  const handleClose = async () => {
    if (busy) return;
    if ((dirty || comment.trim()) && !await confirmAction({ title: 'Close without saving your changes?', confirmLabel: 'Close without saving', cancelLabel: 'Keep editing', destructive: true })) return;
    onClose();
  };

  const spinner = (name: string, icon: React.ReactNode) =>
    busy === name ? <Loader2 className="h-4 w-4 animate-spin" /> : icon;

  return (
    <Dialog open onOpenChange={(isOpen) => { if (!isOpen) handleClose(); }}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2 pr-8">
            {post ? 'Post' : 'New post'} <StatusBadge status={status} />
          </DialogTitle>
          <DialogDescription>
            {status === 'approved' && post?.approvedBy
              ? `${post.approvedBy.name} marked this good to go. Changing the content or time sends it back to review.`
              : status === 'published' && post?.publishedAt
                ? `Marked as posted by ${post.publishedBy?.name} on ${formatIst(post.publishedAt)}.`
                : post?.agent
                  ? `Drafted by the agent for ${post.agent.meetupTitle}. Only posts a main lead marks good to go can be posted.`
                  : 'Only posts a main lead marks good to go can be posted.'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <fieldset disabled={locked || !!busy || !!rewriting} className="min-w-0 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="social-title">Title (only your team sees this)</Label>
              <Input id="social-title" value={form.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="social-date">Date</Label>
                <Input id="social-date" type="date" value={form.date} onChange={(e) => set({ date: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="social-time">Time (IST)</Label>
                <Input id="social-time" type="time" value={form.time} onChange={(e) => set({ time: e.target.value })} />
              </div>
            </div>

            <div className="flex flex-wrap gap-4">
              {CHANNEL_IDS.map((id) => (
                <div key={id} className="flex items-center gap-2">
                  <Checkbox
                    id={`social-${id}`} checked={form.channels.includes(id)}
                    onCheckedChange={(on) => set({ channels: CHANNEL_IDS.filter((c) => (c === id ? on === true : form.channels.includes(c))) })}
                  />
                  <Label htmlFor={`social-${id}`}>{CHANNELS[id].label}</Label>
                </div>
              ))}
            </div>

            {CHANNEL_IDS.filter((id) => form.channels.includes(id)).map((id) => (
              <div key={id} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor={`social-text-${id}`}>{CHANNELS[id].label} text</Label>
                  <span className="text-xs text-muted-foreground">{form.captions[id].length} / {CHANNELS[id].maxText}</span>
                </div>
                <Textarea
                  id={`social-text-${id}`} rows={6} maxLength={CHANNELS[id].maxText} value={form.captions[id]}
                  onChange={(e) => set({ captions: { ...form.captions, [id]: e.target.value } })}
                />
                {!locked && !!post?.agent?.checks[id]?.length && (
                  <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
                    <p className="font-medium">Check before approving</p>
                    <ul className="list-disc space-y-0.5 pl-4">
                      {post.agent.checks[id]!.map((c, i) => <li key={i}>{c}</li>)}
                    </ul>
                  </div>
                )}
                {id === 'whatsapp' && !locked && post?.agent?.personalLine && !form.captions.whatsapp.includes(post.agent.personalLine) && (
                  <div className="flex items-start justify-between gap-3 text-xs text-muted-foreground">
                    <span>Personal line to adapt: “{post.agent.personalLine}”</span>
                    <Button
                      type="button" variant="link" size="sm" className="h-auto shrink-0 p-0 text-xs"
                      onClick={() => set({ captions: { ...form.captions, whatsapp: `${post.agent!.personalLine}\n\n${form.captions.whatsapp}` } })}
                    >
                      Add on top
                    </Button>
                  </div>
                )}
                {!locked && post?.agent && post.channels.includes(id) && (rewriting === id ? (
                  <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> The agent is writing a new version. This takes about 15 seconds.
                  </p>
                ) : rewriteFor === id ? (
                  <div className="flex gap-2">
                    <Input
                      className="h-9" maxLength={500} value={rewriteNote} aria-label={`What to change in the ${CHANNELS[id].label} text`}
                      placeholder="What should change? (optional)" onChange={(e) => setRewriteNote(e.target.value)}
                    />
                    <Button type="button" size="sm" className="shrink-0 gap-2" onClick={() => handleRewrite(id)}>
                      {spinner('rewrite', <Sparkles className="h-3.5 w-3.5" />)} Rewrite
                    </Button>
                    <Button type="button" size="sm" variant="ghost" className="shrink-0" onClick={() => setRewriteFor(null)}>Cancel</Button>
                  </div>
                ) : (
                  <Button
                    type="button" variant="link" size="sm" className="h-auto gap-1.5 p-0"
                    onClick={() => { setRewriteFor(id); setRewriteNote(''); }}
                  >
                    <Sparkles className="h-3.5 w-3.5" /> Rewrite with the agent
                  </Button>
                ))}
                {id === 'instagram' && form.channels.includes('linkedin') && form.captions.linkedin && !form.captions.instagram && (
                  <Button
                    type="button" variant="link" size="sm" className="h-auto p-0"
                    onClick={() => set({ captions: { ...form.captions, instagram: form.captions.linkedin.slice(0, CHANNELS.instagram.maxText) } })}
                  >
                    Use the LinkedIn text
                  </Button>
                )}
              </div>
            ))}

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label>Images ({form.images.length} / {MAX_IMAGES})</Label>
                <Button
                  type="button" variant="outline" size="sm" className="gap-2"
                  disabled={form.images.length >= MAX_IMAGES} onClick={() => fileInput.current?.click()}
                >
                  {spinner('upload', <Upload className="h-4 w-4" />)} Upload
                </Button>
                <input
                  ref={fileInput} type="file" accept={IMAGE_TYPES.join(',')} multiple className="hidden" aria-label="Upload images"
                  onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    e.target.value = '';
                    if (files.length) handleFiles(files);
                  }}
                />
              </div>
              {form.images.map((image, i) => (
                <div key={image.url} className="flex items-center gap-3 rounded-lg border p-2">
                  <a href={image.url} target="_blank" rel="noopener noreferrer" className="shrink-0" aria-label={`Open image ${i + 1}`}>
                    <img src={image.url} alt={image.alt} className="h-14 w-14 rounded object-cover" />
                  </a>
                  <Input
                    value={image.alt} maxLength={1000} aria-label={`Description of image ${i + 1}`}
                    placeholder="Describe it for people who can't see it" onChange={(e) => setImageAlt(i, e.target.value)}
                  />
                  <Button
                    type="button" variant="ghost" size="icon" className="shrink-0" aria-label={`Remove image ${i + 1}`}
                    onClick={() => set({ images: form.images.filter((_, n) => n !== i) })}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              {form.images.length === 0 && <p className="text-xs text-muted-foreground">JPG or PNG, up to {MAX_IMAGE_MB} MB each. Instagram needs at least one.</p>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="social-tags">People to tag</Label>
              <Textarea
                id="social-tags" rows={2} maxLength={1000} value={form.tagNotes} onChange={(e) => set({ tagNotes: e.target.value })}
                placeholder="Names, LinkedIn profiles or Instagram handles. Whoever posts adds the tags."
              />
            </div>
          </fieldset>

          <div className="min-w-0 space-y-5">
            <div className="space-y-2 rounded-lg border p-3">
              {!locked && (
                <Button className="w-full" variant="outline" disabled={waiting || !form.title.trim() || (!!post && !dirty)} onClick={handleSave}>
                  {spinner('save', null)} {post ? 'Save changes' : 'Save draft'}
                </Button>
              )}
              {(status === 'draft' || status === 'changes_requested') && (
                <Button
                  className="w-full gap-2" variant={isLead ? 'outline' : 'default'}
                  disabled={waiting || !form.title.trim() || missing.length > 0}
                  onClick={() => act('submit', 'Sent for review')}
                >
                  {spinner('submit', <Send className="h-4 w-4" />)} Send for review
                </Button>
              )}
              {isLead && !locked && status !== 'approved' && (
                <Button
                  className="w-full gap-2" disabled={waiting || !form.title.trim() || missing.length > 0}
                  onClick={() => act('approve', 'Marked good to go')}
                >
                  {spinner('approve', <Check className="h-4 w-4" />)} Good to go
                </Button>
              )}
              {!locked && (missing.length > 0 || !form.title.trim()) && (
                <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                  {!form.title.trim() && <li>Give the post a title.</li>}
                  {missing.map((m) => <li key={m}>{m}</li>)}
                </ul>
              )}
              {status === 'in_review' && !isLead && <p className="text-xs text-muted-foreground">Waiting for a main lead to review.</p>}

              {status === 'approved' && post && (
                <div className="space-y-2 border-t pt-3">
                  <p className="text-sm font-medium">Post it, then mark it here</p>
                  {post.channels.map((id) => (
                    <div key={id} className="flex gap-2">
                      <Button type="button" variant="outline" size="sm" className="shrink-0 gap-2" onClick={() => copy(post.captions[id])}>
                        <Copy className="h-3.5 w-3.5" /> {CHANNELS[id].label} text
                      </Button>
                      {id !== 'whatsapp' && <Input
                        className="h-9" type="url" placeholder="Link (optional)" aria-label={`${CHANNELS[id].label} post link`}
                        value={links[id] || ''} onChange={(e) => setLinks({ ...links, [id]: e.target.value })}
                      />}
                    </div>
                  ))}
                  <Button
                    className="w-full" variant={isLead ? 'outline' : 'default'} disabled={waiting || dirty}
                    onClick={() => act('publish', 'Marked as posted', { links })}
                  >
                    {spinner('publish', null)} Mark as posted
                  </Button>
                  {dirty && <p className="text-xs text-muted-foreground">Save or undo your changes first.</p>}
                </div>
              )}

              {locked && post && (
                <>
                  {post.channels.filter((id) => post.links[id]).map((id) => (
                    <a key={id} href={post.links[id]} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 text-sm text-primary hover:underline">
                      <ExternalLink className="h-4 w-4" /> View on {CHANNELS[id].label}
                    </a>
                  ))}
                  <Button className="w-full gap-2" variant="outline" disabled={waiting} onClick={() => act('unpublish', 'Moved back to good to go')}>
                    {spinner('unpublish', <Undo2 className="h-4 w-4" />)} Not posted yet
                  </Button>
                </>
              )}
              {canDelete && (
                <Button className="w-full gap-2 text-destructive hover:text-destructive" variant="ghost" disabled={waiting} onClick={handleDelete}>
                  {spinner('delete', <Trash2 className="h-4 w-4" />)} Delete
                </Button>
              )}
            </div>

            {post && (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold">Comments ({post.comments.length})</h3>
                {post.comments.length > 0 && (
                  <ul className="max-h-64 space-y-2 overflow-y-auto">
                    {post.comments.map((c) => (
                      <li key={c.id} className={`rounded-lg p-2.5 text-sm ${c.kind === 'changes_requested' ? 'border border-red-500/30 bg-red-500/10' : 'bg-muted/60'}`}>
                        <p className="text-xs text-muted-foreground">
                          <span className="font-medium text-foreground">{c.by.name}</span>
                          {c.kind === 'changes_requested' ? ' asked for changes' : ''}, {formatIst(c.at)}
                        </p>
                        <p className="whitespace-pre-wrap break-words">{c.text}</p>
                      </li>
                    ))}
                  </ul>
                )}
                <Textarea
                  rows={3} maxLength={2000} value={comment} aria-label="Comment" onChange={(e) => setComment(e.target.value)}
                  placeholder={isLead ? 'Comment, or say what needs to change' : 'Write a comment'}
                />
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" className="gap-2" disabled={waiting || !comment.trim()} onClick={handleComment}>
                    {spinner('comment', null)} Comment
                  </Button>
                  {isLead && (status === 'in_review' || status === 'approved') && (
                    <Button size="sm" variant="destructive" className="gap-2" disabled={waiting || dirty} onClick={handleRequestChanges}>
                      {spinner('request-changes', null)} Request changes
                    </Button>
                  )}
                </div>
              </div>
            )}

            {post && (
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer">History</summary>
                <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto">
                  {[...post.history].reverse().map((h, i) => (
                    <li key={`${h.at}-${i}`}>{formatIst(h.at)}: {h.by.name} {HISTORY_LABELS[h.action] || h.action}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
