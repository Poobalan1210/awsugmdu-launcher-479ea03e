import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Header } from '@/components/layout/Header';
import { Footer } from '@/components/layout/Footer';
import { motion } from 'framer-motion';
import { Trophy, Medal, Award, TrendingUp, Search } from 'lucide-react';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Input } from '@/components/ui/input';
import { useQuery } from '@tanstack/react-query';
import { leaderboardQuery } from '@/lib/userProfile';
import { Pager } from '@/components/common/Pager';
import { Button } from '@/components/ui/button';
import { profilePath } from '@/lib/profileSlug';
import { Link } from 'react-router-dom';
import { ShareButton } from '@/components/common/ShareButton';
import { generateLeaderboardShare } from '@/lib/sharing';
import { useAuth } from '@/contexts/AuthContext';

const getRankIcon = (rank: number) => {
  switch (rank) {
    case 1:
      return <Trophy className="h-6 w-6 text-yellow-500" />;
    case 2:
      return <Medal className="h-6 w-6 text-gray-400" />;
    case 3:
      return <Award className="h-6 w-6 text-amber-600" />;
    default:
      return <span className="text-lg font-bold text-muted-foreground">#{rank}</span>;
  }
};

const getRankStyle = (rank: number) => {
  switch (rank) {
    case 1:
      return 'bg-gradient-to-r from-yellow-500/10 to-yellow-600/10 border-yellow-500/30';
    case 2:
      return 'bg-gradient-to-r from-gray-300/10 to-gray-400/10 border-gray-400/30';
    case 3:
      return 'bg-gradient-to-r from-amber-500/10 to-amber-600/10 border-amber-600/30';
    default:
      return 'hover:bg-muted/50';
  }
};

const PAGE_SIZE = 50;

const Leaderboard = () => {
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(0);
  const { user: currentUser } = useAuth();
  const myRowRef = useRef<HTMLDivElement>(null);

  const { data: rankedUsers = [], isLoading: loading, isError, refetch } = useQuery(leaderboardQuery);

  // Search is name-only on purpose: emails are never exposed on the public
  // leaderboard, so matching on them would allow address enumeration.
  const filteredUsers = rankedUsers.filter(user =>
    user.name?.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );
  const visibleUsers = filteredUsers.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const myIndex = rankedUsers.findIndex((user) => user.id === currentUser?.id);
  const me = myIndex >= 0 ? rankedUsers[myIndex] : undefined;

  const changePage = (next: number) => {
    setPage(next);
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const showMyRow = () => {
    // The row has to be on the page before it can be scrolled to.
    flushSync(() => {
      setSearchQuery('');
      setPage(Math.floor(myIndex / PAGE_SIZE));
    });
    myRowRef.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
  };

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      
      <main className="flex-1 container mx-auto px-4 py-8">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
        >
          <div className="mb-8">
            <h1 className="text-3xl md:text-4xl font-bold mb-2 flex items-center gap-3">
              <TrendingUp className="h-8 w-8 text-primary" />
              Community Leaderboard
            </h1>
            <p className="text-muted-foreground">
              Top contributors in our AWS community
            </p>
          </div>

          <Card className="glass-card mb-6">
            <CardHeader>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search by name..."
                  value={searchQuery}
                  aria-label="Search by name"
                  onChange={(e) => { setSearchQuery(e.target.value); setPage(0); }}
                  className="pl-10"
                />
              </div>
              {me && me.points > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 pt-3">
                  <p className="text-sm">
                    You're <span className="font-semibold">#{me.rank}</span> with{' '}
                    <span className="font-semibold">{me.points.toLocaleString()} points</span>
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={showMyRow}
                  >
                    Show me on the list
                  </Button>
                </div>
              )}
            </CardHeader>
          </Card>

          {loading ? (
            <Card className="glass-card">
              <CardContent className="p-8">
                <div className="space-y-4">
                  {[...Array(10)].map((_, i) => (
                    <div key={i} className="flex items-center gap-4 p-4 rounded-lg border animate-pulse">
                      <div className="w-10 h-10 bg-muted rounded" />
                      <div className="h-12 w-12 bg-muted rounded-full" />
                      <div className="flex-1 space-y-2">
                        <div className="h-4 bg-muted rounded w-40" />
                        <div className="h-3 bg-muted rounded w-32" />
                      </div>
                      <div className="space-y-2">
                        <div className="h-5 bg-muted rounded w-20" />
                        <div className="h-3 bg-muted rounded w-16" />
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          ) : isError ? (
            <Card className="glass-card">
              <CardContent className="p-8 text-center">
                <p className="mb-4 text-muted-foreground">The leaderboard couldn't be loaded.</p>
                <Button variant="outline" onClick={() => refetch()}>Try again</Button>
              </CardContent>
            </Card>
          ) : filteredUsers.length === 0 ? (
            <Card className="glass-card">
              <CardContent className="p-8 text-center">
                <p className="text-muted-foreground">
                  {searchQuery ? 'No users found matching your search.' : 'No users found.'}
                </p>
              </CardContent>
            </Card>
          ) : (
            <Card className="glass-card">
              <CardContent className="p-4">
                <div className="space-y-2">
                  {visibleUsers.map((user) => (
                    <motion.div
                      key={user.id}
                      ref={currentUser?.id === user.id ? myRowRef : undefined}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.3 }}
                    >
                      <div className={`flex items-center gap-2 p-3 sm:gap-4 sm:p-4 rounded-lg border transition-all ${getRankStyle(user.rank)} ${currentUser?.id === user.id ? 'ring-2 ring-primary' : ''}`}>
                        <div className="flex items-center justify-center w-8 sm:w-10 shrink-0">
                          {getRankIcon(user.rank)}
                        </div>
                        <Link to={profilePath(user.name, user.id)} className="flex items-center gap-2 sm:gap-4 flex-1 min-w-0">
                          <Avatar className="h-9 w-9 sm:h-12 sm:w-12 border-2 border-border">
                            <AvatarImage src={user.avatar} alt={user.name} />
                            <AvatarFallback>{user.name?.charAt(0) || '?'}</AvatarFallback>
                          </Avatar>
                          <div className="flex-1 min-w-0">
                            <p className="font-semibold text-sm sm:text-lg line-clamp-2 [overflow-wrap:anywhere] sm:line-clamp-1">{user.name}</p>
                            {user.badgeCount > 0 && (
                              <p className="text-xs text-muted-foreground mt-1">
                                {user.badgeCount} {user.badgeCount === 1 ? 'badge' : 'badges'} earned
                              </p>
                            )}
                          </div>
                        </Link>
                        <div className="text-right">
                          <p className="font-bold text-base sm:text-xl text-primary">{(user.points || 0).toLocaleString()}</p>
                          <p className="text-xs text-muted-foreground">points</p>
                        </div>
                        {currentUser?.id === user.id && (
                          <ShareButton
                            data={generateLeaderboardShare(user.name, user.rank, user.points || 0)}
                            variant="ghost"
                            size="sm"
                          />
                        )}
                      </div>
                    </motion.div>
                  ))}
                </div>
                <Pager page={page} pageSize={PAGE_SIZE} total={filteredUsers.length} onPageChange={changePage} label="members" />
              </CardContent>
            </Card>
          )}
        </motion.div>
      </main>

      <Footer />
    </div>
  );
};

export default Leaderboard;
