import type { AssistantTool } from '@builtiz/analytics';
import { ASSISTANT_POST_NOW_MINUTES, SOCIAL_NETWORKS } from '@builtiz/contracts';
import { posts, socialAccounts, type Database } from '@builtiz/db';
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { and, eq, gte, inArray, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { xAccountLabel } from './assistant-account-label.js';
import type { ToolDeps } from './assistant-tools.js';
import type { LiveAssistant } from './assistants.js';
import { localTime, zoneOf } from './assistant-time.js';
import { readEngagement, readEngagementHistory } from './assistant-insights-engagement.js';
import { listDeliveries, readPost, refuseTime } from './posts.js';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const MAX_DELIVERY_DAYS = 90;
const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const uuid = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
const instant = z.string().refine((value) => {
  if (!ISO_TIME.test(value) || Number.isNaN(Date.parse(value))) return false;
  const day = value.slice(0, 10);
  const date = new Date(day);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(day);
}, 'Use a date and time with its offset, such as 2026-12-20T09:00:00-08:00.');

type ForAssistant = <Args>(tool: AssistantTool, run: (assistant: LiveAssistant, args: Args) => Promise<CallToolResult>) => (args: Args) => Promise<CallToolResult>;

function answer(sentence: string, data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: 'text', text: `${sentence}\n\n${JSON.stringify(data, null, 2)}` }], structuredContent: data };
}

function refuse(sentence: string): CallToolResult {
  return { content: [{ type: 'text', text: sentence }], isError: true };
}

/** Count the dates touched by the half-open interval in the saved time zone. */
function deliveryDays(from: Date, to: Date, timeZone: string | null): number {
  // Compare calendar dates independently of offsets and the length of each day.
  const day = (at: Date) => Date.parse(localTime(at.toISOString(), timeZone ?? 'UTC').split('T')[0]!.padStart(10, '0'));
  const first = day(from);
  const last = day(new Date(to.getTime() - 1));
  return (last - first) / DAY_MS + 1;
}

export async function scheduledAtMinutes(db: Database, accountId: string, placeIds: string[], times: Date[]) {
  const minutes = [...new Set(times.map((time) => Math.floor(time.getTime() / MINUTE_MS) * MINUTE_MS))];
  const minute = sql<Date>`date_trunc('minute', ${posts.publishAt}, 'UTC')`.mapWith(posts.publishAt);
  return db.select({
    socialAccountId: posts.socialAccountId, minute, status: posts.status, count: sql<number>`count(*)`.mapWith(Number),
  }).from(posts).where(and(
    eq(posts.accountId, accountId),
    inArray(posts.socialAccountId, placeIds),
    inArray(posts.status, ['scheduled', 'publishing', 'on_hold', 'unconfirmed']),
    or(...minutes.map((time) => and(gte(posts.publishAt, new Date(time)), lt(posts.publishAt, new Date(time + MINUTE_MS))))),
  )).groupBy(posts.socialAccountId, minute, posts.status);
}

async function ownedPlaces(db: Database, accountId: string, ids: string[]) {
  return db.select({ id: socialAccounts.id, handle: socialAccounts.handle, network: socialAccounts.network, status: socialAccounts.status })
    .from(socialAccounts).where(and(eq(socialAccounts.accountId, accountId), inArray(socialAccounts.id, ids)));
}

export function registerAssistantInsights(server: McpServer, deps: ToolDeps, forAssistant: ForAssistant): void {
  const { db, appUrl, http } = deps;
  server.registerTool('get_publishing_summary', {
    title: 'Get publishing summary',
    description: 'Summarizes confirmed deliveries from a start time up to but excluding an end time, over at most 90 calendar days in the account time zone (UTC if unset). Filters include network, account and a search of titles and visible excerpts. Counts one draft separately from its deliveries. Returns the newest 50 deliveries for follow-up.',
    annotations: { ...READ, title: 'Get publishing summary' },
    inputSchema: z.object({ from: instant, to: instant, network: z.enum(SOCIAL_NETWORKS).optional(), socialAccountId: uuid.optional(), search: z.string().max(100).optional() }),
  }, forAssistant('get_publishing_summary', async ({ accountId }, args: { from: string; to: string; network?: (typeof SOCIAL_NETWORKS)[number]; socialAccountId?: string; search?: string }) => {
    const { network } = args;
    const socialAccountId = args.socialAccountId?.toLowerCase();
    const from = new Date(args.from);
    const to = new Date(args.to);
    const timeZone = await zoneOf(db, accountId);
    const days = deliveryDays(from, to, timeZone);
    if (to <= from || !Number.isFinite(days) || days < 1 || days > MAX_DELIVERY_DAYS) {
      return refuse('Choose a start time and a later end time covering at most 90 calendar days. Nothing was changed.');
    }
    if (socialAccountId && (await ownedPlaces(db, accountId, [socialAccountId])).length === 0) {
      return refuse("Builtiz couldn't find that social account. Nothing was changed.");
    }
    const page = await listDeliveries(db, accountId, from, to);
    if (!page) return refuse('There are too many deliveries to check in this period. Choose a shorter period. Nothing was changed.');
    // Match the title and excerpt shown in Analytics, including its whitespace rules.
    const search = args.search?.trim() ?? '';
    const query = search.toLowerCase();
    const rows = page.posts.filter((post) =>
      (!network || post.network === network) &&
      (!socialAccountId || post.socialAccount?.id === socialAccountId) &&
      (!query || [post.title, post.excerpt].some((text) => text.toLowerCase().includes(query))),
    );
    const byNetwork = SOCIAL_NETWORKS.flatMap((source) => {
      const entries = rows.filter((post) => post.network === source);
      return entries.length > 0 ? [{
        network: source, deliveries: entries.length, posts: new Set(entries.map((post) => post.draftId)).size,
        publicCountsSupported: source === 'bluesky' || source === 'mastodon',
      }] : [];
    });
    const fromIso = from.toISOString();
    const toIso = to.toISOString();
    // A hint for accidental account switches. The signed-in session still owns every read.
    const reportParams = new URLSearchParams({ from: fromIso, to: toIso, workspace: accountId.slice(-12), timeZone: timeZone ?? 'UTC' });
    if (network) reportParams.set('network', network);
    if (socialAccountId) reportParams.set('account', socialAccountId);
    // The search can contain private post text. Ask for it again instead of putting it in the URL.
    if (search) reportParams.set('reapplySearch', '1');
    const next = search
      ? 'Open the report in Builtiz and sign in if needed. Enter the same search to see these results.'
      : 'Open the report in Builtiz and sign in if needed.';
    return answer(`These are confirmed deliveries in this period. Nothing was changed. ${next}`, {
      from: fromIso, to: toIso, network: network ?? null, socialAccountId: socialAccountId ?? null,
      search: search || null, timeZone, source: 'builtiz_confirmed_deliveries',
      posts: new Set(rows.map((post) => post.draftId)).size, deliveries: rows.length, byNetwork,
      recentDeliveries: rows.slice(0, 50).map((post) => ({
        id: post.id, draftId: post.draftId, title: post.title, network: post.network,
        socialAccountId: post.socialAccount?.id ?? null, handle: post.network === 'x' ? null : post.socialAccount?.handle ?? null,
        accountName: post.network === 'x' ? xAccountLabel(post.socialAccount?.id) : post.socialAccount?.name || null,
        accountState: post.socialAccount?.state ?? null,
        postedAt: post.postedAt, link: `${appUrl}/drafts/${post.draftId}?view=posted`,
      })),
      recentDeliveriesComplete: rows.length <= 50,
      analyticsLink: `${appUrl}/analytics?${reportParams}`,
    });
  }));

  server.registerTool('get_post_performance', {
    title: 'Get post performance',
    description: 'Reads public engagement counts for one confirmed Bluesky or Mastodon delivery, with the time observed and recent saved observations. Requires the individual post ID for that network delivery. Null means the network did not report a count. Builtiz can save one snapshot of the public counts per post per UTC hour. This does not change the post.',
    annotations: { title: 'Get post performance', readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    inputSchema: z.object({ id: uuid }),
  }, forAssistant('get_post_performance', async ({ accountId }, args: { id: string }) => {
    const id = args.id.toLowerCase();
    const post = await readPost(db, accountId, id);
    if (!post) return refuse("Builtiz couldn't find that post. Nothing was changed.");
    const info = { id, network: post.network, postedAt: post.postedAt, link: `${appUrl}/drafts/${post.draftId}?view=${post.state === 'posted' ? 'posted' : post.state === 'failed' ? 'failed' : 'scheduled'}` };
    if (post.state !== 'posted' || !post.postedAt || (post.network !== 'bluesky' && post.network !== 'mastodon')) {
      return answer('Public counts are unavailable for this delivery. Nothing was changed.', {
        ...info, status: 'unavailable', reason: post.state === 'posted' && post.postedAt ? 'network_unsupported' : 'delivery_unconfirmed',
        observedAt: null, counts: null,
      });
    }
    const result = await readEngagement(db, http, accountId, id);
    if (result.kind === 'not_found') return refuse("Builtiz couldn't find that post. Nothing was changed.");
    if (result.kind === 'limited') return refuse(`You've reached the limit for checking public counts. Nothing was changed. Try again in ${result.retryAfterSeconds} seconds.`);
    const history = await readEngagementHistory(db, accountId, id);
    if (result.kind === 'outage' || result.counts.status === 'unavailable') {
      return answer('Current public counts are unavailable. Any earlier readings are shown below. Nothing was changed.', {
        ...info, status: 'unavailable', reason: result.kind === 'outage' ? 'try_again' : 'public_counts_unavailable',
        observedAt: null, counts: null, history,
      });
    }
    const { counts, observedAt } = result;
    const metrics = 'network' in counts
      ? { favourites: counts.favourites, replies: counts.replies, boosts: counts.boosts, acceptedQuotes: counts.acceptedQuotes }
      : { likes: counts.likes, replies: counts.replies, reposts: counts.reposts, quotes: counts.quotes };
    const reported = Object.entries(metrics).filter(([, value]) => value !== null).map(([key]) => key);
    return answer('These are the public counts the network reported. No posts were changed.', {
      ...info, status: reported.length > 0 ? 'available' : 'unavailable', observedAt, counts: metrics,
      coverage: { reported }, history,
    });
  }));

  server.registerTool('check_schedule_availability', {
    title: 'Check schedule availability',
    description: 'Checks candidate times for other planned deliveries in the same minute on the chosen social accounts. Accepts dates and times with their offsets, at least 5 minutes ahead and within one year. Reports local times when an account time zone is set. Does not reserve or schedule a time or validate a specific draft.',
    annotations: { ...READ, title: 'Check schedule availability' },
    inputSchema: z.object({ socialAccountIds: z.array(uuid).min(1).max(10), times: z.array(instant).min(1).max(20) }),
  }, forAssistant('check_schedule_availability', async ({ accountId }, args: { socialAccountIds: string[]; times: string[] }) => {
    const ids = [...new Set(args.socialAccountIds.map((id) => id.toLowerCase()))];
    const times = args.times.map((time) => new Date(time));
    const places = await ownedPlaces(db, accountId, ids);
    if (places.length !== ids.length) return refuse("Builtiz couldn't find one or more of those social accounts. Nothing was changed.");
    const result = await db.execute<{ now: string }>(sql`select clock_timestamp()::text as now`);
    const current = Date.parse(result.rows[0]!.now);
    if (times.some((time) => time.getTime() < current + ASSISTANT_POST_NOW_MINUTES * MINUTE_MS || refuseTime(time, current))) {
      return refuse(`Choose times at least ${ASSISTANT_POST_NOW_MINUTES} minutes from now and within one year. Nothing was changed.`);
    }
    const [existing, timeZone] = await Promise.all([scheduledAtMinutes(db, accountId, ids, times), zoneOf(db, accountId)]);
    const candidates = times.map((time) => {
      const minute = Math.floor(time.getTime() / MINUTE_MS) * MINUTE_MS;
      return {
        publishAt: time.toISOString(), publishAtLocal: timeZone ? localTime(time.toISOString(), timeZone) : null,
        accounts: places.map((place) => ({
          ...place,
          ...(place.network === 'x' ? { handle: null, accountName: xAccountLabel(place.id) } : {}),
          conflicts: existing.filter((row) => row.socialAccountId === place.id && row.minute.getTime() === minute)
            .map(({ status, count }) => ({ state: status === 'unconfirmed' ? 'checking' : status, count })),
        })),
      };
    });
    return answer('These times were checked for other deliveries in the same minute. No times were reserved and nothing was scheduled.', {
      candidates, timeZone, checkedAt: new Date(current).toISOString(),
    });
  }));
}
