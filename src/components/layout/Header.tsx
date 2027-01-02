import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Menu, X, User, LogOut, Shield, Activity, Rocket, GraduationCap, Cloud, Users, Sparkles, CalendarDays, Ghost, Trophy, University } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
  navigationMenuTriggerStyle,
} from '@/components/ui/navigation-menu';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { useAuth } from '@/contexts/AuthContext';
import { useAuthLinks } from '@/hooks/useAuthLinks';
import { getAccess } from '@/lib/access';
import { cn } from '@/lib/utils';
import logo from '@/assets/logo-header.png';

// Core destinations shown as direct links (stable, rarely changes)
const primaryNavItems = [
  { name: 'Home', path: '/' },
  { name: 'Meetups', path: '/meetups' },
  { name: 'Achievements', path: '/achievements' },
  { name: 'Leaderboard', path: '/leaderboard' },
  { name: 'Store', path: '/store' },
];

/**
 * Time-limited campaign CTA, promoted to the top bar rather than buried in the
 * Programs dropdown because it has a hard deadline and only a short window.
 *
 * Kept as one self-contained constant and two render blocks so it can be
 * removed in a single commit once entries close. Set `until` to the deadline and
 * the nav hides itself automatically — nobody has to remember to take it down.
 */
const CAMPAIGN_NAV = {
  name: 'Kiro University',
  shortName: 'Kiro University',
  path: '/kiro',
  icon: GraduationCap,
  /** Entries close Mon 5 Oct 23:59 PT = Tue 6 Oct 12:29 IST. */
  until: '2026-10-06T06:59:00Z',
};

const campaignIsLive = () => Date.now() < Date.parse(CAMPAIGN_NAV.until);

// Community initiatives grouped under the "Programs" dropdown.
// Add new initiatives here instead of cluttering the top bar.
const programItems = [
  { name: 'Builders Skill Sprint', path: '/skill-sprint', description: 'Monthly hands-on AWS challenges', icon: Rocket },
  { name: 'Hackathons', path: '/hackathons', description: 'Build in teams with mentors and win prizes', icon: Trophy },
  { name: 'College Champs', path: '/college-champs', description: 'Student leaders driving campus initiatives', icon: GraduationCap },
  { name: 'Cloud Clubs', path: '/cloud-clubs', description: 'College cloud communities', icon: Cloud },
  { name: 'Circles', path: '/circles', description: 'Focused peer learning groups', icon: Users },
  { name: 'Community Spotlight', path: '/community-spotlight', description: 'Celebrating member achievements', icon: Sparkles },
  { name: 'Kiro University', path: '/kiro', description: "Our build-along for Kiro's University Challenge", icon: University },
  { name: 'Kironomics', path: '/kironomics', description: 'The Kiro usage leaderboard — compete & win swag', icon: Ghost },
  { name: 'AWS Events', path: '/aws-events', description: 'Official AWS events and conferences', icon: CalendarDays },
];

// A finished campaign's page stays open, under "Past programs".
const pastPrograms = () => (campaignIsLive() ? [] : programItems.filter((item) => item.path === CAMPAIGN_NAV.path));

export function Header() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const { user, isAuthenticated, isLoading, signOut } = useAuth();

  const handleLogout = async () => {
    try {
      await signOut();
      navigate('/');
    } catch (error) {
      console.error('Logout failed:', error);
    }
  };

  const links = useAuthLinks();
  const { isAdmin, canOpenAdmin } = getAccess(user);
  // A sprint's or hackathon's own page belongs to its program too.
  const isOpen = (path: string) => location.pathname === path || location.pathname.startsWith(`${path}/`);
  const past = pastPrograms();
  const currentPrograms = programItems.filter((item) => !past.includes(item));
  const isProgramsActive = programItems.some(item => isOpen(item.path));

  const linkClass = (active: boolean) =>
    `px-3 py-2 rounded-md text-sm font-medium transition-colors ${active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-muted'}`;

  return <header className="sticky top-0 z-50 w-full border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
    <div className="container mx-auto flex h-16 items-center justify-between px-4">
      {/* Logo */}
      <Link to="/" className="flex items-center gap-3">
        <img src={logo} alt="AWS User Group Madurai" className="h-12 w-auto" />
      </Link>

      {/* Desktop Navigation */}
      <nav className="hidden lg:flex items-center gap-1">
        {primaryNavItems.map(item => <Link key={item.path} to={item.path} className={linkClass(location.pathname === item.path)}>
          {item.name}
        </Link>)}

        {/* Campaign CTA — remove this block when the campaign ends */}
        {campaignIsLive() && (
          <Link
            to={CAMPAIGN_NAV.path}
            className={cn(
              'ml-1 flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors',
              location.pathname === CAMPAIGN_NAV.path
                ? 'bg-primary text-primary-foreground'
                : 'border border-primary/40 bg-primary/10 text-primary hover:bg-primary/20',
            )}
          >
            <CAMPAIGN_NAV.icon className="h-4 w-4" />
            {CAMPAIGN_NAV.shortName}
            {/* Live indicator: a static ring plus an animated dot, so the motion
                is decorative and the state is still legible without it. */}
            <span className="relative flex h-2 w-2" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
            </span>
            <span className="sr-only">(live campaign)</span>
          </Link>
        )}

        {/* Programs dropdown */}
        <NavigationMenu>
          <NavigationMenuList>
            <NavigationMenuItem>
              <NavigationMenuTrigger
                className={cn(
                  navigationMenuTriggerStyle(),
                  'h-auto px-3 py-2 bg-transparent text-sm font-medium',
                  isProgramsActive
                    ? 'bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground focus:bg-primary data-[state=open]:bg-primary'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted focus:bg-muted data-[state=open]:bg-muted',
                )}
              >
                Programs
              </NavigationMenuTrigger>
              <NavigationMenuContent>
                <ul className="grid w-[420px] gap-1 p-2">
                  {currentPrograms.map(item => {
                    const Icon = item.icon;
                    const active = isOpen(item.path);
                    return (
                      <li key={item.path}>
                        <NavigationMenuLink asChild>
                          <Link
                            to={item.path}
                            className={cn(
                              'flex items-start gap-3 rounded-md p-3 transition-colors hover:bg-muted focus:bg-muted',
                              active && 'bg-muted',
                            )}
                          >
                            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                              <Icon className="h-4 w-4" />
                            </span>
                            <span className="flex flex-col">
                              <span className="text-sm font-medium leading-none">{item.name}</span>
                              <span className="mt-1 text-xs text-muted-foreground">{item.description}</span>
                            </span>
                          </Link>
                        </NavigationMenuLink>
                      </li>
                    );
                  })}
                  {past.map(item => (
                    <li key={item.path} className="border-t pt-1">
                      <NavigationMenuLink asChild>
                        <Link to={item.path} className={cn('block rounded-md px-3 py-2 text-xs text-muted-foreground transition-colors hover:bg-muted focus:bg-muted', isOpen(item.path) && 'bg-muted')}>
                          Past programs: {item.name}
                        </Link>
                      </NavigationMenuLink>
                    </li>
                  ))}
                </ul>
              </NavigationMenuContent>
            </NavigationMenuItem>
          </NavigationMenuList>
        </NavigationMenu>

        {canOpenAdmin && <Link to="/admin" className={`px-3 py-2 rounded-md text-sm font-medium transition-colors flex items-center gap-1 ${location.pathname.startsWith('/admin') ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-muted'}`}>
          <Shield className="h-4 w-4" />
          Admin
        </Link>}
        {isAdmin && <Link to="/dashboard" className={`px-3 py-2 rounded-md text-sm font-medium transition-colors flex items-center gap-1 ${location.pathname === '/dashboard' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-muted'}`}>
          <Activity className="h-4 w-4" />
          Dashboard
        </Link>}
      </nav>

      {/* Auth Section */}
      <div className="flex items-center gap-4">
        {isLoading ? (
          <div className="h-10 w-10 rounded-full bg-muted animate-pulse" />
        ) : isAuthenticated && user ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="relative h-10 w-10 rounded-full" aria-label="Account menu">
                <Avatar className="h-10 w-10 border-2 border-primary">
                  <AvatarImage src={user.avatar} alt={user.name} />
                  <AvatarFallback>{user.name?.charAt(0) || 'U'}</AvatarFallback>
                </Avatar>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-56" align="end">
              <div className="flex items-center gap-2 p-2">
                <Avatar className="h-8 w-8">
                  <AvatarImage src={user.avatar} alt={user.name} />
                  <AvatarFallback>{user.name?.charAt(0) || 'U'}</AvatarFallback>
                </Avatar>
                <div className="flex flex-col">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium">{user.name}</p>
                    <Badge variant="outline" className="text-xs capitalize">
                      {user.role}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">{user.points} points</p>
                </div>
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link to="/profile" className="flex items-center cursor-pointer">
                  <User className="h-4 w-4 mr-2" />
                  Profile
                </Link>
              </DropdownMenuItem>
              {canOpenAdmin && (
                <DropdownMenuItem asChild>
                  <Link to="/admin" className="flex items-center cursor-pointer">
                    <Shield className="h-4 w-4 mr-2" />
                    Admin Panel
                  </Link>
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={handleLogout} className="text-destructive cursor-pointer flex items-center">
                <LogOut className="h-4 w-4 mr-2" />
                Log out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <div className="hidden sm:flex items-center gap-2">
            <Button variant="ghost" asChild>
              <Link to={links.login}>Log in</Link>
            </Button>
            <Button asChild>
              <Link to={links.signup}>Sign up</Link>
            </Button>
          </div>
        )}

        {/* Mobile Menu Button */}
        <Button variant="ghost" size="icon" className="lg:hidden" aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'} aria-expanded={mobileMenuOpen} onClick={() => setMobileMenuOpen(!mobileMenuOpen)}>
          {mobileMenuOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
        </Button>
      </div>
    </div>

    {/* Mobile Navigation */}
    {mobileMenuOpen && <div className="lg:hidden max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-border bg-background animate-fade-in">
      <nav className="container mx-auto px-4 py-4 flex flex-col gap-2">
        {/* Campaign CTA — remove this block when the campaign ends */}
        {campaignIsLive() && (
          <Link
            to={CAMPAIGN_NAV.path}
            onClick={() => setMobileMenuOpen(false)}
            className={cn(
              'flex items-center gap-3 rounded-md px-4 py-3 text-sm font-medium transition-colors',
              location.pathname === CAMPAIGN_NAV.path
                ? 'bg-primary text-primary-foreground'
                : 'border border-primary/40 bg-primary/10 text-primary hover:bg-primary/20',
            )}
          >
            <CAMPAIGN_NAV.icon className="h-4 w-4 shrink-0" />
            <span className="flex-1">{CAMPAIGN_NAV.name}</span>
            <span className="rounded-full bg-primary/20 px-2 py-0.5 text-xs font-semibold">
              Live
            </span>
          </Link>
        )}

        {primaryNavItems.map(item => <Link key={item.path} to={item.path} onClick={() => setMobileMenuOpen(false)} className={`px-4 py-3 rounded-md text-sm font-medium transition-colors ${location.pathname === item.path ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-muted'}`}>
          {item.name}
        </Link>)}

        {/* Programs section */}
        <p className="px-4 pt-3 pb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Programs</p>
        <div className="grid grid-cols-2 gap-1">
        {currentPrograms.map(item => {
          const Icon = item.icon;
          const active = isOpen(item.path);
          return (
            <Link key={item.path} to={item.path} onClick={() => setMobileMenuOpen(false)} className={`flex items-center gap-2 px-3 py-3 sm:px-4 rounded-md text-sm font-medium transition-colors ${active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-muted'}`}>
              <Icon className="h-4 w-4 shrink-0" />
              {item.name}
            </Link>
          );
        })}
        </div>
        {past.map(item => (
          <Link key={item.path} to={item.path} onClick={() => setMobileMenuOpen(false)} className="px-4 py-3 rounded-md text-sm text-muted-foreground transition-colors hover:bg-muted">
            Past programs: {item.name}
          </Link>
        ))}

        {canOpenAdmin && <Link to="/admin" onClick={() => setMobileMenuOpen(false)} className={`px-4 py-3 rounded-md text-sm font-medium transition-colors flex items-center gap-2 ${location.pathname.startsWith('/admin') ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-muted'}`}>
          <Shield className="h-4 w-4" />
          Admin Panel
        </Link>}
        {isAdmin && <Link to="/dashboard" onClick={() => setMobileMenuOpen(false)} className={`px-4 py-3 rounded-md text-sm font-medium transition-colors flex items-center gap-2 ${location.pathname === '/dashboard' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-muted'}`}>
          <Activity className="h-4 w-4" />
          Dashboard
        </Link>}
        {!isAuthenticated && !isLoading && (
          <div className="flex flex-col gap-2 pt-4 border-t border-border mt-2">
            <Button variant="outline" asChild>
              <Link to={links.login} onClick={() => setMobileMenuOpen(false)}>
                Log in
              </Link>
            </Button>
            <Button asChild>
              <Link to={links.signup} onClick={() => setMobileMenuOpen(false)}>
                Sign up
              </Link>
            </Button>
          </div>
        )}
      </nav>
    </div>}
  </header>;
}
