// An in-memory DynamoDB for tests: tables with keys and indexes, and a parser
// for the condition, update, filter and projection expressions the Lambdas
// use. It throws where DynamoDB would (reserved words, unused values, missing
// keys, oversized transactions), so a bad expression fails a test.

// The reserved words this project's attribute names could collide with.
const RESERVED = new Set(('ACTION ADD ALL AND AT BETWEEN BY COMMENT CONNECTION COUNT DATA DATE DAY DELETE DOMAIN DURATION ' +
  'END EXISTS FILTER FROM GROUP GROUPS HASH HOST IN INDEX ITEM ITEMS KEY KEYS LANGUAGE LEVEL LIKE LIMIT LIST LOCATION ' +
  'MAP MONTH NAME NAMES NOT NULL NUMBER OF ON OR ORDER OWNER PATH PERCENT POSITION RANGE READ REGION REMOVE ROLE ROWS ' +
  'SESSION SET SIZE SOURCE START STATE STATUS TABLE TEXT TIME TIMESTAMP TITLE TO TOKEN TOTAL TYPE UPDATE URL USER USERS ' +
  'VALUE VALUES VIEW WHERE YEAR ZONE').split(' '));
RESERVED.delete('TITLE');

function awsError(name, message, extra = {}) {
  return Object.assign(new Error(message || name), { name }, extra);
}
const invalid = (m) => awsError('ValidationException', m);

function clone(v) {
  if (v instanceof Set) return new Set(v);
  if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : clone(x)));
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, clone(x)]));
  }
  return v;
}

function equal(a, b) {
  if (a instanceof Set && b instanceof Set) return a.size === b.size && [...a].every((x) => b.has(x));
  if (a && b && typeof a === 'object' && typeof b === 'object') return JSON.stringify(a) === JSON.stringify(b);
  return a === b;
}

const TOKEN = /\s*(<>|<=|>=|[=<>()+\-,.[\]]|[#:]?[A-Za-z0-9_]+)/y;
function tokenize(text) {
  const out = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.trimEnd().length) {
    const at = TOKEN.lastIndex;
    const m = TOKEN.exec(text);
    if (!m) throw invalid(`Cannot parse expression near "${text.slice(at, at + 20)}"`);
    out.push(m[1]);
  }
  return out;
}

class Parser {
  constructor(text, input, used) {
    this.t = tokenize(text);
    this.i = 0;
    this.names = input.ExpressionAttributeNames || {};
    this.values = input.ExpressionAttributeValues || {};
    this.used = used;
  }
  peek(n = 0) { return this.t[this.i + n]; }
  is(word) { return this.peek()?.toUpperCase() === word; }
  next() { return this.t[this.i++]; }
  expect(x) { const t = this.next(); if (t?.toUpperCase() !== x) throw invalid(`Expected ${x}, got ${t}`); }

  attr(token) {
    if (token?.startsWith('#')) {
      if (!(token in this.names)) throw invalid(`Undefined attribute name ${token}`);
      this.used.add(token);
      return this.names[token];
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(token || '')) throw invalid(`Bad attribute name ${token}`);
    if (RESERVED.has(token.toUpperCase())) throw invalid(`Attribute name is a reserved keyword: ${token}`);
    return token;
  }
  path() {
    const parts = [this.attr(this.next())];
    for (;;) {
      if (this.peek() === '.') { this.next(); parts.push(this.attr(this.next())); }
      else if (this.peek() === '[') { this.next(); parts.push(Number(this.next())); this.expect(']'); }
      else return parts;
    }
  }
  operand() {
    const t = this.peek();
    if (t?.startsWith(':')) {
      this.next();
      if (!(t in this.values)) throw invalid(`Undefined value ${t}`);
      if (this.values[t] === undefined) throw invalid(`Value ${t} is undefined`);
      this.used.add(t);
      return () => this.values[t];
    }
    if (this.peek(1) === '(') return this.fn();
    const p = this.path();
    return Object.assign((item) => get(item, p), { path: p });
  }
  fn() {
    const name = this.next();
    this.expect('(');
    const args = [];
    if (this.peek() !== ')') do { args.push(this.operand()); } while (this.peek() === ',' && this.next());
    this.expect(')');
    const [a, b] = args;
    switch (name) {
      case 'if_not_exists': return (i) => { const v = a(i); return v === undefined ? b(i) : v; };
      case 'list_append': return (i) => {
        const x = a(i); const y = b(i);
        if (!Array.isArray(x) || !Array.isArray(y)) throw invalid('list_append needs two lists');
        return [...x, ...y];
      };
      case 'size': return (i) => { const v = a(i); return v === undefined ? undefined : (v.size ?? v.length ?? Object.keys(v).length); };
      case 'attribute_exists': return (i) => a(i) !== undefined;
      case 'attribute_not_exists': return (i) => a(i) === undefined;
      case 'begins_with': return (i) => typeof a(i) === 'string' && a(i).startsWith(b(i));
      case 'contains': return (i) => {
        const v = a(i); const x = b(i);
        if (v instanceof Set) return v.has(x);
        if (Array.isArray(v)) return v.some((e) => equal(e, x));
        return typeof v === 'string' && v.includes(x);
      };
      default: throw invalid(`Unknown function ${name}`);
    }
  }
  or() {
    let l = this.and();
    while (this.is('OR')) { this.next(); const a = l; const b = this.and(); l = (i) => a(i) || b(i); }
    return l;
  }
  and() {
    let l = this.not();
    while (this.is('AND')) { this.next(); const a = l; const b = this.not(); l = (i) => a(i) && b(i); }
    return l;
  }
  not() {
    if (this.is('NOT')) { this.next(); const f = this.not(); return (i) => !f(i); }
    if (this.peek() === '(') { this.next(); const f = this.or(); this.expect(')'); return f; }
    const a = this.operand();
    const op = this.peek();
    if (this.is('BETWEEN')) {
      this.next(); const lo = this.operand(); this.expect('AND'); const hi = this.operand();
      return (i) => a(i) >= lo(i) && a(i) <= hi(i);
    }
    if (this.is('IN')) {
      this.next(); this.expect('('); const list = [];
      do { list.push(this.operand()); } while (this.peek() === ',' && this.next());
      this.expect(')');
      return (i) => list.some((x) => equal(a(i), x(i)));
    }
    if (!['=', '<>', '<', '<=', '>', '>='].includes(op)) return a;
    this.next();
    const b = this.operand();
    return (i) => {
      const x = a(i); const y = b(i);
      if (op === '=') return x !== undefined && y !== undefined && equal(x, y);
      if (op === '<>') return !equal(x, y);
      if (x === undefined || y === undefined || typeof x !== typeof y) return false;
      return op === '<' ? x < y : op === '<=' ? x <= y : op === '>' ? x > y : x >= y;
    };
  }
  end() { if (this.i < this.t.length) throw invalid(`Unexpected "${this.peek()}"`); }
}

function get(item, path) {
  let v = item;
  for (const p of path) { if (v == null || v instanceof Set) return undefined; v = v[p]; }
  return v;
}
function parentOf(item, path) {
  const parent = get(item, path.slice(0, -1));
  if (path.length > 1 && (parent === undefined || parent === null)) throw invalid('The document path is invalid for update');
  return path.length > 1 ? parent : item;
}

function condition(text, input, used) {
  if (!text) return () => true;
  const p = new Parser(text, input, used);
  const f = p.or();
  p.end();
  return f;
}

function applyUpdate(item, input, used) {
  const p = new Parser(input.UpdateExpression, input, used);
  const before = clone(item);
  const ops = [];
  const seen = [];
  const claim = (path) => {
    const key = JSON.stringify(path).slice(0, -1);
    if (seen.some((s) => s.startsWith(key) || key.startsWith(s))) throw invalid('Two document paths overlap with each other');
    seen.push(key);
  };
  while (p.peek()) {
    const clause = p.next().toUpperCase();
    do {
      const path = p.path();
      claim(path);
      if (clause === 'SET') {
        p.expect('=');
        const a = p.operand();
        const op = ['+', '-'].includes(p.peek()) ? p.next() : null;
        const b = op ? p.operand() : null;
        const l = a(before); const r = b ? b(before) : 0;
        if (l === undefined || r === undefined) throw invalid('The provided expression refers to an attribute that does not exist in the item');
        if (op && (typeof l !== 'number' || typeof r !== 'number')) throw invalid('An operand in the update expression has an incorrect data type');
        ops.push(() => { parentOf(item, path)[path.at(-1)] = clone(op === '+' ? l + r : op === '-' ? l - r : l); });
      } else if (clause === 'REMOVE') {
        ops.push(() => {
          const parent = get(item, path.slice(0, -1)) ?? (path.length === 1 ? item : null);
          if (!parent) return;
          if (Array.isArray(parent)) parent.splice(path.at(-1), 1); else delete parent[path.at(-1)];
        });
      } else if (clause === 'ADD' || clause === 'DELETE') {
        const v = p.operand()(before);
        const cur = get(before, path);
        if (typeof v === 'number' && clause === 'ADD') ops.push(() => { parentOf(item, path)[path.at(-1)] = (cur || 0) + v; });
        else {
          if (!(v instanceof Set)) throw invalid(`${clause} needs a number or a set`);
          if (cur !== undefined && !(cur instanceof Set)) throw invalid('An operand in the update expression has an incorrect data type');
          const next = new Set(cur || []);
          for (const x of v) if (clause === 'ADD') next.add(x); else next.delete(x);
          ops.push(() => { if (next.size) parentOf(item, path)[path.at(-1)] = next; else delete parentOf(item, path)[path.at(-1)]; });
        }
      } else throw invalid(`Unknown clause ${clause}`);
    } while (p.peek() === ',' && p.next());
  }
  ops.forEach((f) => f());
}

class FakeDynamo {
  constructor(schema) {
    this.tables = {};
    this.log = [];
    this.conflicts = 0; // fail the next N transactions with TransactionConflict
    this.failOn = null; // (command, input) => Error | null
    this.pageSize = Infinity;
    for (const [name, def] of Object.entries(schema)) {
      this.tables[name] = { hash: def.hash, range: def.range, indexes: def.indexes || {}, items: new Map() };
    }
  }
  table(name) {
    const t = this.tables[name];
    if (!t) throw awsError('ResourceNotFoundException', `No table ${name}`);
    return t;
  }
  key(t, obj) {
    const parts = [t.hash, t.range].filter(Boolean).map((k) => obj?.[k]);
    if (parts.some((v) => typeof v !== 'string' || v === '')) throw invalid('The provided key element does not match the schema');
    return JSON.stringify(parts);
  }
  /** Test helpers. */
  seed(name, ...items) { const t = this.table(name); for (const i of items) t.items.set(this.key(t, i), clone(i)); return this; }
  item(name, key) { const t = this.table(name); return clone(t.items.get(this.key(t, typeof key === 'string' ? { [t.hash]: key } : key))); }
  all(name) { return [...this.table(name).items.values()].map(clone); }

  finish(input, used) {
    for (const k of Object.keys(input.ExpressionAttributeValues || {})) if (!used.has(k)) throw invalid(`Value ${k} is unused in expressions`);
    for (const k of Object.keys(input.ExpressionAttributeNames || {})) if (!used.has(k)) throw invalid(`Name ${k} is unused in expressions`);
  }
  project(item, input, used) {
    if (!input.ProjectionExpression) return clone(item);
    const p = new Parser(input.ProjectionExpression, input, used);
    const out = {};
    do { const path = p.path(); const v = get(item, path); if (v !== undefined) out[path[0]] = clone(v); } while (p.peek() === ',' && p.next());
    return out;
  }
  /** Check one write; returns the function that commits it. */
  prepare(kind, input) {
    const t = this.table(input.TableName);
    const k = this.key(t, kind === 'Put' ? input.Item : input.Key);
    const old = t.items.get(k);
    const used = new Set();
    const cond = condition(input.ConditionExpression, input, used);
    let next = null;
    if (kind === 'Put') next = clone(input.Item);
    if (kind === 'Update') {
      next = old ? clone(old) : clone(input.Key);
      // DynamoDB checks the condition before evaluating the update.
      if (cond(old || {})) applyUpdate(next, input, used);
      else { this.finishLoose(input); }
    }
    if (cond(old || {})) this.finish(input, used);
    if (!cond(old || {})) throw awsError('ConditionalCheckFailedException', 'The conditional request failed');
    if (next && JSON.stringify(next, (_, v) => (v instanceof Set ? [...v] : v)).length > 400 * 1024) throw invalid('Item size has exceeded the maximum allowed size');
    return {
      id: `${input.TableName}${k}`, old,
      commit: () => { if (kind === 'ConditionCheck') return old; if (next) t.items.set(k, next); else t.items.delete(k); return next; },
    };
  }
  finishLoose() {}

  read(input, isQuery) {
    const t = this.table(input.TableName);
    const idx = input.IndexName ? t.indexes[input.IndexName] : t;
    if (!idx) throw invalid(`The table does not have the specified index: ${input.IndexName}`);
    const used = new Set();
    let rows = [...t.items.values()].filter((i) => i[idx.hash] !== undefined && (!idx.range || i[idx.range] !== undefined));
    if (isQuery) {
      if (!input.KeyConditionExpression) throw invalid('KeyConditionExpression is required');
      const names = input.ExpressionAttributeNames || {};
      const ids = tokenize(input.KeyConditionExpression).filter((x) => /^[#A-Za-z_]/.test(x) && !['AND', 'BETWEEN', 'begins_with'].includes(x)).map((x) => names[x] || x);
      if (!ids.includes(idx.hash) || ids.some((x) => x !== idx.hash && x !== idx.range)) throw invalid('Query condition missed key schema element');
      rows = rows.filter(condition(input.KeyConditionExpression, input, used));
      const r = idx.range;
      if (r) rows.sort((a, b) => (a[r] < b[r] ? -1 : a[r] > b[r] ? 1 : 0));
      if (input.ScanIndexForward === false) rows.reverse();
    }
    if (input.ExclusiveStartKey) {
      const at = this.key(t, input.ExclusiveStartKey);
      rows = rows.slice(rows.findIndex((i) => this.key(t, i) === at) + 1);
    }
    const limit = Math.min(input.Limit || Infinity, this.pageSize);
    const page = rows.slice(0, limit);
    const filter = condition(input.FilterExpression, input, used);
    const Items = page.filter(filter).map((i) => this.project(i, input, used));
    if (page.length) this.finish(input, used);
    const last = page.at(-1);
    const LastEvaluatedKey = rows.length > page.length && last
      ? Object.fromEntries([...new Set([t.hash, t.range, idx.hash, idx.range])].filter(Boolean).map((x) => [x, last[x]])) : undefined;
    return { ...(input.Select === 'COUNT' ? {} : { Items }), Count: Items.length, LastEvaluatedKey };
  }

  async send(command) {
    const kind = command.constructor.name.replace(/Command$/, '');
    const { input } = command;
    this.log.push({ kind, input });
    // Every call gives way first, so concurrent requests interleave.
    await new Promise((r) => setImmediate(r));
    const failure = this.failOn?.(kind, input);
    if (failure) throw failure;
    switch (kind) {
      case 'Get': {
        const t = this.table(input.TableName);
        const item = t.items.get(this.key(t, input.Key));
        const used = new Set();
        return { Item: item && this.project(item, input, used) };
      }
      case 'Put': case 'Update': case 'Delete': {
        const w = this.prepare(kind, input);
        const next = w.commit();
        const rv = input.ReturnValues;
        return { Attributes: rv === 'ALL_NEW' || rv === 'UPDATED_NEW' ? clone(next) : rv === 'ALL_OLD' ? clone(w.old) : undefined };
      }
      case 'Query': return this.read(input, true);
      case 'Scan': return this.read(input, false);
      case 'BatchGet': {
        const Responses = {};
        for (const [name, { Keys, ...rest }] of Object.entries(input.RequestItems)) {
          if (Keys.length > 100) throw invalid('Too many items requested for the BatchGetItem call');
          const t = this.table(name);
          const ids = Keys.map((k) => this.key(t, k));
          if (new Set(ids).size !== ids.length) throw invalid('Provided list of item keys contains duplicates');
          Responses[name] = ids.map((k) => t.items.get(k)).filter(Boolean).map((i) => this.project(i, rest, new Set()));
        }
        return { Responses, UnprocessedKeys: {} };
      }
      case 'BatchWrite': {
        for (const [name, reqs] of Object.entries(input.RequestItems)) {
          if (reqs.length > 25) throw invalid('Too many items in the BatchWriteItem call');
          for (const r of reqs) this.prepare(r.PutRequest ? 'Put' : 'Delete', { TableName: name, ...(r.PutRequest || r.DeleteRequest) }).commit();
        }
        return { UnprocessedItems: {} };
      }
      case 'TransactWrite': {
        const items = input.TransactItems;
        if (!items.length || items.length > 100) throw invalid('A transaction needs 1 to 100 items');
        const cancel = (reasons) => awsError('TransactionCanceledException', 'Transaction cancelled', { CancellationReasons: reasons });
        if (this.conflicts > 0) { this.conflicts -= 1; throw cancel(items.map((_, i) => ({ Code: i ? 'None' : 'TransactionConflict' }))); }
        const prepared = [];
        const reasons = items.map((i) => {
          const [k, v] = Object.entries(i)[0];
          try { prepared.push(this.prepare(k, v)); return { Code: 'None' }; } catch (e) {
            if (e.name !== 'ConditionalCheckFailedException') throw e;
            return { Code: 'ConditionalCheckFailed' };
          }
        });
        if (reasons.some((r) => r.Code !== 'None')) throw cancel(reasons);
        if (new Set(prepared.map((p) => p.id)).size !== prepared.length) throw invalid('Transaction request cannot include multiple operations on one item');
        prepared.forEach((p) => p.commit());
        return {};
      }
      default: throw new Error(`fake-dynamo: ${kind} is not supported`);
    }
  }
}

module.exports = { FakeDynamo, awsError };
