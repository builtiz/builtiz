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
 *   committed, never inside a transaction (the handle it takes is the pool's, not a transaction's). A failure in
 *   it, PostHog's included, never changes a claim, an attempt or a post.
 * - **Only the catalogue.** Every event is checked against `events.ts`; one that fails is refused and logged by
 *   name, never with its values.
 * - **The same row, the same event.** The event's id is made from its seed (`seed.ts`), its time from the row.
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
  /** Waits for the gates already started, then sends what is queued, waiting at most `limitMs` (5 seconds by default). */
  shutdown(limitMs?: number): Promise<void>;
}

export interface AnalyticsOptions {
  /** Where events go; none means analytics is off. */
  transport: Transport | null;
  /** Where a dropped or refused event is reported. Default: `console.warn`. */
  log?: (line: string) => void;
}

/** A summary of events PostHog did not take is logged at most once a minute, so an outage does not flood the log. */
const SUMMARY_EVERY_MS = 60_000;

export function createAnalytics(options: AnalyticsOptions): Analytics {
  const { transport } = options;
  const log = options.log ?? ((line: string) => console.warn(line));
  if (!transport) return off;

  const pending = new Set<Promise<void>>();
  let notSent = 0;
  let lastKind = '';
  let summarizedAt = 0;

  const countNotSent = (kind: string): void => {
    notSent += 1;
    lastKind = kind;
    const now = Date.now();
    if (now - summarizedAt >= SUMMARY_EVERY_MS) {
      summarizedAt = now;
      log(`[analytics] ${notSent} events not sent so far (last: ${lastKind}).`);
    }
  };

  /** Runs `work` after the gate, in the background. Nothing it does reaches the caller. */
  const afterGate = (db: Database, accountId: string, what: string, work: () => void): void => {
    const run = (async () => {
      try {
        const [row] = await db.select({ offAt: accounts.analyticsOffAt }).from(accounts).where(eq(accounts.id, accountId)).limit(1);
        if (!row || row.offAt !== null) return;
        work();
      } catch (error) {
        countNotSent(`${what}: ${error instanceof Error ? error.name : 'unknown'}`);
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
        if (!checked?.success) {
          log(`[analytics] refused ${String(event)}: its fields do not match the catalogue.`);
          return;
        }
        const fields = checked.data as Record<string, string | number | boolean>;
        if (fields.network === TEST_NETWORK) return;
        const uuid = eventId(event, source.seed);
        const timestamp = new Date(source.at.getTime());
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
        afterGate(db, accountId, 'person', () => transport.setPerson(accountId, fields));
      } catch (error) {
        countNotSent(`person: ${error instanceof Error ? error.name : 'unknown'}`);
      }
    },

    async shutdown(limitMs = 5_000) {
      const deadline = Date.now() + limitMs;
      const gates = Promise.allSettled([...pending]);
      await Promise.race([gates, sleep(limitMs)]);
      try {
        await Promise.race([transport.shutdown(Math.max(0, deadline - Date.now())), sleep(Math.max(0, deadline - Date.now()))]);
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
  const report = log ?? ((line: string) => console.warn(line));
  let notSent = 0;
  let summarizedAt = 0;
  const transport = posthogTransport(key, (kind) => {
    notSent += 1;
    if (Date.now() - summarizedAt >= SUMMARY_EVERY_MS) {
      summarizedAt = Date.now();
      report(`[analytics] PostHog did not take ${notSent} sends so far (last: ${kind}).`);
    }
  });
  return createAnalytics({ transport, log: report });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms).unref());
}
