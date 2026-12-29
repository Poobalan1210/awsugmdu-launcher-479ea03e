/** Only same-origin paths may be used as a return address (no open redirects). */
export function safeRedirectPath(path: string | null | undefined): string | null {
  return path && path.startsWith('/') && !path.startsWith('//') && !path.startsWith('/\\') ? path : null;
}

// Coming "back" to these after signing in makes no sense.
const AUTH_PAGES = ['/login', '/signup', '/forgot-password'];

/** Link to an auth page that brings the member back to `returnTo` afterwards. */
export function authHref(page: '/login' | '/signup' | '/forgot-password', returnTo?: string | null): string {
  const target = safeRedirectPath(returnTo);
  if (!target || target === '/' || AUTH_PAGES.includes(target.split(/[?#]/)[0])) return page;
  return `${page}?redirect=${encodeURIComponent(target)}`;
}

/** The page being viewed now, for use as `returnTo`. */
export function currentPath(): string {
  return `${window.location.pathname}${window.location.search}`;
}

/** The profile page with the Meetup verification dialog open. Comes back to `returnTo` once verified. */
export function verifyMeetupHref(returnTo?: string | null): string {
  const target = safeRedirectPath(returnTo);
  return `/profile?verify=1${target ? `&next=${encodeURIComponent(target)}` : ''}`;
}
