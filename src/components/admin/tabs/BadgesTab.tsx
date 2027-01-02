import { isBuiltInBadge } from '@/lib/builtInBadges';
import { LoadFailed } from '@/components/common/LoadFailed';
import { useState, useEffect } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, Award, Trash2, X, Medal, Loader2, Image as ImageIcon } from 'lucide-react';
import { Sprint, User as UserType, Meetup, Badge as BadgeType, BadgeCriteriaType, criteriaTypeLabels, BadgeCriteria } from '@/lib/types';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { toast } from 'sonner';
import { BadgeImage } from '@/components/badges/BadgeImage';
import { useAuth } from '@/contexts/AuthContext';
import { BadgeCandidates } from '@/components/admin/BadgeCandidates';
import { badgeRule } from '@/lib/badgeRules';
import { confirmAction } from '@/lib/confirm';

// Badge Management Tab Component
export function BadgesTab({ allUsers, sprints, meetups }: { allUsers: UserType[]; sprints: Sprint[]; meetups: Meetup[] }) {
  const { user: authUser, refreshUser } = useAuth();

  const [badges, setBadges] = useState<BadgeType[]>([]);
  const [badgesFailed, setBadgesFailed] = useState(false);
  const [badgesLoading, setBadgesLoading] = useState(true);
  const [awarding, setAwarding] = useState(false);
  // Holders are read from each member's `badges`, which award/revoke update
  // in place; this re-renders the tab after such a change.
  const [, setHoldersVersion] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBadge, setSelectedBadge] = useState<BadgeType | null>(null);
  const [isAwardDialogOpen, setIsAwardDialogOpen] = useState(false);
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState('');
  const [awardReason, setAwardReason] = useState('');
  const [newBadge, setNewBadge] = useState({
    name: '',
    description: '',
    icon: '🏆',
    imageUrl: '',          // uploaded image URL (takes priority over icon)
    iconMode: 'emoji' as 'emoji' | 'image',  // which tab is active
    criteriaType: 'manual' as BadgeCriteriaType,
    threshold: 1
  });
  const [badgeImageUploading, setBadgeImageUploading] = useState(false);

  // Load badges from API on mount
  useEffect(() => {
    const load = async () => {
      setBadgesLoading(true);
      try {
        const { getBadges } = await import('@/lib/badges');
        const fetched = await getBadges();
        setBadges(fetched);
      } catch (err) {
        console.error('Failed to load badges:', err);
        setBadgesFailed(true);
      } finally {
        setBadgesLoading(false);
      }
    };
    load();
  }, []);

  const filteredBadges = badges.filter(badge =>
    badge.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    badge.description.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const getCriteriaColor = (type: BadgeCriteriaType) => {
    switch (type) {
      case 'manual': return 'bg-purple-500/10 text-purple-600 border-purple-500/30';
      case 'sprints_completed': return 'bg-blue-500/10 text-blue-600 border-blue-500/30';
      case 'meetups_attended': return 'bg-green-500/10 text-green-600 border-green-500/30';
      case 'submissions_approved': return 'bg-amber-500/10 text-amber-600 border-amber-500/30';
      case 'points_earned': return 'bg-rose-500/10 text-rose-600 border-rose-500/30';
      case 'sessions_delivered': return 'bg-cyan-500/10 text-cyan-600 border-cyan-500/30';
      case 'certifications_earned': return 'bg-emerald-500/10 text-emerald-600 border-emerald-500/30';
      default: return 'bg-gray-500/10 text-gray-600 border-gray-500/30';
    }
  };

  const getUsersWithBadge = (badgeId: string) => {
    return allUsers.filter(user => user.badges?.some(b => b.id === badgeId));
  };

  const getUsersWithoutBadge = (badgeId: string) => {
    return allUsers.filter(user => !user.badges?.some(b => b.id === badgeId));
  };

  const handleAwardBadge = async () => {
    if (!selectedBadge || !selectedUserId) {
      toast.error('Please select a user');
      return;
    }
    const user = allUsers.find(u => u.id === selectedUserId);
    if (!user) {
      toast.error('User not found');
      return;
    }

    setAwarding(true);
    try {
      await award(selectedBadge, user, awardReason.trim() || undefined);
      setSelectedUserId('');
      setAwardReason('');
      setIsAwardDialogOpen(false);
    } catch (error) {
      console.error('Error awarding badge:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to award badge. Please try again.');
    } finally {
      setAwarding(false);
    }
  };

  const award = async (badge: BadgeType, user: UserType, reason?: string) => {
    const { awardBadge } = await import('@/lib/badges');
    const result = await awardBadge(badge.id, user.id, reason);
    user.badges ??= [];
    if (!user.badges.some(b => b.id === badge.id)) user.badges.push(result.badge);
    setHoldersVersion(v => v + 1);

    if (result.emailed) {
      toast.success(`Awarded "${badge.name}" to ${user.name}`, { description: 'They have been emailed.' });
    } else {
      toast.warning(`Awarded "${badge.name}" to ${user.name}`, { description: 'The award is saved, but the email could not be sent.' });
    }
    if (authUser?.id === user.id) await refreshUser();
  };

  const handleAwardCandidate = async (badge: BadgeType, user: UserType) => {
    const confirmed = await confirmAction({
      title: `Award "${badge.name}" to ${user.name}?`,
      description: 'It goes on their profile and they get an email about it.',
      confirmLabel: 'Award',
    });
    if (!confirmed) return;
    try {
      await award(badge, user);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to award badge. Please try again.');
    }
  };

  const handleRevokeBadge = async (badge: BadgeType, user: UserType) => {
    if (!await confirmAction({ title: `Revoke "${badge.name}" from ${user.name}?`, description: 'Their badge stops verifying and leaves their profile.', confirmLabel: 'Revoke', destructive: true })) return;
    try {
      const { revokeBadge } = await import('@/lib/badges');
      await revokeBadge(badge.id, user.id);
      const i = user.badges.findIndex(b => b.id === badge.id);
      if (i !== -1) user.badges.splice(i, 1);
      setHoldersVersion(v => v + 1);
      toast.success(`Revoked "${badge.name}" from ${user.name}`);
      if (authUser?.id === user.id) await refreshUser();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to revoke badge');
    }
  };

  const handleCreateBadge = async () => {
    if (!newBadge.name || !newBadge.description) {
      toast.error('Please fill in all required fields');
      return;
    }

    const criteria: BadgeCriteria = {
      type: newBadge.criteriaType,
      threshold: newBadge.criteriaType !== 'manual' ? newBadge.threshold : undefined,
      description: newBadge.criteriaType === 'manual'
        ? 'Manually awarded by admins'
        : `${criteriaTypeLabels[newBadge.criteriaType]}: ${newBadge.threshold}`
    };

    try {
      const { createBadge } = await import('@/lib/badges');
      const badge = await createBadge({
        name: newBadge.name,
        description: newBadge.description,
        icon: newBadge.icon,
        imageUrl: newBadge.imageUrl || undefined,
        criteria,
      });
      setBadges(prev => [...prev, badge]);
      toast.success(`Created badge "${badge.name}"`);
      setNewBadge({ name: '', description: '', icon: '🏆', imageUrl: '', iconMode: 'emoji', criteriaType: 'manual', threshold: 1 });
      setIsCreateDialogOpen(false);
    } catch (err: any) {
      toast.error(err.message || 'Failed to create badge');
    }
  };

  const handleDeleteBadge = async (badgeId: string) => {
    if (isBuiltInBadge(badgeId)) {
      toast.error('Cannot delete a built-in badge.');
      return;
    }
    if (!await confirmAction({ title: 'Delete this badge?', description: "This can't be undone.", confirmLabel: 'Delete', destructive: true })) return;
    try {
      const { deleteBadge } = await import('@/lib/badges');
      await deleteBadge(badgeId);
      setBadges(prev => prev.filter(b => b.id !== badgeId));
      toast.success('Badge deleted.');
    } catch (err: any) {
      toast.error(err.message || 'Failed to delete badge');
    }
  };

  const emojiOptions = ['🏆', '🚀', '⭐', '🎯', '🔥', '💎', '🌟', '🎖️', '🥇', '🎓', '✨', '💡', '🤝', '✍️', '🔒', '☁️', '📜', '🎤'];
  return (
    <div className="space-y-6">
      {/* Header with Create Button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold flex items-center gap-2">
            <Medal className="h-5 w-5 text-primary" />
            Badge Management
          </h2>
          <p className="text-sm text-muted-foreground">Create badges and award them to community members</p>
        </div>
        <Dialog open={isCreateDialogOpen} onOpenChange={setIsCreateDialogOpen}>
          <DialogTrigger asChild>
            <Button className="gap-2">
              <Plus className="h-4 w-4" />
              Create Badge
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Create New Badge</DialogTitle>
              <DialogDescription>
                Create a custom badge to award to community members
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <Label>Badge Name *</Label>
                <Input
                  placeholder="e.g., Community Champion"
                  value={newBadge.name}
                  onChange={(e) => setNewBadge(prev => ({ ...prev, name: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label>Description *</Label>
                <Textarea
                  placeholder="e.g., Awarded to exceptional community contributors"
                  value={newBadge.description}
                  onChange={(e) => setNewBadge(prev => ({ ...prev, description: e.target.value }))}
                  rows={2}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Badge Image</Label>
                  {/* Tab switcher: Emoji vs Upload */}
                  <div className="flex rounded-md border overflow-hidden text-xs">
                    <button
                      type="button"
                      className={`flex-1 py-1.5 font-medium transition-colors ${newBadge.iconMode === 'emoji' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}
                      onClick={() => setNewBadge(prev => ({ ...prev, iconMode: 'emoji' }))}
                    >
                      Emoji
                    </button>
                    <button
                      type="button"
                      className={`flex-1 py-1.5 font-medium transition-colors ${newBadge.iconMode === 'image' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}
                      onClick={() => setNewBadge(prev => ({ ...prev, iconMode: 'image' }))}
                    >
                      Upload
                    </button>
                  </div>

                  {newBadge.iconMode === 'emoji' ? (
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button variant="outline" className="w-full text-2xl h-12">
                          {newBadge.icon}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-64">
                        <div className="grid grid-cols-6 gap-2">
                          {emojiOptions.map(emoji => (
                            <Button
                              key={emoji}
                              variant="ghost"
                              className="h-10 w-10 text-xl p-0"
                              onClick={() => setNewBadge(prev => ({ ...prev, icon: emoji }))}
                            >
                              {emoji}
                            </Button>
                          ))}
                        </div>
                      </PopoverContent>
                    </Popover>
                  ) : (
                    <div className="space-y-2">
                      {/* Preview */}
                      {newBadge.imageUrl ? (
                        <div className="relative w-full h-24 rounded-lg border overflow-hidden bg-muted/30 flex items-center justify-center">
                          <img
                            src={newBadge.imageUrl}
                            alt="Badge preview"
                            className="h-20 w-20 object-contain rounded-full"
                          />
                          <button
                            type="button"
                            onClick={() => setNewBadge(prev => ({ ...prev, imageUrl: '' }))}
                            className="absolute top-1 right-1 bg-background rounded-full p-0.5 border shadow-sm hover:bg-muted"
                            aria-label="Remove image"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ) : (
                        <label className="flex flex-col items-center justify-center w-full h-24 rounded-lg border-2 border-dashed border-muted-foreground/30 hover:border-primary/50 cursor-pointer bg-muted/20 hover:bg-muted/40 transition-colors">
                          {badgeImageUploading ? (
                            <div className="flex flex-col items-center gap-1">
                              <Loader2 className="h-5 w-5 animate-spin text-primary" />
                              <span className="text-xs text-muted-foreground">Uploading…</span>
                            </div>
                          ) : (
                            <div className="flex flex-col items-center gap-1">
                              <ImageIcon className="h-5 w-5 text-muted-foreground" />
                              <span className="text-xs text-muted-foreground">Click to upload</span>
                              <span className="text-xs text-muted-foreground/60">PNG, JPG, SVG · max 2 MB</span>
                            </div>
                          )}
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/svg+xml,image/webp"
                            className="hidden"
                            disabled={badgeImageUploading}
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              if (!file) return;
                              if (file.size > 2 * 1024 * 1024) {
                                toast.error('Image must be under 2 MB');
                                return;
                              }
                              setBadgeImageUploading(true);
                              try {
                                const { uploadFileToS3 } = await import('@/lib/s3Upload');
                                const url = await uploadFileToS3(file, 'badge-images');
                                // Verify the upload actually succeeded by checking the URL is an S3 URL
                                if (!url.startsWith('http')) {
                                  throw new Error('Upload returned invalid URL');
                                }
                                setNewBadge(prev => ({ ...prev, imageUrl: url }));
                                toast.success('Image uploaded!');
                              } catch (err: any) {
                                toast.error(err instanceof Error ? err.message : 'Image upload failed. Please try again or paste a URL directly.');
                                // Do NOT store a local blob URL — it won't work after the dialog closes
                              } finally {
                                setBadgeImageUploading(false);
                              }
                              e.target.value = '';
                            }}
                          />
                        </label>
                      )}
                      {/* URL paste fallback */}
                      <Input
                        placeholder="…or paste an image URL"
                        value={newBadge.imageUrl}
                        onChange={e => setNewBadge(prev => ({ ...prev, imageUrl: e.target.value }))}
                        className="text-xs h-8"
                      />
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  <Label>Award Criteria *</Label>
                  <Select
                    value={newBadge.criteriaType}
                    onValueChange={(value: BadgeCriteriaType) =>
                      setNewBadge(prev => ({ ...prev, criteriaType: value }))
                    }
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="manual">Manual Award Only</SelectItem>
                      <SelectItem value="sprints_completed">Sprints Completed</SelectItem>
                      <SelectItem value="meetups_attended">Meetups Attended</SelectItem>
                      <SelectItem value="submissions_approved">Submissions Approved</SelectItem>
                      <SelectItem value="points_earned">Points Earned</SelectItem>
                      <SelectItem value="sessions_delivered">Sessions Delivered</SelectItem>
                      <SelectItem value="certifications_earned">Certifications Earned</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {newBadge.criteriaType !== 'manual' && (
                <div className="space-y-2">
                  <Label>Threshold (e.g., complete {newBadge.threshold} {newBadge.criteriaType.replace('_', ' ')})</Label>
                  <Input
                    type="number"
                    min={1}
                    value={newBadge.threshold}
                    onChange={(e) => setNewBadge(prev => ({ ...prev, threshold: parseInt(e.target.value) || 1 }))}
                  />
                </div>
              )}
              <Button onClick={handleCreateBadge} className="w-full gap-1">
                <Plus className="h-4 w-4" />
                Create Badge
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Search */}
      <Input
        placeholder="Search badges..."
        value={searchQuery}
        onChange={(e) => setSearchQuery(e.target.value)}
        className="max-w-md"
      />

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card className="glass-card">
          <CardContent className="p-4 text-center">
            <div className="text-3xl font-bold text-primary">{badges.length}</div>
            <p className="text-sm text-muted-foreground">Total Badges</p>
          </CardContent>
        </Card>
        <Card className="glass-card">
          <CardContent className="p-4 text-center">
            <div className="text-3xl font-bold text-purple-500">
              {badges.filter(b => !badgeRule(b)).length}
            </div>
            <p className="text-sm text-muted-foreground">Manual</p>
          </CardContent>
        </Card>
        <Card className="glass-card">
          <CardContent className="p-4 text-center">
            <div className="text-3xl font-bold text-blue-500">
              {badges.filter(b => badgeRule(b)).length}
            </div>
            <p className="text-sm text-muted-foreground">Rule-based</p>
          </CardContent>
        </Card>
        <Card className="glass-card">
          <CardContent className="p-4 text-center">
            <div className="text-3xl font-bold text-green-500">
              {badges.reduce((total, b) => total + getUsersWithBadge(b.id).length, 0)}
            </div>
            <p className="text-sm text-muted-foreground">Total Awarded</p>
          </CardContent>
        </Card>
      </div>

      {badgesFailed && <LoadFailed what="The badges" onRetry={() => window.location.reload()} />}
      {!badgesLoading && !badgesFailed && (
        <BadgeCandidates badges={badges} users={allUsers} sprints={sprints} meetups={meetups} onAward={handleAwardCandidate} />
      )}

      {/* Badges Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {filteredBadges.map(badge => {
          const usersWithBadge = getUsersWithBadge(badge.id);
          return (
            <Card key={badge.id} className="glass-card hover-lift">
              <CardContent className="p-4">
                <div className="flex items-start gap-4">
                  <div className={badge.imageUrl
                    ? 'flex-shrink-0 w-12 h-12 rounded-full bg-gradient-to-br from-amber-400/20 to-orange-500/20 border-2 border-amber-400/40 flex items-center justify-center overflow-hidden'
                    : 'flex-shrink-0 w-12 h-14 flex items-center justify-center'}>
                    <BadgeImage badge={badge} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <h3 className="font-semibold truncate">{badge.name}</h3>
                      <Badge className={getCriteriaColor(badge.criteria?.type)}>
                        {badgeRule(badge) ? 'Rule' : 'Manual'}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground mb-1 italic">
                      {badge.criteria?.description}
                    </p>
                    <p className="text-sm text-muted-foreground mb-3">{badge.description}</p>
                    <div className="flex items-center gap-2 mb-3">
                      <div className="flex -space-x-2">
                        {usersWithBadge.slice(0, 4).map(user => (
                          <Avatar key={user.id} className="h-6 w-6 border-2 border-background">
                            <AvatarImage src={user.avatar} />
                            <AvatarFallback className="text-xs">{user.name.charAt(0)}</AvatarFallback>
                          </Avatar>
                        ))}
                        {usersWithBadge.length > 4 && (
                          <div className="h-6 w-6 rounded-full bg-muted flex items-center justify-center text-xs border-2 border-background">
                            +{usersWithBadge.length - 4}
                          </div>
                        )}
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {usersWithBadge.length} awarded
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <Dialog
                        open={isAwardDialogOpen && selectedBadge?.id === badge.id}
                        onOpenChange={(open) => {
                          setIsAwardDialogOpen(open);
                          if (!open) setSelectedBadge(null);
                        }}
                      >
                        <DialogTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            className="flex-1 gap-1"
                            onClick={() => {
                              setSelectedBadge(badge);
                              setIsAwardDialogOpen(true);
                            }}
                          >
                            <Award className="h-4 w-4" />
                            Award Badge
                          </Button>
                        </DialogTrigger>
                      <DialogContent>
                        <DialogHeader>
                          <DialogTitle className="flex items-center gap-2">
                            <div className="w-8 h-9 flex items-center justify-center overflow-hidden flex-shrink-0">
                              <BadgeImage badge={badge} className={badge.imageUrl ? 'rounded-full' : undefined} emojiClassName="text-lg" />
                            </div>
                            Award "{badge.name}"
                          </DialogTitle>
                          <DialogDescription>
                            The member gets a verifiable Open Badge on their profile and an email.
                          </DialogDescription>
                        </DialogHeader>
                        <div className="space-y-4 py-4">
                          <div className="space-y-2">
                            <Label>Select Member *</Label>
                            <Select value={selectedUserId} onValueChange={setSelectedUserId}>
                              <SelectTrigger><SelectValue placeholder="Choose a member..." /></SelectTrigger>
                              <SelectContent>
                                {getUsersWithoutBadge(badge.id).map(user => (
                                  <SelectItem key={user.id} value={user.id}>
                                    <div className="flex items-center gap-2">
                                      <Avatar className="h-6 w-6">
                                        <AvatarImage src={user.avatar} />
                                        <AvatarFallback>{user.name.charAt(0)}</AvatarFallback>
                                      </Avatar>
                                      {user.name}
                                    </div>
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-2">
                            <Label>Reason (Optional)</Label>
                            <Input
                              placeholder="e.g., Outstanding contribution to..."
                              value={awardReason}
                              onChange={(e) => setAwardReason(e.target.value)}
                            />
                          </div>
                          <div className="flex gap-2 pt-2">
                            <Button
                              variant="outline"
                              onClick={() => setIsAwardDialogOpen(false)}
                              className="flex-1"
                            >
                              Cancel
                            </Button>
                            <Button onClick={handleAwardBadge} className="flex-1 gap-1" disabled={awarding || !selectedUserId}>
                              {awarding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Award className="h-4 w-4" />}
                              {awarding ? 'Awarding…' : 'Award Badge'}
                            </Button>
                          </div>
                          {usersWithBadge.length > 0 && (
                            <div className="space-y-2 border-t pt-4">
                              <Label>Current holders ({usersWithBadge.length})</Label>
                              <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                                {usersWithBadge.map(holder => (
                                  <div key={holder.id} className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-muted/50">
                                    <Avatar className="h-6 w-6">
                                      <AvatarImage src={holder.avatar} />
                                      <AvatarFallback className="text-xs">{holder.name.charAt(0)}</AvatarFallback>
                                    </Avatar>
                                    <span className="text-sm flex-1 truncate">{holder.name}</span>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 text-destructive hover:text-destructive hover:bg-destructive/10"
                                      onClick={() => handleRevokeBadge(badge, holder)}
                                    >
                                      Revoke
                                    </Button>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      </DialogContent>
                    </Dialog>
                    {/* Delete button — only for custom (non-hardcoded) badges */}
                    {!isBuiltInBadge(badge.id) && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-destructive border-destructive/30 hover:bg-destructive/10 px-2"
                        onClick={() => handleDeleteBadge(badge.id)}
                        aria-label={`Delete ${badge.name}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {filteredBadges.length === 0 && (
        <Card className="glass-card">
          <CardContent className="p-12 text-center">
            <Medal className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
            <h3 className="text-lg font-semibold mb-2">No Badges Found</h3>
            <p className="text-muted-foreground">
              {searchQuery ? 'No badges match your search.' : 'Create your first badge to get started!'}
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
