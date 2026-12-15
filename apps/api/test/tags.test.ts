import { isTagSuggestions } from '@builtiz/contracts';
import { draftTexts, draftVersions, drafts, posts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listTags, tagIn } from '../src/tags.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, type TestApp, type TestPerson } from './helpers.js';

/** Tags suggested after `#`: the person's own hashtags from their drafts and posts, most used first. */

let handle: DbHandle;
let queue: Queue;
let api: TestApp;

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  api = await testApp(handle, queue);
});
afterAll(async () => {
  await api.close();
  await queue.stop();
  await handle.pool.end();
});

/** A draft with its shared words, a network's version and posts copying its words, changed `minutesAgo`. */
async function draft(
  person: Pick<TestPerson, 'accountId'>,
  text: string,
  options: { minutesAgo?: number; version?: string; posts?: Array<{ text?: string; status?: 'scheduled' | 'posted' | 'canceled' }>; deleted?: boolean } = {},
): Promise<string> {
  const at = sql`now() - make_interval(mins => ${options.minutesAgo ?? 0})`;
  const [row] = await handle.db
    .insert(drafts)
    .values({ accountId: person.accountId, updatedAt: at, ...(options.deleted ? { deletedAt: sql`now()` } : {}) })
    .returning();
  await handle.db.insert(draftTexts).values({ draftId: row!.id, text });
  if (options.version !== undefined) await handle.db.insert(draftVersions).values({ draftId: row!.id, network: 'mastodon', text: options.version });
  for (const post of options.posts ?? []) {
    // One post per social account, as Schedule makes them.
    const [account] = await handle.db.insert(socialAccounts).values({ accountId: person.accountId, network: 'bluesky', networkAccountId: `did:plc:${crypto.randomUUID()}`, handle: 'me.test' }).returning();
    await handle.db.insert(posts).values({ accountId: person.accountId, draftId: row!.id, socialAccountId: account!.id, text: post.text ?? text, publishAt: new Date(), status: post.status ?? 'posted', createdAt: at });
  }
  return row!.id;
}

const tagsOf = async (person: TestPerson) => {
  const reply = await person.agent.get('/api/tags');
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  expect(isTagSuggestions(reply.body)).toBe(true);
  return reply.body.tags as Array<{ tag: string; count: number }>;
};

describe('a hashtag', () => {
  it('is letters, digits and underscores in any script, not only digits, at most 64 characters', () => {
    expect(tagIn('buildinpublic')).toBe('buildinpublic');
    expect(tagIn('café,')).toBe('café');
    expect(tagIn('日本語')).toBe('日本語');
    expect(tagIn('web3!')).toBe('web3');
    expect(tagIn('snake_case')).toBe('snake_case');
    expect(tagIn('2026')).toBeUndefined();
    expect(tagIn('!')).toBeUndefined();
    expect(tagIn('a'.repeat(64))).toBe('a'.repeat(64));
    expect(tagIn('a'.repeat(65))).toBeUndefined();
  });
});

describe('tag suggestions', () => {
  it('ranks the person’s tags by how many drafts used them, then the most recent, and merges case', async () => {
    const maya = await api.person();
    const sam = await api.person();
    await draft(maya, 'Shipping today #BuildInPublic #ai', { minutesAgo: 30 });
    await draft(maya, 'Another day #buildinpublic', { minutesAgo: 20 });
    await draft(maya, 'More #buildinpublic and #rust.', { minutesAgo: 10, version: 'Mastodon words #Fediverse #buildinpublic' });
    // Posted from one draft to three accounts: still one draft.
    await draft(maya, 'Launch #launchday', { minutesAgo: 5, posts: [{}, {}, {}] });
    // Only digits, a word inside another, an address's part, and a tag too long are not tags.
    await draft(maya, `Year #2026 email#notatag https://example.com/#section #${'x'.repeat(65)}`, { minutesAgo: 1 });
    // A deleted draft and a canceled post are left out.
    await draft(maya, 'Gone #deletedtag', { deleted: true });
    await draft(maya, 'Undone', { posts: [{ text: 'Undone #canceledtag', status: 'canceled' }] });
    // Another person's tags are theirs.
    await draft(sam, '#samsecret #buildinpublic');

    const tags = await tagsOf(maya);
    expect(tags).toEqual([
      // Three drafts; "buildinpublic" was written 3 times (the version is the same draft), "BuildInPublic" once.
      { tag: 'buildinpublic', count: 3 },
      { tag: 'launchday', count: 1 },
      { tag: 'Fediverse', count: 1 },
      { tag: 'rust', count: 1 },
      { tag: 'ai', count: 1 },
    ]);
    expect((await tagsOf(sam)).map((tag) => tag.tag)).toEqual(['buildinpublic', 'samsecret']);
  });

  it('keeps the spelling the person used most, then most recently', async () => {
    const maya = await api.person();
    await draft(maya, '#TypeScript', { minutesAgo: 30 });
    await draft(maya, '#typescript', { minutesAgo: 20 });
    await draft(maya, '#TypeScript', { minutesAgo: 10 });
    await draft(maya, '#GoLang', { minutesAgo: 9 });
    await draft(maya, '#golang', { minutesAgo: 8 });
    expect(await tagsOf(maya)).toEqual([
      { tag: 'TypeScript', count: 3 },
      { tag: 'golang', count: 2 },
    ]);
  });

  it('finds a tag at the start of the words and after a line break, in any script', async () => {
    const maya = await api.person();
    await draft(maya, '#first line\n#second\ttab #日本語 #café');
    expect((await tagsOf(maya)).map((tag) => tag.tag).sort()).toEqual(['café', 'first', 'second', '日本語'].sort());
  });

  it('answers no tags for a person with none', async () => {
    const maya = await api.person();
    await draft(maya, 'No tags here');
    expect(await tagsOf(maya)).toEqual([]);
  });

  it('needs a signed-in person', async () => {
    const reply = await api.browser().get('/api/tags');
    expect(reply.status).toBe(401);
  });

  it('answers at most 200 tags, and stays fast with 5,000 drafts and their posts', async () => {
    const maya = await api.person();
    const other = await api.person();
    const words = (i: number) =>
      `Day ${i} of building Builtiz. Shipped the editor's tag list today, fixed two bugs and wrote the docs. ` +
      `#buildinpublic #tag${i % 300} #day${i} ${'More words about what changed and why it matters to people. '.repeat(3)}`;
    const seeding = performance.now();
    for (const [person, count] of [[maya, 5000], [other, 2000]] as const) {
      await handle.db.execute(sql`
        with made as (
          insert into drafts (account_id, updated_at)
          select ${person.accountId}::uuid, now() - make_interval(mins => i) from generate_series(1, ${count}::int) as i
          returning id, updated_at
        )
        insert into draft_texts (draft_id, text)
        select id, ${'x'} from made`);
    }
    // The words, numbered by draft.
    await handle.db.execute(sql`
      update draft_texts t set text = ${words(0)} || ' #n' || n.rn
      from (select id, row_number() over (order by updated_at) as rn from drafts) n where n.id = t.draft_id`);
    const texts = await handle.db.execute<{ draft_id: string; rn: number }>(sql`select d.id as draft_id, row_number() over (order by d.updated_at)::int as rn from drafts d where d.account_id = ${maya.accountId}`);
    // Make each draft's words differ, as a person's do.
    for (let start = 0; start < texts.rows.length; start += 500) {
      const chunk = texts.rows.slice(start, start + 500);
      await handle.db.execute(sql`
        update draft_texts t set text = v.text from (values ${sql.join(
          chunk.map((row) => sql`(${row.draft_id}::uuid, ${words(row.rn)})`),
          sql`, `,
        )}) as v(id, text) where t.draft_id = v.id`);
      // A post for every other draft, as a person's scheduled and posted ones.
      await handle.db.execute(sql`
        insert into posts (account_id, draft_id, text, publish_at, status)
        select ${maya.accountId}::uuid, v.id, v.text, now(), 'posted' from (values ${sql.join(
          chunk.filter((row) => row.rn % 2 === 0).map((row) => sql`(${row.draft_id}::uuid, ${words(row.rn)})`),
          sql`, `,
        )}) as v(id, text)`);
    }
    await handle.db.execute(sql`analyze drafts; analyze draft_texts; analyze posts`);
    console.info(`[tags] seeded in ${(performance.now() - seeding).toFixed(0)} ms`);

    await listTags(handle.db, maya.accountId); // warm
    const times: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const started = performance.now();
      await listTags(handle.db, maya.accountId);
      times.push(performance.now() - started);
    }
    times.sort((a, b) => a - b);
    console.info(`[tags] 5,000 drafts + 2,500 posts of one account (7,000 drafts in the table): median ${times[2]!.toFixed(0)} ms, slowest ${times[4]!.toFixed(0)} ms`);
    const tags = await tagsOf(maya);
    expect(tags).toHaveLength(200);
    expect(tags[0]).toEqual({ tag: 'buildinpublic', count: 5000 });
    expect(times[2]!).toBeLessThan(1_000);
  }, 180_000);
});
