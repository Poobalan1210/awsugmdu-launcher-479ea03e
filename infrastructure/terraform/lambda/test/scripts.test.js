const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const root = path.join(__dirname, '../..');
const { summarise } = require('../../scripts/plan-summary.cjs');

test('a plan that would lose data is refused', () => {
  const plan = (type, ...actions) => ({ resource_changes: [{ address: `${type}.x`, type, change: { actions } }] });
  assert.equal(summarise(plan('aws_dynamodb_table', 'delete', 'create')).dataLoss.length, 1);
  assert.equal(summarise(plan('aws_s3_bucket', 'delete')).dataLoss.length, 1);
  assert.equal(summarise(plan('aws_dynamodb_table', 'update')).dataLoss.length, 0);
  assert.equal(summarise(plan('aws_lambda_function', 'delete')).dataLoss.length, 0);
  assert.equal(summarise(plan('aws_lambda_function', 'no-op')).changes.length, 0);
});

test('rollback.sh puts functions back to the version that was live', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rollback-'));
  // Stands in for the AWS CLI: two functions, and a record of what was changed.
  fs.writeFileSync(path.join(dir, 'aws'), `#!/bin/bash
case "$2" in
  list-functions) printf 'awsug-meetups-crud\\tawsug-users-crud\\n' ;;
  get-alias) case "$4" in *meetups*) echo 10 ;; *users*) echo 3 ;; *) exit 1 ;; esac ;;
  list-versions-by-function) case "$4" in
    *meetups*) printf '10\\t2026-12-25T10:05:00.000+0000\\n9\\t2026-12-20T10:00:00.000+0000\\n2\\t2026-12-01T10:00:00.000+0000\\n' ;;
    *) printf '3\\t2026-12-20T10:00:00.000+0000\\n' ;; esac ;;
  update-alias) echo "$4 $8" >> "${dir}/changes" ;;
esac
`, { mode: 0o755 });
  const run = (args, input = '') => {
    fs.rmSync(path.join(dir, 'changes'), { force: true });
    const r = spawnSync('bash', [path.join(root, 'rollback.sh'), ...args], { input, encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
    return { ...r, changes: fs.existsSync(path.join(dir, 'changes')) ? fs.readFileSync(path.join(dir, 'changes'), 'utf8').trim() : '' };
  };
  assert.match(run([]).stdout, /meetups-crud: version 10/);
  assert.equal(run(['meetups-crud']).changes, 'awsug-meetups-crud 9');
  assert.equal(run(['meetups-crud', '2']).changes, 'awsug-meetups-crud 2');
  assert.equal(run(['users-crud']).status, 1, 'nothing before version 3');
  assert.equal(run(['--before', '2026-12-25T10:00:00Z'], 'yes\n').changes, 'awsug-meetups-crud 9');
  assert.equal(run(['--before', '2026-12-25T10:00:00Z'], 'no\n').changes, '');
  fs.rmSync(dir, { recursive: true });
});
