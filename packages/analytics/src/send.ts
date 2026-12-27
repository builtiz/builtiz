import { accounts, type Database } from '@builtiz/db';
import { eq } from 'drizzle-orm';
import { EVENTS, PERSON, TEST_NETWORK, type EventName, type EventProperties, type PersonProperties } from './events.js';
import { deleterFromEnv } from './person.js';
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
 *   `GATE_READS` gate reads run at once, so a burst never fills the pool; the rest wait in memory, up to
 *   `MAX_WAITING`, past which events are dropped and counted. A failure in it, PostHog's included, never changes a claim, an attempt or a post.
 * - **Only the catalogue.** Every event is checked against `events.ts`; one that fails is refused and logged by
 *   name, never with its values.
 * - **The same row, the same event.** The event's id is made from its seed (`seed.ts`), its time from the row.
 * - **Counted when lost.** Every event not sent (a gate that failed, too many waiting, PostHog down) is counted in
 *   process totals by cause, logged at most once a minute and in full at shutdown.
 * - **All three keys or nothing.** `POSTHOG_KEY` without the keys that delete at PostHog counts nothing.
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
   * Like `setPerson`, but the properties are read by `read` after the gate passes, inside the gated work, so a count
   * is read only for an account that shares and is as fresh as the moment it leaves. Returns at once; never throws.
   */
  setPersonFrom(db: Database, accountId: string, read: () => Promise<PersonProperties>): void;
  /**
   * Waits for the gates already started, then sends what is queued, all within `limitMs` (5 seconds by default).
   * A send after this is dropped and counted.
   */
  shutdown(limitMs?: number): Promise<void>;
}

export interface AnalyticsOptions {
  /** Where events go; none means analytics is off. */
  transport: Transport | null;
  /**
   * Read before each account gate and again immediately before transport enqueue: false drops the event (counted).
   * The worker passes whether the API has said recently that it can delete at PostHog, so a worker with the keys
   * never counts while the API, which shows the switch, cannot.
   */
  allowed?: () => boolean;
  /** Where a dropped or refused event is reported. Default: `console.warn`. */
  log?: (line: string) => void;
}

/** A summary of events not sent is logged at most once a minute, so an outage does not flood the log. */
const SUMMARY_EVERY_MS = 60_000;
/**
 * Gate reads at once: a burst (a disconnect that puts 500 posts on hold) waits its turn in memory instead of taking
 * the pool's connections from requests and posts.
 */
export const GATE_READS = 2;
/** Events allowed to wait for a gate. Past this (a database stuck for minutes), events are dropped and counted. */
export const MAX_WAITING = 10_000;
/** How long shutdown waits by default: the worker's stop leaves this to analytics after its posts are settled. */
export const SHUTDOWN_LIMIT_MS = 5_000;

export function createAnalytics(options: AnalyticsOptions): Analytics {
  const { transport } = options;
  const log = options.log ?? ((line: string) => console.warn(line));
  if (!transport) return off;

  /** One event or person update waiting for its gate. */
  interface Gate {
    db: Database;
    accountId: string;
    what: string;
    work: () => void | Promise<void>;
    /** Counted as lost when shutdown gave up on it, so a late answer is not counted again. */
    abandoned: boolean;
    done: Promise<void>;
    finish: () => void;
  }
  const waiting: Gate[] = [];
  const reading = new Set<Gate>();
  const unfinished = new Set<Promise<void>>();
  let closed = false;
  let notSent = 0;
  let lastKind = '';
  let summarizedAt = 0;

  // Local process totals only. Never include a caller's event name, SDK error or account id.
  const losses = { invalid: 0, deletion_unavailable: 0, gate: 0, overflow: 0, transport: 0, shutdown: 0 };
  const summary = () => Object.entries(losses).map(([cause, n]) => `${cause}=${n}`).join(' ');
  const countNotSent = (cause: keyof typeof losses, kind: string, count = 1): void => {
    losses[cause] += count;
    notSent += count;
    lastKind = kind;
    const now = Date.now();
    if (now - summarizedAt >= SUMMARY_EVERY_MS) {
      summarizedAt = now;
      log(`[analytics] ${notSent} events not sent so far (last: ${lastKind}). ${summary()}`);
    }
  };
  transport.onNotSent = (_kind, count) => countNotSent('transport', 'transport reported loss', count);

  const deletionReady = (what: string): boolean => {
    if (!options.allowed || options.allowed()) return true;
    countNotSent('deletion_unavailable', `${what}: deletion at PostHog not available`);
    return false;
  };

  // A synchronous SDK refusal happens after the database check succeeded.
  const enqueue = (what: string, write: () => void): void => {
    // Deletion readiness may change while the account gate or a person property read waits for the database.
    if (!deletionReady(what)) return;
    try {
      write();
    } catch {
      countNotSent('transport', 'transport refused enqueue');
    }
  };

  const readGate = async (gate: Gate): Promise<void> => {
    try {
      if (closed) return;
      if (!deletionReady(gate.what)) return;
      const [row] = await gate.db.select({ offAt: accounts.analyticsOffAt }).from(accounts).where(eq(accounts.id, gate.accountId)).limit(1);
      if (!row || row.offAt !== null) return;
      if (closed) {
        if (!gate.abandoned) countNotSent('shutdown', `${gate.what}: after shutdown`);
        return;
      }
      await gate.work();
    } catch {
      if (!gate.abandoned) countNotSent('gate', `${gate.what}: background work failed`);
    }
  };

  /** Starts waiting gates while fewer than `GATE_READS` are reading. */
  const pump = (): void => {
    while (reading.size < GATE_READS && waiting.length > 0 && !closed) {
      const gate = waiting.shift()!;
      reading.add(gate);
      void readGate(gate).finally(() => {
        reading.delete(gate);
        gate.finish();
        pump();
      });
    }
  };

  /** Runs `work` after the gate, in the background. Nothing it does reaches the caller. */
  const afterGate = (db: Database, accountId: string, what: string, work: () => void | Promise<void>): void => {
    if (closed) return countNotSent('shutdown', `${what}: after shutdown`);
    if (waiting.length >= MAX_WAITING) return countNotSent('overflow', `${what}: too many waiting`);
    let finish!: () => void;
    const done = new Promise<void>((resolve) => (finish = resolve));
    unfinished.add(done);
    void done.then(() => unfinished.delete(done));
    waiting.push({ db, accountId, what, work, abandoned: false, done, finish });
    pump();
  };

  return {
    on: true,

    sendEvent(db, accountId, event, properties, source) {
      try {
        const known = typeof event === 'string' && Object.hasOwn(EVENTS, event);
        const checked = known ? EVENTS[event].safeParse(properties) : undefined;
        const at = source.at instanceof Date ? source.at.getTime() : Number.NaN;
        if (!checked?.success || Number.isNaN(at) || typeof source.seed !== 'string' || source.seed === '') {
          countNotSent('invalid', `refused ${known ? event : 'unknown event'}: it does not match the catalogue`);
          return;
        }
        const fields = checked.data as Record<string, string | number | boolean>;
        if (fields.network === TEST_NETWORK) return;
        const uuid = eventId(event, source.seed);
        const timestamp = new Date(at);
        afterGate(db, accountId, event, () => enqueue(event, () => transport.capture({ distinctId: accountId, event, properties: fields, uuid, timestamp })));
      } catch {
        countNotSent('invalid', 'event preparation failed');
      }
    },

    setPerson(db, accountId, properties) {
      try {
        const checked = PERSON.safeParse(properties);
        if (!checked.success) {
          countNotSent('invalid', 'refused person properties');
          return;
        }
        const fields = checked.data as Record<string, string | number>;
        if (Object.keys(fields).length === 0) return;
        afterGate(db, accountId, 'person', () => enqueue('person', () => transport.setPerson(accountId, fields)));
      } catch {
        countNotSent('invalid', 'person preparation failed');
      }
    },

    setPersonFrom(db, accountId, read) {
      afterGate(db, accountId, 'person', async () => {
        const properties = await read();
        // Read and sent with no wait between them, so the value that leaves is the one just read.
        const checked = PERSON.safeParse(properties);
        if (!checked.success) {
          countNotSent('invalid', 'refused person properties');
          return;
        }
        const fields = checked.data as Record<string, string | number>;
        if (Object.keys(fields).length > 0 && !closed) enqueue('person', () => transport.setPerson(accountId, fields));
      });
    },

    async shutdown(limitMs = SHUTDOWN_LIMIT_MS) {
      const deadline = Date.now() + limitMs;
      const left = () => Math.max(0, deadline - Date.now());
      await Promise.race([Promise.allSettled([...unfinished]), sleep(left())]);
      closed = true;
      // An upper bound: a gate still waiting might have found sharing off and sent nothing anyway.
      const leftOver = [...reading, ...waiting.splice(0)];
      for (const gate of leftOver) gate.abandoned = true;
      for (const gate of leftOver) if (!reading.has(gate)) gate.finish();
      if (leftOver.length > 0) countNotSent('shutdown', 'gate: still waiting at shutdown', leftOver.length);
      try {
        await Promise.race([transport.shutdown(left()), sleep(left())]);
      } catch {
        countNotSent('shutdown', 'shutdown failed');
      }
      if (notSent > 0) log(`[analytics] ${notSent} events not sent in all (last: ${lastKind}). ${summary()}`);
    },
  };
}

/** Analytics with no key: every call does nothing. */
const off: Analytics = {
  on: false,
  sendEvent() {},
  setPerson() {},
  setPersonFrom() {},
  async shutdown() {},
};

/**
 * Analytics as the environment sets it: PostHog only when `POSTHOG_KEY` and the two keys that delete there
 * (`POSTHOG_PERSONAL_API_KEY`, `POSTHOG_PROJECT_ID`) are all set (the hosted copy's production only), off otherwise.
 * Counting without a way to delete would break the switch's promise (turning it off deletes), so with the first key
 * alone nothing is counted, and the log says which keys are missing. The API and the worker both start this way.
 */
export function analyticsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  log: (line: string) => void = (line) => console.warn(line),
  options: { allowed?: () => boolean } = {},
): Analytics {
  const key = env.POSTHOG_KEY?.trim();
  if (!key) return off;
  const setup = deleterFromEnv(env);
  if (setup.kind === 'missing') {
    log(`[analytics] POSTHOG_KEY is set without ${setup.names.join(' and ')}, so nothing is counted: what is counted could not be deleted. Set ${setup.names.length > 1 ? 'them' : 'it'}, or unset POSTHOG_KEY.`);
    return off;
  }
  return createAnalytics({ transport: posthogTransport(key), log, ...(options.allowed ? { allowed: options.allowed } : {}) });
}

/**
 * Unref'd, so a wait here never keeps a stopping process alive on its own. A real stuck socket (Postgres, PostHog)
 * keeps it alive until the limit; with nothing else pending, Node may exit before `shutdown()` returns.
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms).unref());
}

/**
 * The process's one analytics, set once at startup (`useAnalytics`), off until then. Code that reports an event
 * calls the plain functions below, so no signature in the API or the worker carries analytics.
 */
let current: Analytics = off;

/** Sets the process's analytics: at startup from the environment, in tests the fake. Answers the one it replaced. */
export function useAnalytics(analytics: Analytics): Analytics {
  const before = current;
  current = analytics;
  return before;
}

/** True when this process sends analytics (a PostHog key is set). */
export function analyticsOn(): boolean {
  return current.on;
}

/** `Analytics.sendEvent` on the process's analytics. Returns at once; never throws. */
export function sendEvent<E extends EventName>(db: Database, accountId: string, event: E, properties: EventProperties<E>, source: EventSource): void {
  try {
    current.sendEvent(db, accountId, event, properties, source);
  } catch {
    // Never reaches the caller: analytics can never change what it reports.
  }
}

/** `Analytics.setPerson` on the process's analytics. Returns at once; never throws. */
export function setPerson(db: Database, accountId: string, properties: PersonProperties): void {
  try {
    current.setPerson(db, accountId, properties);
  } catch {
    // Never reaches the caller.
  }
}

/** `Analytics.setPersonFrom` on the process's analytics. Returns at once; never throws. */
export function setPersonFrom(db: Database, accountId: string, read: () => Promise<PersonProperties>): void {
  try {
    current.setPersonFrom(db, accountId, read);
  } catch {
    // Never reaches the caller.
  }
}

/** `Analytics.shutdown` on the process's analytics. */
export function shutdownAnalytics(limitMs?: number): Promise<void> {
  return current.shutdown(limitMs);
}
