// How far each data move has got, set per Lambda by Terraform (data-moves.tf).
//
//   dual      write the old lists and the new table, read the old lists
//   read-new  write both, read the new table (still safe to go back to dual)
//   new       write and read only the new table
//
// Messages and submissions can't be written to both places safely, so they
// move in one step instead: old -> paused (read-only while copying) -> new.
const DUAL = ['dual', 'read-new', 'new'];
const SWITCH = ['old', 'paused', 'new'];

function stage(name, allowed) {
  const value = process.env[name] || allowed[0];
  if (!allowed.includes(value)) throw new Error(`${name} must be one of ${allowed.join(', ')}, not "${value}"`);
  return value;
}
const dualStage = (name) => {
  const value = stage(name, DUAL);
  return { value, writesOld: value !== 'new', readsNew: value !== 'dual' };
};

module.exports = {
  points: () => dualStage('POINTS_STAGE'),
  registrations: () => dualStage('REGISTRATIONS_STAGE'),
  posts: () => stage('POSTS_STAGE', SWITCH),
  // Whether the leaderboard and profile-link indexes have been filled.
  userIndexes: () => process.env.USER_INDEXES_READY === 'true',
};
