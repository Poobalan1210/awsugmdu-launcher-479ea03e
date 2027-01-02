import { awardPoints } from '@/lib/points';
import { useState, useEffect, useRef } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Switch } from '@/components/ui/switch';
import { Users, CheckCircle, Clock, Award, Link2, Mail, Eye, Check, ChevronDown, Trophy, Shield, UserCog } from 'lucide-react';
import { User as UserType, communityRoles, CommunityRole, UserRoleAssignment } from '@/lib/types';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { Pager } from '@/components/common/Pager';

// Members Tab Component with integrated role management and points awarding
const MEMBERS_PAGE_SIZE = 50;

export function MembersTab({ allUsers, onRefresh }: { allUsers: UserType[]; onRefresh?: () => void }) {
  const { user: authUser, refreshUser } = useAuth();
  const [userRoles, setUserRoles] = useState<UserRoleAssignment[]>([]);
  // New totals for members awarded points here, until the list reloads.
  const [userPoints, setUserPoints] = useState<Record<string, number>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedUser, setSelectedUser] = useState<UserType | null>(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isAwardDialogOpen, setIsAwardDialogOpen] = useState(false);
  const [awardForm, setAwardForm] = useState({ points: '', reason: '' });
  // Changes made here, on top of what the member list says.
  const [hiddenFromLeaderboard, setHiddenFromLeaderboard] = useState<Record<string, boolean>>({});
  const isHidden = (user: UserType) => hiddenFromLeaderboard[user.id] ?? !!user.hideFromLeaderboard;
  const [page, setPage] = useState(0);
  const [updatingVisibility, setUpdatingVisibility] = useState<string | null>(null);

  // Load roles from API on mount
  useEffect(() => {
    const loadRoles = async () => {
      try {
        const { getAllUserRoles } = await import('@/lib/userRoles');
        const roles = await getAllUserRoles();
        setUserRoles(roles);
      } catch (error) {
        console.error('Error loading roles:', error);
        toast.error("Roles couldn't be loaded, so members' roles aren't shown. Refresh to try again.");
      }
    };
    loadRoles();
  }, []);

  const query = searchQuery.trim().toLowerCase();
  const filteredUsers = allUsers.filter(user =>
    user.name?.toLowerCase().includes(query) || user.email?.toLowerCase().includes(query)
  );
  const visibleUsers = filteredUsers.slice(page * MEMBERS_PAGE_SIZE, (page + 1) * MEMBERS_PAGE_SIZE);

  const getUserRoles = (userId: string): CommunityRole[] => {
    return userRoles.filter(ur => ur.userId === userId).map(ur => ur.role);
  };

  const handleToggleRole = async (userId: string, role: CommunityRole) => {
    // Don't allow removing the member role
    if (role === 'member') {
      toast.error("Member role cannot be removed");
      return;
    }

    const existingRoleAssignment = userRoles.find(ur => ur.userId === userId && ur.role === role);

    try {
      if (existingRoleAssignment) {
        // Remove role
        const { removeRole } = await import('@/lib/userRoles');
        await removeRole(existingRoleAssignment.id);
        setUserRoles(prev => prev.filter(ur => !(ur.userId === userId && ur.role === role)));
        toast.success(`Removed ${role} role`);
      } else {
        // Add role
        const { assignRole } = await import('@/lib/userRoles');
        const newAssignment = await assignRole({
          userId,
          role,
          assignedBy: authUser?.id || ''
        });
        setUserRoles(prev => [...prev, newAssignment]);
        toast.success(`Assigned ${role} role`);
      }
    } catch (error) {
      console.error('Error toggling role:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to update role');
    }
  };

  // The same id until the award succeeds, so clicking twice or trying again
  // after an error can't give the points twice.
  const awardRequestId = useRef(crypto.randomUUID());
  const [awarding, setAwarding] = useState(false);

  const handleAwardPoints = async () => {
    if (!selectedUser || !awardForm.points || !awardForm.reason) {
      toast.error("Please fill in all fields");
      return;
    }

    const pointsNum = parseInt(awardForm.points);
    if (isNaN(pointsNum) || pointsNum <= 0) {
      toast.error("Please enter a valid positive number");
      return;
    }

    setAwarding(true);
    try {
      await awardPoints({ userId: selectedUser.id, points: pointsNum, reason: awardForm.reason, type: 'adhoc', requestId: awardRequestId.current });
      awardRequestId.current = crypto.randomUUID();

      setUserPoints(prev => ({
        ...prev,
        [selectedUser.id]: (prev[selectedUser.id] ?? selectedUser.points ?? 0) + pointsNum
      }));

      toast.success(`Awarded ${pointsNum} points to ${selectedUser.name}`);
      setAwardForm({ points: '', reason: '' });
      setIsAwardDialogOpen(false);
      await refreshUser();
    } catch (error) {
      console.error('Error awarding points:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to award points');
    } finally {
      setAwarding(false);
    }
  };

  const getRoleInfo = (role: CommunityRole) => {
    return communityRoles.find(r => r.value === role);
  };

  const handleToggleLeaderboardVisibility = async (userId: string, hide: boolean) => {
    setUpdatingVisibility(userId);
    // Optimistic update
    setHiddenFromLeaderboard(prev => ({ ...prev, [userId]: hide }));
    try {
      const { updateUserProfile } = await import('@/lib/userProfile');
      await updateUserProfile(userId, { hideFromLeaderboard: hide });
      toast.success(hide ? 'User hidden from leaderboard' : 'User shown on leaderboard');
      onRefresh?.();
    } catch (error) {
      console.error('Error updating leaderboard visibility:', error);
      toast.error('Failed to update leaderboard visibility');
      // Revert on failure
      setHiddenFromLeaderboard(prev => ({ ...prev, [userId]: !hide }));
    } finally {
      setUpdatingVisibility(null);
    }
  };

  return (
    <div className="space-y-6">
      <Card className="glass-card">
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Users className="h-5 w-5 text-primary" />
                Community Members
              </CardTitle>
              <CardDescription>View members and manage their roles</CardDescription>
            </div>
            <Input
              placeholder="Search members..."
              aria-label="Search members by name or email"
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); setPage(0); }}
              className="max-w-xs"
            />
          </div>
        </CardHeader>
        <CardContent>
          {/* Users Table */}
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Member</TableHead>
                  <TableHead>Contact</TableHead>
                  <TableHead>Points</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleUsers.map(user => {
                  const roles = getUserRoles(user.id);
                  const currentPoints = userPoints[user.id] ?? user.points ?? 0;
                  return (
                    <TableRow key={user.id} className="cursor-pointer hover:bg-muted/50">
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <Avatar className="h-9 w-9">
                            <AvatarImage src={user.avatar} />
                            <AvatarFallback>{user.name.charAt(0)}</AvatarFallback>
                          </Avatar>
                          <div>
                            <p className="font-medium">{user.name}</p>
                            <p className="text-xs text-muted-foreground">{user.designation}</p>
                            {isHidden(user) && (
                              <Badge variant="outline" className="mt-1 gap-1 text-[10px] py-0 h-4 text-muted-foreground border-muted-foreground/30">
                                <Eye className="h-2.5 w-2.5" />
                                Hidden from leaderboard
                              </Badge>
                            )}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="text-sm">
                          <p className="text-muted-foreground">{user.email}</p>
                          {user.company && (
                            <p className="text-xs text-muted-foreground">{user.company}</p>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <Trophy className="h-4 w-4 text-amber-500" />
                          <span className="font-medium">{currentPoints}</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <Dialog open={isDialogOpen && selectedUser?.id === user.id} onOpenChange={(open) => {
                          setIsDialogOpen(open);
                          if (!open) setSelectedUser(null);
                        }}>
                          <DialogTrigger asChild>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setSelectedUser(user);
                                setIsDialogOpen(true);
                              }}
                              className="gap-1"
                            >
                              <Eye className="h-4 w-4" />
                              View
                            </Button>
                          </DialogTrigger>
                          <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
                            <DialogHeader>
                              <DialogTitle>Member Profile</DialogTitle>
                              <DialogDescription>
                                View member details and manage their roles
                              </DialogDescription>
                            </DialogHeader>
                            <div className="py-4 space-y-6">
                              {/* Member Info */}
                              <div className="flex flex-wrap items-center gap-4 p-4 bg-muted/50 rounded-lg">
                                <Avatar className="h-16 w-16">
                                  <AvatarImage src={user.avatar} />
                                  <AvatarFallback className="text-xl">{user.name.charAt(0)}</AvatarFallback>
                                </Avatar>
                                <div className="min-w-0 flex-1 basis-40">
                                  <p className="text-lg font-semibold">{user.name}</p>
                                  <p className="text-sm text-muted-foreground">{user.email}</p>
                                  {user.designation && (
                                    <p className="text-sm text-muted-foreground">{user.designation} {user.company && `at ${user.company}`}</p>
                                  )}
                                </div>
                                <div className="ml-auto text-right">
                                  <div className="flex items-center gap-1 justify-end">
                                    <Trophy className="h-5 w-5 text-amber-500" />
                                    <span className="text-xl font-bold">{userPoints[user.id] ?? user.points ?? 0}</span>
                                  </div>
                                  <p className="text-xs text-muted-foreground">points</p>
                                </div>
                              </div>

                              {/* Meetup Verification */}
                              <div>
                                <h4 className="font-medium mb-3 flex items-center gap-2">
                                  <Link2 className="h-4 w-4 text-primary" />
                                  Meetup Verification
                                </h4>
                                {user.meetupVerified ? (
                                  <div className="flex items-center gap-2 p-3 bg-green-500/10 border border-green-500/20 rounded-lg">
                                    <CheckCircle className="h-5 w-5 text-green-500" />
                                    <div>
                                      <p className="text-sm font-medium text-green-700">Account Verified</p>
                                      <p className="text-xs text-green-600/80">User can join sprints and register for meetups</p>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="flex flex-col gap-3 p-3 bg-amber-500/10 border border-amber-500/20 rounded-lg">
                                    <div className="flex items-center gap-2">
                                      <Clock className="h-5 w-5 text-amber-500" />
                                      <div>
                                        <p className="text-sm font-medium text-amber-700">Verification Required</p>
                                        <p className="text-xs text-amber-600/80">User is currently blocked from joining sprints</p>
                                      </div>
                                    </div>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="w-full bg-white hover:bg-amber-50 border-amber-200 text-amber-700"
                                      onClick={async () => {
                                        try {
                                          const { updateUserProfile } = await import('@/lib/userProfile');
                                          await updateUserProfile(user.id, {
                                            meetupVerified: true,
                                            meetupVerificationStatus: 'approved'
                                          });
                                          toast.success(`${user.name} has been verified!`);
                                          onRefresh?.();
                                        } catch (error) {
                                          console.error('Error verifying user:', error);
                                          toast.error('Failed to verify user');
                                        }
                                      }}
                                    >
                                      <CheckCircle className="h-4 w-4 mr-2" />
                                      Manually Verify Meetup Membership
                                    </Button>
                                  </div>
                                )}
                              </div>

                              {/* Leaderboard Visibility */}
                              <div>
                                <h4 className="font-medium mb-3 flex items-center gap-2">
                                  <Trophy className="h-4 w-4 text-primary" />
                                  Leaderboard Visibility
                                </h4>
                                <div className="flex items-center justify-between gap-3 p-3 bg-muted/50 rounded-lg">
                                  <div>
                                    <p className="text-sm font-medium">Show on leaderboard</p>
                                    <p className="text-xs text-muted-foreground">
                                      {isHidden(user)
                                        ? 'This member is hidden from the public leaderboard'
                                        : 'This member appears on the public leaderboard'}
                                    </p>
                                  </div>
                                  <Switch
                                    checked={!isHidden(user)}
                                    disabled={updatingVisibility === user.id}
                                    onCheckedChange={(checked) => handleToggleLeaderboardVisibility(user.id, !checked)}
                                  />
                                </div>
                              </div>

                              {/* Current Roles */}
                              <div>
                                <h4 className="font-medium mb-3 flex items-center gap-2">
                                  <Shield className="h-4 w-4 text-primary" />
                                  Assigned Roles
                                </h4>
                                <div className="flex flex-wrap gap-2 mb-3">
                                  {roles.filter(r => r !== 'member').length > 0 ? (
                                    roles.filter(r => r !== 'member').map(role => {
                                      const roleInfo = getRoleInfo(role);
                                      return (
                                        <Badge key={role} variant="secondary" className="gap-1">
                                          <span>{roleInfo?.icon}</span>
                                          {roleInfo?.label}
                                        </Badge>
                                      );
                                    })
                                  ) : (
                                    <p className="text-sm text-muted-foreground">No special roles assigned</p>
                                  )}
                                </div>
                                <Popover>
                                  <PopoverTrigger asChild>
                                    <Button variant="outline" size="sm" className="gap-2 w-full justify-between">
                                      <div className="flex items-center gap-1 flex-wrap">
                                        <UserCog className="h-4 w-4" />
                                        <span>Manage Roles</span>
                                      </div>
                                      <ChevronDown className="h-4 w-4 opacity-50" />
                                    </Button>
                                  </PopoverTrigger>
                                  <PopoverContent className="w-56 p-1" align="start">
                                    {communityRoles.filter(r => r.value !== 'member').map(role => {
                                      const hasRole = roles.includes(role.value);
                                      return (
                                        <Button
                                          key={role.value}
                                          variant="ghost"
                                          size="sm"
                                          className={`w-full justify-start gap-2 ${hasRole ? 'bg-primary/10' : ''}`}
                                          onClick={() => handleToggleRole(user.id, role.value)}
                                        >
                                          {hasRole && <Check className="h-4 w-4" />}
                                          <span>{role.icon}</span>
                                          <span>{role.label}</span>
                                        </Button>
                                      );
                                    })}
                                  </PopoverContent>
                                </Popover>
                              </div>

                              {/* Additional Actions */}
                              <div className="flex gap-2 pt-2 border-t">
                                {user.email && (
                                  <Button variant="outline" size="sm" className="gap-1 flex-1" asChild>
                                    <a href={`mailto:${user.email}`}>
                                      <Mail className="h-4 w-4" />
                                      Send Email
                                    </a>
                                  </Button>
                                )}
                                <Dialog open={isAwardDialogOpen} onOpenChange={setIsAwardDialogOpen}>
                                  <DialogTrigger asChild>
                                    <Button size="sm" className="gap-1 flex-1">
                                      <Award className="h-4 w-4" />
                                      Award Points
                                    </Button>
                                  </DialogTrigger>
                                  <DialogContent>
                                    <DialogHeader>
                                      <DialogTitle>Award Points to {user.name}</DialogTitle>
                                      <DialogDescription>
                                        Add ad-hoc points with a reason. This will be recorded in their activity.
                                      </DialogDescription>
                                    </DialogHeader>
                                    <div className="space-y-4 py-4">
                                      <div className="space-y-2">
                                        <Label>Reason / Activity Name *</Label>
                                        <Input
                                          placeholder="e.g., Community contribution, Event help..."
                                          value={awardForm.reason}
                                          onChange={(e) => setAwardForm(prev => ({ ...prev, reason: e.target.value }))}
                                        />
                                      </div>
                                      <div className="space-y-2">
                                        <Label>Number of Points *</Label>
                                        <Input
                                          type="number"
                                          placeholder="e.g., 50"
                                          min="1"
                                          value={awardForm.points}
                                          onChange={(e) => setAwardForm(prev => ({ ...prev, points: e.target.value }))}
                                        />
                                      </div>
                                      <div className="flex gap-2 pt-2">
                                        <Button variant="outline" onClick={() => setIsAwardDialogOpen(false)} className="flex-1">
                                          Cancel
                                        </Button>
                                        <Button disabled={awarding} onClick={handleAwardPoints} className="flex-1 gap-1">
                                          <Award className="h-4 w-4" />
                                          Award Points
                                        </Button>
                                      </div>
                                    </div>
                                  </DialogContent>
                                </Dialog>
                              </div>
                            </div>
                          </DialogContent>
                        </Dialog>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          {filteredUsers.length === 0 && (
            <p className="py-8 text-center text-muted-foreground">No members match your search.</p>
          )}
          <Pager page={page} pageSize={MEMBERS_PAGE_SIZE} total={filteredUsers.length} onPageChange={setPage} label="members" />
        </CardContent>
      </Card>
    </div>
  );
}
