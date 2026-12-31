import type { AssistantTool } from '@builtiz/analytics';
import { DRAFT_MEDIA_MAX } from '@builtiz/contracts';
import { draftMedia, drafts, inTransaction, LIVE_POST_STATUSES, media, postMedia, posts, type Database, type TxDatabase } from '@builtiz/db';
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { and, asc, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm';
import { z } from 'zod';
import type { ToolDeps } from './assistant-tools.js';
import type { LiveAssistant } from './assistants.js';
import { saveDraftIn } from './drafts.js';
import { DraftRefused } from './media/draft-media.js';

type ForAssistant = <Args>(tool: AssistantTool, run: (assistant: LiveAssistant, args: Args) => Promise<CallToolResult>) => (args: Args) => Promise<CallToolResult>;

const draftIdField = z.string().uuid();
const attachArgs = z.strictObject({
  draftId: draftIdField,
  revision: z.number().int().positive(),
  sourceDraftId: draftIdField,
  mediaIds: z.array(z.string().uuid()).min(1).max(DRAFT_MEDIA_MAX),
});
const NOT_FOUND = "Builtiz couldn't find this draft. Nothing was changed. Check the draft ID and try again.";

function refuse(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

function answer(message: string, data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: 'text', text: `${message}\n\n${JSON.stringify(data, null, 2)}` }], structuredContent: data };
}

/** Asset IDs are useful for reuse. Do not include storage keys, upload URLs or file contents. */
function ownedMedia(db: Database | TxDatabase, accountId: string, draftId: string) {
  return db.select({
    id: media.id, kind: media.kind, alt: draftMedia.description,
    width: media.width, height: media.height, durationMs: media.durationMs,
  }).from(draftMedia).innerJoin(media, eq(media.id, draftMedia.mediaId))
    .where(and(
      eq(draftMedia.draftId, draftId), eq(media.accountId, accountId),
      isNotNull(media.uploadedAt), isNull(media.deletedAt), isNull(media.problem),
    )).orderBy(asc(draftMedia.position), asc(draftMedia.id));
}

/** A source can also hold ready files on its retained deliveries after the draft's own files changed. */
async function reusableMedia(db: Database | TxDatabase, accountId: string, draftId: string) {
  const draft = await ownedMedia(db, accountId, draftId);
  const retained = await db.select({
    id: media.id, kind: media.kind, alt: postMedia.description,
    width: media.width, height: media.height, durationMs: media.durationMs,
  }).from(posts).innerJoin(postMedia, eq(posts.id, postMedia.postId))
    .innerJoin(media, eq(media.id, postMedia.mediaId))
    .where(and(
      eq(posts.draftId, draftId), eq(posts.accountId, accountId), eq(media.accountId, accountId),
      inArray(posts.status, [...LIVE_POST_STATUSES]),
      isNotNull(media.uploadedAt), isNull(media.deletedAt), isNull(media.problem),
    )).orderBy(asc(posts.createdAt), asc(posts.id), asc(postMedia.position), asc(postMedia.mediaId));
  const seen = new Set<string>();
  return [...draft, ...retained].filter(file => {
    if (seen.has(file.id)) return false;
    seen.add(file.id);
    return true;
  });
}

export async function listDraftMedia(db: Database, appUrl: string, accountId: string, id: string): Promise<CallToolResult> {
  const draftId = id.toLowerCase();
  return inTransaction(db, async ({ db: tx, executor }) => {
    // The revision and its file list must come from the same snapshot.
    await executor.executeSql('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY', []);
    const [draft] = await tx.select({ revision: drafts.revision }).from(drafts)
      .where(and(eq(drafts.accountId, accountId), eq(drafts.id, draftId), isNull(drafts.deletedAt)));
    if (!draft) return refuse(NOT_FOUND);
    const files = await reusableMedia(tx, accountId, draftId);
    const link = `${appUrl}/drafts/${draftId}`;
    const message = files.length ? 'Here are the ready files on this draft or its retained posts.' : 'This draft and its retained posts have no ready files.';
    return answer(`${message} Open the draft to add files in Builtiz. Nothing was changed.`, { draftId, revision: draft.revision, link, media: files });
  });
}

export async function attachDraftMedia(db: Database, appUrl: string, accountId: string, args: z.infer<typeof attachArgs>): Promise<CallToolResult> {
  const draftId = args.draftId.toLowerCase();
  const sourceId = args.sourceDraftId.toLowerCase();
  const ids = [...new Set(args.mediaIds.map(id => id.toLowerCase()))];
  const link = `${appUrl}/drafts/${draftId}`;

  try {
    return await inTransaction(db, async ({ db: tx }) => {
      // Schedule locks the draft too. Take both in ID order, then check for posts after acquiring the locks.
      const locked = await tx.select({ id: drafts.id, revision: drafts.revision }).from(drafts)
        .where(and(eq(drafts.accountId, accountId), inArray(drafts.id, [draftId, sourceId]), isNull(drafts.deletedAt)))
        .orderBy(asc(drafts.id)).for('update');
      const target = locked.find(row => row.id === draftId);
      if (!target || !locked.some(row => row.id === sourceId)) return refuse(NOT_FOUND);
      if (target.revision !== args.revision) {
        return refuse('This draft changed after you read it. Nothing was saved. Read it again before adding files.');
      }
      const [post] = await tx.select({ id: posts.id }).from(posts)
        .where(and(eq(posts.accountId, accountId), eq(posts.draftId, draftId), ne(posts.status, 'canceled'))).limit(1);
      if (post) return refuse('This draft already has a post. Nothing was saved. Open the draft in Builtiz to check its status.');

      const source = await reusableMedia(tx, accountId, sourceId);
      const byId = new Map(source.map(file => [file.id, file]));
      const selected = ids.flatMap(id => byId.get(id) ?? []);
      if (selected.length !== ids.length) {
        return refuse('One or more selected files are unavailable on the source draft or its retained posts. Nothing was saved. List its files and try again.');
      }

      const current = await ownedMedia(tx, accountId, draftId);
      const draftFiles = await tx.select({ id: draftMedia.mediaId }).from(draftMedia).where(eq(draftMedia.draftId, draftId));
      if (draftFiles.length !== current.length) {
        return refuse('A file on this draft is unavailable. Nothing was saved. Open the draft in Builtiz to check its files.');
      }
      const alreadyAttached = new Set(current.map(file => file.id));
      const additions = selected.filter(file => !alreadyAttached.has(file.id));
      if (additions.length === 0) {
        return answer('These files are already on the draft. Nothing was changed.', { draftId, revision: target.revision, link, media: current });
      }
      const combined = [...current, ...additions];
      if (combined.length > DRAFT_MEDIA_MAX) {
        return refuse(`A draft can have up to ${DRAFT_MEDIA_MAX} files. Nothing was saved. Choose fewer files or edit the draft in Builtiz.`);
      }
      const saved = await saveDraftIn(tx, accountId, draftId, {
        revision: target.revision,
        media: combined.map(file => ({ id: file.id, description: file.alt })),
      });
      if (saved.kind !== 'saved') return refuse('Builtiz could not save these files. Read the draft and try again.');
      return answer('Files added to the draft. Nothing was scheduled or posted.', { draftId, revision: saved.draft.revision, link, media: combined });
    });
  } catch (error) {
    if (error instanceof DraftRefused) return refuse(`${error.reason} Nothing was saved.${error.more ? ' ' + error.more : ''}`);
    throw error;
  }
}

export function registerAssistantMedia(server: McpServer, { db, appUrl }: ToolDeps, forAssistant: ForAssistant): void {
  server.registerTool('list_draft_media', {
    title: 'List files on a draft',
    description: 'Shows ready files on an owned draft and its retained posts, and a signed-in link to open the editor and add files. Returns the file IDs, descriptions and dimensions.',
    inputSchema: z.strictObject({ draftId: draftIdField }),
    annotations: { title: 'List files on a draft', readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, forAssistant('list_draft_media', (assistant, { draftId }: { draftId: string }) => listDraftMedia(db, appUrl, assistant.accountId, draftId)));

  server.registerTool('attach_draft_media', {
    title: 'Add existing files to a draft',
    description: 'Appends the selected files from an owned source draft or its retained posts to an unscheduled draft at the given revision. Keeps existing files, their order and the source file descriptions. Use list_draft_media on both drafts for the IDs and revision. This never schedules or posts.',
    inputSchema: attachArgs,
    annotations: { title: 'Add existing files to a draft', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  }, forAssistant('attach_draft_media', (assistant, args: z.infer<typeof attachArgs>) => attachDraftMedia(db, appUrl, assistant.accountId, args)));
}
