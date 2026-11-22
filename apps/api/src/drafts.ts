import type { DraftPage, DraftSummary, Draft } from '@builtiz/contracts';
import { draftTexts, drafts, inTransaction, LIVE_POST_STATUSES, posts, type Database, type TxDatabase } from '@builtiz/db';
import { readPostOfDraft } from './posts.js';
import { and, count, desc, eq, ilike, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';

export type { DraftPage, DraftSummary, Draft } from '@builtiz/contracts';

const EXCERPT_CHARACTERS = 140;
/** How many drafts one page of the list holds. */
export const PAGE_SIZE = 50;

type Reader = Database | TxDatabase;

/** Every query here names the account, so one account can never reach another's draft. */
const ownDraft = (accountId: string, id: string) =>
  and(eq(drafts.id, id), eq(drafts.accountId, accountId), isNull(drafts.deletedAt));

/** A draft that was scheduled (its post is not canceled) is no longer in Drafts: it shows under Scheduled or Posted. */
const notScheduled = sql`not exists (select 1 from ${posts} where ${posts.draftId} = ${drafts.id} and ${posts.status} <> 'canceled')`;

export async function readDraft(db: Reader, accountId: string, id: string): Promise<Draft | undefined> {
  const [row] = await db
    .select({
      id: drafts.id,
      title: drafts.title,
      text: draftTexts.text,
      revision: drafts.revision,
      createdAt: drafts.createdAt,
      updatedAt: drafts.updatedAt,
    })
    .from(drafts)
    .leftJoin(draftTexts, and(eq(draftTexts.draftId, drafts.id), eq(draftTexts.networkFamily, 'short')))
    .where(ownDraft(accountId, id));
  if (!row) return undefined;
  return {
    id: row.id,
    title: row.title,
    text: row.text ?? '',
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    post: await readPostOfDraft(db, accountId, id),
  };
}

/** The longest search the list takes. Longer ones are cut, never refused. */
const SEARCH_MAX = 100;

/** Words to search for, as a pattern in which %, _ and the backslash are plain characters. */
function containing(search: string): string {
  return `%${search.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

/**
 * Where a page of the list ended: the edit time and id of its last draft. The
 * column holds the time to the millisecond, exactly what a JavaScript date
 * holds, so a page boundary is exact.
 */
export function encodeCursor(row: { updatedAt: Date; id: string }): string {
  return Buffer.from(`${row.updatedAt.toISOString()}|${row.id}`).toString('base64url');
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The one form `encodeCursor` writes a time in. Nothing else is accepted, so the database is never handed a date it refuses. */
const CURSOR_TIME = /^[12]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** Reads a cursor made by `encodeCursor`. Undefined when it is not one. */
export function decodeCursor(cursor: string): { updatedAt: Date; id: string } | undefined {
  const [time, id, ...rest] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  if (rest.length > 0 || !time || !id || !CURSOR_TIME.test(time) || !UUID.test(id)) return undefined;
  const updatedAt = new Date(time);
  return Number.isNaN(updatedAt.getTime()) ? undefined : { updatedAt, id };
}

/**
 * One page of the account's drafts, newest edit first. With `search`, only the
 * drafts whose title or text holds those words, in any letter case. With
 * `after` (the `next` of the page before), the page that follows it.
 */
export async function listDrafts(
  db: Reader,
  accountId: string,
  options: { search?: string; after?: { updatedAt: Date; id: string }; limit?: number } = {},
): Promise<{ drafts: DraftSummary[]; next: string | null }> {
  const limit = options.limit ?? PAGE_SIZE;
  // A NUL character can be in no stored text, and the database refuses it in a question.
  const words = (options.search ?? '').replaceAll('\u0000', '').trim().slice(0, SEARCH_MAX);
  const matches = words ? or(ilike(drafts.title, containing(words)), ilike(draftTexts.text, containing(words))) : undefined;
  const older = options.after
    ? sql`(${drafts.updatedAt}, ${drafts.id}) < (${options.after.updatedAt.toISOString()}::timestamptz, ${options.after.id}::uuid)`
    : undefined;
  const rows = await db
    .select({
      id: drafts.id,
      title: drafts.title,
      // One more character than the excerpt holds, so we can tell that the text goes on.
      start: sql<string | null>`left(btrim(regexp_replace(${draftTexts.text}, '\\s+', ' ', 'g')), ${EXCERPT_CHARACTERS + 1})`,
      updatedAt: drafts.updatedAt,
    })
    .from(drafts)
    .leftJoin(draftTexts, and(eq(draftTexts.draftId, drafts.id), eq(draftTexts.networkFamily, 'short')))
    .where(and(eq(drafts.accountId, accountId), isNull(drafts.deletedAt), notScheduled, matches, older))
    // Edit time, then id, so no two drafts tie. The list index is in this order.
    .orderBy(desc(drafts.updatedAt), desc(drafts.id))
    // One more than a page, to know whether another page follows.
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    drafts: page.map((row) => {
      // By whole characters, so an emoji at the cut is never split in two.
      const characters = Array.from(row.start ?? '');
      const excerpt =
        characters.length > EXCERPT_CHARACTERS ? `${characters.slice(0, EXCERPT_CHARACTERS).join('').trimEnd()}…` : characters.join('');
      return { id: row.id, title: row.title, excerpt, updatedAt: row.updatedAt.toISOString() };
    }),
    next: rows.length > limit && last ? encodeCursor(last) : null,
  };
}

export type CreateResult =
  | { kind: 'created'; draft: Draft }
  /** The same `id` was sent before: the first draft is answered again and nothing changes. */
  | { kind: 'existing'; draft: Draft }
  /** The `id` is used by a draft this account cannot see (deleted, or not its own). */
  | { kind: 'taken' };

/**
 * Saves a new draft with its text for the short network family, in one transaction. The caller may
 * choose the `id`, so a request whose answer was lost can be sent again safely.
 */
export async function createDraft(
  db: Database,
  accountId: string,
  input: { id?: string; title?: string; text?: string },
): Promise<CreateResult> {
  return inTransaction(db, async ({ db: tx }) => {
    const [row] = await tx
      .insert(drafts)
      .values({ ...(input.id ? { id: input.id } : {}), accountId, title: input.title ?? '' })
      .onConflictDoNothing({ target: drafts.id })
      .returning({ id: drafts.id });
    if (!row) {
      const existing = input.id ? await readDraft(tx, accountId, input.id) : undefined;
      return existing ? { kind: 'existing', draft: existing } : { kind: 'taken' };
    }
    await tx.insert(draftTexts).values({ draftId: row.id, networkFamily: 'short', text: input.text ?? '' });
    const draft = await readDraft(tx, accountId, row.id);
    if (!draft) throw new Error('The new draft could not be read back.');
    return { kind: 'created', draft };
  });
}

export type SaveResult =
  | { kind: 'saved'; draft: Draft }
  | { kind: 'not_found' }
  /** The draft was saved by someone else after the caller read it. Nothing was changed. */
  | { kind: 'changed_elsewhere' };

/**
 * Saves a change only if the draft is still at the revision the caller read.
 * The conditional UPDATE takes the row's lock, so of several saves made at the
 * same moment one wins and the others find a newer revision and are refused:
 * a newer text is never replaced without the person being told.
 */
export async function saveDraft(
  db: Database,
  accountId: string,
  id: string,
  change: { title?: string; text?: string; revision: number },
): Promise<SaveResult> {
  return inTransaction(db, async ({ db: tx }) => {
    const [row] = await tx
      .update(drafts)
      .set({
        ...(change.title !== undefined ? { title: change.title } : {}),
        revision: sql`${drafts.revision} + 1`,
        updatedAt: sql`now()`,
      })
      .where(and(ownDraft(accountId, id), eq(drafts.revision, change.revision)))
      .returning({ id: drafts.id });
    if (!row) {
      return (await readDraft(tx, accountId, id)) ? { kind: 'changed_elsewhere' } : { kind: 'not_found' };
    }
    if (change.text !== undefined) {
      await tx
        .insert(draftTexts)
        .values({ draftId: id, networkFamily: 'short', text: change.text })
        .onConflictDoUpdate({
          target: [draftTexts.draftId, draftTexts.networkFamily],
          set: { text: change.text },
        });
    }
    const draft = await readDraft(tx, accountId, id);
    if (!draft) throw new Error('The saved draft could not be read back.');
    return { kind: 'saved', draft };
  });
}

/**
 * How many drafts the account has, whatever a search shows: its drafts that are not deleted, less those
 * with a live post. A draft with a live post is never deleted (`deleteDraft` refuses it) and belongs to
 * the post's account, so the difference is exact. Two counts that each read one index, instead of a check
 * of every draft against the posts: 12 ms rather than 53 ms for 10,000 drafts (measured 21 Nov).
 */
export async function countDrafts(db: Reader, accountId: string): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(drafts)
    .where(and(eq(drafts.accountId, accountId), isNull(drafts.deletedAt)));
  const [live] = await db
    .select({ total: count() })
    .from(posts)
    .where(and(eq(posts.accountId, accountId), inArray(posts.status, [...LIVE_POST_STATUSES])));
  return Math.max(0, (row?.total ?? 0) - (live?.total ?? 0));
}

/**
 * Marks the draft deleted. Its row stays, hidden from every read. 'not_found' when there was nothing to
 * delete; 'scheduled' when it has a post that is not canceled, which must be moved to drafts first.
 */
export async function deleteDraft(db: Database, accountId: string, id: string): Promise<'deleted' | 'not_found' | 'scheduled'> {
  return inTransaction(db, async ({ db: tx }) => {
    // Schedule locks the draft too. Waiting for that lock first, then looking for a post in a new statement,
    // means a Schedule that just finished is seen: a scheduled draft is never deleted.
    const [own] = await tx.select({ id: drafts.id }).from(drafts).where(ownDraft(accountId, id)).for('update');
    if (!own) return 'not_found';
    const rows = await tx
      .update(drafts)
      .set({ deletedAt: sql`now()` })
      .where(and(ownDraft(accountId, id), notScheduled))
      .returning({ id: drafts.id });
    if (rows.length > 0) return 'deleted';
    return (await readDraft(tx, accountId, id)) ? 'scheduled' : 'not_found';
  });
}

/**
 * Brings back a draft the account deleted, as it was. Its revision and its
 * edit time do not change. Nothing comes back for a draft that is not deleted
 * or is not the account's.
 */
export async function restoreDraft(db: Database, accountId: string, id: string): Promise<Draft | undefined> {
  const rows = await db
    .update(drafts)
    .set({ deletedAt: null })
    .where(and(eq(drafts.id, id), eq(drafts.accountId, accountId), isNotNull(drafts.deletedAt)))
    .returning({ id: drafts.id });
  return rows.length > 0 ? readDraft(db, accountId, id) : undefined;
}
