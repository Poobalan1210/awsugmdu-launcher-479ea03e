import { useState, useEffect, useMemo, useRef } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Header } from '@/components/layout/Header';
import { Footer } from '@/components/layout/Footer';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { RichText } from '@/components/ui/rich-text';
import { RichTextEditor } from '@/components/ui/rich-text-editor';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Award, Users, Calendar, ArrowRight, MessageSquare, Send, ThumbsUp, Pin, PinOff, Video, Clock, ChevronDown, Crown, ArrowLeft, Link2, Trash2, Bot, Briefcase } from 'lucide-react';
import { toast } from 'sonner';
import type { Circle } from '@/lib/circles';
import { format, parseISO } from 'date-fns';
import { normalizeUrl } from '@/lib/utils';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { useAuth } from '@/contexts/AuthContext';
import { getMeetupsByCertificationGroup } from '@/lib/meetups';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { listCircles, joinCircle, postGroupMessage, getCircle, addMessageReply, toggleMessageLike, toggleReplyLike, groupAgentPostsByDigest, updateGroupMessage, updateMessageReply, deleteGroupMessage, deleteMessageReply } from '@/lib/circles';
import { AddJobDialog } from '@/components/circles/AddJobDialog';
import { authHref } from '@/lib/redirect';
import { confirmAction } from '@/lib/confirm';
import { membersQuery } from '@/lib/userProfile';
import { profilePath } from '@/lib/profileSlug';
import { markdownToPlainText } from '@/lib/markdown';

// Pull a human-readable headline from a digest's lead/summary post so the
// collapsed row previews its content instead of repeating the bot name.
function getDigestTitle(leadContent: string): string {
  if (!leadContent) return 'AWS News Digest';
  const lines = leadContent.split('\n').map(l => l.trim()).filter(Boolean);
  for (const line of lines) {
    if (line.startsWith('#')) continue;                       // skip "## 📰 ..." title
    if (line.startsWith('_') && line.endsWith('_')) continue; // skip "_N updates below._"
    return markdownToPlainText(line);                          // strip md emphasis
  }
  return markdownToPlainText(lines[0] || '').replace(/📰/g, '').trim() || 'AWS News Digest';
}

// Relative date for recent digests, absolute for older ones.
function formatDigestDate(dateStr: string): string {
  const d = new Date(dateStr);
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate());
  const diffDays = Math.round((startOfDay(new Date()).getTime() - startOfDay(d).getTime()) / 86400000);
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays} days ago`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function getMonthLabel(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

// Day divider label for the discussion feed (chat-style separators).
function formatDaySeparator(dateStr: string): string {
  const d = new Date(dateStr);
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate());
  const diffDays = Math.round((startOfDay(new Date()).getTime() - startOfDay(d).getTime()) / 86400000);
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

function GroupCard({ group, onSelect }: { group: Circle; onSelect: () => void }) {
  const { user } = useAuth();
  const isOwner = user && group.owners.includes(user.id);
  const isMember = user && group.members.includes(user.id);
  const isAgent = !!group.agentConfig?.enabled;
  const lastRunAt = group.agentConfig?.lastRunAt;

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ y: -5 }}
      transition={{ duration: 0.3 }}
    >
      <Card
        className={`hover-lift cursor-pointer h-full ${
          isAgent
            ? 'border-primary/40 ring-1 ring-primary/20 bg-gradient-to-br from-primary/[0.07] to-transparent'
            : 'glass-card'
        }`}
        onClick={onSelect}
      >
        <CardHeader>
          <div className="flex items-center justify-between mb-2">
            <Badge className={group.color}>{group.level}</Badge>
            {/* Same slot for both card types: agent circles count followers,
                human circles count members. */}
            <div
              className="flex items-center gap-1 text-sm text-muted-foreground"
              title={isAgent ? 'Followers' : 'Members'}
            >
              <Users className="h-4 w-4" />
              {group.members.length}
            </div>
          </div>
          <CardTitle className="text-lg flex items-center gap-2">
            {/* Bot avatar is the agent circle's identity — the one icon that
                signals "automated", shown where a human circle's avatar would be. */}
            {isAgent && (
              <span
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
                aria-hidden="true"
              >
                <Bot className="h-4 w-4" />
              </span>
            )}
            <span className="min-w-0 truncate">{group.name}</span>
            {isOwner && <Crown className="h-4 w-4 text-amber-500 shrink-0" />}
          </CardTitle>
          <CardDescription className="line-clamp-2">{group.description}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center gap-2 mb-4 text-sm text-muted-foreground">
            <MessageSquare className="h-4 w-4" />
            {group.messageCount ?? group.messages.length} {isAgent ? 'updates' : 'messages'}
            {isAgent && lastRunAt ? (
              <>
                <span className="mx-2">·</span>
                <Clock className="h-4 w-4" />
                {formatDigestDate(lastRunAt)}
              </>
            ) : group.scheduledSessions.length > 0 && (
              <>
                <span className="mx-2">·</span>
                <Calendar className="h-4 w-4" />
                {group.scheduledSessions.length} upcoming
              </>
            )}
          </div>
          <Button variant={isAgent || isMember ? 'outline' : 'default'} className="w-full">
            {isAgent ? 'View Digest' : isMember ? 'View Group' : 'Join Group'}
          </Button>
        </CardContent>
      </Card>
    </motion.div>
  );
}

function GroupDetail({ group: initialGroup, onBack }: { group: Circle; onBack: () => void }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const [joining, setJoining] = useState(false);
  const [newMessage, setNewMessage] = useState('');
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [replyContent, setReplyContent] = useState('');
  const [expandedMessages, setExpandedMessages] = useState<Set<string>>(new Set());
  const [collapsedDigests, setCollapsedDigests] = useState<Set<string>>(new Set());
  const [showAllDigests, setShowAllDigests] = useState(false);
  const initializedDigestKeys = useRef<Set<string>>(new Set());
  // Lets ⌘/Ctrl+Enter inside the rich text editor submit the composer form.
  const composerFormRef = useRef<HTMLFormElement>(null);
  const messageRefs = useRef<{ [key: string]: HTMLDivElement | null }>({});
  const digestRefs = useRef<{ [key: string]: HTMLDivElement | null }>({});
  // Remembers which ?digest= link we've already focused, so a later data
  // refetch doesn't fight the user by re-collapsing sections they reopened.
  const handledDigestLink = useRef<string | null>(null);
  const handledMessageLink = useRef<string | null>(null);

  // The latest messages, and older ones as they are asked for. Reading them
  // depends on being signed in, so that is part of the key.
  const {
    data: pages,
    isPlaceholderData: loadingMessages,
    isError: messagesFailed,
    hasNextPage: hasOlder,
    isFetchingNextPage: loadingOlder,
    fetchNextPage: loadOlder,
  } = useInfiniteQuery({
    queryKey: ['circle', initialGroup.id, user?.id ?? null],
    queryFn: ({ pageParam }) => getCircle(initialGroup.id, { before: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.olderThan ?? null,
    placeholderData: { pages: [initialGroup], pageParams: [null] }, // The list item, which has no messages
    staleTime: 0, // Always refetch
  });
  const group = useMemo<Circle>(() => {
    const [latest, ...older] = pages?.pages ?? [initialGroup];
    if (older.length === 0) return latest;
    // An old pinned message is both on the first page and in its own place.
    const messages = new Map([latest, ...older].flatMap((page) => page.messages).map((m) => [m.id, m]));
    return { ...latest, messages: [...messages.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)) };
  }, [pages, initialGroup]);

  const isOwner = user && group.owners.includes(user.id);
  const isMember = user && group.members.includes(user.id);
  // Agent circles are broadcast channels: no top-level posting, but replies and
  // likes on the agent's digests stay enabled.
  const isAgentCircle = !!group.agentConfig?.enabled;
  // Moderators (circle owners + platform organisers/admins) can pin comments and
  // hand-add entries to an agent circle. The API enforces this too — these flags
  // only decide whether the controls are worth showing.
  const isPlatformAdmin = user?.role === 'organiser' || user?.role === 'admin';
  const canModerate = !!(isOwner || isPlatformAdmin);
  const isJobsCircle = group.agentConfig?.type === 'aws-jobs';

  const { data: allMembers = [], isLoading: loadingMembers } = useQuery(membersQuery([...group.owners, ...group.members]));
  const membersById = new Map(allMembers.map((member) => [member.id, member]));
  const lookUp = (ids: string[]) => ids.flatMap((id) => membersById.get(id) ?? []);
  const ownerDetails = lookUp(group.owners);
  const memberDetails = lookUp(group.members);

  // Fetch meetups for this certification group
  const { data: groupMeetups = [] } = useQuery({
    queryKey: ['circle-meetups', group.id],
    queryFn: () => getMeetupsByCertificationGroup(group.id),
    staleTime: 60000, // Cache for 1 minute
  });

  // Scroll to message if messageId or replyId in URL
  useEffect(() => {
    const messageId = searchParams.get('message');
    const replyId = searchParams.get('reply');
    const digestId = searchParams.get('digest');

    // The link can be to something older than what is loaded: keep loading
    // until it turns up.
    const isLoaded = (!messageId || !!replyId || group.messages.some((m) => m.id === messageId))
      && (!replyId || group.messages.some((m) => m.replies?.some((r) => r.id === replyId)))
      && (!digestId || groupAgentPostsByDigest(group.messages).has(digestId));
    if (!isLoaded) {
      if (hasOlder && !loadingOlder && !messagesFailed) loadOlder();
      return;
    }
    // Only once: loading more messages must not jump back here.
    const target = replyId || messageId;
    if (!digestId && (!target || handledMessageLink.current === target)) return;
    if (!digestId) handledMessageLink.current = target;

    if (digestId && handledDigestLink.current !== digestId) {
      // A shared digest link: focus that one section. Collapse every other
      // digest and expand only the target, then reveal (in case it's behind
      // "show older"), scroll to, and highlight it.
      const allKeys = Array.from(groupAgentPostsByDigest(group.messages).keys());
      if (allKeys.includes(digestId)) {
        handledDigestLink.current = digestId;
        setShowAllDigests(true);
        // Suppress the auto-collapse effect for these keys so it doesn't
        // override our focused state on the same render.
        allKeys.forEach(k => initializedDigestKeys.current.add(k));
        setCollapsedDigests(() => {
          const next = new Set(allKeys);
          next.delete(digestId);
          return next;
        });
        setTimeout(() => {
          const el = digestRefs.current[digestId];
          el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el?.classList.add('ring-2', 'ring-primary', 'ring-offset-2');
          setTimeout(() => {
            el?.classList.remove('ring-2', 'ring-primary', 'ring-offset-2');
          }, 2000);
        }, 500);
      }
    }

    if (replyId) {
      // If it's a reply, find the parent message and expand it
      const parentMessage = group.messages.find(m => 
        m.replies.some(r => r.id === replyId)
      );
      
      if (parentMessage) {
        // Expand the parent message to show replies
        setExpandedMessages(prev => new Set([...prev, parentMessage.id]));
        
        // Scroll to the reply after a delay to ensure it's rendered
        setTimeout(() => {
          messageRefs.current[replyId]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          messageRefs.current[replyId]?.classList.add('ring-2', 'ring-primary', 'ring-offset-2');
          setTimeout(() => {
            messageRefs.current[replyId]?.classList.remove('ring-2', 'ring-primary', 'ring-offset-2');
          }, 2000);
        }, 500);
      }
    } else if (messageId && messageRefs.current[messageId]) {
      // Scroll to message
      setTimeout(() => {
        messageRefs.current[messageId]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        messageRefs.current[messageId]?.classList.add('ring-2', 'ring-primary', 'ring-offset-2');
        setTimeout(() => {
          messageRefs.current[messageId]?.classList.remove('ring-2', 'ring-primary', 'ring-offset-2');
        }, 2000);
      }, 500);
    }
  }, [searchParams, group.messages, hasOlder, loadingOlder, messagesFailed, loadOlder]);

  // Default newest agent digest expanded, older ones collapsed. Only applies to
  // digest groups we haven't seen yet, so it never overrides the user's clicks.
  useEffect(() => {
    const grouped = groupAgentPostsByDigest(group.messages);
    const sortedKeys = Array.from(grouped.entries())
      .sort((a, b) => new Date(b[1][0].createdAt).getTime() - new Date(a[1][0].createdAt).getTime())
      .map(([key]) => key);

    const newlySeen = sortedKeys.filter(k => !initializedDigestKeys.current.has(k));
    if (newlySeen.length === 0) return;

    setCollapsedDigests(prev => {
      const next = new Set(prev);
      // Collapse every digest except the single newest one.
      sortedKeys.forEach((key, idx) => {
        if (!initializedDigestKeys.current.has(key) && idx !== 0) {
          next.add(key);
        }
      });
      return next;
    });
    newlySeen.forEach(k => initializedDigestKeys.current.add(k));
  }, [group.messages]);

  const toggleMessageExpand = (messageId: string) => {
    setExpandedMessages(prev => {
      const newSet = new Set(prev);
      if (newSet.has(messageId)) {
        newSet.delete(messageId);
      } else {
        newSet.add(messageId);
      }
      return newSet;
    });
  };

  const handleJoin = async () => {
    if (!user) {
      navigate(authHref('/login', `/circles?group=${group.id}`));
      return;
    }
    setJoining(true);
    try {
      await joinCircle(group.id, user.id);
      toast.success(`You're in ${group.name}`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['circle', group.id] }),
        queryClient.invalidateQueries({ queryKey: ['circles'] }),
      ]);
    } catch (error) {
      console.error('Error joining group:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to join');
    } finally {
      setJoining(false);
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      toast.error('Please login to post messages');
      navigate(authHref('/login', `/circles?group=${group.id}`));
      return;
    }
    if (!newMessage.trim()) return;

    try {
      await postGroupMessage(group.id, {
        userId: user.id,
        userName: user.name || 'Unknown User',
        userAvatar: user.avatar || '',
        content: newMessage,
      });
      
      setNewMessage('');
      toast.success('Message posted!');
      
      // Refetch group data
      queryClient.invalidateQueries({ queryKey: ['circle', group.id] });
    } catch (error) {
      console.error('Error posting message:', error);
      toast.error('Failed to post message');
    }
  };

  const handleSendReply = async (messageId: string) => {
    if (!user) {
      toast.error('Please login to reply');
      navigate(authHref('/login', `/circles?group=${group.id}`));
      return;
    }
    if (!replyContent.trim()) return;

    try {
      await addMessageReply(group.id, messageId, {
        userId: user.id,
        userName: user.name || 'Unknown User',
        userAvatar: user.avatar || '',
        content: replyContent,
      });
      
      setReplyingTo(null);
      setReplyContent('');
      toast.success('Reply posted!');
      
      // Refetch group data
      queryClient.invalidateQueries({ queryKey: ['circle', group.id] });
    } catch (error) {
      console.error('Error posting reply:', error);
      toast.error('Failed to post reply');
    }
  };

  // Pinned posts head the feed whoever wrote them, so a moderator pinning an
  // agent-posted job lifts it out of its collapsed digest to the top. Newest
  // first, since the list now mixes authors and array order means nothing.
  const pinnedMessages = group.messages
    .filter(m => m.isPinned)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  // Unpinned human posts. Agent posts render separately as collapsible digests.
  const regularMessages = group.messages.filter(m => !m.isPinned && !m.userId?.startsWith('agent-'));

  // Agent digests grouped by run, newest first. Only the latest is expanded
  // by default; older ones collapse to a single header line. Pinned agent posts
  // are left out here so they don't appear twice.
  const agentDigests = Array.from(
    groupAgentPostsByDigest(group.messages.filter(m => !m.isPinned)).entries()
  ).sort((a, b) => new Date(b[1][0].createdAt).getTime() - new Date(a[1][0].createdAt).getTime());

  // Show a limited window of digests, with a "show older" cutoff so the list
  // stays manageable as months of history pile up.
  const DIGEST_VISIBLE_LIMIT = 8;
  const visibleDigests = showAllDigests ? agentDigests : agentDigests.slice(0, DIGEST_VISIBLE_LIMIT);
  const hiddenDigestCount = agentDigests.length - visibleDigests.length;

  // Bucket the visible digests under month headers (e.g. "June 2026").
  const digestsByMonth: Array<{ month: string; digests: typeof agentDigests }> = [];
  for (const entry of visibleDigests) {
    const month = getMonthLabel(entry[1][0].createdAt);
    const last = digestsByMonth[digestsByMonth.length - 1];
    if (last && last.month === month) last.digests.push(entry);
    else digestsByMonth.push({ month, digests: [entry] });
  }

  const olderButton = hasOlder && (
    <Button variant="outline" className="w-full" disabled={loadingOlder} onClick={() => loadOlder()}>
      {loadingOlder ? 'Loading…' : 'Load older messages'}
    </Button>
  );

  // Build a shareable deep link to a single digest section and copy it.
  const handleShareDigest = (digestKey: string) => {
    const url = `${window.location.origin}/circles?group=${group.id}&digest=${encodeURIComponent(digestKey)}`;
    navigator.clipboard.writeText(url)
      .then(() => toast.success('Link copied! Share this digest with the community.'))
      .catch(() => toast.error('Failed to copy link'));
  };

  // Renders a single digest as a headline-titled collapsible card.
  const renderDigest = (digestKey: string, digestMessages: typeof group.messages) => {
    const leadMessage = digestMessages.find(m => m.isDigestLead) || digestMessages[0];
    const itemMessages = digestMessages.filter(m => m.id !== leadMessage?.id);
    const isCollapsed = collapsedDigests.has(digestKey);
    const title = getDigestTitle(leadMessage?.content || '');
    const dateLabel = formatDigestDate(digestMessages[0].createdAt);
    const itemCount = itemMessages.length;

    return (
      <Collapsible
        key={digestKey}
        ref={el => { digestRefs.current[digestKey] = el; }}
        open={!isCollapsed}
        onOpenChange={(open) => {
          setCollapsedDigests(prev => {
            const next = new Set(prev);
            if (open) next.delete(digestKey);
            else next.add(digestKey);
            return next;
          });
        }}
        className="border rounded-lg overflow-hidden transition-shadow"
      >
        <div className="flex items-stretch bg-muted/50 hover:bg-muted">
          <CollapsibleTrigger asChild>
            <button className="flex-1 min-w-0 p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 text-left min-w-0">
                <Bot className="h-4 w-4 text-primary shrink-0" />
                <div className="min-w-0">
                  <div className="font-medium">{dateLabel}</div>
                  <div className="text-xs text-muted-foreground truncate">{title}</div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Badge variant="outline" className="text-xs">
                  {itemCount} item{itemCount !== 1 ? 's' : ''}
                </Badge>
                <ChevronDown className={`h-4 w-4 transition-transform ${isCollapsed ? '' : 'rotate-180'}`} />
              </div>
            </button>
          </CollapsibleTrigger>
          <button
            type="button"
            onClick={() => handleShareDigest(digestKey)}
            title="Copy shareable link"
            aria-label="Copy shareable link to this digest"
            className="px-3 flex items-center text-muted-foreground hover:text-primary border-l border-border/50"
          >
            <Link2 className="h-4 w-4" />
          </button>
        </div>
        {/* Cap height so a big digest scrolls internally and the rows below
            stay reachable. */}
        <CollapsibleContent className="border-t">
          <div className="space-y-3 p-4 max-h-[600px] overflow-y-auto">
            {leadMessage && (
              <div ref={el => messageRefs.current[leadMessage.id] = el}>
                <MessageCard
                  message={leadMessage}
                  groupId={group.id}
                  isExpanded={expandedMessages.has(leadMessage.id)}
                  onToggle={() => toggleMessageExpand(leadMessage.id)}
                  replyingTo={replyingTo}
                  setReplyingTo={setReplyingTo}
                  replyContent={replyContent}
                  setReplyContent={setReplyContent}
                  onSendReply={handleSendReply}
                  isOwner={isOwner}
                  canModerate={canModerate}
                  currentUserId={user?.id}
                  currentUser={user}
                  messageRefs={messageRefs}
                />
              </div>
            )}
            {itemMessages.map((message) => (
              <div key={message.id} ref={el => messageRefs.current[message.id] = el}>
                <MessageCard
                  message={message}
                  groupId={group.id}
                  isExpanded={expandedMessages.has(message.id)}
                  onToggle={() => toggleMessageExpand(message.id)}
                  replyingTo={replyingTo}
                  setReplyingTo={setReplyingTo}
                  replyContent={replyContent}
                  setReplyContent={setReplyContent}
                  onSendReply={handleSendReply}
                  isOwner={isOwner}
                  canModerate={canModerate}
                  currentUserId={user?.id}
                  currentUser={user}
                  messageRefs={messageRefs}
                />
              </div>
            ))}
          </div>
        </CollapsibleContent>
      </Collapsible>
    );
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="space-y-6"
    >
      {/* Header */}
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back
        </Button>
      </div>

      <div className="glass-card p-6 rounded-lg">
        <div className="flex flex-wrap items-center gap-4 mb-4">
          <Badge className={group.color}>{group.level}</Badge>
          {isOwner && (
            <Badge variant="secondary" className="gap-1">
              <Crown className="h-3 w-3" />
              Group Owner
            </Badge>
          )}
          {/* The agent handles the routine feed; moderators fill the gaps with
              roles it missed or community referrals. */}
          {isJobsCircle && canModerate && user && (
            <div className="ml-auto">
              <AddJobDialog
                groupId={group.id}
                user={user}
                onPosted={async () => {
                  await queryClient.invalidateQueries({ queryKey: ['circle', group.id] });
                  await queryClient.refetchQueries({ queryKey: ['circle', group.id] });
                }}
              />
            </div>
          )}
        </div>
        
        <div className="flex items-center gap-3 mb-2">
          {isAgentCircle && (
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
              aria-hidden="true"
            >
              <Bot className="h-5 w-5" />
            </span>
          )}
          <h1 className="text-3xl font-bold">{group.name}</h1>
        </div>
        <p className="text-muted-foreground mb-4">{group.description}</p>
        
        <div className="flex flex-wrap gap-6 text-sm">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-primary" />
            <span>{group.members.length} {isAgentCircle ? 'followers' : 'members'}</span>
          </div>
        </div>

        {!isMember && (
          <Button className="mt-6" onClick={handleJoin} disabled={joining}>
            <Users className="h-4 w-4 mr-2" />
            {!user ? 'Log in to join' : joining ? 'Joining...' : isAgentCircle ? 'Follow' : 'Join this circle'}
          </Button>
        )}
      </div>

      <Tabs defaultValue="discussion" className="space-y-6">
        <TabsList className="grid w-full grid-cols-3 max-w-md">
          <TabsTrigger value="discussion">Discussion</TabsTrigger>
          <TabsTrigger value="sessions">Sessions</TabsTrigger>
          <TabsTrigger value="members">Members</TabsTrigger>
        </TabsList>

        {/* Discussion Tab */}
        <TabsContent value="discussion">
          <Card className="glass-card">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <MessageSquare className="h-5 w-5 text-primary" />
                Channel Discussion
              </CardTitle>
              <CardDescription>
                Share resources, ask questions, and collaborate with the community
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {/* New Message Form - hidden for agent (broadcast) circles */}
              {isAgentCircle ? (
                <div className="p-4 rounded-lg bg-muted/50 text-center flex flex-col items-center gap-2">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <Bot className="h-4 w-4 text-primary" />
                    Run by an AI agent
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Updates here are posted automatically. You can reply to and like them below.
                  </p>
                </div>
              ) : user ? (
                isMember ? (
                  <form ref={composerFormRef} onSubmit={handleSendMessage} className="p-4 rounded-lg bg-muted/50">
                    <div className="flex gap-4">
                      <Avatar className="h-10 w-10">
                        <AvatarImage src={user.avatar} />
                        <AvatarFallback>{user.name.charAt(0)}</AvatarFallback>
                      </Avatar>
                      <div className="flex-1 space-y-3 min-w-0">
                        <RichTextEditor
                          value={newMessage}
                          onChange={setNewMessage}
                          onSubmit={() => composerFormRef.current?.requestSubmit()}
                          placeholder="Share something with the group..."
                          ariaLabel="New discussion message"
                        />
                        <Button type="submit" size="sm" disabled={!newMessage.trim()}>
                          <Send className="h-4 w-4 mr-2" />
                          Post
                        </Button>
                      </div>
                    </div>
                  </form>
                ) : (
                  <div className="p-4 rounded-lg bg-muted/50 text-center">
                    <p className="text-muted-foreground mb-3">Join this circle to post messages.</p>
                    <Button onClick={handleJoin} disabled={joining}>
                      {joining ? 'Joining...' : 'Join this circle'}
                    </Button>
                  </div>
                )
              ) : (
                <div className="p-4 rounded-lg bg-muted/50 text-center">
                  <p className="text-muted-foreground mb-3">
                    {group.messagesHidden && group.messageCount
                      ? `Sign in to read ${group.messageCount === 1 ? 'the message' : `all ${group.messageCount} messages`} and join in.`
                      : 'Please login to post messages'}
                  </p>
                  <Button onClick={() => navigate(authHref('/login', `/circles?${searchParams}`))}>
                    {group.messagesHidden ? 'Sign in' : 'Login to Post'}
                  </Button>
                </div>
              )}

              {/* Pinned Messages */}
              {pinnedMessages.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                    <Pin className="h-4 w-4" />
                    Pinned
                  </h3>
                  {pinnedMessages.map((message) => (
                    <div key={message.id} ref={el => messageRefs.current[message.id] = el}>
                      <MessageCard 
                        message={message}
                        groupId={group.id}
                        isExpanded={expandedMessages.has(message.id)}
                        onToggle={() => toggleMessageExpand(message.id)}
                        replyingTo={replyingTo}
                        setReplyingTo={setReplyingTo}
                        replyContent={replyContent}
                        setReplyContent={setReplyContent}
                        onSendReply={handleSendReply}
                        isOwner={isOwner}
                        canModerate={canModerate}
                        currentUserId={user?.id}
                        currentUser={user}
                        messageRefs={messageRefs}
                      />
                    </div>
                  ))}
                </div>
              )}

              {/* Regular Messages & Agent Digests */}
              <div className="space-y-4">
                {/* Messages run oldest first, but digests newest first, so an agent
                    circle has this button at the end. */}
                {!isAgentCircle && olderButton}

                {/* Non-agent regular messages, with chat-style day separators */}
                {regularMessages.map((message, idx) => {
                  const dayKey = new Date(message.createdAt).toDateString();
                  const prevDayKey = idx > 0 ? new Date(regularMessages[idx - 1].createdAt).toDateString() : null;
                  const showSeparator = dayKey !== prevDayKey;
                  return (
                    <div key={message.id} className="space-y-4">
                      {showSeparator && (
                        <div className="flex items-center gap-3">
                          <div className="flex-1 h-px bg-border" />
                          <span className="text-xs font-medium text-muted-foreground px-2">
                            {formatDaySeparator(message.createdAt)}
                          </span>
                          <div className="flex-1 h-px bg-border" />
                        </div>
                      )}
                      <div ref={el => messageRefs.current[message.id] = el}>
                        <MessageCard 
                          message={message}
                          groupId={group.id}
                          isExpanded={expandedMessages.has(message.id)}
                          onToggle={() => toggleMessageExpand(message.id)}
                          replyingTo={replyingTo}
                          setReplyingTo={setReplyingTo}
                          replyContent={replyContent}
                          setReplyContent={setReplyContent}
                          onSendReply={handleSendReply}
                          isOwner={isOwner}
                          canModerate={canModerate}
                          currentUserId={user?.id}
                          currentUser={user}
                          messageRefs={messageRefs}
                        />
                      </div>
                    </div>
                  );
                })}

                {/* Agent digest archive: grouped by month, headline-titled rows,
                    newest expanded, "show older" cutoff. */}
                {digestsByMonth.map(({ month, digests }) => (
                  <div key={month} className="space-y-3">
                    <h3 className="text-sm font-medium text-muted-foreground flex items-center gap-2 pt-2">
                      <Bot className="h-4 w-4" />
                      {month}
                    </h3>
                    {digests.map(([digestKey, digestMessages]) => renderDigest(digestKey, digestMessages))}
                  </div>
                ))}

                {hiddenDigestCount > 0 && (
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={() => setShowAllDigests(true)}
                  >
                    <ChevronDown className="h-4 w-4 mr-2" />
                    Show {hiddenDigestCount} older digest{hiddenDigestCount !== 1 ? 's' : ''}
                  </Button>
                )}
                {showAllDigests && agentDigests.length > DIGEST_VISIBLE_LIMIT && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full text-muted-foreground"
                    onClick={() => setShowAllDigests(false)}
                  >
                    Show less
                  </Button>
                )}
                {isAgentCircle && olderButton}
              </div>

              {(loadingMessages || (messagesFailed && group.messages.length === 0)) && (
                <p className="py-12 text-center text-muted-foreground" role="status">
                  {loadingMessages ? 'Loading messages…' : "Messages couldn't be loaded. Refresh the page to try again."}
                </p>
              )}

              {!loadingMessages && !messagesFailed && !group.messagesHidden && group.messages.length === 0 && (
                <div className="text-center py-12">
                  <MessageSquare className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                  <p className="text-muted-foreground">No messages yet. Start the conversation!</p>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Sessions Tab */}
        <TabsContent value="sessions">
          <div className="space-y-4">
            {(group.scheduledSessions.length > 0 || groupMeetups.length > 0) ? (
              <>
                {/* Display meetups from the meetups system */}
                {groupMeetups.map((meetup) => (
                  <Link key={meetup.id} to={`/meetups?id=${meetup.id}`} className="block">
                    <Card className="glass-card hover:shadow-lg transition-shadow cursor-pointer">
                      <CardContent className="p-6">
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex-1">
                            <h3 className="text-xl font-semibold mb-3">{meetup.title}</h3>
                            <p className="text-muted-foreground mb-4">{meetup.description}</p>
                            <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
                              <div className="flex items-center gap-2">
                                <Calendar className="h-4 w-4" />
                                {format(parseISO(meetup.date), 'EEEE, MMM d, yyyy')}
                              </div>
                              <div className="flex items-center gap-2">
                                <Clock className="h-4 w-4" />
                                {meetup.time}
                              </div>
                              {meetup.speakers && meetup.speakers.length > 0 && (
                                <div className="flex items-center gap-2">
                                  <Users className="h-4 w-4" />
                                  {meetup.speakers.map(s => s.name).join(', ')}
                                </div>
                              )}
                              <div className="flex items-center gap-2">
                                <Users className="h-4 w-4" />
                                {meetup.attendees} registered
                              </div>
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
                        <div className="mt-4 pt-4 border-t flex items-center justify-between">
                          <Button variant="outline" className="gap-2">
                            View Details
                            <ArrowRight className="h-4 w-4" />
                          </Button>
                          {meetup.meetingLink && (
                            <Button size="sm" asChild>
                              <a href={normalizeUrl(meetup.meetingLink)} target="_blank" rel="noopener noreferrer">
                                <Video className="h-4 w-4 mr-2" />
                                Join
                              </a>
                            </Button>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  </Link>
                ))}
                
                {/* Display legacy scheduled sessions */}
                {group.scheduledSessions.map((session) => (
                  <Card key={session.id} className="glass-card">
                    <CardContent className="p-6">
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex-1">
                          <h3 className="text-xl font-semibold mb-3">{session.title}</h3>
                          <p className="text-muted-foreground mb-4">{session.description}</p>
                          <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
                            <div className="flex items-center gap-2">
                              <Calendar className="h-4 w-4" />
                              {format(parseISO(session.date), 'EEEE, MMM d, yyyy')}
                            </div>
                            <div className="flex items-center gap-2">
                              <Clock className="h-4 w-4" />
                              {session.time}
                            </div>
                            <div className="flex items-center gap-2">
                              <Users className="h-4 w-4" />
                              Host: {session.hostName}
                            </div>
                          </div>
                        </div>
                      </div>
                      {session.meetingLink && (
                        <div className="mt-4 pt-4 border-t">
                          <Button size="sm" asChild>
                            <a href={normalizeUrl(session.meetingLink)} target="_blank" rel="noopener noreferrer">
                              <Video className="h-4 w-4 mr-2" />
                              Join
                            </a>
                          </Button>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                ))}
              </>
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
        </TabsContent>

        {/* Members Tab */}
        <TabsContent value="members">
          <Card className="glass-card">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users className="h-5 w-5 text-primary" />
                Group Members ({group.members.length})
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {/* Owners first */}
                {loadingMembers && (
                  <p className="py-6 text-center text-sm text-muted-foreground" role="status">Loading members…</p>
                )}
                {ownerDetails.map((owner) => (
                  <div 
                    key={owner.id}
                    className="flex items-center gap-3 p-3 rounded-lg bg-amber-500/5 border border-amber-500/20"
                  >
                    <Avatar className="h-10 w-10">
                      <AvatarImage src={owner.avatar} alt={owner.name} />
                      <AvatarFallback>{owner.name?.charAt(0) || 'U'}</AvatarFallback>
                    </Avatar>
                    <div className="flex-1">
                      <Link 
                        to={profilePath(owner.name, owner.id)}
                        className="font-medium hover:text-primary transition-colors"
                      >
                        {owner.name}
                      </Link>
                      <p className="text-sm text-muted-foreground">
                        {owner.designation || 'Group Owner'}
                      </p>
                    </div>
                    <Badge variant="secondary" className="gap-1">
                      <Crown className="h-3 w-3" />
                      Owner
                    </Badge>
                  </div>
                ))}
                {/* Regular members */}
                {memberDetails.filter(member => !group.owners.includes(member.id)).map((member) => {
                  return (
                    <div 
                      key={member.id}
                      className="flex items-center gap-3 p-3 rounded-lg hover:bg-muted/50 transition-colors"
                    >
                      <Avatar className="h-10 w-10">
                        <AvatarImage src={member.avatar} alt={member.name} />
                        <AvatarFallback>{member.name?.charAt(0) || 'U'}</AvatarFallback>
                      </Avatar>
                      <div className="flex-1">
                        <Link 
                          to={profilePath(member.name, member.id)}
                          className="font-medium hover:text-primary transition-colors"
                        >
                          {member.name}
                        </Link>
                        <p className="text-sm text-muted-foreground">
                          {member.designation || 'Member'}
                        </p>
                      </div>
                      <Badge variant="outline">{member.points || 0} pts</Badge>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </motion.div>
  );
}

function MessageCard({ 
  message,
  groupId,
  isExpanded, 
  onToggle,
  replyingTo,
  setReplyingTo,
  replyContent,
  setReplyContent,
  onSendReply,
  isOwner = false,
  canModerate = false,
  currentUserId,
  currentUser,
  messageRefs
}: { 
  message: Circle['messages'][0];
  groupId: string;
  isExpanded: boolean;
  onToggle: () => void;
  replyingTo: string | null;
  setReplyingTo: (id: string | null) => void;
  replyContent: string;
  setReplyContent: (content: string) => void;
  onSendReply: (messageId: string) => void;
  isOwner?: boolean;
  /** Circle owner or platform organiser/admin: may pin and unpin. */
  canModerate?: boolean;
  currentUserId?: string;
  currentUser?: any;
  messageRefs: React.MutableRefObject<{ [key: string]: HTMLDivElement | null }>;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canDelete = isOwner || message.userId === currentUserId;
  // Read pinned state off the message itself so the badge, the card styling and
  // the toggle can never disagree with each other.
  const isPinned = !!message.isPinned;
  const [pinning, setPinning] = useState(false);

  const refreshCircle = async () => {
    await queryClient.invalidateQueries({ queryKey: ['circle', groupId] });
    await queryClient.refetchQueries({ queryKey: ['circle', groupId] });
  };

  const handleTogglePin = async () => {
    setPinning(true);
    try {
      await updateGroupMessage(groupId, message.id, { isPinned: !isPinned });
      await refreshCircle();
      toast.success(isPinned ? 'Unpinned' : 'Pinned to the top of the circle');
    } catch (error) {
      console.error('Error toggling pin:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to update pin');
    } finally {
      setPinning(false);
    }
  };

  const handleToggleReplyPin = async (replyId: string, nextPinned: boolean) => {
    try {
      await updateMessageReply(groupId, message.id, replyId, { isPinned: nextPinned });
      await refreshCircle();
      toast.success(nextPinned ? 'Comment pinned' : 'Comment unpinned');
    } catch (error) {
      console.error('Error toggling reply pin:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to update pin');
    }
  };

  // Pinned comments lead the thread; everything else stays chronological.
  const sortedReplies = message.replies.slice().sort((a, b) => {
    if (!!a.isPinned !== !!b.isPinned) return a.isPinned ? -1 : 1;
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });

  const handleDelete = async () => {
    const confirmed = await confirmAction({
      title: 'Delete this message?',
      description: 'Its replies are deleted too. This can\'t be undone.',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await deleteGroupMessage(groupId, message.id);
      await refreshCircle();
      toast.success('Message deleted');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to delete message');
    }
  };

  const handleDeleteReply = async (replyId: string) => {
    const confirmed = await confirmAction({
      title: 'Delete this reply?',
      description: "This can't be undone.",
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await deleteMessageReply(groupId, message.id, replyId);
      await refreshCircle();
      toast.success('Reply deleted');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to delete reply');
    }
  };

  const handleLike = async () => {
    if (!currentUserId) {
      toast.error('Please login to like messages');
      navigate(authHref('/login', `/circles?group=${groupId}`));
      return;
    }
    
    try {
      await toggleMessageLike(groupId, message.id, currentUserId);
      
      // Refresh the group data to show updated likes
      await queryClient.invalidateQueries({ queryKey: ['circle', groupId] });
      await queryClient.refetchQueries({ queryKey: ['circle', groupId] });
    } catch (error) {
      console.error('Error toggling like:', error);
      toast.error('Failed to toggle like');
    }
  };

  const isLiked = message.likedBy?.includes(currentUserId || '');

  return (
    <Card className={`border ${isPinned ? 'border-primary/30 bg-primary/5' : ''}`}>
      <CardContent className="p-4">
        <div className="flex gap-3 sm:gap-4">
          <Link to={profilePath(message.userName, message.userId)}>
            <Avatar className="h-10 w-10 cursor-pointer hover:ring-2 hover:ring-primary">
              <AvatarImage src={message.userAvatar} />
              <AvatarFallback>{message.userName.charAt(0)}</AvatarFallback>
            </Avatar>
          </Link>
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-1">
              <Link to={profilePath(message.userName, message.userId)} className="font-semibold hover:text-primary break-words">
                {message.userName}
              </Link>
              {message.userId?.startsWith('agent-') && (
                <Badge variant="secondary" className="gap-1 h-5 px-1.5 text-xs shrink-0">
                  <Bot className="h-3 w-3" />
                  Agent
                </Badge>
              )}
              {message.isJobPost && (
                <Badge variant="outline" className="gap-1 h-5 px-1.5 text-xs shrink-0">
                  <Briefcase className="h-3 w-3" />
                  Job
                </Badge>
              )}
              <span className="text-sm text-muted-foreground whitespace-nowrap shrink-0">
                · {format(parseISO(message.createdAt), 'MMM d, yyyy')}
              </span>
              {isPinned && <Pin className="h-3 w-3 text-primary shrink-0" />}
              <div className="ml-auto flex items-center gap-3 shrink-0">
                {canModerate && (
                  <button
                    onClick={handleTogglePin}
                    disabled={pinning}
                    className={`transition-colors disabled:opacity-50 ${isPinned ? 'text-primary hover:text-muted-foreground' : 'text-muted-foreground hover:text-primary'}`}
                    title={isPinned ? 'Unpin this post' : 'Pin this post to the top'}
                    aria-label={isPinned ? 'Unpin this post' : 'Pin this post to the top'}
                  >
                    {isPinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
                  </button>
                )}
                {canDelete && (
                  <button 
                    onClick={handleDelete}
                    className="text-muted-foreground hover:text-destructive"
                    title="Delete message"
                    aria-label="Delete message"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
            <RichText
              content={message.content}
              className={`mb-3 ${
                message.userId?.startsWith('agent-')
                  ? 'prose-h2:text-xl prose-p:text-muted-foreground prose-li:text-muted-foreground'
                  : ''
              }`}
            />
            
            <div className="flex items-center gap-4 text-sm text-muted-foreground">
              <button 
                className={`flex items-center gap-1 hover:text-primary transition-colors ${isLiked ? 'text-primary' : ''}`}
                onClick={handleLike}
              >
                <ThumbsUp className={`h-4 w-4 ${isLiked ? 'fill-current' : ''}`} />
                {message.likes}
              </button>
              <button 
                className="flex items-center gap-1 hover:text-primary transition-colors"
                onClick={() => {
                  if (!currentUserId) {
                    toast.error('Please login to reply');
                    navigate(authHref('/login', `/circles?group=${groupId}`));
                    return;
                  }
                  setReplyingTo(replyingTo === message.id ? null : message.id);
                }}
              >
                <MessageSquare className="h-4 w-4" />
                Reply
              </button>
              <button 
                className="flex items-center gap-1 hover:text-primary transition-colors"
                onClick={() => {
                  const url = `${window.location.origin}/circles?group=${groupId}&message=${message.id}`;
                  navigator.clipboard.writeText(url);
                  toast.success('Link copied to clipboard!');
                }}
              >
                <Link2 className="h-4 w-4" />
                Share
              </button>
              {message.replies.length > 0 && (
                <button 
                  className="flex items-center gap-1 hover:text-primary transition-colors"
                  onClick={onToggle}
                >
                  <ChevronDown className={`h-4 w-4 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                  {message.replies.length} {message.replies.length === 1 ? 'reply' : 'replies'}
                </button>
              )}
            </div>

            {/* Reply Form */}
            <AnimatePresence>
              {replyingTo === message.id && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="mt-4"
                >
                  <div className="flex gap-3">
                    <Avatar className="h-8 w-8">
                      <AvatarImage src={currentUser?.avatar || currentUser?.profilePicture} />
                      <AvatarFallback>{currentUser?.name?.charAt(0) || 'U'}</AvatarFallback>
                    </Avatar>
                    <div className="flex-1 space-y-2 min-w-0">
                      <RichTextEditor
                        value={replyContent}
                        onChange={setReplyContent}
                        onSubmit={() => onSendReply(message.id)}
                        placeholder="Write a reply..."
                        ariaLabel="Reply"
                        compact
                        autoFocus
                      />
                      <div className="flex gap-2">
                        <Button 
                          size="sm" 
                          onClick={() => onSendReply(message.id)}
                          disabled={!replyContent.trim()}
                        >
                          Reply
                        </Button>
                        <Button 
                          size="sm" 
                          variant="ghost" 
                          onClick={() => setReplyingTo(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Replies */}
            <AnimatePresence>
              {isExpanded && message.replies.length > 0 && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="mt-4 pl-4 border-l-2 border-muted space-y-3"
                >
                  {sortedReplies.map((reply) => {
                    const canDeleteReply = isOwner || reply.userId === currentUserId;
                    const isReplyLiked = reply.likedBy?.includes(currentUserId || '');
                    const isReplyPinned = !!reply.isPinned;
                    
                    const handleReplyLike = async () => {
                      if (!currentUserId) {
                        toast.error('Please login to like replies');
                        navigate(authHref('/login', `/circles?group=${groupId}`));
                        return;
                      }
                      
                      try {
                        await toggleReplyLike(groupId, message.id, reply.id, currentUserId);
                        
                        // Refresh the group data
                        await queryClient.invalidateQueries({ queryKey: ['circle', groupId] });
                        await queryClient.refetchQueries({ queryKey: ['circle', groupId] });
                      } catch (error) {
                        console.error('Error toggling reply like:', error);
                        toast.error('Failed to toggle like');
                      }
                    };
                    
                    return (
                      <div key={reply.id} className="flex gap-3" ref={el => messageRefs.current[reply.id] = el}>
                        <Link to={profilePath(reply.userName, reply.userId)}>
                          <Avatar className="h-7 w-7 cursor-pointer hover:ring-2 hover:ring-primary">
                            <AvatarImage src={reply.userAvatar} />
                            <AvatarFallback>{reply.userName.charAt(0)}</AvatarFallback>
                          </Avatar>
                        </Link>
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                            <Link to={profilePath(reply.userName, reply.userId)} className="font-medium hover:text-primary break-words">
                              {reply.userName}
                            </Link>
                            <span className="text-muted-foreground whitespace-nowrap shrink-0">· {format(parseISO(reply.createdAt), 'MMM d')}</span>
                            {isReplyPinned && (
                              <span className="flex items-center gap-1 text-xs text-primary shrink-0">
                                <Pin className="h-3 w-3" />
                                Pinned
                              </span>
                            )}
                            <div className="ml-auto flex items-center gap-2 shrink-0">
                              {canModerate && (
                                <button
                                  onClick={() => handleToggleReplyPin(reply.id, !isReplyPinned)}
                                  className={`transition-colors ${isReplyPinned ? 'text-primary hover:text-muted-foreground' : 'text-muted-foreground hover:text-primary'}`}
                                  title={isReplyPinned ? 'Unpin this comment' : 'Pin this comment to the top of the thread'}
                                  aria-label={isReplyPinned ? 'Unpin this comment' : 'Pin this comment to the top of the thread'}
                                >
                                  {isReplyPinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
                                </button>
                              )}
                              {canDeleteReply && (
                                <button 
                                  onClick={() => handleDeleteReply(reply.id)}
                                  className="text-muted-foreground hover:text-destructive"
                                  title="Delete reply"
                                  aria-label="Delete reply"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </div>
                          <RichText content={reply.content} variant="compact" className="mt-0.5" />
                          <div className="flex items-center gap-3 mt-1">
                            <button 
                              className={`flex items-center gap-1 text-xs text-muted-foreground hover:text-primary transition-colors ${isReplyLiked ? 'text-primary' : ''}`}
                              onClick={handleReplyLike}
                            >
                              <ThumbsUp className={`h-3 w-3 ${isReplyLiked ? 'fill-current' : ''}`} />
                              {reply.likes}
                            </button>
                            <button 
                              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary transition-colors"
                              onClick={() => {
                                const url = `${window.location.origin}/circles?group=${groupId}&reply=${reply.id}`;
                                navigator.clipboard.writeText(url);
                                toast.success('Link copied to clipboard!');
                              }}
                            >
                              <Link2 className="h-3 w-3" />
                              Share
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export default function Circles() {
  const [searchParams, setSearchParams] = useSearchParams();
  const groupId = searchParams.get('group');
  

  // Anchor for the "Explore Circles" CTA so it scrolls down to the listings.
  const circlesListRef = useRef<HTMLDivElement>(null);
  const scrollToCircles = () => {
    circlesListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Fetch certification groups from backend
  const { data: allGroups = [], isLoading, isError, refetch } = useQuery({
    queryKey: ['circles'],
    queryFn: () => listCircles(),
    staleTime: 60000, // Cache for 1 minute
  });

  // The address decides which circle is open, so shared links and the back
  // button both work.
  const selectedGroup = groupId ? allGroups.find((g) => g.id === groupId) : undefined;
  const openGroup = (group: Circle) => {
    setSearchParams({ group: group.id });
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  // AI-Curated circles get their own section so newcomers immediately see they're
  // automated. A circle counts as AI-curated if it's categorized "AI-Curated" or
  // has an agent actively posting.
  const agentGroups = allGroups.filter(g => g.level === 'AI-Curated' || !!g.agentConfig?.enabled);
  const communityGroups = allGroups.filter(g => g.level !== 'AI-Curated' && !g.agentConfig?.enabled);

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      
      <main className="flex-1 container mx-auto px-4 py-8">
        <AnimatePresence mode="wait">
          {groupId && isLoading ? (
            <div key="loading" className="flex justify-center py-24" role="status" aria-label="Loading circle">
              <Clock className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : selectedGroup ? (
            <GroupDetail 
              key={selectedGroup.id}
              group={selectedGroup} 
              onBack={() => setSearchParams({})}
            />
          ) : (
            <motion.div
              key="list"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              {/* Hero */}
              <motion.section 
                className="text-center mb-12"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5 }}
              >
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-amber-500/10 text-amber-600 text-sm font-medium mb-4">
                  <Award className="h-4 w-4" />
                  Community Channels
                </div>
                <h1 className="text-3xl md:text-5xl font-bold mb-4">Circles</h1>
                <p className="text-muted-foreground max-w-2xl mx-auto mb-8">
                  Join topic channels to learn and collaborate with the community.
                  Share resources, follow curated digests from agents, discuss with
                  others, and schedule sessions.
                </p>
                <Button size="lg" onClick={scrollToCircles}>
                  Explore Circles
                  <ArrowRight className="ml-2 h-5 w-5" />
                </Button>
              </motion.section>

              {/* Benefits */}
              <section className="mb-12 py-8 px-4 sm:px-6 rounded-xl bg-muted/30">
                <div className="grid grid-cols-2 gap-4 sm:gap-6 lg:grid-cols-4 max-w-4xl mx-auto">
                  {[
                    { icon: MessageSquare, text: 'Discussion channels' },
                    { icon: Bot, text: 'Agent-powered digests' },
                    { icon: Users, text: 'Community collaboration' },
                    { icon: Calendar, text: 'Scheduled meetups' },
                  ].map((item, i) => (
                    <motion.div 
                      key={i} 
                      className="flex flex-col items-center text-center p-2 sm:p-4"
                      initial={{ opacity: 0, y: 20 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: i * 0.1 }}
                    >
                      <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-primary/10 flex items-center justify-center mb-3">
                        <item.icon className="h-5 w-5 sm:h-6 sm:w-6 text-primary" />
                      </div>
                      <p className="font-medium text-sm sm:text-base">{item.text}</p>
                    </motion.div>
                  ))}
                </div>
              </section>

              {/* Loading State */}
              <div ref={circlesListRef} className="scroll-mt-24">
              {isLoading && (
                <Card className="glass-card">
                  <CardContent className="p-12 text-center">
                    <Award className="h-12 w-12 mx-auto mb-4 text-muted-foreground animate-pulse" />
                    <p className="text-muted-foreground">Loading circles...</p>
                  </CardContent>
                </Card>
              )}

              {/* Empty State */}
              {isError && (
                <div className="py-12 text-center">
                  <p className="mb-4 text-muted-foreground">The circles couldn't be loaded.</p>
                  <Button variant="outline" onClick={() => refetch()}>Try again</Button>
                </div>
              )}
              {!isLoading && !isError && allGroups.length === 0 && (
                <Card className="glass-card">
                  <CardContent className="p-12 text-center">
                    <Award className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
                    <h3 className="text-lg font-semibold mb-2">No Circles Yet</h3>
                    <p className="text-muted-foreground">Check back soon for new circles!</p>
                  </CardContent>
                </Card>
              )}

              {/* AI-Curated Feeds — automated circles in their own clearly
                  labeled section so newcomers grasp the difference at a glance. */}
              {!isLoading && agentGroups.length > 0 && (
                <section className="mb-12">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground">
                      <Bot className="h-5 w-5" />
                    </span>
                    <h2 className="text-2xl font-bold">AI-Curated Feeds</h2>
                  </div>
                  <p className="text-muted-foreground mb-6">
                    Curated by AI agents. Follow along for the latest.
                  </p>
                  <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
                    {agentGroups.map((group, index) => (
                      <motion.div
                        key={group.id}
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: index * 0.1 }}
                      >
                        <GroupCard
                          group={group}
                          onSelect={() => openGroup(group)}
                        />
                      </motion.div>
                    ))}
                  </div>
                </section>
              )}

              {/* Each card shows its own level. */}
              {!isLoading && communityGroups.length > 0 && (
                <section className="mb-12">
                  <h2 className="text-2xl font-bold mb-1">Community Circles</h2>
                  <p className="text-muted-foreground mb-6">Run by members. Join in, ask questions and share.</p>
                  <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
                    {communityGroups.map((group, index) => (
                      <motion.div
                        key={group.id}
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: index * 0.1 }}
                      >
                        <GroupCard
                          group={group}
                          onSelect={() => openGroup(group)}
                        />
                      </motion.div>
                    ))}
                  </div>
                </section>
              )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      <Footer />
    </div>
  );
}