// Small DynamoDB helpers shared by the API Lambdas.
//
// Master copy: lambda/shared/. Run `npm run sync` in lambda/ after editing.
const { QueryCommand, ScanCommand, TransactWriteCommand, BatchGetCommand } = require('@aws-sdk/lib-dynamodb');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every item a Query or Scan matches; one call stops at 1 MB. */
async function readAll(docClient, Command, params) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const page = await docClient.send(new Command({ ...params, ExclusiveStartKey }));
    items.push(...(page.Items || []));
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}
const queryAll = (docClient, params) => readAll(docClient, QueryCommand, params);
const scanAll = (docClient, params) => readAll(docClient, ScanCommand, params);

const RETRYABLE = new Set(['TransactionConflict', 'ThrottlingError', 'ProvisionedThroughputExceeded']);

/** The per-item codes of a cancelled transaction, or null for any other error. */
function cancelCodes(error) {
  return error?.name === 'TransactionCanceledException'
    ? (error.CancellationReasons || []).map((r) => r?.Code || 'None')
    : null;
}

/**
 * Write all items or none. Two transactions touching one item at the same
 * moment cancel each other, which is normal when many people act on the same
 * event, so those are retried. A failed condition is thrown to the caller.
 */
async function transact(docClient, TransactItems, attempts = 12) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await docClient.send(new TransactWriteCommand({ TransactItems }));
    } catch (error) {
      const codes = cancelCodes(error);
      const failed = codes?.filter((c) => c !== 'None') || [];
      const canRetry = failed.length > 0 && failed.every((c) => RETRYABLE.has(c));
      if (!canRetry || attempt >= attempts) throw error;
      await sleep(Math.random() * Math.min(25 * 2 ** attempt, 800));
    }
  }
}

/** Items by key, in batches of 100, retrying whatever DynamoDB leaves out. */
async function batchGet(docClient, table, keys, options = {}) {
  const items = [];
  for (let i = 0; i < keys.length; i += 100) {
    let Keys = keys.slice(i, i + 100);
    for (let attempt = 1; Keys.length > 0; attempt += 1) {
      const out = await docClient.send(new BatchGetCommand({ RequestItems: { [table]: { ...options, Keys } } }));
      items.push(...(out.Responses?.[table] || []));
      Keys = out.UnprocessedKeys?.[table]?.Keys || [];
      if (Keys.length > 0) {
        if (attempt >= 8) throw new Error(`Could not read ${Keys.length} items from ${table}`);
        await sleep(50 * attempt);
      }
    }
  }
  return items;
}

/** Run fn over items, at most `limit` at a time, keeping the order. */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}

module.exports = { queryAll, scanAll, transact, cancelCodes, batchGet, mapLimit, sleep };
