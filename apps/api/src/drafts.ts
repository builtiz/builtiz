import type { DraftPage, DraftSummary, Draft, DraftVersions, NetworkDetails, SocialNetwork } from '@builtiz/contracts';
import { readTikTokDraft, readYoutubeDetails } from '@builtiz/connectors/rules';
import { draftNetworkDetails, draftSocialAccounts, draftTexts, draftVersions, drafts, inTransaction, LIVE_POST_STATUSES, posts, socialAccounts, type Database, type TxDatabase } from '@builtiz/db';
import type { Refusal } from './networks/schedule-checks.js';
import { readForNewPost } from './networks/social-accounts.js';
import { notConnected, readPostsOfDraft, refuseTwoOnOne } from './posts.js';
import { DraftRefused, readDraftMedia, readMediaChoices, saveDraftMedia, type MediaChange, type MediaChoiceChange } from './media/draft-media.js';
import { and, asc, count, countDistinct, desc, eq, ilike, inArray, isNotNull, isNull, ne, notInArray, or, sql } from 'drizzle-orm';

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
      formatted: draftTexts.formatted,
      revision: drafts.revision,
      createdAt: drafts.createdAt,
      updatedAt: drafts.updatedAt,
    })
    .from(drafts)
    .leftJoin(draftTexts, and(eq(draftTexts.draftId, drafts.id), eq(draftTexts.networkFamily, 'short')))
    .where(ownDraft(accountId, id));
  if (!row) return undefined;
  const versions = await db
    .select({ network: draftVersions.network, text: draftVersions.text, formatted: draftVersions.formatted })
    .from(draftVersions)
    .where(eq(draftVersions.draftId, id))
    .orderBy(asc(draftVersions.network));
  // A disconnected social account is not offered: its chip is gone. Connecting it again brings the choice back.
  const chosen = await db
    .select({ id: draftSocialAccounts.socialAccountId })
    .from(draftSocialAccounts)
    .innerJoin(socialAccounts, eq(socialAccounts.id, draftSocialAccounts.socialAccountId))
    .where(and(eq(draftSocialAccounts.draftId, id), ne(socialAccounts.status, 'disconnected')))
    .orderBy(asc(draftSocialAccounts.createdAt), asc(draftSocialAccounts.socialAccountId));
  const images = await readDraftMedia(db, id);
  const details = await db.select({ network: draftNetworkDetails.network, details: draftNetworkDetails.details }).from(draftNetworkDetails).where(eq(draftNetworkDetails.draftId, id));
  return {
    id: row.id,
    title: row.title,
    text: row.text ?? '',
    versions: Object.fromEntries(versions.map((version) => [version.network, version.text])) as DraftVersions,
    formatted: row.formatted ?? false,
    formattedVersions: versions.filter((version) => version.formatted).map((version) => version.network),
    socialAccountIds: chosen.map((choice) => choice.id),
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    posts: await readPostsOfDraft(db, accountId, id),
    media: images,
    mediaChoices: images.length > 0 ? await readMediaChoices(db, id, images.map((image) => image.id)) : {},
    networkDetails: Object.fromEntries(details.map((one) => [one.network, one.details])) as NetworkDetails,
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
  input: { id?: string; title?: string; text?: string; versions?: DraftVersions; socialAccountIds?: string[] },
): Promise<CreateResult | { kind: 'refused'; reason: string; more?: string }> {
  try {
    return await inTransaction(db, async ({ db: tx }) => {
      const made = await insertDraft(tx, accountId, input);
      // A retry returns the first draft, including edits already made to its destinations.
      if (made.kind !== 'created' || !input.socialAccountIds?.length) return made;
      const selected = await chooseSocialAccountsIn(tx, accountId, made.draft.id, input.socialAccountIds);
      if (selected.kind === 'refused') throw new DraftRefused(selected.reason, selected.more);
      if (selected.kind !== 'done') throw new Error('The new draft could not be read back.');
      return { kind: 'created', draft: selected.draft };
    });
  } catch (error) {
    if (error instanceof DraftRefused) return { kind: 'refused', reason: error.reason, ...(error.more ? { more: error.more } : {}) };
    throw error;
  }
}

/**
 * `createDraft` inside a transaction the caller holds. An AI assistant's draft also says which assistant wrote it,
 * the time it proposed, and each network's own words.
 */
export async function insertDraft(
  tx: TxDatabase,
  accountId: string,
  input: { id?: string; title?: string; text?: string; versions?: DraftVersions; assistantId?: string; proposedPublishAt?: Date | null },
): Promise<CreateResult> {
  const [row] = await tx
    .insert(drafts)
    .values({
      ...(input.id ? { id: input.id } : {}),
      accountId,
      title: input.title ?? '',
      ...(input.assistantId ? { assistantId: input.assistantId } : {}),
      ...(input.proposedPublishAt ? { proposedPublishAt: input.proposedPublishAt } : {}),
    })
    .onConflictDoNothing({ target: drafts.id })
    .returning({ id: drafts.id });
  if (!row) {
    const existing = input.id ? await readDraft(tx, accountId, input.id) : undefined;
    return existing ? { kind: 'existing', draft: existing } : { kind: 'taken' };
  }
  await tx.insert(draftTexts).values({ draftId: row.id, networkFamily: 'short', text: input.text ?? '' });
  const versions = Object.entries(input.versions ?? {}) as Array<[SocialNetwork, string]>;
  if (versions.length > 0) await tx.insert(draftVersions).values(versions.map(([network, text]) => ({ draftId: row.id, network, text })));
  const draft = await readDraft(tx, accountId, row.id);
  if (!draft) throw new Error('The new draft could not be read back.');
  return { kind: 'created', draft };
}

export type SaveResult =
  | { kind: 'saved'; draft: Draft }
  | { kind: 'not_found' }
  /** The draft was saved by someone else after the caller read it. Nothing was changed. */
  | { kind: 'changed_elsewhere' }
  /** An image or a choice the save named cannot be used (not ready, deleted, not on the draft). Nothing was changed. */
  | { kind: 'refused'; reason: string; more?: string };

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
  /** `versions`: a network's own words; `null` removes them, so the network posts the shared words again. */
  change: DraftChange,
): Promise<SaveResult> {
  try {
    return await inTransaction(db, async ({ db: tx }) => saveDraftIn(tx, accountId, id, change));
  } catch (error) {
    // Everything the save wrote is undone with its transaction.
    if (error instanceof DraftRefused) return { kind: 'refused', reason: error.reason, ...(error.more ? { more: error.more } : {}) };
    throw error;
  }
}

/** A change to a draft's words and images, named by the revision it is made on. */
export type DraftChange = {
  title?: string;
  text?: string;
  versions?: Partial<Record<SocialNetwork, string | null>>;
  /** The person used Bold or Italic in the shared words: sets `formatted`, which no save takes away. */
  formatted?: true;
  /** The same for these networks' own words. A network with no own words after this save is passed over. */
  formattedVersions?: SocialNetwork[];
  revision: number;
  /** An AI assistant's proposed time (`null` removes it). Saved with the words, at the same revision. */
  proposedPublishAt?: Date | null;
  /** The draft's images, in order: the list replaces the one before. Left out: the images stay as they are. */
  media?: MediaChange;
  /** How a network takes the images; `null` goes back to the first ones it can take. */
  mediaChoices?: MediaChoiceChange;
  /** A network's own choices (YouTube's title and the rest), each replacing the one before; `null` removes them. */
  networkDetails?: { [N in keyof NetworkDetails]?: NetworkDetails[N] | null };
};

/**
 * `saveDraft` inside a transaction the caller holds. A save that names `media` or `mediaChoices` can throw
 * `DraftRefused`, which must undo the caller's transaction (`saveDraft` does); no other caller sends them.
 */
export async function saveDraftIn(tx: TxDatabase, accountId: string, id: string, change: DraftChange): Promise<Exclude<SaveResult, { kind: 'refused' }>> {
  {
    const [row] = await tx
      .update(drafts)
      .set({
        ...(change.title !== undefined ? { title: change.title } : {}),
        ...(change.proposedPublishAt !== undefined ? { proposedPublishAt: change.proposedPublishAt } : {}),
        revision: sql`${drafts.revision} + 1`,
        updatedAt: sql`now()`,
      })
      .where(and(ownDraft(accountId, id), eq(drafts.revision, change.revision)))
      .returning({ id: drafts.id });
    if (!row) {
      return (await readDraft(tx, accountId, id)) ? { kind: 'changed_elsewhere' } : { kind: 'not_found' };
    }
    if (change.text !== undefined) {
      const formatted = change.formatted ? { formatted: true } : {};
      await tx
        .insert(draftTexts)
        .values({ draftId: id, networkFamily: 'short', text: change.text, ...formatted })
        .onConflictDoUpdate({
          target: [draftTexts.draftId, draftTexts.networkFamily],
          set: { text: change.text, ...formatted },
        });
    } else if (change.formatted) {
      await tx.update(draftTexts).set({ formatted: true }).where(and(eq(draftTexts.draftId, id), eq(draftTexts.networkFamily, 'short')));
    }
    for (const [network, text] of Object.entries(change.versions ?? {}) as Array<[SocialNetwork, string | null]>) {
      if (text === null) {
        await tx.delete(draftVersions).where(and(eq(draftVersions.draftId, id), eq(draftVersions.network, network)));
      } else {
        const formatted = change.formattedVersions?.includes(network) ? { formatted: true } : {};
        await tx
          .insert(draftVersions)
          .values({ draftId: id, network, text, ...formatted })
          .onConflictDoUpdate({ target: [draftVersions.draftId, draftVersions.network], set: { text, ...formatted } });
      }
    }
    // A network named as formatted whose words this save did not send: its row, where there is one, takes the flag.
    const flagOnly = (change.formattedVersions ?? []).filter((network) => change.versions?.[network] === undefined);
    if (flagOnly.length > 0) await tx.update(draftVersions).set({ formatted: true }).where(and(eq(draftVersions.draftId, id), inArray(draftVersions.network, flagOnly)));
    if (change.media !== undefined || change.mediaChoices !== undefined) await saveDraftMedia(tx, accountId, id, change.media, change.mediaChoices);
    for (const [network, details] of Object.entries(change.networkDetails ?? {})) {
      if (details === null) await tx.delete(draftNetworkDetails).where(and(eq(draftNetworkDetails.draftId, id), eq(draftNetworkDetails.network, network as SocialNetwork)));
      else {
        // Each network's own reader: only its known fields are kept.
        const kept: Record<string, unknown> = { ...((network === 'tiktok' ? readTikTokDraft(details) : readYoutubeDetails(details)) ?? {}) };
        await tx
          .insert(draftNetworkDetails)
          .values({ draftId: id, network: network as SocialNetwork, details: kept })
          .onConflictDoUpdate({ target: [draftNetworkDetails.draftId, draftNetworkDetails.network], set: { details: kept, chosenAt: sql`now()` } });
      }
    }
    const draft = await readDraft(tx, accountId, id);
    if (!draft) throw new Error('The saved draft could not be read back.');
    return { kind: 'saved', draft };
  }
}

/**
 * How many drafts the account has, whatever a search shows: its drafts that are not deleted, less those
 * with a live post (each counted once, however many accounts it posts to). A draft with a live post is never deleted (`deleteDraft` refuses it) and belongs to
 * the post's account, so the difference is exact. Two counts that each read one index, instead of a check
 * of every draft against the posts: 12 ms rather than 53 ms for 10,000 drafts (measured 21 Nov).
 */
export async function countDrafts(db: Reader, accountId: string): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(drafts)
    .where(and(eq(drafts.accountId, accountId), isNull(drafts.deletedAt)));
  // A draft with live posts on several accounts is one draft fewer, not several.
  const [live] = await db
    .select({ total: countDistinct(posts.draftId) })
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

export type ChooseResult = { kind: 'done'; draft: Draft } | { kind: 'not_found' } | ({ kind: 'refused' } & Refusal);

/**
 * Sets the social accounts a draft goes to: the chips ticked in the composer. The list replaces the one before,
 * so sending it twice changes nothing more. Not words: the revision does not move. Each id must be one of the
 * account's social accounts that is not disconnected; otherwise nothing changes.
 */
export async function chooseSocialAccounts(db: Database, accountId: string, id: string, socialAccountIds: string[]): Promise<ChooseResult> {
  return inTransaction(db, async ({ db: tx }) => chooseSocialAccountsIn(tx, accountId, id, socialAccountIds));
}

/** `chooseSocialAccounts` inside a transaction the caller holds. */
export async function chooseSocialAccountsIn(tx: TxDatabase, accountId: string, id: string, socialAccountIds: string[]): Promise<ChooseResult> {
  {
    const [own] = await tx.select({ id: drafts.id }).from(drafts).where(ownDraft(accountId, id)).for('update');
    if (!own) return { kind: 'not_found' };
    const ids = [...new Set(socialAccountIds)];
    const chosen = [];
    for (const socialAccountId of ids) {
      const row = await readForNewPost(tx, accountId, socialAccountId);
      if (!row) return { kind: 'refused', reason: notConnected(ids.length) };
      chosen.push(row);
    }
    // A network that takes one account per post (X): the screen swaps the first for the second; a caller that sends two is told.
    // An account whose post of this draft is not failed holds it, as at Schedule: leaving it out of the list does not take its post off.
    const live = await readPostsOfDraft(tx, accountId, id);
    const twice = refuseTwoOnOne([...chosen, ...live.flatMap((post) => (post.socialAccount && post.state !== 'failed' ? [{ id: post.socialAccount.id, network: post.socialAccount.network }] : []))]);
    if (twice) return { kind: 'refused', ...twice };
    // A disconnected account is not offered, so the list cannot name it: its row stays, and connecting it again
    // brings the choice back (`readDraft`).
    await tx
      .delete(draftSocialAccounts)
      .where(
        and(
          eq(draftSocialAccounts.draftId, id),
          ids.length > 0 ? notInArray(draftSocialAccounts.socialAccountId, ids) : undefined,
          sql`exists (select 1 from social_accounts s where s.id = draft_social_accounts.social_account_id and s.status <> 'disconnected')`,
        ),
      );
    if (ids.length > 0) {
      // In the order chosen, a millisecond apart, so the draft answers them in that order.
      await tx
        .insert(draftSocialAccounts)
        .values(ids.map((socialAccountId, index) => ({ draftId: id, socialAccountId, createdAt: sql`now() + make_interval(secs => ${index / 1000})` })))
        .onConflictDoNothing();
    }
    const draft = await readDraft(tx, accountId, id);
    return draft ? { kind: 'done', draft } : { kind: 'not_found' };
  }
}
