import { useEffect } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

const SITE = 'AWS User Group Madurai';

// First match wins. Pages about one item (a badge, for instance) set their own.
const TITLES: [RegExp, string][] = [
  [/^\/$/, ''],
  [/^\/login/, 'Log in'],
  [/^\/signup/, 'Sign up'],
  [/^\/forgot-password/, 'Reset password'],
  [/^\/(profile|u\/)/, 'Profile'],
  [/^\/skill-sprint/, 'Builders Skill Sprint'],
  [/^\/hackathons/, 'Hackathons'],
  [/^\/college-champs/, 'College Champs'],
  [/^\/cloud-clubs/, 'Cloud Clubs'],
  [/^\/community-spotlight/, 'Community Spotlight'],
  [/^\/circles/, 'Circles'],
  [/^\/store/, 'Store'],
  [/^\/meetups/, 'Meetups & Events'],
  [/^\/leaderboard/, 'Leaderboard'],
  [/^\/achievements/, 'Achievements'],
  [/^\/aws-events/, 'AWS Events'],
  [/^\/kironomics/, 'Kironomics'],
  [/^\/kiro\/unsubscribe/, 'Unsubscribe'],
  [/^\/kiro/, 'Kiro University'],
  [/^\/nominate/, 'Nominate'],
  [/^\/speaker-code-of-conduct/, 'Speaker Code of Conduct'],
  [/^\/speaker-invite/, 'Speaker invitation'],
  [/^\/about/, 'About us'],
  [/^\/contact/, 'Contact'],
  [/^\/admin/, 'Admin'],
  [/^\/dashboard/, 'Dashboard'],
  [/^\/(badges|ob2)\//, 'Badge'],
];

/** Per-page tab title, and a new page starts at the top. */
export function RouteEffects() {
  const { pathname, hash } = useLocation();
  const navigationType = useNavigationType();

  useEffect(() => {
    const match = TITLES.find(([pattern]) => pattern.test(pathname));
    const title = match ? match[1] : 'Page not found';
    document.title = title ? `${title} | ${SITE}` : SITE;
  }, [pathname]);

  useEffect(() => {
    // Back and forward keep the position the browser restores.
    if (navigationType !== 'POP' && !hash) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [pathname, hash, navigationType]);

  return null;
}
