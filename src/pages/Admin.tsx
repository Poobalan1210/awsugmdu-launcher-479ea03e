import * as React from 'react';
import { Suspense, useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { Header } from '@/components/layout/Header';
import { Footer } from '@/components/layout/Footer';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Calendar, Users, Rocket, MessageSquare, Award, FileText, GraduationCap, Trophy, Medal, ShoppingBag, Loader2, Cloud, Star, Code2, Swords, Megaphone, Inbox } from 'lucide-react';
import { Sprint, User as UserType, Meetup, SpotlightSubmission } from '@/lib/types';
import { getMeetups } from '@/lib/meetups';
import { getSpotlightSubmissions } from '@/lib/spotlight';
import { getSprints } from '@/lib/sprints';
import { getAWSEvents, getPendingEventSubmissions } from '@/lib/awsEvents';
import { getOrders } from '@/lib/store';
import { collegeApi } from '@/lib/colleges';
import { cloudClubApi } from '@/lib/cloudClubs';
import type { Group } from '@/lib/groups';
import { getHackathons, getPendingHackathonSubmissions } from '@/lib/hackathons';
import { getAllUsers } from '@/lib/userProfile';
import { lazyPage } from '@/lib/lazyPage';
import { useAuth } from '@/contexts/AuthContext';
import { ReviewInbox, type InboxRow, type ReviewSource } from '@/components/admin/review/ReviewInbox';
import { groupItems, hackathonItems, proofItems, spotlightItems, sprintItems } from '@/components/admin/review/reviewItems';
import SprintsTab from '@/components/admin/tabs/SprintsTab';
import { AccessDenied } from '@/components/common/AccessDenied';
import { LoadFailed } from '@/components/common/LoadFailed';
import { getAccess } from '@/lib/access';

// Each tab's code is downloaded when the tab is opened.
const StoreManagement = lazyPage(() => import('@/components/admin/StoreManagement'));
const SocialTab = lazyPage(() => import('@/components/admin/tabs/SocialTab'));
const AchievementsManagement = lazyPage(() => import('@/components/admin/AchievementsManagement'));
const CirclesManagement = lazyPage(() => import('@/components/admin/CirclesManagement'));
const AWSEventsTab = lazyPage(() => import('@/components/admin/tabs/AWSEventsTab'));
const HackathonsTab = lazyPage(() => import('@/components/admin/tabs/HackathonsTab'));
const KiroUniversityTab = lazyPage(() => import('@/components/admin/tabs/KiroUniversityTab'));
const BuilderCenterTab = lazyPage(() => import('@/components/admin/tabs/BuilderCenterTab'));
const MeetupsManagementTab = lazyPage(() => import('@/components/admin/tabs/MeetupsTab').then((m) => ({ default: m.MeetupsManagementTab })));
const CollegeChampsTab = lazyPage(() => import('@/components/admin/tabs/CollegeChampsTab').then((m) => ({ default: m.CollegeChampsTab })));
const CloudClubsTab = lazyPage(() => import('@/components/admin/tabs/CloudClubsTab').then((m) => ({ default: m.CloudClubsTab })));
const MembersTab = lazyPage(() => import('@/components/admin/tabs/MembersTab').then((m) => ({ default: m.MembersTab })));
const BadgesTab = lazyPage(() => import('@/components/admin/tabs/BadgesTab').then((m) => ({ default: m.BadgesTab })));
const SpotlightManagementTab = lazyPage(() => import('@/components/admin/tabs/SpotlightTab').then((m) => ({ default: m.SpotlightManagementTab })));

type AdminAccess = ReturnType<typeof getAccess>;

interface AdminGroup {
  label: string;
  tabs: {
    value: string;
    label: string;
    icon: typeof Rocket;
    /** Who can open it. Left out: organisers only. */
    canOpen?: (access: AdminAccess) => boolean;
  }[];
}

const ADMIN_GROUPS: AdminGroup[] = [
  {
    label: 'To review',
    tabs: [{ value: 'review', label: 'To review', icon: Inbox, canOpen: (a) => a.isTeam }],
  },
  {
    label: 'Events',
    tabs: [
      { value: 'sprints', label: 'Sprints', icon: Rocket, canOpen: (a) => a.isTeam || a.isSpeaker },
      { value: 'meetups', label: 'Meetups', icon: Calendar, canOpen: (a) => a.isTeam },
      { value: 'hackathons', label: 'Hackathons', icon: Swords, canOpen: (a) => a.isAdmin || a.isJudge },
      { value: 'aws-events', label: 'AWS Events', icon: Award },
      { value: 'kiro-university', label: 'Kiro University', icon: Code2 },
    ],
  },
  {
    label: 'People',
    tabs: [
      { value: 'members', label: 'Members', icon: Users },
      { value: 'college-champs', label: 'College Champs', icon: GraduationCap },
      { value: 'cloud-clubs', label: 'Cloud Clubs', icon: Cloud },
      { value: 'certifications', label: 'Circles', icon: MessageSquare },
    ],
  },
  {
    label: 'Rewards',
    tabs: [
      { value: 'badges', label: 'Badges', icon: Medal },
      { value: 'store', label: 'Store', icon: ShoppingBag },
      { value: 'achievements', label: 'Achievements', icon: Trophy },
    ],
  },
  {
    label: 'Content',
    tabs: [
      { value: 'spotlight', label: 'Spotlight', icon: Star, canOpen: (a) => a.isTeam },
      { value: 'builder-center', label: 'Builder Center', icon: FileText },
      { value: 'social', label: 'Social', icon: Megaphone, canOpen: (a) => a.isAdmin || a.isSocialTeam },
    ],
  },
];

async function readGroups(api: typeof collegeApi | typeof cloudClubApi) {
  const [tasks, groups] = await Promise.all([api.listTasks(), api.list() as Promise<Group[]>]);
  return { tasks, groups };
}

export default function Admin() {
  const { user: authUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [meetups, setMeetups] = useState<Meetup[]>([]);
  const [statsFailed, setStatsFailed] = useState(false);
  const [allUsers, setAllUsers] = useState<UserType[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [usersFailed, setUsersFailed] = useState(false);
  const [sprints, setSprints] = useState<Sprint[]>([]);
  const [loadingSprints, setLoadingSprints] = useState(true);
  const [sprintsFailed, setSprintsFailed] = useState(false);
  const [spotlightSubmissions, setSpotlightSubmissions] = useState<SpotlightSubmission[]>([]);
  const [loadingSpotlight, setLoadingSpotlight] = useState(true);
  const [spotlightFailed, setSpotlightFailed] = useState(false);
  
  // Judges get Hackathons for review only: they score submissions but cannot
  // create, edit or delete. Speakers get a read-only Sprints tab.
  const access = getAccess(authUser);
  // Volunteers run sprints and meetups, and review sprint and spotlight submissions.
  const { isAdmin, isTeam } = access;

  // For the counts on their tabs. The tabs keep them up to date.
  const proofs = useQuery({ queryKey: ['admin-aws-submissions'], queryFn: getPendingEventSubmissions, enabled: isAdmin });
  const orders = useQuery({ queryKey: ['admin-store-orders'], queryFn: () => getOrders(), enabled: isAdmin });
  const collegeTasks = useQuery({ queryKey: ['admin-college-submissions'], queryFn: collegeApi.listSubmissions, enabled: isAdmin });
  const clubTasks = useQuery({ queryKey: ['admin-club-submissions'], queryFn: cloudClubApi.listSubmissions, enabled: isAdmin });
  const hackathonWork = useQuery({ queryKey: ['admin-hackathon-pending'], queryFn: getPendingHackathonSubmissions, enabled: isAdmin || access.isJudge });
  const pendingCollegeTasks = (collegeTasks.data ?? []).filter((s) => s.status === 'pending');
  const pendingClubTasks = (clubTasks.data ?? []).filter((s) => s.status === 'pending');
  const waitingOrders = (orders.data ?? []).filter((o) => o.status === 'pending' || o.status === 'processing');

  // What the work on the review screen is for. Only read when some is waiting.
  const awsEvents = useQuery({ queryKey: ['admin-aws-events'], queryFn: getAWSEvents, enabled: !!proofs.data?.length });
  const hackathons = useQuery({ queryKey: ['admin-review-hackathons'], queryFn: () => getHackathons(), enabled: isTeam && !!hackathonWork.data?.length });
  const collegeNames = useQuery({ queryKey: ['admin-review-colleges'], queryFn: () => readGroups(collegeApi), enabled: pendingCollegeTasks.length > 0 });
  const clubNames = useQuery({ queryKey: ['admin-review-clubs'], queryFn: () => readGroups(cloudClubApi), enabled: pendingClubTasks.length > 0 });

  const groups = ADMIN_GROUPS
    .map((group) => ({ ...group, tabs: group.tabs.filter((tab) => tab.canOpen?.(access) ?? isAdmin) }))
    .filter((group) => group.tabs.length > 0);
  const tabs = groups.flatMap((group) => group.tabs);

  // The open tab is in the address, so it survives a refresh and can be shared.
  const activeTab = tabs.find((tab) => tab.value === searchParams.get('tab'))?.value ?? tabs[0]?.value;
  const activeGroup = groups.find((group) => group.tabs.some((tab) => tab.value === activeTab));
  const setActiveTab = (tab: string) => setSearchParams({ tab });

  // Derived submission stats
  const allSubmissions = sprints.flatMap(s => 
    (s.submissions || []).map(sub => ({ ...sub, sprintTitle: s.title, sprintId: s.id }))
  );
  const pendingSubmissions = allSubmissions.filter(s => s.status === 'pending');
  const approvedCount = allSubmissions.filter(s => s.status === 'approved').length;

  const pendingSpotlights = spotlightSubmissions.filter(s => s.status === 'pending');
  const approvedSpotlights = spotlightSubmissions.filter(s => s.status === 'approved');
  const rejectedSpotlights = spotlightSubmissions.filter(s => s.status === 'rejected');

  // Fetch users from API
  const fetchUsers = async () => {
    setLoadingUsers(true);
    try {
      const fetchedUsers = await getAllUsers();
      setAllUsers(fetchedUsers);
      setUsersFailed(false);
    } catch (error) {
      console.error('Error fetching users:', error);
      setAllUsers([]);
      setUsersFailed(true);
    } finally {
      setLoadingUsers(false);
    }
  };


  // Fetch sprints from API (for dashboard stats)
  const fetchSprints = useCallback(async () => {
    try {
      const fetchedSprints = await getSprints();
      setSprints(fetchedSprints);
      setSprintsFailed(false);
    } catch (error) {
      console.error('Error fetching sprints for stats:', error);
      setStatsFailed(true);
      setSprintsFailed(true);
    } finally {
      setLoadingSprints(false);
    }
  }, []);

  // Fetch meetups from API (for the header stats and badge rules)
  const fetchMeetups = async () => {
    try {
      setMeetups(await getMeetups());
    } catch (error) {
      console.error('Error fetching meetups for stats:', error);
      setStatsFailed(true);
    }
  };

  // Fetch spotlight submissions
  const fetchSpotlightSubmissions = async () => {
    try {
      const allSpotlight = await getSpotlightSubmissions();
      setSpotlightSubmissions(allSpotlight);
      setSpotlightFailed(false);
    } catch (error) {
      console.error('Error fetching spotlight submissions:', error);
      setSpotlightFailed(true);
    } finally {
      setLoadingSpotlight(false);
    }
  };


  // Load users and meetup stats when component mounts
  useEffect(() => {
    if (isTeam) {
      fetchUsers();
      fetchMeetups();
      fetchSprints();
      // For the count on its tab, whichever tab is open.
      fetchSpotlightSubmissions();
    }
  }, [isTeam]);

  if (!access.canOpenAdmin) return <AccessDenied />;

  const pendingByTab: Record<string, number> = {
    sprints: pendingSubmissions.length,
    spotlight: pendingSpotlights.length,
    'aws-events': proofs.data?.length ?? 0,
    store: waitingOrders.length,
    hackathons: hackathonWork.data?.length ?? 0,
    'college-champs': pendingCollegeTasks.length,
    'cloud-clubs': pendingClubTasks.length,
  };
  // Work to review. Store orders are counted on their own tab.
  const pendingReviews = pendingSubmissions.length + pendingSpotlights.length + (proofs.data?.length ?? 0)
    + (hackathonWork.data?.length ?? 0) + pendingCollegeTasks.length + pendingClubTasks.length;
  const reviewsUnknown = statsFailed || spotlightFailed || [proofs, collegeTasks, clubTasks, hackathonWork].some((q) => q.isError);
  pendingByTab.review = pendingReviews + waitingOrders.length;
  const pendingIn = (group: AdminGroup) => group.tabs.reduce((sum, tab) => sum + (pendingByTab[tab.value] ?? 0), 0);
  const stats = [
    { label: 'Pending reviews', value: reviewsUnknown ? '–' : pendingReviews, color: 'text-primary' },
    { label: 'Sprint work approved', value: approvedCount, color: 'text-green-500' },
    { label: 'Total sprints', value: sprints.length, color: 'text-amber-500' },
    { label: 'Total meetups', value: meetups.length, color: 'text-blue-500' },
  ];
  const canSee = (tab: string) => tabs.some((t) => t.value === tab);
  const reviewSources: ReviewSource[] = ([
    { kind: 'sprints', label: 'Sprint', icon: Rocket, items: sprintItems(sprints, authUser), loading: loadingSprints, failed: sprintsFailed, refresh: fetchSprints },
    { kind: 'hackathons', label: 'Hackathon', icon: Swords, items: hackathonItems(hackathonWork.data ?? [], hackathons.data, authUser), loading: hackathonWork.isLoading, failed: hackathonWork.isError, refresh: hackathonWork.refetch },
    { kind: 'aws-events', label: 'AWS event', icon: Award, items: proofItems(proofs.data ?? [], awsEvents.data, authUser), loading: proofs.isLoading, failed: proofs.isError, refresh: proofs.refetch },
    { kind: 'spotlight', label: 'Spotlight', icon: Star, items: spotlightItems(spotlightSubmissions, authUser), loading: loadingSpotlight, failed: spotlightFailed, refresh: fetchSpotlightSubmissions },
    { kind: 'college-champs', label: 'College', icon: GraduationCap, items: groupItems('college-champs', collegeApi, pendingCollegeTasks, collegeNames.data?.tasks, collegeNames.data?.groups), loading: collegeTasks.isLoading, failed: collegeTasks.isError, refresh: collegeTasks.refetch },
    { kind: 'cloud-clubs', label: 'Cloud Club', icon: Cloud, items: groupItems('cloud-clubs', cloudClubApi, pendingClubTasks, clubNames.data?.tasks, clubNames.data?.groups), loading: clubTasks.isLoading, failed: clubTasks.isError, refresh: clubTasks.refetch },
  ] satisfies ReviewSource[]).filter((source) => canSee(source.kind));
  const inboxRows: InboxRow[] = [
    { tab: 'store', label: 'Store orders', icon: ShoppingBag, waitingSince: waitingOrders.map((o) => o.createdAt), loading: orders.isLoading, failed: orders.isError },
    { tab: 'meetups', label: 'Draft events to publish', icon: Calendar, waitingSince: meetups.filter((m) => m.status === 'draft').map((m) => m.date), hideAge: true },
  ].filter((row) => canSee(row.tab));
  // For tabs that work on the member list: wait for it, or say it failed.
  const withMembers = (tab: React.ReactNode) =>
    allUsers.length > 0 ? tab
      : usersFailed ? <LoadFailed what="The member list" onRetry={fetchUsers} />
        : <div className="flex justify-center py-12" role="status" aria-label="Loading members"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;

  return (
    <div className="min-h-screen flex flex-col">
      <Header />

      <main className="flex-1 container mx-auto px-4 py-8">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-4 md:mb-8 gap-4">
            <div>
              <h1 className="text-2xl md:text-3xl font-bold">Admin Panel</h1>
              <p className="hidden md:block text-muted-foreground">Manage events, sprints, and submissions</p>
            </div>
          </div>

          {/* Nobody else's account can read these numbers. */}
          {isTeam && (
            <div className="grid grid-cols-4 gap-2 md:gap-4 mb-4 md:mb-8">
              {stats.map((stat) => (
                <Card key={stat.label} className="glass-card">
                  <CardContent className="p-2 md:p-4 text-center">
                    <div className={`text-xl md:text-3xl font-bold ${stat.color}`}>{statsFailed ? '–' : stat.value}</div>
                    <p className="text-[11px] leading-tight md:text-sm text-muted-foreground">{stat.label}</p>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          <Tabs value={activeTab} onValueChange={setActiveTab}>
            {groups.length > 1 && (
              <nav aria-label="Admin sections" className="mb-3 flex flex-wrap gap-2">
                {groups.map((group) => {
                  const current = group === activeGroup;
                  const pending = pendingIn(group);
                  return (
                    <Button
                      key={group.label}
                      variant={current ? 'default' : 'outline'}
                      size="sm"
                      aria-current={current ? 'true' : undefined}
                      onClick={() => { if (!current) setActiveTab(group.tabs[0].value); }}
                    >
                      {group.label}
                      {pending > 0 && <Badge variant="destructive" className="ml-2 px-1.5 py-0">{pending}</Badge>}
                    </Button>
                  );
                })}
              </nav>
            )}
            {activeGroup && activeGroup.tabs.length > 1 && (
              <TabsList className="mb-6 h-auto max-w-full flex-wrap justify-start gap-1">
                {activeGroup.tabs.map(({ value, label, icon: Icon }) => (
                  <TabsTrigger key={value} value={value} className="gap-2">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    {label}
                    {pendingByTab[value] > 0 && <Badge variant="destructive" className="px-1.5 py-0">{pendingByTab[value]}</Badge>}
                  </TabsTrigger>
                ))}
              </TabsList>
            )}

            <Suspense fallback={<div className="flex justify-center py-12" role="status" aria-label="Loading"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>}>
            {isTeam && (
              <TabsContent value="review">
                <ReviewInbox sources={reviewSources} rows={inboxRows} userId={authUser?.id} isAdmin={isAdmin} onOpen={setActiveTab} />
              </TabsContent>
            )}

            {(isTeam || access.isSpeaker) && (
              <TabsContent value="sprints" className="space-y-6">
                <SprintsTab canManage={isAdmin} canReview={isTeam} allUsers={allUsers} authUser={authUser} onSprintsLoaded={isTeam ? setSprints : undefined} onRefreshMeetups={fetchMeetups} />
              </TabsContent>
            )}

            {(isAdmin || access.isJudge) && (
              <TabsContent value="hackathons" className="space-y-6">
                <HackathonsTab canManage={isAdmin} />
              </TabsContent>
            )}

            {(isAdmin || access.isSocialTeam) && (
              <TabsContent value="social" className="space-y-6">
                <SocialTab isLead={isAdmin} />
              </TabsContent>
            )}

            {isTeam && (
              <>
                <TabsContent value="meetups">
                  <MeetupsManagementTab allUsers={allUsers} />
                </TabsContent>

                <TabsContent value="spotlight">
                  <SpotlightManagementTab
                    spotlightSubmissions={spotlightSubmissions}
                    pendingSpotlights={pendingSpotlights}
                    approvedSpotlights={approvedSpotlights}
                    rejectedSpotlights={rejectedSpotlights}
                    loading={loadingSpotlight}
                    failed={spotlightFailed}
                    onRefresh={fetchSpotlightSubmissions}
                    authUser={authUser}
                    canDelete={isAdmin}
                  />
                </TabsContent>
              </>
            )}

            {isAdmin && (
              <>
                <TabsContent value="aws-events" className="space-y-6">
                  <AWSEventsTab />
                </TabsContent>

                <TabsContent value="kiro-university" className="space-y-6">
                  <KiroUniversityTab />
                </TabsContent>

                <TabsContent value="builder-center" className="space-y-6">
                  <BuilderCenterTab />
                </TabsContent>

                <TabsContent value="store">
                  <StoreManagement />
                </TabsContent>

                <TabsContent value="achievements">
                  <AchievementsManagement />
                </TabsContent>

                <TabsContent value="members">
                  {withMembers(<MembersTab allUsers={allUsers} onRefresh={fetchUsers} />)}
                </TabsContent>

                <TabsContent value="badges">
                  {withMembers(<BadgesTab allUsers={allUsers} sprints={sprints} meetups={meetups} />)}
                </TabsContent>

                <TabsContent value="college-champs">
                  <CollegeChampsTab />
                </TabsContent>

                <TabsContent value="cloud-clubs">
                  <CloudClubsTab />
                </TabsContent>

                <TabsContent value="certifications">
                  <CirclesManagement allUsers={allUsers} />
                </TabsContent>
              </>
            )}
            </Suspense>
          </Tabs>
        </motion.div>
      </main>

      <Footer />
    </div>
  );
}
