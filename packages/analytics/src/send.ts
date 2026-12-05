import { accounts, type Database } from '@builtiz/db';
import { eq } from 'drizzle-orm';
import { EVENTS, PERSON, TEST_NETWORK, type EventName, type EventProperties, type PersonProperties } from './events.js';
import { eventId } from './seed.js';
import { posthogTransport, type Transport } from './transport.js';

/**
 * Sending events to PostHog, keyed by account id (decided 2 Dec 2026). The rules, each with a test:
 *
 * - **Off without a key.** With no `POSTHOG_KEY` (a self-hosted copy, a preview, CI, tests), nothing is checked,
 *   read or sent, and no connection is opened.
 * - **One gate, read on every send.** The account is read (one row, by its key) before each event: an account that
 *   is gone, or whose "Share how I use Builtiz" is off, sends nothing. So turning sharing off stops the next event,
 *   whichever process sends it.
 * - **Never in the way.** A send returns at once and never throws. It is called after the change it reports has
 *   committed, never inside a transaction (the handle it takes is the pool's, not a transaction's). At most
 *   `MAX_PENDING` gate reads wait at once, so a slow database never fills the pool with them; past that, events
 *   are dropped and counted. A failure in it, PostHog's included, never changes a claim, an attempt or a post.
 * - **Only the catalogue.** Every event is checked against `events.ts`; one that fails is refused and logged by
 *   name, never with its values.
 * - **The same row, the same event.** The event's id is made from its seed (`seed.ts`), its time from the row.
 * - **Counted when lost.** Every event not sent (a gate that failed, too many waiting, PostHog down) is counted in
 *   one tally, logged at most once a minute and in full at shutdown.
 */

/** When the event happened (the row's time) and the row it comes from (the seed of its id). */
export interface EventSource {
  seed: string;
  at: Date;
}

export interface Analytics {
  /** True when a PostHog key is set. Settings shows the switch only then. */
  readonly on: boolean;
  /** Queues one event for the account, after the gate. Returns at once; never throws. */
  sendEvent<E extends EventName>(db: Database, accountId: string, event: E, properties: EventProperties<E>, source: EventSource): void;
  /** Updates what PostHog keeps about the account, after the gate. Returns at once; never throws. */
  setPerson(db: Database, accountId: string, properties: PersonProperties): void;
  /**
   * Waits for the gates already started, then sends what is queued, all within `limitMs` (5 seconds by default).
   * A send after this is dropped and counted.
   */
  shutdown(limitMs?: number): Promise<void>;
}

export interface AnalyticsOptions {
  /** Where events go; none means analytics is off. */
  transport: Transport | null;
  /** Where a dropped or refused event is reported. Default: `console.warn`. */
  log?: (line: string) => void;
}

/** A summary of events not sent is logged at most once a minute, so an outage does not flood the log. */
const SUMMARY_EVERY_MS = 60_000;
/** Gate reads allowed to wait at once. A burst past this, on a slow database, is dropped rather than queued on the pool. */
export const MAX_PENDING = 200;
/** How long shutdown waits by default: the worker's stop leaves this to analytics after its posts are settled. */
export const SHUTDOWN_LIMIT_MS = 5_000;

export function createAnalytics(options: AnalyticsOptions): Analytics {
  const { transport } = options;
  const log = options.log ?? ((line: string) => console.warn(line));
  if (!transport) return off;

  const pending = new Set<Promise<void>>();
  /** Gates still waiting when shutdown gave up: already counted, so a late answer is not counted again. */
  const abandoned = new Set<Promise<void>>();
  let closed = false;
  let notSent = 0;
  let lastKind = '';
  let summarizedAt = 0;

  const countNotSent = (kind: string, count = 1): void => {
    notSent += count;
    lastKind = kind;
    const now = Date.now();
    if (now - summarizedAt >= SUMMARY_EVERY_MS) {
      summarizedAt = now;
      log(`[analytics] ${notSent} events not sent so far (last: ${lastKind}).`);
    }
  };
  transport.onNotSent = (kind, count) => countNotSent(`PostHog: ${kind}`, count);

  /** Runs `work` after the gate, in the background. Nothing it does reaches the caller. */
  const afterGate = (db: Database, accountId: string, what: string, work: () => void): void => {
    if (closed) return countNotSent(`${what}: after shutdown`);
    if (pending.size >= MAX_PENDING) return countNotSent(`${what}: too many waiting`);
    // Read only after the first await below, by which time it is set.
    let run!: Promise<void>;
    run = (async () => {
      try {
        const [row] = await db.select({ offAt: accounts.analyticsOffAt }).from(accounts).where(eq(accounts.id, accountId)).limit(1);
        if (!row || row.offAt !== null) return;
        if (closed) {
          if (!abandoned.has(run)) countNotSent(`${what}: after shutdown`);
          return;
        }
        work();
      } catch (error) {
        if (!abandoned.has(run)) countNotSent(`${what}: ${error instanceof Error ? error.name : 'unknown'}`);
      }
    })();
    pending.add(run);
    void run.finally(() => pending.delete(run));
  };

  return {
    on: true,

    sendEvent(db, accountId, event, properties, source) {
      try {
        const checked = EVENTS[event]?.safeParse(properties);
        const at = source.at instanceof Date ? source.at.getTime() : Number.NaN;
        if (!checked?.success || Number.isNaN(at) || typeof source.seed !== 'string' || source.seed === '') {
          log(`[analytics] refused ${String(event)}: it does not match the catalogue.`);
          return;
        }
        const fields = checked.data as Record<string, string | number | boolean>;
        if (fields.network === TEST_NETWORK) return;
        const uuid = eventId(event, source.seed);
        const timestamp = new Date(at);
        afterGate(db, accountId, event, () => transport.capture({ distinctId: accountId, event, properties: fields, uuid, timestamp }));
      } catch (error) {
        countNotSent(`${String(event)}: ${error instanceof Error ? error.name : 'unknown'}`);
      }
    },

    setPerson(db, accountId, properties) {
      try {
        const checked = PERSON.safeParse(properties);
        if (!checked.success) {
          log('[analytics] refused person properties: they do not match the catalogue.');
          return;
        }
        const fields = checked.data as Record<string, string | number>;
        if (Object.keys(fields).length === 0) return;
        afterGate(db, accountId, 'person', () => transport.setPerson(accountId, fields));
      } catch (error) {
        countNotSent(`person: ${error instanceof Error ? error.name : 'unknown'}`);
      }
    },

    async shutdown(limitMs = SHUTDOWN_LIMIT_MS) {
      const deadline = Date.now() + limitMs;
      const left = () => Math.max(0, deadline - Date.now());
      await Promise.race([Promise.allSettled([...pending]), sleep(left())]);
      closed = true;
      // An upper bound: a gate still waiting might have found sharing off and sent nothing anyway.
      for (const run of pending) abandoned.add(run);
      if (pending.size > 0) countNotSent('gate: still waiting at shutdown', pending.size);
      try {
        await Promise.race([transport.shutdown(left()), sleep(left())]);
      } catch (error) {
        countNotSent(`shutdown: ${error instanceof Error ? error.name : 'unknown'}`);
      }
      if (notSent > 0) log(`[analytics] ${notSent} events not sent in all (last: ${lastKind}).`);
    },
  };
}

/** Analytics with no key: every call does nothing. */
const off: Analytics = {
  on: false,
  sendEvent() {},
  setPerson() {},
  async shutdown() {},
};

/**
 * Analytics as the environment sets it: PostHog when `POSTHOG_KEY` is set (the hosted copy's production only),
 * off otherwise.
 */
export function analyticsFromEnv(env: NodeJS.ProcessEnv = process.env, log?: (line: string) => void): Analytics {
  const key = env.POSTHOG_KEY?.trim();
  if (!key) return off;
  return createAnalytics({ transport: posthogTransport(key), ...(log ? { log } : {}) });
}

/**
 * Unref'd, so a wait here never keeps a stopping process alive on its own. A real stuck socket (Postgres, PostHog)
 * keeps it alive until the limit; with nothing else pending, Node may exit before `shutdown()` returns.
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms).unref());
}
