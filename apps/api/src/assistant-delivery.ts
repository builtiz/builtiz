import { destinationDisplayName } from './networks/destination-name.js';
import { isNetwork, RULES } from '@builtiz/connectors/rules';
import { assistantActions, assistants, assistantSocialAccounts, inTransaction, posts, socialAccounts, type Database, type TxDatabase } from '@builtiz/db';
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { xAccountLabel } from './assistant-account-label.js';
import type { PostingDeps, ToolAnswer } from './assistant-posting.js';
import { localTime, zoneOf } from './assistant-time.js';
import type { LiveAssistant } from './assistants.js';

const inputSchema = z.strictObject({ submissionId: z.string().uuid() });
type ReceiptArgs = z.infer<typeof inputSchema>;
type Reader = Database | TxDatabase;

const storedAnswer = z.object({
  data: z.object({
    posts: z.array(z.object({
      id: z.string().uuid(),
      publishAt: z.iso.datetime(),
      network: z.string().optional(),
      handle: z.string().nullable().optional(),
      accountName: z.string().nullable().optional(),
    })).min(1).max(50),
    leftOut: z.array(z.object({ socialAccountId: z.string().uuid(), reason: z.string() })).default([]),
  }),
  destinations: z.record(z.string().uuid(), z.string().uuid().nullable()),
  undoVersions: z.record(z.string().uuid(), z.string()).default({}),
});

const missing = (): ToolAnswer => ({
  sentence: "Builtiz couldn't find this delivery. Nothing was changed. Use the submission ID from the scheduling reply or check the post in Builtiz.",
  refused: true,
});

async function loadReceipt(db: Reader, assistant: LiveAssistant, args: ReceiptArgs) {
  const [action] = await db.select({
    id: assistantActions.id,
    draftId: assistantActions.draftId,
    createdAt: assistantActions.createdAt,
    answer: assistantActions.answer,
  }).from(assistantActions).where(and(
    eq(assistantActions.id, args.submissionId),
    eq(assistantActions.accountId, assistant.accountId),
    eq(assistantActions.assistantId, assistant.id),
    inArray(assistantActions.tool, ['schedule_post', 'post_now']),
    inArray(assistantActions.outcome, ['scheduled', 'posting_soon']),
  ));
  const saved = storedAnswer.safeParse(action?.answer);
  if (!saved.success || !action?.draftId) return undefined;
  return { id: action.id, draftId: action.draftId, approvedAt: action.createdAt, ...saved.data };
}

type Receipt = NonNullable<Awaited<ReturnType<typeof loadReceipt>>>;

async function deliveryRows(db: Reader, assistant: LiveAssistant, receipt: Receipt, lock = false) {
  const query = db.select({
    id: posts.id,
    assistantId: posts.assistantId,
    approvedAt: posts.approvedAt,
    network: posts.network,
    publishAt: posts.publishAt,
    postedAt: posts.postedAt,
    status: posts.status,
    socialAccountId: posts.socialAccountId,
    handle: socialAccounts.handle,
    networkAccountId: socialAccounts.networkAccountId,
    discordGuildId: socialAccounts.discordGuildId,
    serverUrl: socialAccounts.serverUrl,
    accountName: destinationDisplayName,
    externalId: posts.externalId,
    url: posts.url,
    version: sql<string>`${posts}.xmin::text`,
    canUndo: sql<boolean>`coalesce(
      ${posts.network} <> 'tiktok' and ${posts.status} = 'scheduled' and ${posts.attempts} = 0 and ${posts.publishAt} > clock_timestamp()
      and ${posts.restoredAt} is null and ${posts.uploadSessionUrl} is null
      and ${assistantSocialAccounts.socialAccountId} is not null, false)`,
  }).from(posts).leftJoin(socialAccounts, and(
    eq(posts.socialAccountId, socialAccounts.id), eq(posts.accountId, socialAccounts.accountId),
  )).leftJoin(assistantSocialAccounts, and(
    eq(assistantSocialAccounts.socialAccountId, socialAccounts.id), eq(assistantSocialAccounts.assistantId, assistant.id),
  )).where(and(
    eq(posts.accountId, assistant.accountId), eq(posts.draftId, receipt.draftId),
    inArray(posts.id, receipt.data.posts.map((post) => post.id)),
  )).orderBy(asc(posts.id));
  return lock ? query.for('no key update', { of: posts }) : query;
}

type Row = Awaited<ReturnType<typeof deliveryRows>>[number];

function belongsToReceipt(row: Row, receipt: Receipt, original: Receipt['data']['posts'][number], assistant: LiveAssistant) {
  return row.assistantId === assistant.id && row.approvedAt.getTime() === receipt.approvedAt.getTime()
    && row.socialAccountId === receipt.destinations[row.id] && row.publishAt.toISOString() === original.publishAt;
}

type LinkKind = 'unavailable' | 'members_only' | 'profile' | 'post';
type LinkAccount = Pick<Row, 'handle' | 'networkAccountId' | 'discordGuildId' | 'serverUrl' | 'externalId'>;

export function deliveryLink(network: Row['network'], url: string | null, expected: LinkAccount | null = null): { url: string | null; linkKind: LinkKind } {
  const unavailable = { url: null, linkKind: 'unavailable' } as const;
  if (network === 'x' || !url || url.length > 2048 || /[\s\p{C}]/u.test(url)) return unavailable;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return unavailable; }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) return unavailable;

  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.replace(/\/$/, '');
  const exactHost = (...allowed: string[]) => !parsed.port && allowed.includes(host);
  const noQuery = () => !parsed.search;
  const handle = expected?.handle?.toLowerCase() ?? '';
  const externalId = expected?.externalId ?? '';

  // Provider answers are stored before this read. Bind every usable link to the connected account and stored
  // provider post id. If a provider's public URL exposes neither, leave it unavailable.
  switch (network) {
    case 'bluesky': {
      const match = /^\/profile\/(did:(?:plc:[a-z2-7]{24}|web:[A-Za-z0-9.-]+))\/post\/([234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12})$/.exec(path);
      return exactHost('bsky.app') && noQuery() && !!match && match[1] === expected?.networkAccountId
        && externalId === `at://${match[1]}/app.bsky.feed.post/${match[2]}`
        ? { url, linkKind: 'post' } : unavailable;
    }
    case 'discord': {
      const match = /^\/channels\/(\d+)\/(\d+)\/(\d+)$/.exec(path);
      return exactHost('discord.com') && noQuery() && !!match && match[1] === expected?.discordGuildId
        && match[2] === expected?.networkAccountId && match[3] === externalId
        ? { url, linkKind: 'members_only' } : unavailable;
    }
    case 'instagram':
      if (!exactHost('instagram.com', 'www.instagram.com') || !noQuery()) return unavailable;
      return handle && path.toLowerCase() === `/${handle}` ? { url, linkKind: 'profile' } : unavailable;
    case 'linkedin':
      return exactHost('linkedin.com', 'www.linkedin.com') && noQuery()
        && /^urn:li:(?:share|ugcPost):\d+$/.test(externalId) && path === `/feed/update/${externalId}`
        ? { url, linkKind: 'post' } : unavailable;
    case 'telegram': {
      if (!exactHost('t.me') || !noQuery() || !expected?.networkAccountId) return unavailable;
      const publicMatch = /^\/([A-Za-z0-9_]+)\/(\d+)$/.exec(path);
      if (publicMatch && handle && publicMatch[1]!.toLowerCase() === handle
          && externalId === `${expected.networkAccountId}:${publicMatch[2]}`) return { url, linkKind: 'post' };
      const privateMatch = /^\/c\/(\d+)\/(\d+)$/.exec(path);
      return privateMatch && expected.networkAccountId.startsWith('-100')
        && privateMatch[1] === expected.networkAccountId.slice(4)
        && externalId === `${expected.networkAccountId}:${privateMatch[2]}`
        ? { url, linkKind: 'members_only' } : unavailable;
    }
    case 'threads': {
      if (!exactHost('threads.com', 'www.threads.com', 'threads.net', 'www.threads.net') || !noQuery() || !handle) return unavailable;
      return path.toLowerCase() === `/@${handle}` && externalId ? { url, linkKind: 'profile' } : unavailable;
    }
    case 'tiktok': {
      if (!exactHost('tiktok.com', 'www.tiktok.com') || !noQuery() || !handle) return unavailable;
      const post = /^\/@([A-Za-z0-9._-]+)\/video\/(\d+)$/.exec(path);
      if (post && post[1]!.toLowerCase() === handle && post[2] === externalId) return { url, linkKind: 'post' };
      return path.toLowerCase() === `/@${handle}` && externalId ? { url, linkKind: 'profile' } : unavailable;
    }
    case 'youtube':
      return exactHost('youtube.com', 'www.youtube.com') && path === '/watch'
        && parsed.searchParams.size === 1 && parsed.searchParams.get('v') === externalId && !!externalId
        ? { url, linkKind: 'post' } : unavailable;
    case 'mastodon': {
      if (!noQuery() || parsed.port || !externalId || !expected?.serverUrl) return unavailable;
      let serverHost = '';
      try { serverHost = new URL(expected.serverUrl).hostname.toLowerCase(); } catch { return unavailable; }
      const domain = handle.includes('@') ? handle.slice(handle.lastIndexOf('@') + 1) : '';
      const ownHost = host === serverHost || host.endsWith(`.${serverHost}`) || (!!domain && host === domain);
      return ownHost && path.split('/').at(-1) === externalId ? { url, linkKind: 'post' } : unavailable;
    }
    default:
      return unavailable;
  }
}
const displayState = {
  scheduled: 'scheduled', publishing: 'posting', posted: 'posted', unconfirmed: 'checking',
  failed: 'failed', on_hold: 'on_hold', canceled: 'unscheduled',
} as const;

function describeReceipt(appUrl: string, assistant: LiveAssistant, receipt: Receipt, rows: Row[], timeZone: string | null, undone?: string[]) {
  const link = `${appUrl}/drafts/${receipt.draftId}`;
  const deliveries = receipt.data.posts.map((original) => {
    const row = rows.find((one) => one.id === original.id);
    const same = row && belongsToReceipt(row, receipt, original, assistant);
    const state = same ? displayState[row.status] : row ? 'changed' : 'unavailable';
    const canUndo = !!same && row.canUndo && assistant.canPost && row.version === receipt.undoVersions[row.id];
    const socialAccountId = receipt.destinations[original.id] ?? null;
    const network = same ? (isNetwork(row.network) ? RULES[row.network].name : 'Test') : original.network ?? null;
    // Receipts created before account labels were restricted can still hold provider names and handles.
    // When the original network cannot be established, omit the old labels as well.
    const privateAccount = network?.toLowerCase() === 'x' || original.network?.toLowerCase() === 'x';
    const account = {
      network,
      handle: privateAccount || !network ? null : same ? row.handle : original.handle ?? null,
      accountName: privateAccount ? xAccountLabel(socialAccountId) : !network ? null : same ? row.accountName : original.accountName ?? null,
    };
    return {
      ...account,
      id: original.id, socialAccountId,
      state, canUndo, publishAt: original.publishAt, ...(timeZone ? { publishAtLocal: localTime(original.publishAt, timeZone) } : {}),
      undoUntil: canUndo ? original.publishAt : null, postedAt: same ? row.postedAt?.toISOString() ?? null : null,
      ...deliveryLink(same && !privateAccount ? row.network : 'test', same && row.status === 'posted' && !privateAccount ? row.url : null, same ? row : null),
    };
  });
  const summary = undone
    ? undone.length ? `Moved ${undone.length} back to drafts.` : 'Nothing was changed.'
    : 'Here is the current status for this delivery.';
  const counts = {
    posted: deliveries.filter((one) => one.state === 'posted').length,
    checking: deliveries.filter((one) => one.state === 'checking').length,
    canUndo: deliveries.filter((one) => one.canUndo).length,
  };
  return {
    sentence: `${summary} ${counts.posted} posted. ${counts.checking} still being checked. ${counts.canUndo} can be undone. Open the draft in Builtiz: ${link}`,
    data: { submissionId: receipt.id, draftId: receipt.draftId, link, posts: deliveries, leftOut: receipt.data.leftOut, timeZone, ...(undone ? { undone } : {}) },
  };
}

export async function getDelivery(db: Database, appUrl: string, assistant: LiveAssistant, args: ReceiptArgs): Promise<ToolAnswer> {
  const receipt = await loadReceipt(db, assistant, args);
  if (!receipt) return missing();
  const [rows, zone] = await Promise.all([deliveryRows(db, assistant, receipt), zoneOf(db, assistant.accountId)]);
  return describeReceipt(appUrl, assistant, receipt, rows, zone);
}

export async function undoDelivery(deps: Pick<PostingDeps, 'db' | 'appUrl' | 'changed'>, assistant: LiveAssistant, args: ReceiptArgs): Promise<ToolAnswer> {
  const { db, appUrl } = deps;
  const result = await inTransaction(db, async ({ db: tx }) => {
    // Settings takes the assistant lock before it changes per-account permissions.
    const [live] = await tx.select({ id: assistants.id }).from(assistants).where(and(
      eq(assistants.id, assistant.id), eq(assistants.accountId, assistant.accountId), eq(assistants.canPost, true), isNull(assistants.disconnectedAt),
    )).for('share');
    if (!live || !assistant.canPost) return { answer: {
      sentence: 'This AI assistant cannot undo deliveries. Nothing was changed. The person can unschedule the post in Builtiz.',
      refused: true,
    }, undone: [] };
    const receipt = await loadReceipt(tx, assistant, args);
    if (!receipt) return { answer: missing(), undone: [] };

    // The worker takes the same row lock to claim the post. Recheck the time in the write because acquiring
    // the lock can take time. Only cancel rows that still represent exactly what this action approved.
    const rows = await deliveryRows(tx, assistant, receipt, true);
    const ids = rows.filter((row) => {
      const original = receipt.data.posts.find((one) => one.id === row.id)!;
      return row.canUndo && row.version === receipt.undoVersions[row.id] && belongsToReceipt(row, receipt, original, assistant);
    }).map((row) => row.id);
    const canceled = ids.length === 0 ? [] : await tx.update(posts).set({ status: 'canceled', canceledAt: sql`clock_timestamp()` })
      .where(and(
        eq(posts.accountId, assistant.accountId), eq(posts.draftId, receipt.draftId), inArray(posts.id, ids),
        eq(posts.status, 'scheduled'), sql`${posts.publishAt} > clock_timestamp()`,
      )).returning({ id: posts.id });
    const undone = canceled.map(({ id }) => id);
    const current = await deliveryRows(tx, assistant, receipt);
    const zone = await zoneOf(tx, assistant.accountId);
    return { answer: describeReceipt(appUrl, assistant, receipt, current, zone, undone), undone };
  });
  if (result.undone.length) await deps.changed?.(assistant.accountId);
  return result.answer;
}

type DeliveryTool = 'get_delivery' | 'undo_delivery';

export function registerDeliveryTools(
  server: McpServer,
  posting: PostingDeps,
  forAssistant: (tool: DeliveryTool, run: (assistant: LiveAssistant, args: ReceiptArgs) => Promise<CallToolResult>) => (args: ReceiptArgs) => Promise<CallToolResult>,
  toResult: (answer: ToolAnswer) => CallToolResult,
  mayPost: (assistant: LiveAssistant) => boolean,
  askForMore: string,
) {
  server.registerTool('get_delivery', {
    title: 'Check a delivery',
    description: 'Shows the outcome for each account by submission ID. A delivery being checked may still appear. A second request risks a duplicate until the original outcome is known.',
    inputSchema,
    annotations: { title: 'Check a delivery', readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, forAssistant('get_delivery', async (assistant, args) => toResult(await getDelivery(posting.db, posting.appUrl, assistant, args))));
  server.registerTool('undo_delivery', {
    title: 'Undo a delivery',
    description: 'Moves eligible scheduled posts for one submission ID back to drafts. This action requires the person’s explicit confirmation in chat. Returns the outcome for each account.',
    inputSchema,
    annotations: { title: 'Undo a delivery', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, forAssistant('undo_delivery', async (assistant, args) => toResult(mayPost(assistant)
    ? await undoDelivery(posting, assistant, args)
    : { sentence: askForMore, refused: true })));
}
