/**
 * Vercel Serverless Function: the leaderboard, kept close to visitors
 *
 * GET /api/leaderboard            every ranked member
 * GET /api/leaderboard?limit=10   the first ten, for the home page
 *
 * The API is in the US, so asking it directly takes a visitor in India over a
 * second. Vercel keeps this answer near them instead: it is served as it is
 * for a minute, then for up to ten more while a new one is fetched. It is the
 * list anyone may see, so everyone can share it. The caller's sign-in is never
 * passed on.
 */
const API_BASE = (process.env.VITE_API_ENDPOINT
  || 'https://2q4zt5zl9e.execute-api.us-east-1.amazonaws.com/dev').replace(/\/$/, '');

export default async function handler(req, res) {
  const limit = req.query.limit === '10' ? '&limit=10' : '';
  try {
    const response = await fetch(`${API_BASE}/users?view=leaderboard${limit}`, { signal: AbortSignal.timeout(5000) });
    const body = await response.json();
    if (!response.ok || !Array.isArray(body.users)) throw new Error(`The API answered ${response.status}`);
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=600');
    res.status(200).json(body);
  } catch (error) {
    // Never kept. The page then asks the API itself.
    console.error('Leaderboard fetch failed:', error);
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ error: 'The leaderboard is unavailable right now.' });
  }
}
