// The social media plan an organiser sets on an event. The drafting agent
// (../social-agent) writes the posts it lists into the social calendar.

const CHANNELS = ['whatsapp', 'linkedin', 'instagram'];

/** The plan as it is stored, or null for no plan. Throws a message for people if it is not valid. */
function cleanSocialPlan(plan) {
  if (plan === null || plan === undefined) return null;
  if (typeof plan !== 'object' || !Array.isArray(plan.posts) || plan.posts.length > 12) {
    throw new Error('The social media plan is not valid.');
  }
  const seen = new Set();
  const posts = plan.posts.map((post) => {
    const at = new Date(post?.at);
    const channels = CHANNELS.filter((c) => Array.isArray(post?.channels) && post.channels.includes(c));
    if (!/^[a-z_]{1,30}$/.test(post?.step || '') || seen.has(post.step) || Number.isNaN(at.getTime()) || !channels.length) {
      throw new Error('A post in the social media plan is not valid.');
    }
    seen.add(post.step);
    return { step: post.step, at: at.toISOString(), channels };
  });
  if (!posts.length) return null;
  const note = typeof plan.note === 'string' ? plan.note.trim() : '';
  if (note.length > 1000) throw new Error('The note for the agent is too long.');
  return { posts, note };
}

module.exports = { cleanSocialPlan };
