import React, { useState, useEffect } from 'react';
import { useParams, useSearchParams, Link, Navigate } from 'react-router-dom';
import { authHref, currentPath, safeRedirectPath } from '@/lib/redirect';
import { motion } from 'framer-motion';
import { Header } from '@/components/layout/Header';
import { Footer } from '@/components/layout/Footer';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Progress } from '@/components/ui/progress';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Trophy, Calendar, Target, FileText, Medal, Zap, Linkedin, Github, Twitter, Boxes, ExternalLink, Building, User, Mic, BookOpen, CheckCircle, Clock, Award, ShoppingBag, Loader2, Package, Users, AlertCircle, Pencil, FolderGit2, Plus } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { submitMeetupVerification, normalizeMeetupProfileUrl, getMeetupGroupUrl } from '@/lib/meetup';
import { communityRoles, CommunityRole, User as UserType } from '@/lib/types';
import { getSprints } from '@/lib/sprints';
import { builtInBadges } from '@/lib/builtInBadges';
import { getUserBySlug, getUserProfile, leaderboardQuery, updateUserProfile } from '@/lib/userProfile';
import { getAllColleges, College } from '@/lib/colleges';
import { getUserRoles } from '@/lib/userRoles';
import { format, parseISO } from 'date-fns';
import { getOrders, SHIPPING_WINDOW, type Order, type RedeemRequest } from '@/lib/store';
import { getMeetups } from '@/lib/meetups';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PrizeCouponCard } from '@/components/profile/PrizeCouponCard';
import { CheckoutDialog } from '@/components/store/CheckoutDialog';
import { usePrizeClaim } from '@/hooks/usePrizeClaim';
import { useAuth } from '@/contexts/AuthContext';
import { ShareButton } from '@/components/common/ShareButton';
import { generateBadgeShare, generateProfileActivityShare, generateMeetupAttendanceShare } from '@/lib/sharing';
import { OpenBadgeCard } from '@/components/badges/OpenBadgeCard';
import { getShareableProfileUrl } from '@/lib/profileSlug';
import { toast } from 'sonner';
import { useNavigate } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import { EditProfileDialog } from '@/components/profile/EditProfileDialog';
import { MySubmissions } from '@/components/profile/MySubmissions';
import { ContentHistory } from '@/components/profile/ContentHistory';
import { BuilderCenterActions } from '@/components/profile/BuilderCenterActions';
import { BuilderCenterClaimCard } from '@/components/profile/BuilderCenterClaimCard';
import { BuilderCenterClaimDialog } from '@/components/profile/BuilderCenterClaimDialog';
import { BuilderCenterLinkCard } from '@/components/profile/BuilderCenterLinkCard';
import { BuilderCenterAliasDialog } from '@/components/profile/BuilderCenterAliasDialog';
import { builderProfileUrl } from '@/lib/builderCenter';
import { AddContentDialog } from '@/components/profile/AddContentDialog';
import {
  buildContentHistory, getMemberBuilderArticles, getMyBuilderContent, remainingClaimPoints,
} from '@/lib/builderCenter';
import { getSpotlightSubmissions } from '@/lib/spotlight';
import { BadgeImage } from '@/components/badges/BadgeImage';

// The Blogs and Projects tabs, with Builder Center article claims and "Add a
// blog/project", are off for now. Profiles show Badges, Activity and
// Submissions, as before. Set to true to bring them back.
const SHOW_CONTENT_TABS = false;

export default function Profile() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const [profileUser, setProfileUser] = useState<UserType | null>(null);
  const [loading, setLoading] = useState(true);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const { user: authUser, isLoading: authLoading, deleteAccount, refreshUser } = useAuth();
  const queryClient = useQueryClient();
  const [showBuilderDialog, setShowBuilderDialog] = useState(false);
  const [showBuilderAliasDialog, setShowBuilderAliasDialog] = useState(false);
  // "Add a blog" or "Add a project" on the member's own tabs.
  const [addContentType, setAddContentType] = useState<'blog' | 'project' | null>(null);
  // The signed-in member's Kiro University prize coupon, if they won one.
  const prizeClaim = usePrizeClaim();
  // Bumped after a prize is claimed, so the activity history refetches.
  const [pointActivitiesVersion, setPointActivitiesVersion] = useState(0);
  const [sprints, setSprints] = useState<any[]>([]);
  const [loadingSprints, setLoadingSprints] = useState(true);
  const [userCommunityRoles, setUserCommunityRoles] = useState<CommunityRole[]>([]);
  const [loadingRoles, setLoadingRoles] = useState(true);
  const [pointActivities, setPointActivities] = useState<any[]>([]);
  const [loadingPointActivities, setLoadingPointActivities] = useState(true);
  const [colleges, setColleges] = useState<College[]>([]);
  const [selectedOrderDetail, setSelectedOrderDetail] = useState<Order | null>(null);
  const [showOrderDetailDialog, setShowOrderDetailDialog] = useState(false);
  const [loadingOrderDetail, setLoadingOrderDetail] = useState(false);
  // All available badges (hardcoded + custom from API)
  const [allBadges, setAllBadges] = useState<import('@/lib/types').Badge[]>(builtInBadges);

  const [searchParams] = useSearchParams();
  // ?verify=1 opens the Meetup dialog; ?next= is where to go once verified.
  const [showMeetupDialog, setShowMeetupDialog] = useState(searchParams.get('verify') === '1');
  const verifyNext = safeRedirectPath(searchParams.get('next'));
  const [meetupUrl, setMeetupUrl] = useState('');
  const [meetupVerifying, setMeetupVerifying] = useState(false);
  const [meetupError, setMeetupError] = useState<string | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [showEditDialog, setShowEditDialog] = useState(false);

  // Fetch meetups from backend
  const { data: allMeetups = [] } = useQuery({
    queryKey: ['meetups'],
    queryFn: () => getMeetups(),
  });



  // Fetch sprints from backend
  useEffect(() => {
    const fetchSprints = async () => {
      setLoadingSprints(true);
      try {
        const fetchedSprints = await getSprints();
        setSprints(fetchedSprints);
      } catch (error) {
        console.error('Failed to fetch sprints:', error);
        setSprints([]);
      } finally {
        setLoadingSprints(false);
      }
    };
    fetchSprints();
  }, []);

  // Fetch user data
  useEffect(() => {
    const fetchUser = async () => {
      setLoading(true);
      try {
        if (slug) {
          try {
            const found = await getUserBySlug(slug);
            setProfileUser(found && { ...found, points: found.points ?? 0, badges: found.badges || [] });
          } catch (apiError) {
            console.error('Failed to resolve profile slug:', apiError);
            setProfileUser(null);
          }
        } else if (authUser) {
          // Fetch authenticated user from API to get latest data
          try {
            const apiUser = await getUserProfile(authUser.id);
            // Merge API data with auth context data
            setProfileUser({
              ...authUser,
              ...apiUser,
              id: (apiUser as any).userId || apiUser.id || authUser.id,
              points: apiUser.points ?? authUser.points ?? 0,
              badges: apiUser.badges || authUser.badges || [],
            });
          } catch (apiError) {
            console.error('Failed to fetch auth user from API, using context:', apiError);
            setProfileUser(authUser);
          }
        }
      } catch (error) {
        console.error('Failed to fetch user:', error);
        setProfileUser(null);
      } finally {
        setLoading(false);
      }
    };
    fetchUser();
  }, [slug, authUser?.id]); // Depend on slug to refetch when it changes

  // Fetch user roles from API
  useEffect(() => {
    const fetchRoles = async () => {
      if (!profileUser) return;

      setLoadingRoles(true);
      try {
        const roles = await getUserRoles(profileUser.id);
        const roleValues = roles.map(r => r.role);

        // For authenticated users, check if they're an organiser
        if (authUser && profileUser.id === authUser.id && authUser.role === 'organiser') {
          if (!roleValues.includes('organiser')) {
            roleValues.push('organiser');
          }
        }

        // Always ensure member role is present
        if (!roleValues.includes('member')) {
          roleValues.push('member');
        }

        setUserCommunityRoles(roleValues);
      } catch (error) {
        console.error('Failed to fetch user roles:', error);
        // Fallback to member role
        setUserCommunityRoles(['member']);
      } finally {
        setLoadingRoles(false);
      }
    };

    fetchRoles();
  }, [profileUser?.id, authUser?.id, authUser?.role]);

  // Fetch point activities from API
  useEffect(() => {
    const fetchPointActivities = async () => {
      if (!profileUser) return;

      setLoadingPointActivities(true);
      try {
        const { getUserPointActivities } = await import('@/lib/points');
        const activities = await getUserPointActivities(profileUser.id);
        setPointActivities(activities);
      } catch (error) {
        console.error('Failed to fetch point activities:', error);
        setPointActivities([]);
      } finally {
        setLoadingPointActivities(false);
      }
    };

    fetchPointActivities();
  }, [profileUser?.id, pointActivitiesVersion]);

  // Fetch colleges for champ captain check
  useEffect(() => {
    const fetchColleges = async () => {
      try {
        const data = await getAllColleges();
        setColleges(data);
      } catch (error) {
        console.error('Failed to fetch colleges:', error);
      }
    };
    fetchColleges();
  }, []);

  // Fetch all badges (hardcoded + custom) for the "Badges to Unlock" section
  useEffect(() => {
    const fetchAllBadges = async () => {
      try {
        const { getBadges } = await import('@/lib/badges');
        const fetched = await getBadges();
        setAllBadges(fetched);
      } catch {
        // Keep the built-in ones
      }
    };
    fetchAllBadges();
  }, []);

  const user = profileUser;

  // Members without points, or hidden by an organiser, have no rank.
  const { data: leaderboard = [] } = useQuery({ ...leaderboardQuery, enabled: !!user?.points });
  const rank = user?.points ? leaderboard.find((entry) => entry.id === user.id)?.rank : undefined;
  const isOwnProfile = !slug || (authUser && profileUser && profileUser.id === authUser.id);

  // Builder Center articles this member claimed. Public, on every profile.
  const { data: claimedArticles = [], isLoading: loadingClaimedArticles } = useQuery({
    queryKey: ['builder-articles', profileUser?.id],
    queryFn: () => getMemberBuilderArticles(profileUser!.id),
    enabled: Boolean(profileUser?.id),
    retry: 1,
  });

  // Their Community Spotlight entries, for the approved blogs among them.
  const { data: profileSpotlight = [], isLoading: loadingProfileSpotlight } = useQuery({
    queryKey: ['spotlight-user', profileUser?.id],
    queryFn: () => getSpotlightSubmissions(undefined, profileUser!.id),
    enabled: Boolean(profileUser?.id),
    retry: 1,
  });

  // The signed-in member's own suggestions to claim.
  const { data: myBuilderContent } = useQuery({
    queryKey: ['builder-me', authUser?.id],
    queryFn: getMyBuilderContent,
    enabled: Boolean(isOwnProfile && authUser),
    retry: 1,
  });

  const handleMeetupVerification = async () => {
    if (!meetupUrl.trim() || !user) {
      setMeetupError('Please provide your Meetup profile URL.');
      return;
    }

    setMeetupVerifying(true);
    setMeetupError(null);

    try {
      const normalizedUrl = normalizeMeetupProfileUrl(meetupUrl);
      const result = await submitMeetupVerification(user.email, normalizedUrl);

      if (result.isPending || result.isMember) {
        // Update user profile in backend
        await updateUserProfile(user.id, {
          meetupVerified: result.isMember,
          meetupVerificationStatus: result.isPending ? 'pending' : 'approved',
          meetupEmail: normalizedUrl
        });

        toast.success(result.isPending ?
          "Verification submitted for review!" :
          "Meetup membership verified! You earned 100 points."
        );
        setShowMeetupDialog(false);
        // Reload page to reflect new point data and verification status
        setTimeout(() => window.location.assign(verifyNext ?? '/profile'), 1500);
      } else {
        setMeetupError(result.error || 'Please provide a valid Meetup profile URL.');
      }
    } catch (error) {
      setMeetupError(error instanceof Error ? error.message : 'Verification failed');
    } finally {
      setMeetupVerifying(false);
    }
  };

  const handleDeleteAccount = async () => {
    setIsDeleting(true);
    try {
      await deleteAccount();
      toast.success('Your account has been permanently deleted.');
      // Redirect to home
      window.location.href = '/';
    } catch (error: any) {
      toast.error(error.message || 'Failed to delete account');
      setIsDeleting(false);
      setShowDeleteConfirm(false);
    }
  };

  // Show loading state while auth is loading or profile is loading
  if (loading || authLoading) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main className="flex-1 container mx-auto px-4 py-8">
          <div className="animate-pulse space-y-4">
            <div className="h-48 bg-muted rounded-lg" />
            <div className="h-96 bg-muted rounded-lg" />
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  // Signed out on their own profile, from the link in a prize email for
  // instance: log in, then come straight back here.
  if (!slug && !authUser) {
    return <Navigate to={authHref('/login', currentPath())} replace />;
  }

  if (!user) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main className="flex-1 container mx-auto px-4 py-8 flex items-center justify-center">
          <Card className="glass-card max-w-md">
            <CardContent className="p-8 text-center">
              <User className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
              <h2 className="text-xl font-bold mb-2">User Not Found</h2>
              <p className="text-muted-foreground">The user you're looking for doesn't exist.</p>
              <Button asChild className="mt-4">
                <Link to="/">Go Home</Link>
              </Button>
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  // Calculate activity summary for this user
  const userSubmissions = sprints.flatMap(s =>
    s.submissions.filter(sub => sub.userId === user.id)
  );

  const userSprintsParticipated = sprints.filter(s =>
    s.registeredUsers.includes(user.id)
  );

  // Check if user is a Champ Captain (college lead)
  const isChampCaptain = colleges.some(college => college.champsLeadId === user.id);

  const getRoleInfo = (role: CommunityRole) => {
    return communityRoles.find(r => r.value === role);
  };

  // Claimed Builder Center articles, sprint blogs and repos, and approved
  // Spotlight blogs and projects, each once.
  const contentHistory = buildContentHistory({
    claimed: claimedArticles,
    sprintSubmissions: userSubmissions,
    sprintTitle: (sprintId) => {
      const title = sprints.find(s => s.id === sprintId)?.title;
      return typeof title === 'string' ? title : undefined;
    },
    spotlight: profileSpotlight,
  });

  const builderClaimsOpen = Boolean(SHOW_CONTENT_TABS && isOwnProfile && myBuilderContent?.settings.claimsOpen);
  // Linking works while claims are open, or on its own switch.
  const builderLinkingOpen = Boolean(
    isOwnProfile && (myBuilderContent?.settings.claimsOpen || myBuilderContent?.settings.linkingOpen),
  );
  const builderSuggestedCount = myBuilderContent?.articles.filter(a => a.status === 'suggested').length ?? 0;
  const builderReviewableCount = myBuilderContent?.articles
    .filter(a => a.status === 'suggested' || a.status === 'dismissed').length ?? 0;
  const builderLinked = Boolean(myBuilderContent?.links.some(l => l.status === 'verified'));
  const builderAlias = myBuilderContent?.links.find(l => l.status === 'added')?.alias ?? null;
  const builderLinkPoints = myBuilderContent && !myBuilderContent.linkBonus ? myBuilderContent.settings.pointsForLinking : 0;
  const historyLoading = loadingClaimedArticles || loadingProfileSpotlight || loadingSprints;

  // After claiming or linking: new totals now, then refetch.
  const handleBuilderAdded = (result: { pointsAdded: number; points: number | null; redeemablePoints: number | null }) => {
    if (result.points !== null) {
      setProfileUser((prev) => prev ? {
        ...prev,
        points: result.points ?? prev.points,
        redeemablePoints: result.redeemablePoints ?? prev.redeemablePoints,
      } : prev);
    }
    queryClient.invalidateQueries({ queryKey: ['builder-me'] });
    queryClient.invalidateQueries({ queryKey: ['builder-articles'] });
    if (result.pointsAdded > 0) {
      setPointActivitiesVersion((v) => v + 1);
      queryClient.invalidateQueries({ queryKey: ['all-users'] });
      queryClient.invalidateQueries({ queryKey: ['leaderboard'] });
      // The header reads the points from the signed-in user.
      refreshUser();
    }
  };

  const refreshBuilder = () => queryClient.invalidateQueries({ queryKey: ['builder-me'] });

  // The Builder Center button next to LinkedIn: shown straight away, the server keeps it too.
  const setShownBuilderAlias = (alias: string | null) =>
    setProfileUser((prev) => prev ? { ...prev, builderCenterAlias: alias ?? undefined } : prev);

  // The member's own Blogs and Projects tabs: add one.
  const tabActions = (type: 'blog' | 'project') => isOwnProfile ? (
    <div className="flex flex-col items-start gap-2 sm:items-end">
      <Button size="sm" onClick={() => setAddContentType(type)}>
        <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
        Add a {type}
      </Button>
    </div>
  ) : null;

  const activitySummary = {
    sprintsCompleted: userSprintsParticipated.filter(s => s.status === 'completed').length,
    totalPoints: user.points,
    submissions: userSubmissions.length,
    blogsWritten: contentHistory.blogs.length,
    projects: contentHistory.projects.length,
    eventsAttended: (user.activities?.filter(a => a.type === 'meetup_attended' || a.type === 'meetup_organized').length || 0) + userSprintsParticipated.length,
  };

  // Claim the Kiro University prize: the order for the prize item, and the
  // coupon's points on overall points. Throws to keep the dialog open.
  const handleClaimPrize = async (request: RedeemRequest) => {
    const result = await prizeClaim.claim(request);
    setProfileUser((prev) => prev ? {
      ...prev,
      points: result.points ?? (prev.points || 0) + result.added,
      redeemablePoints: result.redeemablePoints ?? prev.redeemablePoints,
      // Shows the claim in the activity history straight away.
      activities: [
        ...(prev.activities || []),
        {
          type: 'store_redeemed',
          itemId: result.order.itemId,
          itemName: result.order.itemName,
          points: result.order.points,
          orderId: result.order.id,
          prizeCode: result.prize.code,
          timestamp: result.order.createdAt,
        },
      ],
    } : prev);
    setPointActivitiesVersion((v) => v + 1);
  };

  // Handle store_redeemed activity click - fetch order details and show modal
  const handleStoreActivityClick = async (activity: ActivityHistoryItem) => {
    if (!activity.metadata?.itemId || !user) return;
    setLoadingOrderDetail(true);
    setShowOrderDetailDialog(true);
    try {
      const orders = await getOrders(user.id);
      // Newer redemptions record their order id. Older ones are matched on the
      // item and the closest timestamp.
      const activityDate = new Date(activity.date).getTime();
      const orderId = activity.metadata.orderId;
      const matchingOrder = (orderId && orders.find(o => o.id === orderId)) || orders
        .filter(o => o.itemId === activity.metadata!.itemId)
        .sort((a, b) => {
          const diffA = Math.abs(new Date(a.createdAt).getTime() - activityDate);
          const diffB = Math.abs(new Date(b.createdAt).getTime() - activityDate);
          return diffA - diffB;
        })[0];
      setSelectedOrderDetail(matchingOrder || null);
    } catch (error) {
      console.error('Failed to fetch order details:', error);
      setSelectedOrderDetail(null);
    } finally {
      setLoadingOrderDetail(false);
    }
  };

  // Generate activity history
  type ActivityType = 'sprint_attended' | 'sprint_spoke' | 'meetup_attended' | 'meetup_spoke' | 'meetup_organized' | 'blog_submitted' | 'submission_approved' | 'badge_earned' | 'points_awarded' | 'store_redeemed';

  interface ActivityHistoryItem {
    id: string;
    type: ActivityType;
    title: string;
    description: string;
    date: string;
    link?: string;
    icon: React.ReactNode;
    metadata?: {
      itemId?: string;
      itemName?: string;
      points?: number;
      orderId?: string;
    };
  }

  const generateActivityHistory = (): ActivityHistoryItem[] => {
    const activities: ActivityHistoryItem[] = [];

    // Sprint attendance
    userSprintsParticipated.forEach(sprint => {
      activities.push({
        id: `sprint-attend-${sprint.id}`,
        type: 'sprint_attended',
        title: `Attended ${sprint.title}`,
        description: `Participated in the ${sprint.theme} sprint`,
        date: sprint.startDate,
        link: `/skill-sprint?id=${sprint.id}`,
        icon: <CheckCircle className="h-4 w-4" />
      });
    });

    // Sprint speaking engagements
    sprints.forEach(sprint => {
      sprint.sessions.forEach(session => {
        if (session.speakerId === user.id) {
          activities.push({
            id: `sprint-speak-${session.id}`,
            type: 'sprint_spoke',
            title: `Spoke at ${session.title}`,
            description: `Delivered session: ${session.title} in ${sprint.title}`,
            date: session.date,
            link: `/skill-sprint?id=${sprint.id}`,
            icon: <Mic className="h-4 w-4" />
          });
        }
      });
    });

    // Meetup attendance - use backend data
    const meetupsToCheck = allMeetups;

    // Show attended meetups from user activities (marked by admin)
    if (user.activities) {
      user.activities
        .filter(a => a.type === 'meetup_attended')
        .forEach(activity => {
          const meetup = meetupsToCheck.find(m => m.id === activity.meetupId);
          if (meetup) {
            activities.push({
              id: `meetup-attended-${activity.meetupId}-${activity.timestamp}`,
              type: 'meetup_attended',
              title: `Attended Event`,
              description: activity.meetupTitle || meetup.title,
              date: activity.timestamp,
              link: `/meetups?id=${activity.meetupId}`,
              icon: <CheckCircle className="h-4 w-4" />
            });
          }
        });
    }

    // Show organized/volunteered meetups
    if (user.activities) {
      user.activities
        .filter(a => a.type === 'meetup_organized')
        .forEach(activity => {
          const meetup = meetupsToCheck.find(m => m.id === activity.meetupId);
          if (meetup || activity.meetupTitle) {
            activities.push({
              id: `meetup-organized-${activity.meetupId}-${activity.timestamp}`,
              type: 'meetup_organized',
              title: `Contributed as ${activity.role}`,
              description: activity.meetupTitle || meetup?.title || 'Event',
              date: activity.timestamp,
              link: `/meetups?id=${activity.meetupId}`,
              icon: <Zap className="h-4 w-4" />
            });
          }
        });
    }

    // Show registered meetups (not yet attended)
    meetupsToCheck.forEach(meetup => {
      const alreadyMarkedAttended = user.activities?.some(
        a => a.type === 'meetup_attended' && a.meetupId === meetup.id
      );

      if (meetup.registeredUsers?.includes(user.id) && !alreadyMarkedAttended) {
        activities.push({
          id: `meetup-register-${meetup.id}`,
          type: 'meetup_attended',
          title: `Registered for ${meetup.title}`,
          description: (meetup.description || '').substring(0, 80) + '...',
          date: meetup.date,
          link: `/meetups?id=${meetup.id}`,
          icon: <Calendar className="h-4 w-4" />
        });
      }
    });

    // Meetup speaking engagements - use backend data if available, otherwise fallback to mock
    meetupsToCheck.forEach(meetup => {
      meetup.speakers.forEach(speaker => {
        if (speaker.userId === user.id) {
          activities.push({
            id: `meetup-speak-${meetup.id}-${speaker.id}`,
            type: 'meetup_spoke',
            title: `Spoke at ${meetup.title}`,
            description: `Topic: ${speaker.topic}`,
            date: meetup.date,
            link: `/meetups?id=${meetup.id}`,
            icon: <Mic className="h-4 w-4" />
          });
        }
      });
    });

    // Blog submissions
    userSubmissions.forEach(submission => {
      if (submission.blogUrl) {
        const sprint = sprints.find(s => s.id === submission.sprintId);
        activities.push({
          id: `blog-${submission.id}`,
          type: 'blog_submitted',
          title: `Submitted blog for ${sprint?.title || 'Sprint'}`,
          description: submission.comments || submission.description || 'Blog submission',
          date: submission.submittedAt,
          link: submission.blogUrl,
          icon: <BookOpen className="h-4 w-4" />
        });
      }
    });

    // Approved submissions
    userSubmissions.filter(s => s.status === 'approved' && s.points > 0).forEach(submission => {
      const sprint = sprints.find(s => s.id === submission.sprintId);
      activities.push({
        id: `submission-${submission.id}`,
        type: 'submission_approved',
        title: `Submission approved: ${sprint?.title || 'Sprint'}`,
        description: `Earned ${submission.points} points`,
        date: submission.reviewedAt || submission.submittedAt,
        link: `/skill-sprint?id=${submission.sprintId}`,
        icon: <Trophy className="h-4 w-4" />
      });
    });

    // Badge earnings
    user.badges.forEach(badge => {
      activities.push({
        id: `badge-${badge.id}`,
        type: 'badge_earned',
        title: `Earned badge: ${badge.name}`,
        description: badge.description,
        date: badge.earnedDate || user.joinedDate || new Date(0).toISOString(),
        icon: <Medal className="h-4 w-4" />
      });
    });

    // Point activities (adhoc awards, etc.) - skip store redemptions and submissions as they appear under their own categories
    pointActivities.filter(activity => activity.points >= 0 && activity.type !== 'submission' && !activity.reason?.includes('Sprint submission approved')).forEach(activity => {
      activities.push({
        id: `points-${activity.id}`,
        type: 'points_awarded',
        title: `Earned ${activity.points} points`,
        description: activity.reason,
        date: activity.awardedAt,
        icon: <Zap className="h-4 w-4" />
      });
    });

    // Store redemptions
    if (user.activities) {
      user.activities
        .filter(a => a.type === 'store_redeemed')
        .forEach(activity => {
          activities.push({
            id: `store-${activity.itemId}-${activity.timestamp}`,
            type: 'store_redeemed',
            title: activity.prizeCode ? `Claimed ${activity.itemName}` : `Redeemed ${activity.itemName}`,
            description: activity.prizeCode
              ? 'Kiro University prize, free with your coupon'
              : `Spent ${activity.points} points`,
            date: activity.timestamp,
            link: '/store',
            icon: <ShoppingBag className="h-4 w-4" />,
            metadata: {
              itemId: activity.itemId,
              itemName: activity.itemName,
              points: activity.points,
              orderId: activity.orderId,
            }
          });
        });
    }

    // Sort by date (most recent first)
    return activities.sort((a, b) => {
      const dateA = parseISO(a.date);
      const dateB = parseISO(b.date);
      return dateB.getTime() - dateA.getTime();
    });
  };

  const activityHistory = generateActivityHistory();

  return (
    <div className="min-h-screen flex flex-col">
      <Header />

      <main className="flex-1 container mx-auto px-4 py-8">
        {/* Profile Header */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
        >
          <Card className="glass-card mb-8">
            <CardContent className="p-6 md:p-8">
              <div className="flex flex-col md:flex-row items-center md:items-start gap-6">
                <motion.div
                  initial={{ scale: 0.9 }}
                  animate={{ scale: 1 }}
                  transition={{ duration: 0.3 }}
                >
                  <Avatar className="h-24 w-24 md:h-32 md:w-32 border-4 border-primary">
                    <AvatarImage src={user.avatar} alt={user.name} />
                    <AvatarFallback className="text-3xl">{user.name.charAt(0)}</AvatarFallback>
                  </Avatar>
                </motion.div>

                <div className="flex-1 text-center md:text-left">
                  <h1 className="text-2xl md:text-3xl font-bold mb-2">{user.name}</h1>

                  {/* Community Roles - Display prominently near name */}
                  {userCommunityRoles.length > 0 && (
                    <div className="flex flex-wrap items-center justify-center md:justify-start gap-2 mb-3">
                      {userCommunityRoles
                        .filter(role => role !== 'member') // Don't show member badge
                        .map(role => {
                          const roleInfo = getRoleInfo(role);
                          if (!roleInfo) return null;
                          return (
                            <Badge
                              key={role}
                              variant="outline"
                              className={`${role === 'organiser' ? 'bg-purple-500/10 text-purple-600 border-purple-500/30 hover:bg-purple-500/20' :
                                  role === 'speaker' ? 'bg-rose-500/10 text-rose-600 border-rose-500/30 hover:bg-rose-500/20' :
                                    role === 'champ' ? 'bg-amber-500/10 text-amber-600 border-amber-500/30 hover:bg-amber-500/20' :
                                      role === 'volunteer' ? 'bg-blue-500/10 text-blue-600 border-blue-500/30 hover:bg-blue-500/20' :
                                        role === 'cloud_club_captain' ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/30 hover:bg-emerald-500/20' :
                                          role === 'mentor' ? 'bg-teal-500/10 text-teal-600 border-teal-500/30 hover:bg-teal-500/20' :
                                            role === 'judge' ? 'bg-indigo-500/10 text-indigo-600 border-indigo-500/30 hover:bg-indigo-500/20' :
                                              role === 'social_media' ? 'bg-pink-500/10 text-pink-600 border-pink-500/30 hover:bg-pink-500/20' :
                                          ''
                                } text-sm font-medium`}
                            >
                              <span className="mr-1">{roleInfo.icon}</span>
                              {roleInfo.label}
                            </Badge>
                          );
                        })}
                    </div>
                  )}

                  {/* Champ Captain badge from college lead */}
                  {isChampCaptain && !userCommunityRoles.includes('champ') && (
                    <div className="flex flex-wrap items-center justify-center md:justify-start gap-2 mb-3">
                      <Badge
                        variant="outline"
                        className="bg-amber-500/10 text-amber-600 border-amber-500/30 hover:bg-amber-500/20 text-sm font-medium"
                      >
                        <Award className="h-3 w-3 mr-1" />
                        Champ Captain
                      </Badge>
                    </div>
                  )}

                  {user.designation && (
                    <div className="flex items-center justify-center md:justify-start gap-2 text-muted-foreground mb-2">
                      <Building className="h-4 w-4" />
                      <span>{user.designation}</span>
                      {user.company && <span>at {user.company}</span>}
                    </div>
                  )}

                  <p className="text-muted-foreground mb-4 max-w-2xl">{user.bio}</p>

                  <div className="flex flex-wrap gap-4 justify-center md:justify-start mb-4">
                    <div className="flex items-center gap-2 text-sm">
                      <Trophy className="h-4 w-4 text-primary" />
                      <span className="font-semibold">{user.points.toLocaleString()}</span>
                      <span className="text-muted-foreground">overall points</span>
                    </div>
                    {isOwnProfile && (
                      <div className="flex items-center gap-2 text-sm">
                        <Zap className="h-4 w-4 text-green-500" />
                        <span className="font-semibold">{user.redeemablePoints.toLocaleString()}</span>
                        <span className="text-muted-foreground">redeemable points</span>
                      </div>
                    )}
                    {rank && (
                      <div className="flex items-center gap-2 text-sm">
                        <Medal className="h-4 w-4 text-amber-500" />
                        <Link to="/leaderboard" className="font-semibold hover:text-primary hover:underline">Rank #{rank}</Link>
                      </div>
                    )}
                    <div className="flex items-center gap-2 text-sm">
                      <Calendar className="h-4 w-4 text-muted-foreground" />
                      <span className="text-muted-foreground">
                        Joined {format(parseISO(user.joinedDate), 'MMMM yyyy')}
                      </span>
                    </div>
                  </div>

                  {/* Social Links */}
                  <div className="flex flex-wrap gap-3 justify-center md:justify-start">
                    {user.linkedIn && (
                      <Button variant="outline" size="sm" asChild>
                        <a href={user.linkedIn} target="_blank" rel="noopener noreferrer">
                          <Linkedin className="h-4 w-4" />
                        </a>
                      </Button>
                    )}
                    {user.github && (
                      <Button variant="outline" size="sm" asChild>
                        <a href={user.github} target="_blank" rel="noopener noreferrer">
                          <Github className="h-4 w-4" />
                        </a>
                      </Button>
                    )}
                    {user.twitter && (
                      <Button variant="outline" size="sm" asChild>
                        <a href={user.twitter} target="_blank" rel="noopener noreferrer">
                          <Twitter className="h-4 w-4" />
                        </a>
                      </Button>
                    )}
                    {user.builderCenterAlias && (
                      <Button variant="outline" size="sm" asChild>
                        <a
                          href={builderProfileUrl(user.builderCenterAlias)}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="AWS Builder Center profile"
                          aria-label={`AWS Builder Center profile @${user.builderCenterAlias}`}
                        >
                          <Boxes className="h-4 w-4" aria-hidden="true" />
                          <span className="text-xs">Builder Center</span>
                        </a>
                      </Button>
                    )}
                    <ShareButton
                      data={{
                        title: `${user.name} - AWS User Group Madurai`,
                        text: `Check out ${user.name}'s profile on AWS User Group Madurai! 🚀`,
                        url: getShareableProfileUrl(user.name, user.id),
                        hashtags: ['AWSUG', 'AWS', 'CloudComputing', 'Community'],
                      }}
                      variant="outline"
                      size="sm"
                      useDialog
                    />
                    {isOwnProfile && (
                      <Button variant="outline" size="sm" onClick={() => setShowEditDialog(true)}>
                        <Pencil className="h-4 w-4 mr-2" />
                        Edit Profile
                      </Button>
                    )}
                  </div>
                  {/* Their Builder Center alias: change or remove it. */}
                  {isOwnProfile && myBuilderContent && (builderAlias || builderLinked) && (
                    <BuilderCenterActions
                      className="mt-3 items-center md:items-start"
                      content={myBuilderContent}
                      reviewableCount={builderClaimsOpen ? builderReviewableCount : 0}
                      onReview={() => setShowBuilderDialog(true)}
                      onAddAlias={() => setShowBuilderAliasDialog(true)}
                      onChanged={() => {
                        refreshBuilder();
                        setShownBuilderAlias(null);
                      }}
                    />
                  )}
                </div>

                <div className="text-center">
                  <motion.div
                    className="text-4xl font-bold text-primary"
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={{ delay: 0.2, type: 'spring' }}
                  >
                    {user.badges.length}
                  </motion.div>
                  <div className="text-sm text-muted-foreground">Badges Earned</div>
                </div>
              </div>
            </CardContent>
          </Card>
        </motion.div>

        {isOwnProfile && !user.meetupVerified && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="mb-8"
          >
            <Card className="border-amber-500/50 bg-amber-500/5">
              <CardContent className="p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="p-2 rounded-full bg-amber-500/20 text-amber-600 mt-1 md:mt-0">
                    <AlertCircle className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-lg text-amber-600">Meetup Verification Required</h3>
                    <p className="text-muted-foreground text-sm max-w-2xl">
                      Verify your Meetup.com membership to complete your profile setup. Verification is required to earn your 100 signup points and to register for events like Meetups and Skill Sprints.
                    </p>
                  </div>
                </div>
                <Button
                  onClick={() => setShowMeetupDialog(true)}
                  className="bg-amber-500 hover:bg-amber-600 text-white shrink-0"
                >
                  <Users className="h-4 w-4 mr-2" />
                  Verify Meetup Account
                </Button>
              </CardContent>
            </Card>
          </motion.div>
        )}

        {/* Only until the prize is claimed. After that the order is in the
            activity history, like any other store order. */}
        {isOwnProfile && prizeClaim.canClaim && prizeClaim.prize && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.25 }}
            className="mb-8"
          >
            <PrizeCouponCard prize={prizeClaim.prize} onClaim={prizeClaim.openDialog} />
          </motion.div>
        )}

        {/* Until every suggestion is claimed or marked not mine. */}
        {builderClaimsOpen && builderSuggestedCount > 0 && myBuilderContent && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.25 }}
            className="mb-8"
          >
            <BuilderCenterClaimCard
              suggestedCount={builderSuggestedCount}
              potentialPoints={remainingClaimPoints(myBuilderContent)}
              linked={builderLinked}
              onReview={() => setShowBuilderDialog(true)}
              onLink={() => setShowBuilderAliasDialog(true)}
            />
          </motion.div>
        )}

        {/* Until they add their alias: enter it, confirm the profile, earn the points. */}
        {builderLinkingOpen && !builderLinked && !builderAlias && !(builderClaimsOpen && builderSuggestedCount > 0) && myBuilderContent && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.25 }}
            className="mb-8"
          >
            <BuilderCenterLinkCard
              points={builderLinkPoints}
              onLink={() => setShowBuilderAliasDialog(true)}
            />
          </motion.div>
        )}

        {builderClaimsOpen && myBuilderContent && (
          <BuilderCenterClaimDialog
            open={showBuilderDialog}
            onOpenChange={setShowBuilderDialog}
            content={myBuilderContent}
            onClaimed={handleBuilderAdded}
            onChanged={refreshBuilder}
            // Wait for the claim dialog to close: opening one in the same frame
            // leaves Radix's pointer-events lock on <body>.
            onLink={() => { setShowBuilderDialog(false); window.setTimeout(() => setShowBuilderAliasDialog(true), 200); }}
          />
        )}

        {builderLinkingOpen && myBuilderContent && (
          <BuilderCenterAliasDialog
            open={showBuilderAliasDialog}
            onOpenChange={(open) => { setShowBuilderAliasDialog(open); if (!open) refreshBuilder(); }}
            points={builderLinkPoints}
            currentAlias={builderAlias}
            onSaved={(result) => { setShownBuilderAlias(result.alias); handleBuilderAdded(result); }}
          />
        )}

        {SHOW_CONTENT_TABS && isOwnProfile && (
          <AddContentDialog
            open={addContentType !== null}
            onOpenChange={(open) => { if (!open) setAddContentType(null); }}
            type={addContentType || 'project'}
            builder={builderClaimsOpen && myBuilderContent ? myBuilderContent : null}
            onAdded={handleBuilderAdded}
            onLink={() => setShowBuilderAliasDialog(true)}
          />
        )}

        {/* Stays mounted after the claim, so the dialog can close normally. */}
        {isOwnProfile && prizeClaim.prize && (
          <CheckoutDialog
            open={prizeClaim.dialogOpen}
            onOpenChange={prizeClaim.setDialogOpen}
            item={{ name: prizeClaim.prize.item, points: prizeClaim.prize.points, itemType: 'physical' }}
            coupon={{ code: prizeClaim.prize.code }}
            defaultName={user.name}
            onSubmit={handleClaimPrize}
          />
        )}

        <Tabs defaultValue={['activity', 'submissions'].find((tab) => tab === searchParams.get('tab')) ?? 'badges'} className="space-y-6">
          <TabsList className={`grid w-full max-w-2xl ${SHOW_CONTENT_TABS ? 'grid-cols-5' : 'grid-cols-3'}`}>
            <TabsTrigger value="badges" className="px-1 text-xs sm:text-sm">Badges</TabsTrigger>
            <TabsTrigger value="activity" className="px-1 text-xs sm:text-sm">Activity</TabsTrigger>
            {SHOW_CONTENT_TABS && (
              <>
                <TabsTrigger value="blogs" className="px-1 text-xs sm:text-sm">Blogs</TabsTrigger>
                <TabsTrigger value="projects" className="px-1 text-xs sm:text-sm">Projects</TabsTrigger>
              </>
            )}
            <TabsTrigger value="submissions" className="px-1 text-xs sm:text-sm">Submissions</TabsTrigger>
          </TabsList>

          {/* Badges Tab */}
          <TabsContent value="badges">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.3 }}
            >
              <Card className="glass-card">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Medal className="h-5 w-5 text-primary" />
                    {isOwnProfile ? 'Your Badges' : `${user.name.split(' ')[0]}'s Badges`}
                  </CardTitle>
                  <CardDescription>
                    Badges earned through contributions and achievements
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {user.badges.length > 0 ? (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {user.badges.map((badge, index) => (
                        <OpenBadgeCard
                          key={badge.id}
                          badge={badge}
                          user={{ id: user.id, name: user.name, email: user.email, avatar: user.avatar, designation: user.designation, company: user.company }}
                          isOwnProfile={isOwnProfile}
                          index={index}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="text-center py-8">
                      <Medal className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                      <p className="text-muted-foreground">No badges earned yet.</p>
                    </div>
                  )}

                  {/* Locked Badges - only show on own profile */}
                  {isOwnProfile && (
                    <div className="mt-8">
                      <h3 className="font-semibold text-muted-foreground mb-4">Badges to Unlock</h3>
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {allBadges
                          .filter((b) => !user.badges.find((cb) => cb.id === b.id))
                          .map((badge) => (
                            <Card key={badge.id} className="border-dashed opacity-60">
                              <CardContent className="p-4 flex items-start gap-4">
                                <div className="w-12 h-14 flex-shrink-0 flex items-center justify-center grayscale">
                                  <BadgeImage badge={badge} emojiClassName="text-4xl" />
                                </div>
                                <div className="flex-1">
                                  <h3 className="font-semibold">{badge.name}</h3>
                                  <p className="text-sm text-muted-foreground">{badge.description}</p>
                                </div>
                              </CardContent>
                            </Card>
                          ))}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            </motion.div>
          </TabsContent>

          {/* Activity Tab */}
          <TabsContent value="activity">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.3 }}
              className="space-y-6"
            >
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                <Card className="glass-card">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Zap className="h-5 w-5 text-primary" />
                      Activity Summary
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    <div>
                      <div className="flex justify-between text-sm mb-2">
                        <span>Sprints Completed</span>
                        <span className="font-semibold">{activitySummary.sprintsCompleted}/12</span>
                      </div>
                      <Progress value={(activitySummary.sprintsCompleted / 12) * 100} />
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div className="p-4 rounded-lg bg-muted/50 text-center">
                        <div className="text-2xl font-bold text-primary">{activitySummary.submissions}</div>
                        <div className="text-sm text-muted-foreground">Submissions</div>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50 text-center">
                        <div className="text-2xl font-bold text-primary">{activitySummary.blogsWritten}</div>
                        <div className="text-sm text-muted-foreground">Blogs Written</div>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50 text-center">
                        <div className="text-2xl font-bold text-primary">{activitySummary.projects}</div>
                        <div className="text-sm text-muted-foreground">Projects</div>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50 text-center">
                        <div className="text-2xl font-bold text-primary">{activitySummary.eventsAttended}</div>
                        <div className="text-sm text-muted-foreground">Events Attended</div>
                      </div>
                      <div className="col-span-2 p-4 rounded-lg bg-muted/50 text-center">
                        <div className="text-2xl font-bold text-primary">{user.badges.length}</div>
                        <div className="text-sm text-muted-foreground">Badges</div>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card className="glass-card">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Target className="h-5 w-5 text-primary" />
                      Sprint Participation
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                      {userSprintsParticipated.length > 0 ? (
                        userSprintsParticipated.map((sprint) => (
                          <Link
                            key={sprint.id}
                            to={`/skill-sprint?id=${sprint.id}`}
                            className="flex items-center gap-4 p-3 rounded-lg bg-muted/50 hover:bg-muted transition-colors"
                          >
                            <div className={`w-3 h-3 rounded-full ${sprint.status === 'active' ? 'bg-green-500' :
                                sprint.status === 'completed' ? 'bg-primary' : 'bg-muted-foreground'
                              }`} />
                            <div className="flex-1">
                              <p className="font-medium">{sprint.title}</p>
                              <p className="text-sm text-muted-foreground">{sprint.theme}</p>
                            </div>
                            <Badge variant={sprint.status === 'completed' ? 'default' : 'secondary'}>
                              {sprint.status}
                            </Badge>
                          </Link>
                        ))
                      ) : (
                        <div className="text-center py-8">
                          <Target className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                          <p className="text-muted-foreground">No sprint participation yet.</p>
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Activity History */}
              <Card className="glass-card">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Clock className="h-5 w-5 text-primary" />
                    Activity History
                  </CardTitle>
                  <CardDescription>
                    Timeline of your activities, contributions, and achievements
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {activityHistory.length > 0 ? (
                    <div className="space-y-4 max-h-[500px] overflow-y-auto pr-2">
                      {activityHistory.map((activity, index) => {
                        const getActivityBadge = () => {
                          switch (activity.type) {
                            case 'sprint_attended':
                              return <Badge variant="secondary" className="gap-1"><CheckCircle className="h-3 w-3" /> Attended Sprint</Badge>;
                            case 'sprint_spoke':
                              return <Badge variant="default" className="gap-1"><Mic className="h-3 w-3" /> Spoke</Badge>;
                            case 'meetup_attended':
                              return <Badge variant="secondary" className="gap-1"><Calendar className="h-3 w-3" /> Attended Event</Badge>;
                            case 'meetup_spoke':
                              return <Badge variant="default" className="gap-1"><Mic className="h-3 w-3" /> Spoke</Badge>;
                            case 'blog_submitted':
                              return <Badge variant="outline" className="gap-1"><BookOpen className="h-3 w-3" /> Blog</Badge>;
                            case 'submission_approved':
                              return <Badge variant="default" className="gap-1"><Trophy className="h-3 w-3" /> Approved</Badge>;
                            case 'badge_earned':
                              return <Badge variant="default" className="gap-1"><Medal className="h-3 w-3" /> Badge</Badge>;
                            case 'points_awarded':
                              return <Badge variant="default" className="gap-1 bg-amber-500 hover:bg-amber-600"><Zap className="h-3 w-3" /> Points</Badge>;
                            case 'store_redeemed':
                              return <Badge variant="default" className="gap-1 bg-emerald-500 hover:bg-emerald-600"><ShoppingBag className="h-3 w-3" /> Redeemed</Badge>;
                            default:
                              return null;
                          }
                        };

                        // Generate appropriate share data block for this activity
                        const getShareData = () => {
                          if (activity.type === 'meetup_attended') {
                            const meetupIdMatch = activity.link?.match(/id=([^&]+)/);
                            const meetupId = meetupIdMatch ? meetupIdMatch[1] : '';
                            return generateMeetupAttendanceShare(user.name, activity.description, meetupId);
                          }

                          if (activity.type === 'badge_earned') {
                            const badge = user.badges.find(b => `badge-${b.id}` === activity.id);
                            if (badge) return generateBadgeShare(user.name, badge, user.id);
                            return null;
                          }

                          if (activity.type === 'store_redeemed') {
                            return generateProfileActivityShare(
                              user.name,
                              activity.type,
                              activity.metadata?.itemName || activity.title.replace('Redeemed ', ''),
                              '/store'
                            );
                          }

                          // For points_awarded, extract the points from the title string
                          let pointsStr = '0';
                          if (activity.type === 'points_awarded' || activity.type === 'submission_approved') {
                            const match = activity.type === 'points_awarded'
                              ? activity.title.match(/(\d+)/)
                              : activity.description.match(/(\d+)/);
                            if (match) pointsStr = match[1];
                          }

                          const title = activity.type === 'points_awarded' || activity.type === 'blog_submitted'
                            ? activity.description
                            : activity.type === 'submission_approved' ? activity.title.replace('Submission approved: ', '')
                              : activity.title.replace(/^(Attended|Spoke at|Registered for) /i, '');

                          return generateProfileActivityShare(
                            user.name,
                            activity.type,
                            title,
                            activity.link,
                            parseInt(pointsStr) || undefined
                          );
                        };

                        const shareData = isOwnProfile ? getShareData() : null;

                        const content = activity.link ? (
                          activity.type === 'blog_submitted' ? (
                            <a
                              href={activity.link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block"
                            >
                              <div className="flex items-start gap-4 p-4 pr-24 rounded-lg border hover:bg-muted/50 transition-colors">
                                <div className="mt-1 text-primary">{activity.icon}</div>
                                <div className="flex-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-2 mb-1">
                                    {getActivityBadge()}
                                    <span className="text-sm text-muted-foreground">
                                      {format(parseISO(activity.date), 'MMM d, yyyy')}
                                    </span>
                                  </div>
                                  <h4 className="font-semibold mb-1">{activity.title}</h4>
                                  <p className="text-sm text-muted-foreground">{activity.description}</p>
                                </div>
                                <ExternalLink className="h-4 w-4 text-muted-foreground flex-shrink-0 mt-1" />
                              </div>
                            </a>
                          ) : activity.type === 'store_redeemed' && isOwnProfile ? (
                            // Order details are the member's own: other people's
                            // profiles link to the store instead.
                            <button
                              type="button"
                              onClick={() => handleStoreActivityClick(activity)}
                              className="block w-full text-left"
                            >
                              <div className="flex items-start gap-4 p-4 pr-24 rounded-lg border hover:bg-muted/50 transition-colors cursor-pointer">
                                <div className="mt-1 text-primary">{activity.icon}</div>
                                <div className="flex-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-2 mb-1">
                                    {getActivityBadge()}
                                    <span className="text-sm text-muted-foreground">
                                      {format(parseISO(activity.date), 'MMM d, yyyy')}
                                    </span>
                                  </div>
                                  <h4 className="font-semibold mb-1">{activity.title}</h4>
                                  <p className="text-sm text-muted-foreground">{activity.description}</p>
                                </div>
                              </div>
                            </button>
                          ) : (
                            <Link to={activity.link} className="block">
                              <div className="flex items-start gap-4 p-4 pr-24 rounded-lg border hover:bg-muted/50 transition-colors">
                                <div className="mt-1 text-primary">{activity.icon}</div>
                                <div className="flex-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-2 mb-1">
                                    {getActivityBadge()}
                                    <span className="text-sm text-muted-foreground">
                                      {format(parseISO(activity.date), 'MMM d, yyyy')}
                                    </span>
                                  </div>
                                  <h4 className="font-semibold mb-1">{activity.title}</h4>
                                  <p className="text-sm text-muted-foreground">{activity.description}</p>
                                </div>
                              </div>
                            </Link>
                          )
                        ) : (
                          <div className="flex items-start gap-4 p-4 pr-24 rounded-lg border">
                            <div className="mt-1 text-primary">{activity.icon}</div>
                            <div className="flex-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2 mb-1">
                                {getActivityBadge()}
                                <span className="text-sm text-muted-foreground">
                                  {format(parseISO(activity.date), 'MMM d, yyyy')}
                                </span>
                              </div>
                              <h4 className="font-semibold mb-1">{activity.title}</h4>
                              <p className="text-sm text-muted-foreground">{activity.description}</p>
                            </div>
                          </div>
                        );

                        return (
                          <motion.div
                            key={activity.id}
                            initial={{ opacity: 0, x: -20 }}
                            animate={{ opacity: 1, x: 0 }}
                            transition={{ delay: index * 0.05 }}
                          >
                            <div className="relative">
                              {content}
                              {shareData && (
                                <div className="absolute right-4 top-1/2 -translate-y-1/2">
                                  <ShareButton
                                    data={shareData}
                                    variant="outline"
                                    size="sm"
                                    className="h-8 shadow-sm bg-background border"
                                  />
                                </div>
                              )}
                            </div>
                          </motion.div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="text-center py-8">
                      <Clock className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                      <p className="text-muted-foreground">No activity history yet.</p>
                      {isOwnProfile && (
                        <Button asChild className="mt-4">
                          <Link to="/skill-sprint">Join a Sprint</Link>
                        </Button>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            </motion.div>
          </TabsContent>

          {SHOW_CONTENT_TABS && (
            <>
            {/* Blogs Tab */}
            <TabsContent value="blogs">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.3 }}
              >
                <Card className="glass-card">
                  <CardHeader>
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <CardTitle className="flex items-center gap-2">
                          <BookOpen className="h-5 w-5 text-primary" />
                          {isOwnProfile ? 'Your Blogs' : `${user.name.split(' ')[0]}'s Blogs`}
                        </CardTitle>
                        <CardDescription>
                          Blogs on AWS Builder Center, and blogs submitted to Skill Sprints and the Community Spotlight
                        </CardDescription>
                      </div>
                      {tabActions('blog')}
                    </div>
                  </CardHeader>
                  <CardContent>
                    <ContentHistory
                      entries={contentHistory.blogs}
                      loading={historyLoading}
                      emptyIcon={<BookOpen className="h-12 w-12" />}
                      emptyText={isOwnProfile
                        ? 'No blogs yet. Submit a blog to a Skill Sprint or the Community Spotlight.'
                        : 'No blogs yet.'}
                    />
                  </CardContent>
                </Card>
              </motion.div>
            </TabsContent>

            {/* Projects Tab */}
            <TabsContent value="projects">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.3 }}
              >
                <Card className="glass-card">
                  <CardHeader>
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <CardTitle className="flex items-center gap-2">
                          <FolderGit2 className="h-5 w-5 text-primary" />
                          {isOwnProfile ? 'Your Projects' : `${user.name.split(' ')[0]}'s Projects`}
                        </CardTitle>
                        <CardDescription>
                          Projects on AWS Builder Center, repos submitted to Skill Sprints, and Community Spotlight projects
                        </CardDescription>
                      </div>
                      {tabActions('project')}
                    </div>
                  </CardHeader>
                  <CardContent>
                    <ContentHistory
                      entries={contentHistory.projects}
                      loading={historyLoading}
                      emptyIcon={<FolderGit2 className="h-12 w-12" />}
                      emptyText={isOwnProfile
                        ? 'No projects yet. Submit a repo to a Skill Sprint or a project to the Community Spotlight.'
                        : 'No projects yet.'}
                    />
                  </CardContent>
                </Card>
              </motion.div>
            </TabsContent>
            </>
          )}

          {/* Submissions Tab */}
          <TabsContent value="submissions">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.3 }}
            >
              {isOwnProfile ? <MySubmissions user={user} sprints={sprints} /> : <Card className="glass-card">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <FileText className="h-5 w-5 text-primary" />
                    {`${user.name.split(' ')[0]}'s Submissions`}
                  </CardTitle>
                  <CardDescription>
                    All sprint submissions and their status
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {userSubmissions.length > 0 ? (
                    <div className="space-y-4">
                      {userSubmissions.map((submission, index) => {
                        const sprint = sprints.find(s => s.id === submission.sprintId);
                        return (
                          <motion.div
                            key={submission.id}
                            initial={{ opacity: 0, x: -20 }}
                            animate={{ opacity: 1, x: 0 }}
                            transition={{ delay: index * 0.1 }}
                          >
                            <Card className="border">
                              <CardContent className="p-4">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                                  <div className="flex-1">
                                    <div className="flex flex-wrap items-center gap-2 mb-2">
                                      <Badge variant={
                                        submission.status === 'approved' ? 'default' :
                                          submission.status === 'pending' ? 'secondary' : 'destructive'
                                      }>
                                        {submission.status}
                                      </Badge>
                                      {sprint && (
                                        <Badge variant="outline">{sprint.title}</Badge>
                                      )}
                                      <span className="text-sm text-muted-foreground">
                                        {format(parseISO(submission.submittedAt), 'MMM d, yyyy')}
                                      </span>
                                    </div>
                                    {(submission.comments || submission.description) && (
                                      <p className="text-sm text-muted-foreground mb-2">
                                        {submission.comments || submission.description}
                                      </p>
                                    )}
                                    <div className="flex flex-wrap gap-2">
                                      {submission.blogUrl && (
                                        <a
                                          href={submission.blogUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="text-sm text-primary hover:underline flex items-center gap-1"
                                        >
                                          📝 Blog
                                          <ExternalLink className="h-3 w-3" />
                                        </a>
                                      )}
                                      {(submission.githubUrl || submission.repoUrl) && (
                                        <a
                                          href={submission.githubUrl || submission.repoUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="text-sm text-primary hover:underline flex items-center gap-1"
                                        >
                                          💻 Repository
                                          <ExternalLink className="h-3 w-3" />
                                        </a>
                                      )}
                                      {submission.supportingDocuments && submission.supportingDocuments.length > 0 && (
                                        <span className="text-sm text-muted-foreground">
                                          📎 {submission.supportingDocuments.length} document{submission.supportingDocuments.length > 1 ? 's' : ''}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  {submission.status === 'approved' && submission.points > 0 && (
                                    <div className="text-right">
                                      <div className="text-2xl font-bold text-primary">+{submission.points}</div>
                                      <div className="text-sm text-muted-foreground">points</div>
                                    </div>
                                  )}
                                </div>
                              </CardContent>
                            </Card>
                          </motion.div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="text-center py-8">
                      <FileText className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                      <p className="text-muted-foreground">No submissions yet.</p>
                    </div>
                  )}
                </CardContent>
              </Card>}
            </motion.div>
          </TabsContent>
        </Tabs>

        {isOwnProfile && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.5 }}
            className="mt-12 pt-8 border-t"
          >
            <div className="max-w-2xl mx-auto">
              <h2 className="text-xl font-bold text-destructive mb-4">Danger Zone</h2>
              <Card className="border-destructive/20 bg-destructive/5">
                <CardContent className="p-6 flex flex-col md:flex-row items-center justify-between gap-4">
                  <div>
                    <h3 className="font-semibold text-lg text-destructive">Delete Account</h3>
                    <p className="text-muted-foreground text-sm">
                      Permanently delete your profile and all associated data. This action cannot be undone.
                    </p>
                  </div>
                  <Button
                    variant="destructive"
                    onClick={() => {
                      setDeleteConfirmText('');
                      setShowDeleteConfirm(true);
                    }}
                    className="shrink-0"
                  >
                    <Trash2 className="h-4 w-4 mr-2" />
                    Delete My Account
                  </Button>
                </CardContent>
              </Card>
            </div>
          </motion.div>
        )}
      </main>

      <Footer />

      {/* Delete Confirmation Dialog */}
      <Dialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-destructive font-bold flex items-center gap-2">
              <AlertCircle className="h-5 w-5" />
              Confirm Account Deletion
            </DialogTitle>
            <DialogDescription className="pt-2">
              This will permanently delete your account and all your data, including profile photos, uploaded documents, points, badges, sprint submissions, and forum posts.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="bg-destructive/10 p-4 rounded-lg border border-destructive/20">
              <p className="text-sm font-medium text-destructive">
                Warning: This action is irreversible. All your community contributions and achievements will be lost.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="confirm-delete" className="text-sm">
                To confirm, type <span className="font-bold select-all text-destructive">confirm delete</span> below:
              </Label>
              <Input
                id="confirm-delete"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder="confirm delete"
                className="border-destructive/20 focus-visible:ring-destructive"
                autoComplete="off"
              />
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-3 justify-end mt-4">
            <Button
              variant="outline"
              onClick={() => setShowDeleteConfirm(false)}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDeleteAccount}
              disabled={isDeleting || deleteConfirmText !== 'confirm delete'}
            >
              {isDeleting ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Deleting...
                </>
              ) : (
                'Yes, Delete Everything'
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Meetup Verification Modal */}
      <Dialog open={showMeetupDialog && !!isOwnProfile && !user.meetupVerified} onOpenChange={setShowMeetupDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Users className="h-5 w-5" />
              Verify Meetup Membership
            </DialogTitle>
            <DialogDescription>
              Provide your Meetup membership details URL to verify your account and earn 100 points.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="meetupUrl">Meetup Membership Details URL</Label>
              <Input
                id="meetupUrl"
                placeholder="https://www.meetup.com/members/.../group/.../"
                value={meetupUrl}
                onChange={(e) => setMeetupUrl(e.target.value)}
                disabled={meetupVerifying}
              />
            </div>

            {meetupError && (
              <p className="text-sm font-medium text-destructive">{meetupError}</p>
            )}

            <div className="p-4 rounded-lg bg-blue-500/10 border border-blue-500/20 text-sm">
              <p className="font-medium text-blue-600 mb-2">How to get your URL:</p>
              <ol className="text-muted-foreground space-y-1 list-decimal list-inside">
                <li>Go to <a href="https://www.meetup.com" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">meetup.com</a> in a web browser</li>
                <li>Go to your profile page</li>
                <li>Find "AWS User Group Madurai" in your groups</li>
                <li>Click on "Membership Details" below the group name</li>
                <li>Copy the URL from your browser's address bar</li>
              </ol>
            </div>

            <div className="flex flex-col gap-2 pt-2">
              <Button
                onClick={handleMeetupVerification}
                disabled={meetupVerifying || !meetupUrl.trim()}
                className="w-full"
              >
                {meetupVerifying ? (
                  <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Verifying...</>
                ) : (
                  'Verify Membership'
                )}
              </Button>
              <Button
                variant="outline"
                asChild
                className="h-auto min-h-10 w-full whitespace-normal"
              >
                <a href={getMeetupGroupUrl()} target="_blank" rel="noopener noreferrer">
                  Join AWS User Group Madurai on Meetup <ExternalLink className="h-4 w-4 ml-2" />
                </a>
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Order Detail Modal */}
      <Dialog open={showOrderDetailDialog} onOpenChange={setShowOrderDetailDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Package className="h-5 w-5" />
              Order Details
            </DialogTitle>
            <DialogDescription>
              {selectedOrderDetail?.prizeCode ? 'Your Kiro University prize' : 'Details for your store redemption'}
            </DialogDescription>
          </DialogHeader>
          {loadingOrderDetail ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : selectedOrderDetail ? (
            <div className="space-y-4">
              <div className="flex items-center gap-3 pb-3 border-b">
                <div className="w-10 h-10 rounded-full bg-emerald-500/10 flex items-center justify-center">
                  <ShoppingBag className="h-5 w-5 text-emerald-500" />
                </div>
                <div>
                  <h4 className="font-semibold">{selectedOrderDetail.itemName}</h4>
                  <p className="text-sm text-muted-foreground capitalize">{selectedOrderDetail.itemType} item</p>
                </div>
              </div>
              <div className="space-y-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Order ID</span>
                  <span className="font-mono text-xs">#{selectedOrderDetail.id.slice(-8)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Status</span>
                  <Badge variant={
                    selectedOrderDetail.status === 'completed' || selectedOrderDetail.status === 'delivered' ? 'default' :
                      selectedOrderDetail.status === 'cancelled' ? 'destructive' : 'secondary'
                  } className={
                    selectedOrderDetail.status === 'completed' || selectedOrderDetail.status === 'delivered' ? 'bg-emerald-500 hover:bg-emerald-600' : ''
                  }>
                    {selectedOrderDetail.status.charAt(0).toUpperCase() + selectedOrderDetail.status.slice(1)}
                  </Badge>
                </div>
                {selectedOrderDetail.prizeCode ? (
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Prize coupon</span>
                    <code className="bg-muted px-2 py-1 rounded text-xs font-mono">{selectedOrderDetail.prizeCode}</code>
                  </div>
                ) : (
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">{selectedOrderDetail.refundedPoints ? 'Points returned' : 'Points Spent'}</span>
                    <span className="font-semibold">{selectedOrderDetail.refundedPoints || selectedOrderDetail.points}</span>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Date</span>
                  <span>{format(parseISO(selectedOrderDetail.createdAt), 'MMM d, yyyy')}</span>
                </div>
                {selectedOrderDetail.code && (
                  <div className="flex items-center justify-between pt-2 border-t">
                    <span className="text-muted-foreground">Code</span>
                    <code className="bg-muted px-2 py-1 rounded text-xs font-mono">{selectedOrderDetail.code}</code>
                  </div>
                )}
                {selectedOrderDetail.itemType === 'physical' && (
                  selectedOrderDetail.fulfillmentMethod === 'pickup' ? (
                    <div className="pt-2 border-t">
                      <p className="text-muted-foreground mb-1">Collect at our next in-person event</p>
                      <p className="text-xs">
                        {selectedOrderDetail.shippingAddress?.name && <>{selectedOrderDetail.shippingAddress.name}<br /></>}
                        {selectedOrderDetail.shippingAddress?.phone}
                      </p>
                    </div>
                  ) : selectedOrderDetail.shippingAddress && (
                    <div className="pt-2 border-t">
                      <p className="text-muted-foreground mb-1">Shipping Address</p>
                      <p className="text-xs">
                        {selectedOrderDetail.shippingAddress.name && <>{selectedOrderDetail.shippingAddress.name}<br /></>}
                        {selectedOrderDetail.shippingAddress.address && <>{selectedOrderDetail.shippingAddress.address}<br /></>}
                        {selectedOrderDetail.shippingAddress.city && <>{selectedOrderDetail.shippingAddress.city}, </>}
                        {selectedOrderDetail.shippingAddress.state} {selectedOrderDetail.shippingAddress.zipCode}
                        {selectedOrderDetail.shippingAddress.phone && <><br />{selectedOrderDetail.shippingAddress.phone}</>}
                      </p>
                      {selectedOrderDetail.fulfillmentMethod === 'ship' &&
                        (selectedOrderDetail.status === 'pending' || selectedOrderDetail.status === 'processing') && (
                          <p className="text-xs text-amber-600 dark:text-amber-400 mt-2">
                            Shipping happens in {SHIPPING_WINDOW}.
                          </p>
                        )}
                    </div>
                  )
                )}
                {selectedOrderDetail.customerNotes && (
                  <div className="pt-2 border-t">
                    <p className="text-muted-foreground mb-1">Your note</p>
                    <p className="text-xs">{selectedOrderDetail.customerNotes}</p>
                  </div>
                )}
                {selectedOrderDetail.adminNotes && (
                  <div className="pt-2 border-t">
                    <p className="text-muted-foreground mb-1">Notes</p>
                    <p className="text-xs">{selectedOrderDetail.adminNotes}</p>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="text-center py-8 text-muted-foreground">
              <Package className="h-10 w-10 mx-auto mb-2 opacity-50" />
              <p>Order details not found</p>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit Profile Modal */}
      {isOwnProfile && user && (
        <EditProfileDialog
          user={user}
          open={showEditDialog}
          onOpenChange={setShowEditDialog}
          onUpdated={(updated) => {
            setProfileUser(updated);
            // If viewing via a slug URL, the slug is derived from the (possibly
            // changed) name. Move to the canonical /profile route so the current
            // session never sits on a stale slug.
            if (slug) {
              navigate('/profile', { replace: true });
            }
          }}
        />
      )}
    </div>
  );
}