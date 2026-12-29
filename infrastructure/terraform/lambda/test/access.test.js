// Compares the access list with the routes, functions and permissions in
// Terraform, so none of them can be changed without the others.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { world, T, organiser, volunteer, member } = require('./harness');
const { POLICY } = require('../shared/access');

const dir = path.join(__dirname, '../..');
const tf = fs.readdirSync(dir).filter((f) => f.endsWith('.tf')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
const blocks = (type) => [...tf.matchAll(new RegExp(`^resource "${type}" "([^"]+)" \\{([\\s\\S]*?)\\n\\}`, 'gm'))].map(([, name, body]) => ({ name, body }));

const resources = Object.fromEntries(blocks('aws_api_gateway_resource').map(({ name, body }) => [name, {
  parent: /parent_id\s*=\s*aws_api_gateway_resource\.(\w+)/.exec(body)?.[1], part: /path_part\s*=\s*"([^"]+)"/.exec(body)[1],
}]));
const pathOf = (name) => (name ? `${pathOf(resources[name].parent)}/${resources[name].part}` : '');
const targets = Object.fromEntries(blocks('aws_api_gateway_integration').map(({ body }) => [
  /http_method\s*=\s*aws_api_gateway_method\.(\w+)/.exec(body)?.[1], /uri\s*=\s*aws_lambda_alias\.live\["([\w-]+)"\]/.exec(body)?.[1]]));
const routes = blocks('aws_api_gateway_method').map(({ name, body }) => {
  const resource = /resource_id\s*=\s*aws_api_gateway_resource\.(\w+)/.exec(body)[1];
  // These two declare their integrations as lists.
  const lambda = targets[name] || (name.startsWith('achievements_') ? 'achievements-crud' : resource.startsWith('aws_event') ? 'aws-events-crud' : undefined);
  return { method: /http_method\s*=\s*"(\w+)"/.exec(body)[1], path: pathOf(resource), lambda };
}).filter((r) => r.method !== 'OPTIONS');

const keyOf = (lambda) => lambda?.replace(/-crud$/, '');
const shape = (p) => p.replace(/\{[^}]+\}/g, '{}');

test('every route in Terraform has an access rule, and every rule has a route', () => {
  assert.ok(routes.length > 100, `${routes.length} routes`);
  const proxies = routes.filter((r) => r.path.endsWith('{proxy+}'));
  for (const r of routes) {
    assert.ok(r.lambda, `${r.method} ${r.path} calls no function`);
    if (r.method === 'ANY') continue;
    const rules = Object.keys(POLICY[keyOf(r.lambda)] || {}).map(shape);
    assert.ok(rules.includes(shape(`${r.method} ${r.path}`)), `${r.method} ${r.path} (${r.lambda}) is not in shared/access.js`);
  }
  for (const [name, rules] of Object.entries(POLICY)) {
    for (const rule of Object.keys(rules)) {
      const [method, p] = rule.split(' ');
      const found = routes.some((r) => keyOf(r.lambda) === name && ((r.method === method || r.method === 'ANY') && shape(r.path) === shape(p)))
        || proxies.some((r) => keyOf(r.lambda) === name && p.startsWith(r.path.replace('{proxy+}', '')));
      assert.ok(found, `${rule} (${name}) has no route in Terraform`);
    }
  }
});

test('every integration is part of the API release', () => {
  const release = blocks('aws_api_gateway_deployment')[0].body;
  for (const type of ['aws_api_gateway_integration', 'aws_api_gateway_integration_response']) {
    for (const { name } of blocks(type)) assert.ok(new RegExp(`${type}\\.${name}\\b`).test(release), `${type}.${name} is missing from aws_api_gateway_deployment.api`);
  }
});

test('every function runs behind the live alias, with its own role', () => {
  const list = /functions = \{([\s\S]*?)\n  \}/.exec(tf)[1];
  for (const { name, body } of blocks('aws_lambda_function')) {
    assert.ok(new RegExp(`aws_lambda_function\\.${name}\\b`).test(list), `${name} is missing from local.functions in releases.tf`);
    assert.match(body, /publish\s*=\s*true/, name);
    assert.doesNotMatch(body, /lambda_execution/, `${name} uses the old shared role`);
  }
  for (const type of ['aws_api_gateway_integration', 'aws_cloudwatch_event_target', 'aws_scheduler_schedule', 'aws_lambda_event_source_mapping']) {
    for (const { name, body } of blocks(type)) assert.doesNotMatch(body, /aws_lambda_function\.\w+\.(arn|invoke_arn)/, `${type}.${name} does not use the live alias`);
  }
});

test('every function is given the settings and tables its code reads', () => {
  const access = /lambda_access = \{([\s\S]*?)\n  \}/.exec(tf)[1];
  const envOf = Object.fromEntries([...tf.matchAll(/^\s+(\w+)\s*= \{ env = "(\w+)"/gm)].map(([, key, env]) => [key, env]));
  // What the shared modules need, by the function that uses them.
  const viaShared = {
    'points': ['USERS_TABLE_NAME', 'POINTS_LEDGER_TABLE_NAME'], 'registrations': ['REGISTRATIONS_TABLE_NAME'],
    'threads': ['COMMUNITY_POSTS_TABLE_NAME'], 'submissions': ['SPRINTS_TABLE_NAME'], 'verify-auth': ['USERS_TABLE_NAME'], 'people': ['USERS_TABLE_NAME'],
  };
  const optional = new Set(['AWS_REGION', 'MEETUP_GROUP_URLNAME', 'KIT_INLINE_MAX_BYTES', 'APP_URL', 'SES_FROM_EMAIL', 'CIRCLES_TABLE_NAME']);
  const always = new Set(['COGNITO_USER_POOL_ID', 'COGNITO_CLIENT_ID', 'ADMIN_EMAILS', 'POINTS_STAGE', 'REGISTRATIONS_STAGE', 'POSTS_STAGE', 'USER_INDEXES_READY']);
  const functions = blocks('aws_lambda_function').map((b) => b.body);
  for (const lambda of fs.readdirSync(path.join(dir, 'lambda'))) {
    const folder = path.join(dir, 'lambda', lambda);
    if (['shared', 'test', 'circle-digest', 'social-agent'].includes(lambda) || !fs.existsSync(path.join(folder, 'index.js'))) continue;
    const code = fs.readdirSync(folder).filter((f) => f.endsWith('.js') && !f.includes('.test.')).map((f) => fs.readFileSync(path.join(folder, f), 'utf8')).join('\n');
    const reads = new Set([...code.matchAll(/(?:process\.env|\benv)\.([A-Z][A-Z0-9_]+)/g)].map((m) => m[1]));
    for (const [, module] of code.matchAll(/require\('\.\/shared\/([\w-]+)'\)/g)) (viaShared[module] || []).forEach((v) => reads.add(v));
    const entry = new RegExp(`"${lambda}"\\s*= \\{([\\s\\S]*?)(?=\\n    "|$)`).exec(access)?.[1];
    assert.ok(entry, `${lambda} is missing from local.lambda_access in access.tf`);
    const given = new Set([...entry.matchAll(/(\w+)\s*= "(?:read|write)"/g)].map((m) => envOf[m[1]]));
    const own = functions.find((b) => b.includes(`lambda_env["${lambda}"]`)) || (lambda === 'builder-center-crud' ? /builder_center_env = [\s\S]*?\n  \}\)/.exec(tf)[0] : '');
    for (const v of reads) {
      if (optional.has(v) || always.has(v) || given.has(v) || new RegExp(`\\b${v}\\s*=`).test(own)) continue;
      assert.fail(`${lambda} reads ${v}, which access.tf and its environment do not set`);
    }
  }
});

test('signed-out visitors, members, volunteers and organisers get no further than their level', async () => {
  const wanted = { PUBLIC: [1, 1, 1, 1], EXTERNAL: [1, 1, 1, 1], MEMBER: [0, 1, 1, 1], SELF: [0, 0, 0, 1], TEAM: [0, 0, 1, 1], ORGANISER: [0, 0, 0, 1] };
  const w = world();
  w.db.seed(T.users, organiser(), volunteer(), member('ann'));
  w.load('stats-crud'); // sets up the sign-in checks
  const { withAccess } = require('../shared/access');
  for (const [name, rules] of Object.entries(POLICY)) {
    const handler = withAccess(name, async () => ({ statusCode: 200, body: '{}' }));
    for (const [rule, level] of Object.entries(rules)) {
      const [httpMethod, p] = rule.split(' ');
      for (const [i, as] of [undefined, 'ann', 'vol', 'org'].entries()) {
        const res = await handler({ httpMethod, path: p.replace(/\{[^}]+\}/g, 'someone-else'), headers: as ? { Authorization: require('./harness').token(as) } : {}, body: '{}' });
        const passed = res.statusCode === 200;
        assert.equal(passed, Boolean(wanted[level]?.[i]), `${rule} (${level}) as ${as || 'signed out'}: ${res.statusCode}`);
        if (!passed) assert.equal(res.statusCode, as ? 403 : 401, `${rule} as ${as || 'signed out'}`);
      }
    }
    assert.ok([403, 404].includes((await handler({ httpMethod: 'GET', path: `/${name}/no/such/route/here`, headers: {} })).statusCode), name);
  }
});

test('browsers may remember that a request is allowed', async () => {
  const { withAccess } = require('../shared/access');
  const handler = withAccess('meetups', async () => ({ statusCode: 200, headers: { 'Access-Control-Allow-Origin': '*' }, body: '' }));
  const answer = await handler({ httpMethod: 'OPTIONS', path: '/meetups' });
  assert.equal(answer.headers['Access-Control-Max-Age'], '7200');
  // API Gateway answers most of these itself: each one sends the header too.
  const count = (text) => tf.split(text).length - 1;
  assert.equal(count('"method.response.header.Access-Control-Max-Age"'), count('"method.response.header.Access-Control-Allow-Origin"'));
});
