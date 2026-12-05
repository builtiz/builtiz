import { PostHog, type PostHogOptions } from 'posthog-node';

/** PostHog's EU Cloud, where the data is stored (Frankfurt). Fixed, as on the site: the region is decided, not a setting. */
export const POSTHOG_HOST = 'https://eu.i.posthog.com';

/** How often queued events leave, how long one request may take, and how often a failed one is tried again at once. */
export const FLUSH_INTERVAL_MS = 5_000;
export const REQUEST_TIMEOUT_MS = 10_000;
export const RETRIES = 3;

/**
 * How long after an account's rows are deleted an event already on its way normally reaches PostHog: queued just
 * before the commit, sent at the next flush, and tried again after each timeout (the library's own waits between
 * tries are short, unless PostHog asks for longer). A deletion at PostHog waits this long first, since PostHog
 * deletes only the events it holds when the request arrives. The last 15 seconds cover those waits and a gate read.
 *
 * Not a bound: after a network failure the library keeps the batch and tries again at the next flush, for as long
 * as PostHog cannot be reached. So `delete-account --analytics` asks PostHog again for a week after each deletion.
 */
export const IN_FLIGHT_MS = FLUSH_INTERVAL_MS + (RETRIES + 1) * REQUEST_TIMEOUT_MS + 15_000;

/** One event, checked and ready to leave. */
export interface OutgoingEvent {
  distinctId: string;
  event: string;
  properties: Record<string, string | number | boolean>;
  uuid: string;
  timestamp: Date;
}

/**
 * Where checked events go: PostHog, or the fake in tests. A transport queues and sends in the background; neither
 * call may wait on the network. What it could not deliver later is reported to `onNotSent`, never thrown.
 */
export interface Transport {
  capture(event: OutgoingEvent): void;
  setPerson(distinctId: string, properties: Record<string, string | number>): void;
  /** Sends what is queued, waiting at most `limitMs`; what is left after that is dropped (and reported). */
  shutdown(limitMs: number): Promise<void>;
  /** Set by `createAnalytics`: how many sends were lost, and why (a kind, never an event's contents). */
  onNotSent?: (kind: string, count: number) => void;
}

/**
 * PostHog through its Node library, set for Builtiz: no GeoIP (the server's address says nothing about the person),
 * no feature flags, no request linking. Events queue in memory (at most 10,000) and leave in batches. A batch PostHog
 * refuses is tried 3 more times, then dropped and reported; one that could not reach PostHog is kept and sent at
 * the next flush, until the queue is full or the process stops, and what is dropped then is reported. `fetch` is for
 * tests only.
 */
export function posthogTransport(key: string, options: { fetch?: PostHogOptions['fetch'] } = {}): Transport {
  const client = new PostHog(key, {
    host: POSTHOG_HOST,
    disableGeoip: true,
    captureTracingHeaders: false,
    preloadFeatureFlags: false,
    flushAt: 20,
    flushInterval: FLUSH_INTERVAL_MS,
    maxQueueSize: 10_000,
    requestTimeout: REQUEST_TIMEOUT_MS,
    captureMaxRetries: RETRIES,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  const transport: Transport = {
    capture: (event) => client.capture(event),
    setPerson: (distinctId, properties) => client.setPersonProperties({ distinctId, properties }),
    shutdown: (limitMs) => client.shutdown(limitMs),
  };
  // The library's error names the events it lost by id; only how many, and the error's kind, are kept. A lower bound:
  // for events dropped from a full queue the library lists only a sample.
  client.on('error', (error: unknown) => {
    const lost = error as { name?: unknown; drops?: unknown[]; retryExhausted?: unknown[] };
    const count = (Array.isArray(lost.drops) ? lost.drops.length : 0) + (Array.isArray(lost.retryExhausted) ? lost.retryExhausted.length : 0);
    transport.onNotSent?.(typeof lost.name === 'string' ? lost.name : 'unknown', Math.max(count, 1));
  });
  return transport;
}
