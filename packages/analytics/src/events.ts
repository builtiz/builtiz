import { PROBLEMS } from '@builtiz/connectors';
import { CONNECT_PROBLEMS } from '@builtiz/contracts';
import { ASSISTANT_ACTION_OUTCOMES, SOCIAL_NETWORKS } from '@builtiz/db';
import { z } from 'zod';

/**
 * The catalogue: every event Builtiz sends to PostHog, with the only fields each may carry (decided 2 Dec 2026, the
 * measurement slice; names in docs/research/2026-12-04-measurement/handover.md, section 2).
 *
 * A field is an enum, a number, a boolean or one of our own UUIDs. There is no free string, so a person's words
 * (a draft, a title, a link, a handle, a name) cannot be sent: it is a type error, and at run time a refusal.
 * Enums come from the lists the code already keeps, never copies.
 */

/**
 * The networks counted. Posts on Builtiz's own test network (`fake` in `posts.network`) pass the check and are
 * then dropped without a word (`send.ts`): they are nobody's real posting.
 */
export const TEST_NETWORK = 'fake';
const network = z.enum([...SOCIAL_NETWORKS, TEST_NETWORK]);

/** How a person signs in: Builtiz's own email sign-in, and each network `apps/api/src/sign-in/auth.ts` names in `socialProviders`. */
export const SIGN_IN_METHODS = ['email', 'google', 'github', 'microsoft', 'twitter', 'linkedin'] as const;
export type SignInMethod = (typeof SIGN_IN_METHODS)[number];

/** Who made a post: the person in Builtiz, or an AI assistant after the person's yes. */
export const MADE_BY = ['person', 'assistant'] as const;

/** How far ahead a post was scheduled, from its approval to its time. */
export const LEAD_TIMES = ['under_1h', '1h_to_24h', '1d_to_7d', 'over_7d'] as const;
export type LeadTime = (typeof LEAD_TIMES)[number];

/** How late a post went out, from its time to when the network took it. */
export const DELAYS = ['under_1m', '1m_to_5m', '5m_to_30m', 'over_30m'] as const;
export type Delay = (typeof DELAYS)[number];

/**
 * Which AI assistant, as far as its name tells (`assistantKind`). The name itself is the assistant's own text and
 * is never sent.
 */
export const ASSISTANT_KINDS = ['claude', 'claude_code', 'codex', 'grok_build', 'vscode', 'antigravity', 'cli', 'other'] as const;
export type AssistantKind = (typeof ASSISTANT_KINDS)[number];

/** The tools a connected assistant calls on an account (`apps/api/src/assistant-tools.ts`; a test there checks they agree). */
export const ASSISTANT_TOOLS = [
  'list_social_accounts',
  'list_drafts',
  'get_draft',
  'review_draft',
  'check_schedule_availability',
  'get_delivery',
  'get_post_performance',
  'get_publishing_summary',
  'list_draft_media',
  'list_post_templates',
  'get_post_template',
  'list_account_groups',
  'attach_draft_media',
  'create_draft',
  'update_draft',
  'list_posts',
  'get_post',
  'schedule_post',
  'post_now',
  'unschedule_post',
  'undo_delivery',
  'get_approve_link',
] as const;
export type AssistantTool = (typeof ASSISTANT_TOOLS)[number];

/**
 * What a tool call did: `read`, what the assistant's record says it did (`assistant_actions.outcome`), or `failed`
 * when Builtiz could not answer (a database that did not answer), apart from a refusal.
 */
export const TOOL_OUTCOMES = ['read', ...ASSISTANT_ACTION_OUTCOMES, 'failed'] as const;
export type ToolOutcome = (typeof TOOL_OUTCOMES)[number];

/** How long a tool call took. */
export const DURATIONS = ['under_1s', '1s_to_5s', 'over_5s'] as const;
export type Duration = (typeof DURATIONS)[number];

const id = z.uuid();
const paidPlan = z.enum(['builder', 'pro']);
const billingInterval = z.enum(['month', 'year']);
const problem = z.enum(PROBLEMS);

/** Each event and its fields. `.strict()`: a field not listed is refused, never passed along. */
export const EVENTS = {
  account_created: z.strictObject({ sign_in_method: z.enum(SIGN_IN_METHODS) }),
  // Only the initial committed editor save. No text, title, draft ID or file details.
  draft_created: z.strictObject({}),
  social_account_connected: z.strictObject({ network, reconnected: z.boolean() }),
  social_account_connect_failed: z.strictObject({ network, reason: z.enum(CONNECT_PROBLEMS) }),
  social_account_needs_reconnecting: z.strictObject({ network, reason: problem }),
  social_account_disconnected: z.strictObject({ network }),
  post_scheduled: z.strictObject({
    post_id: id,
    network,
    made_by: z.enum(MADE_BY),
    post_now: z.boolean(),
    lead_time: z.enum(LEAD_TIMES),
  }),
  post_posted: z.strictObject({
    post_id: id,
    network,
    made_by: z.enum(MADE_BY),
    delay: z.enum(DELAYS),
    attempts: z.int().min(1).max(1000),
  }),
  post_failed: z.strictObject({ post_id: id, network, reason: problem, retryable: z.boolean() }),
  post_unconfirmed: z.strictObject({ post_id: id, network }),
  post_on_hold: z.strictObject({ post_id: id, network, reason: problem }),
  assistant_connected: z.strictObject({ assistant: z.enum(ASSISTANT_KINDS), can_post: z.boolean() }),
  assistant_disconnected: z.strictObject({ assistant: z.enum(ASSISTANT_KINDS) }),
  assistant_tool_called: z.strictObject({
    assistant: z.enum(ASSISTANT_KINDS),
    tool: z.enum(ASSISTANT_TOOLS),
    outcome: z.enum(TOOL_OUTCOMES),
    duration: z.enum(DURATIONS),
  }),
  assistant_drafts_approved: z.strictObject({ count: z.int().min(1).max(10_000) }),
  // Browser observations only. A completed checkout still needs a verified subscription.
  checkout_stage: z.strictObject({ stage: z.enum(['attempted', 'opened', 'closed', 'failed', 'awaiting_confirmation']) }),
  // Revenue (docs/architecture.md, Revenue): from the billing job once the provider's state is written, live only.
  subscription_started: z.strictObject({ plan: paidPlan, billing_interval: billingInterval }),
  subscription_changed: z.strictObject({ from_plan: paidPlan, plan: paidPlan, billing_interval: billingInterval }),
  subscription_canceled: z.strictObject({ plan: paidPlan, tenure_days: z.int().min(0).max(100_000) }),
  payment_refunded: z.strictObject({ plan: paidPlan }),
} as const;

export type EventName = keyof typeof EVENTS;
export type EventProperties<E extends EventName> = z.input<(typeof EVENTS)[E]>;

/**
 * What PostHog keeps about the person (the account), set from the server. Never an email, name, handle or time
 * zone. `internal` (the founder's, test and demo accounts) is set by hand in PostHog, never from here. `plan` joins
 * with billing.
 */
export const PERSON = z.strictObject({
  signed_up_on: z.iso.date().optional(),
  sign_in_method: z.enum(SIGN_IN_METHODS).optional(),
  networks_connected: z.int().min(0).max(1000).optional(),
  assistants_connected: z.int().min(0).max(1000).optional(),
});
export type PersonProperties = z.input<typeof PERSON>;

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;

/** The lead time's bucket, from the approval to the post's time. A time already past counts as under an hour. */
export function leadTimeOf(approvedAt: Date, publishAt: Date): LeadTime {
  const ms = publishAt.getTime() - approvedAt.getTime();
  if (ms < HOUR) return 'under_1h';
  if (ms < 24 * HOUR) return '1h_to_24h';
  if (ms <= 7 * 24 * HOUR) return '1d_to_7d';
  return 'over_7d';
}

/** The delay's bucket, from the post's time to when it was posted. Early counts as under a minute. */
export function delayOf(publishAt: Date, postedAt: Date): Delay {
  const ms = postedAt.getTime() - publishAt.getTime();
  if (ms < MINUTE) return 'under_1m';
  if (ms < 5 * MINUTE) return '1m_to_5m';
  if (ms < 30 * MINUTE) return '5m_to_30m';
  return 'over_30m';
}

/** The duration's bucket. */
export function durationOf(ms: number): Duration {
  if (ms < 1_000) return 'under_1s';
  if (ms < 5_000) return '1s_to_5s';
  return 'over_5s';
}

/**
 * Which assistant a name stands for. The name is the assistant's own (from its sign-in app's description), so only
 * the kind it matches leaves Builtiz; anything else is `other`.
 */
export function assistantKind(name: string): AssistantKind {
  const n = name.toLowerCase();
  if (/claude\s*code/.test(n)) return 'claude_code';
  if (/claude/.test(n)) return 'claude';
  if (/codex/.test(n)) return 'codex';
  if (/grok/.test(n)) return 'grok_build';
  if (/visual studio code|vs\s*code|vscode/.test(n)) return 'vscode';
  if (/antigravity/.test(n)) return 'antigravity';
  // `cli` waits for Builtiz's command-line tool, which will be known by its sign-in app, not its name.
  return 'other';
}
