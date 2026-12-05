import { PostHog } from 'posthog-node';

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
 * call may wait on the network. A failure it sees later is reported through `onError`, never thrown at the caller.
 */
export interface Transport {
  capture(event: OutgoingEvent): void;
  setPerson(distinctId: string, properties: Record<string, string | number>): void;
  /** Sends what is queued, waiting at most `limitMs`; what is left after that is dropped. */
  shutdown(limitMs: number): Promise<void>;
}

/**
 * PostHog through its Node library, set for Builtiz: no GeoIP (the server's address says nothing about the person),
 * no feature flags, no request linking, no exception capture. Events queue in memory (at most 10,000) and leave in
 * batches; when PostHog is down the library retries 3 times, then drops them and reports it.
 */
export function posthogTransport(key: string, onError: (kind: string) => void): Transport {
  const client = new PostHog(key, {
    host: POSTHOG_HOST,
    disableGeoip: true,
    captureTracingHeaders: false,
    preloadFeatureFlags: false,
    flushAt: 20,
    flushInterval: 5_000,
    maxQueueSize: 10_000,
    requestTimeout: 10_000,
  });
  // The library's own error says what failed; only its kind is logged, never an event.
  client.on('error', (error: unknown) => onError(error instanceof Error ? error.name : 'unknown'));
  return {
    capture: (event) => client.capture(event),
    setPerson: (distinctId, properties) => client.setPersonProperties({ distinctId, properties }),
    shutdown: (limitMs) => client.shutdown(limitMs),
  };
}
