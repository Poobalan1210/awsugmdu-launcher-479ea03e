import { fetchAuthSession } from 'aws-amplify/auth';

const API_ENDPOINT = import.meta.env.VITE_API_ENDPOINT;

const REMEMBER_FOR = 60_000;
const remembered = new Map<string, { until: number; answer: Promise<unknown> }>();

const CHANGED_AT = 'awsug-changed-at';

/** Whether this visitor saved something in the last while, even before a reload. */
export function changedWithin(ms: number): boolean {
  try {
    return Date.now() - Number(sessionStorage.getItem(CHANGED_AT)) < ms;
  } catch {
    return true; // can't tell, so assume so
  }
}

function forgetLists() {
  remembered.clear();
  try { sessionStorage.setItem(CHANGED_AT, String(Date.now())); } catch { /* storage is off */ }
}

/**
 * Read a whole list. Asking again within a minute, or while the first request
 * is still running, gets the same answer: the admin tabs share the members,
 * sprints and meetups instead of each downloading them. Any change made
 * through callApi forgets every list, so a refresh after saving is current.
 */
export async function readList<T>(path: string): Promise<T> {
  // Organisers are sent more than members are, so nobody gets another's answer.
  const session = await fetchAuthSession().catch(() => null);
  const key = `${session?.tokens?.idToken?.payload.sub ?? 'visitor'} ${path}`;
  let entry = remembered.get(key);
  if (!entry || entry.until < Date.now()) {
    const added = { until: Date.now() + REMEMBER_FOR, answer: callApi<unknown>(path) };
    entry = added;
    remembered.set(key, added);
    added.answer.catch(() => { if (remembered.get(key) === added) remembered.delete(key); });
  }
  // A copy each, so no page can change what another one shows.
  return structuredClone(await entry.answer) as T;
}

export async function callApi<T = any>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  if (!API_ENDPOINT) {
    const errorMsg = 'API endpoint not configured. Please create a .env.local file with VITE_API_ENDPOINT. ' +
      'See .env.example for reference. If backend is not deployed yet, you can use a placeholder URL for testing.';
    console.error(errorMsg);
    throw new Error(errorMsg);
  }

  try {
    let token: string | undefined;
    try {
      const session = await fetchAuthSession();
      token = session.tokens?.idToken?.toString();
    } catch (authError) {
      // If auth session fetch fails, continue without token
      // Some endpoints might not require auth (like user creation during signup)
    }

    const url = `${API_ENDPOINT}${path}`;
    const isRead = !options.method || options.method === 'GET';
    // Before, so a list asked for from now on isn't answered from memory, and
    // after, in case one was read while the change was being saved.
    if (!isRead) forgetLists();
    const response = await fetch(url, {
      ...options,
      headers: {
        // Only with a body: on a plain read this header makes the browser ask
        // the API for permission first, which doubles the wait.
        ...(options.body && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
        ...options.headers,
      },
    }).finally(() => { if (!isRead) forgetLists(); });

    if (!response.ok) {
      let errorMessage = `HTTP ${response.status}: ${response.statusText}`;
      try {
        const errorData = await response.json();
        errorMessage = errorData.message || errorData.error || errorMessage;
      } catch {
        // If JSON parsing fails, use status text
      }
      throw new Error(errorMessage);
    }

    return await response.json();
  } catch (error) {
    console.error('API call failed:', error);
    if (error instanceof TypeError && error.message.includes('fetch')) {
      throw new Error('Network error: Failed to fetch. Please check your internet connection and API endpoint configuration.');
    }
    if (error instanceof Error) {
      throw error;
    }
    throw new Error('Unknown error occurred');
  }
}
