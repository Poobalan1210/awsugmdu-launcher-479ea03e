#!/usr/bin/env node
// Reads `terraform show -json <plan>` and prints which resources change, never
// their values: GitHub's logs for this repository are public.
//
//   --refuse-data-loss   exit 1 if a table, bucket or sign-in pool would be
//                        deleted or replaced
const HOLDS_DATA = ['aws_dynamodb_table', 'aws_s3_bucket', 'aws_cognito_user_pool'];
const verbs = { create: 'add', update: 'change', delete: 'delete', 'delete,create': 'replace', 'create,delete': 'replace' };

function summarise(plan) {
  const changes = (plan.resource_changes || [])
    .map((r) => ({ address: r.address, type: r.type, verb: verbs[r.change.actions.join(',')] }))
    .filter((r) => r.verb).sort((a, b) => a.verb.localeCompare(b.verb) || a.address.localeCompare(b.address));
  return { changes, dataLoss: changes.filter((c) => HOLDS_DATA.includes(c.type) && ['delete', 'replace'].includes(c.verb)) };
}
module.exports = { summarise };

if (require.main === module) {
  const { changes, dataLoss } = summarise(JSON.parse(require('fs').readFileSync(0, 'utf8')));
  for (const c of changes) console.log(`${c.verb.padEnd(8)}${c.address}`);
  if (changes.length === 0) console.log('No changes.');
  if (process.argv.includes('--refuse-data-loss') && dataLoss.length > 0) {
    console.error(`Refusing: this would lose data in ${dataLoss.map((c) => c.address).join(', ')}`);
    process.exit(1);
  }
}
