import { useLocation, useSearchParams } from 'react-router-dom';
import { authHref, safeRedirectPath } from '@/lib/redirect';

/**
 * Log in / sign up links that return to the current page. On an auth page the
 * `redirect` already in the address is passed along instead.
 */
export function useAuthLinks() {
  const { pathname, search } = useLocation();
  const [params] = useSearchParams();
  const returnTo = safeRedirectPath(params.get('redirect')) ?? `${pathname}${search}`;
  return {
    login: authHref('/login', returnTo),
    signup: authHref('/signup', returnTo),
    forgotPassword: authHref('/forgot-password', returnTo),
  };
}
