import { PostHog, type PostHogOptions } from 'posthog-node';

/** PostHog's EU Cloud, where the data is stored (Frankfurt). Fixed, as on the site: the region is decided, not a setting. */
export const POSTHOG_HOST = 'https://eu.i.posthog.com';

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
 * no feature flags, no request linking. Events queue in memory (at most 10,000) and leave in batches; when PostHog
 * is down the library retries 3 times, then drops them and reports how many. `fetch` is for tests only.
 */
export function posthogTransport(key: string, options: { fetch?: PostHogOptions['fetch'] } = {}): Transport {
  const client = new PostHog(key, {
    host: POSTHOG_HOST,
    disableGeoip: true,
    captureTracingHeaders: false,
    preloadFeatureFlags: false,
    flushAt: 20,
    flushInterval: 5_000,
    maxQueueSize: 10_000,
    requestTimeout: 10_000,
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
