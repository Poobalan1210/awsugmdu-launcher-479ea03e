// Copies the modules in shared/ into each Lambda that requires them, because
// every Lambda is zipped from its own folder. Each gets only what it uses,
// including what those modules require. With --check, changes nothing and fails
// if a copy is out of date (CI runs this).
const fs = require('fs');
const path = require('path');

const root = __dirname;
const check = process.argv.includes('--check');
const requires = (file) => [...fs.readFileSync(file, 'utf8').matchAll(/require\('(\.[^']+)'\)/g)].map((m) => m[1]);
const problems = [];

for (const dir of fs.readdirSync(root)) {
  const lambda = path.join(root, dir);
  if (dir === 'shared' || dir === 'test' || !fs.existsSync(path.join(lambda, 'index.js'))) continue;
  const needed = new Set();
  const add = (name) => {
    if (needed.has(name)) return;
    if (!fs.existsSync(path.join(root, 'shared', `${name}.js`))) throw new Error(`${dir} requires shared/${name}.js, which does not exist`);
    needed.add(name);
    requires(path.join(root, 'shared', `${name}.js`)).forEach((r) => add(r.replace('./', '')));
  };
  for (const file of fs.readdirSync(lambda).filter((f) => f.endsWith('.js'))) {
    requires(path.join(lambda, file)).filter((r) => r.startsWith('./shared/')).forEach((r) => add(r.replace('./shared/', '')));
  }
  const target = path.join(lambda, 'shared');
  const present = fs.existsSync(target) ? fs.readdirSync(target).filter((f) => f.endsWith('.js')) : [];
  for (const name of needed) {
    const from = fs.readFileSync(path.join(root, 'shared', `${name}.js`), 'utf8');
    const to = path.join(target, `${name}.js`);
    if (fs.existsSync(to) && fs.readFileSync(to, 'utf8') === from) continue;
    if (check) { problems.push(`${dir}/shared/${name}.js is out of date`); continue; }
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(to, from);
  }
  for (const file of present.filter((f) => !needed.has(f.replace('.js', '')))) {
    if (check) problems.push(`${dir}/shared/${file} is not used`);
    else fs.unlinkSync(path.join(target, file));
  }
}
if (problems.length) {
  console.error(`${problems.join('\n')}\nRun \`npm run sync\` in infrastructure/terraform/lambda.`);
  process.exit(1);
}
