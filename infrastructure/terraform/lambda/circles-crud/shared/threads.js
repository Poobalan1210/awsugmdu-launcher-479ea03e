// Circle messages and sprint forum posts, with their replies and likes.
//
// Stored one row per post in the community-posts table:
//   threadKey  circle#<id> or sprint#<id>
//   postKey    <messageId> for a message, <messageId>#<replyId> for a reply
// Ids start with their creation time, so a thread reads in order.
//
// Until the move (POSTS_STAGE, see stages.js) posts are entries of a list
// inside the circle or sprint. Both forms change only the one post, and only if
// it is still where it was read, so two people acting at once can't undo each
// other's work.
//
// Master copy: lambda/shared/. Run `npm run sync` in lambda/ after editing.
const { GetCommand, UpdateCommand, QueryCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { transact, cancelCodes, queryAll, mapLimit } = require('./db');
const stages = require('./stages');

const POSTS = () => process.env.COMMUNITY_POSTS_TABLE_NAME || 'awsug-community-posts';
const KINDS = {
  circle: { table: () => process.env.CERTIFICATION_GROUPS_TABLE_NAME || process.env.CIRCLES_TABLE_NAME || 'awsug-circles', list: 'messages', count: 'messageCount' },
  sprint: { table: () => process.env.SPRINTS_TABLE_NAME || 'awsug-sprints', list: 'forumPosts', count: 'forumPostCount' },
};

const paused = () => Object.assign(new Error('Posting is paused for a few minutes while we move messages. Please try again soon.'), { statusCode: 503 });
const isConditionFailure = (e) => e.name === 'ConditionalCheckFailedException' || Boolean(cancelCodes(e)?.includes('ConditionalCheckFailed'));

/** Try again when the post moved or changed between the read and the write. */
async function retrying(fn) {
  for (let attempt = 1; ; attempt += 1) {
    try { return await fn(); } catch (error) {
      if (!isConditionFailure(error) || attempt >= 20) throw error;
    }
  }
}

const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
/** A row as the site reads it. */
function toPost({ threadKey, postKey, pinnedIn, likedBy, ...post }) {
  const people = likedBy ? [...likedBy] : [];
  return { ...post, likedBy: people, likes: people.length || post.likes || 0 };
}

function thread(docClient, kind, id) {
  const def = KINDS[kind];
  const threadKey = `${kind}#${id}`;
  const isNew = () => stages.posts() === 'new';
  const mustBeOpen = () => { if (stages.posts() === 'paused') throw paused(); };
  const readParent = async () => (await docClient.send(new GetCommand({ TableName: def.table(), Key: { id }, ConsistentRead: true }))).Item;
  const keyOf = (messageId, replyId) => ({ threadKey, postKey: replyId ? `${messageId}#${replyId}` : messageId });

  /** Where a post sits in the embedded list. */
  const locate = (parent, messageId, replyId) => {
    const m = (parent?.[def.list] || []).findIndex((x) => x.id === messageId);
    if (m === -1) return null;
    const message = parent[def.list][m];
    if (!replyId) return { post: message, at: `#l[${m}]`, names: { '#l': def.list } };
    const r = (message.replies || []).findIndex((x) => x.id === replyId);
    return r === -1 ? null : { post: message.replies[r], at: `#l[${m}].#r[${r}]`, names: { '#l': def.list, '#r': 'replies' } };
  };
  const updateParent = (at, { sets = [], removes = [], names, values, conditions = [], postId }) => docClient.send(new UpdateCommand({
    TableName: def.table(), Key: { id },
    UpdateExpression: `SET ${['#ua = :now', ...sets].join(', ')}${removes.length ? ` REMOVE ${removes.join(', ')}` : ''}`,
    ConditionExpression: ['attribute_exists(#id)', ...(at ? [`${at}.#id = :postId`] : []), ...conditions].join(' AND '),
    ExpressionAttributeNames: { '#ua': 'updatedAt', '#id': 'id', ...names },
    ExpressionAttributeValues: { ':now': new Date().toISOString(), ...(at ? { ':postId': postId } : {}), ...values },
  }));
  const bump = (by, now) => ({ Update: {
    TableName: def.table(), Key: { id }, UpdateExpression: 'SET #ua = :now ADD #n :by', ConditionExpression: 'attribute_exists(#id)',
    ExpressionAttributeNames: { '#ua': 'updatedAt', '#n': def.count, '#id': 'id' }, ExpressionAttributeValues: { ':now': now, ':by': by },
  } });

  async function rows(messageId) {
    return queryAll(docClient, {
      TableName: POSTS(), ConsistentRead: true,
      KeyConditionExpression: messageId ? '#t = :t AND begins_with(#p, :p)' : '#t = :t',
      ExpressionAttributeNames: { '#t': 'threadKey', ...(messageId ? { '#p': 'postKey' } : {}) },
      ExpressionAttributeValues: { ':t': threadKey, ...(messageId ? { ':p': messageId } : {}) },
    });
  }
  const assemble = (list) => {
    const messages = new Map();
    const replies = [];
    for (const row of list) (row.postKey.includes('#') ? replies : { push: (r) => messages.set(r.postKey, { ...toPost(r), replies: [] }) }).push(row);
    replies.sort((a, b) => (a.postKey < b.postKey ? -1 : 1));
    for (const r of replies) messages.get(r.postKey.split('#')[0])?.replies.push(toPost(r));
    return [...messages.values()].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || (a.id < b.id ? -1 : 1));
  };

  return {
    /**
     * Messages with their replies, oldest first. With `limit`, only the latest
     * ones before the message `before`, plus (on the first page) every pinned
     * one. `older` is the id to pass as `before` for the next page.
     */
    async load({ parent, limit, before } = {}) {
      if (!isNew()) {
        const all = (parent || await readParent())?.[def.list] || [];
        if (!limit) return { messages: all, older: null };
        const end = before ? all.findIndex((m) => m.id === before) : all.length;
        const start = Math.max(0, end - limit);
        const page = all.slice(start, Math.max(0, end));
        const pinned = before ? [] : all.slice(0, start).filter((m) => m.isPinned);
        return { messages: [...pinned, ...page], older: start > 0 ? page[0].id : null };
      }
      if (!limit) return { messages: assemble(await rows()), older: null };

      const found = [];
      let count = 0; let oldest = null; let ExclusiveStartKey;
      do {
        const page = await docClient.send(new QueryCommand({
          TableName: POSTS(), ScanIndexForward: false, ExclusiveStartKey, ConsistentRead: true,
          KeyConditionExpression: before ? '#t = :t AND #p < :before' : '#t = :t',
          ExpressionAttributeNames: { '#t': 'threadKey', ...(before ? { '#p': 'postKey' } : {}) },
          ExpressionAttributeValues: { ':t': threadKey, ...(before ? { ':before': before } : {}) },
        }));
        for (const row of page.Items || []) {
          if (count === limit) { count += 1; break; } // there is at least one more
          found.push(row);
          if (!row.postKey.includes('#')) { count += 1; oldest = row.id; }
        }
        ExclusiveStartKey = page.LastEvaluatedKey;
      } while (ExclusiveStartKey && count <= limit);
      if (!before) {
        const have = new Set(found.map((r) => r.postKey));
        const pinned = await queryAll(docClient, {
          TableName: POSTS(), IndexName: 'pinned-index', KeyConditionExpression: '#i = :t',
          ExpressionAttributeNames: { '#i': 'pinnedIn' }, ExpressionAttributeValues: { ':t': threadKey },
        });
        for (const p of pinned.filter((r) => !have.has(r.postKey))) found.push(...await rows(p.postKey));
      }
      return { messages: assemble(found), older: count > limit ? oldest : null };
    },

    async find(messageId, replyId, parent) {
      if (!isNew()) return locate(parent || await readParent(), messageId, replyId)?.post || null;
      const { Item } = await docClient.send(new GetCommand({ TableName: POSTS(), Key: keyOf(messageId, replyId), ConsistentRead: true }));
      return Item ? toPost(Item) : null;
    },

    /** Add messages (usually one). */
    async add(...messages) {
      mustBeOpen();
      const now = new Date().toISOString();
      if (!isNew()) {
        await updateParent(null, {
          sets: ['#l = list_append(if_not_exists(#l, :empty), :new)'], names: { '#l': def.list },
          values: { ':empty': [], ':new': messages.map(clean) },
        });
        return;
      }
      for (let i = 0; i < messages.length; i += 50) {
        const part = messages.slice(i, i + 50);
        await transact(docClient, [bump(part.length, now), ...part.map((m) => {
          const { replies, likedBy, ...row } = clean(m);
          return { Put: { TableName: POSTS(), Item: { ...row, ...keyOf(m.id), ...(m.isPinned ? { pinnedIn: threadKey } : {}) }, ConditionExpression: 'attribute_not_exists(postKey)' } };
        })]);
      }
    },

    /** Returns false if the message is gone. */
    async addReply(messageId, reply) {
      mustBeOpen();
      if (!isNew()) {
        return retrying(async () => {
          const spot = locate(await readParent(), messageId);
          if (!spot) return false;
          await updateParent(spot.at, {
            postId: messageId, names: { ...spot.names, '#r': 'replies' }, values: { ':empty': [], ':new': [clean(reply)] },
            sets: [`${spot.at}.#r = list_append(if_not_exists(${spot.at}.#r, :empty), :new)`],
          });
          return true;
        });
      }
      const { likedBy, ...row } = clean(reply);
      try {
        await transact(docClient, [
          { ConditionCheck: { TableName: POSTS(), Key: keyOf(messageId), ConditionExpression: 'attribute_exists(postKey)' } },
          { Put: { TableName: POSTS(), Item: { ...row, ...keyOf(messageId, reply.id) }, ConditionExpression: 'attribute_not_exists(postKey)' } },
        ]);
        return true;
      } catch (error) { if (isConditionFailure(error)) return false; throw error; }
    },

    /** Change fields of one post. Returns false if it is gone. */
    async edit(messageId, replyId, fields) {
      mustBeOpen();
      const entries = Object.entries({ ...fields, updatedAt: new Date().toISOString() });
      const names = Object.fromEntries(entries.map(([k], i) => [`#f${i}`, k]));
      const values = Object.fromEntries(entries.map(([, v], i) => [`:f${i}`, v]));
      if (!isNew()) {
        return retrying(async () => {
          const spot = locate(await readParent(), messageId, replyId);
          if (!spot) return false;
          await updateParent(spot.at, {
            postId: replyId || messageId, names: { ...spot.names, ...names }, values, sets: entries.map((_, i) => `${spot.at}.#f${i} = :f${i}`),
          });
          return true;
        });
      }
      const sets = entries.map((_, i) => `#f${i} = :f${i}`);
      let remove = '';
      if ('isPinned' in fields && !replyId) {
        names['#pin'] = 'pinnedIn';
        if (fields.isPinned) { sets.push('#pin = :pin'); values[':pin'] = threadKey; } else remove = ' REMOVE #pin';
      }
      try {
        await docClient.send(new UpdateCommand({
          TableName: POSTS(), Key: keyOf(messageId, replyId), UpdateExpression: `SET ${sets.join(', ')}${remove}`,
          ConditionExpression: 'attribute_exists(postKey)', ExpressionAttributeNames: names, ExpressionAttributeValues: values,
        }));
        return true;
      } catch (error) { if (isConditionFailure(error)) return false; throw error; }
    },

    /** Delete one post; a message goes with its replies. */
    async remove(messageId, replyId) {
      mustBeOpen();
      if (!isNew()) {
        return retrying(async () => {
          const spot = locate(await readParent(), messageId, replyId);
          if (!spot) return false;
          await updateParent(spot.at, { postId: replyId || messageId, names: spot.names, values: {}, removes: [spot.at] });
          return true;
        });
      }
      if (replyId) {
        await docClient.send(new DeleteCommand({ TableName: POSTS(), Key: keyOf(messageId, replyId) }));
        return true;
      }
      const all = await rows(messageId);
      if (!all.some((r) => r.postKey === messageId)) return false;
      try {
        await transact(docClient, [bump(-1, new Date().toISOString()),
          { Delete: { TableName: POSTS(), Key: keyOf(messageId), ConditionExpression: 'attribute_exists(postKey)' } }]);
      } catch (error) { if (isConditionFailure(error)) return false; throw error; }
      await mapLimit(await rows(messageId), 10, (r) => docClient.send(new DeleteCommand({ TableName: POSTS(), Key: { threadKey, postKey: r.postKey } })));
      return true;
    },

    /** Like, or take the like back. Returns whether it is liked now, or null if the post is gone. */
    async toggleLike(messageId, replyId, userId) {
      mustBeOpen();
      if (!isNew()) {
        return retrying(async () => {
          const spot = locate(await readParent(), messageId, replyId);
          if (!spot) return null;
          const old = spot.post.likedBy;
          const liked = !(old || []).includes(userId);
          const next = liked ? [...(old || []), userId] : old.filter((u) => u !== userId);
          await updateParent(spot.at, {
            postId: replyId || messageId, names: { ...spot.names, '#by': 'likedBy', '#n': 'likes' },
            values: { ':by': next, ':n': next.length, ...(old ? { ':old': old } : {}) },
            sets: [`${spot.at}.#by = :by`, `${spot.at}.#n = :n`],
            conditions: [old ? `${spot.at}.#by = :old` : `attribute_not_exists(${spot.at}.#by)`],
          });
          return liked;
        });
      }
      const apply = (verb, condition) => docClient.send(new UpdateCommand({
        TableName: POSTS(), Key: keyOf(messageId, replyId), UpdateExpression: `${verb} #by :set`, ConditionExpression: `attribute_exists(postKey) AND ${condition}`,
        ExpressionAttributeNames: { '#by': 'likedBy' }, ExpressionAttributeValues: { ':set': new Set([userId]), ':u': userId },
      }));
      try { await apply('ADD', '(attribute_not_exists(#by) OR NOT contains(#by, :u))'); return true; } catch (e) { if (!isConditionFailure(e)) throw e; }
      try { await apply('DELETE', 'contains(#by, :u)'); return false; } catch (e) { if (!isConditionFailure(e)) throw e; }
      return null;
    },

    async removeAll() {
      if (stages.posts() === 'old') return;
      await mapLimit(await rows(), 10, (r) => docClient.send(new DeleteCommand({ TableName: POSTS(), Key: { threadKey, postKey: r.postKey } })));
    },
  };
}

/** How many messages a circle or sprint has, without reading them. */
const countOf = (kind, parent) => (stages.posts() === 'new' ? parent[KINDS[kind].count] || 0 : (parent[KINDS[kind].list] || []).length);

module.exports = { thread, countOf, toPost, KINDS, paused };
