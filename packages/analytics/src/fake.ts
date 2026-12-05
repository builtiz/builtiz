import type { OutgoingEvent, Transport } from './transport.js';

/**
 * A stand-in for PostHog in tests: it keeps what would have been sent. It stands in for PostHog only; tests run
 * against real Postgres. `failing` makes every call throw and `hanging` makes shutdown never end, so a test can
 * prove a broken PostHog never reaches a post.
 */
export interface FakeTransport extends Transport {
  readonly events: OutgoingEvent[];
  readonly persons: Array<{ distinctId: string; properties: Record<string, string | number> }>;
  failing: boolean;
  hanging: boolean;
}

export function fakeTransport(): FakeTransport {
  const fake: FakeTransport = {
    events: [],
    persons: [],
    failing: false,
    hanging: false,
    capture(event) {
      if (fake.failing) throw new Error('PostHog stand-in: failing');
      fake.events.push(event);
    },
    setPerson(distinctId, properties) {
      if (fake.failing) throw new Error('PostHog stand-in: failing');
      fake.persons.push({ distinctId, properties });
    },
    shutdown() {
      if (fake.hanging) return new Promise<void>(() => {});
      if (fake.failing) return Promise.reject(new Error('PostHog stand-in: failing'));
      return Promise.resolve();
    },
  };
  return fake;
}
