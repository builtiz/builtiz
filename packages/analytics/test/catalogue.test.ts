import type { Database } from '@builtiz/db';
import { describe, expect, it, vi } from 'vitest';
import { gunzipSync } from 'node:zlib';
import { analyticsFromEnv, createAnalytics, delayOf, eventId, EVENTS, fakeTransport, leadTimeOf, PERSON, posthogTransport, uuidV5 } from '../src/index.js';

/** The catalogue, the event id and the off switch, with no database: a database a test touches here is a failure. */

const CANARY = 'BUILTIZ-CANARY-7f3a';
const POST = '6f1c2b9e-3d4a-4b5c-8d6e-7f8091a2b3c4';
const ACCOUNT = '0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d';

/** A database handle that fails the test if anything reads it. */
const untouchable = new Proxy({}, { get: () => { throw new Error('the database was read'); } }) as Database;

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((finish) => (resolve = finish));
  return { promise, resolve };
}

describe('event ids', () => {
  it('make a UUID version 5 as RFC 9562 does', () => {
    // RFC 9562's DNS namespace and the well-known value for www.example.com.
    expect(uuidV5('6ba7b810-9dad-11d1-80b4-00c04fd430c8', 'www.example.com')).toBe('2ed6657d-e927-568b-95e1-2665a8aea6a2');
  });

  it('are the same for the same event and row, and differ for another row or event', () => {
    const attempt = '11111111-2222-4333-8444-555555555555';
    expect(eventId('post_failed', attempt)).toBe(eventId('post_failed', attempt));
    expect(eventId('post_failed', attempt)).not.toBe(eventId('post_failed', '11111111-2222-4333-8444-555555555556'));
    expect(eventId('post_failed', attempt)).not.toBe(eventId('post_posted', attempt));
    expect(eventId('post_failed', attempt)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('the catalogue', () => {
  it('takes an event with only its listed fields', () => {
    expect(EVENTS.post_scheduled.safeParse({ post_id: POST, network: 'bluesky', made_by: 'person', post_now: false, lead_time: '1h_to_24h' }).success).toBe(true);
  });

  it('refuses free text in any field, an extra field, a value outside its list, or a missing field', () => {
    const base = { post_id: POST, network: 'bluesky', made_by: 'person', post_now: false, lead_time: '1h_to_24h' };
    for (const bad of [
      { ...base, post_id: CANARY },
      { ...base, network: CANARY },
      { ...base, lead_time: CANARY },
      { ...base, text: CANARY },
      { ...base, title: CANARY },
      { post_id: POST, network: 'bluesky', made_by: 'person', post_now: false },
    ]) {
      expect(EVENTS.post_scheduled.safeParse(bad).success).toBe(false);
    }
  });

  it('holds no field that takes free text, in any event or in the person', () => {
    // Every field is an enum, a number, a boolean, one of our UUIDs or a date, possibly optional: never a string of
    // its own, however short or checked. A canary is refused by each, as a second proof.
    type Def = { type: string; format?: string; innerType?: { _zod: { def: Def } } };
    const kindOf = (field: unknown): string => {
      const def = (field as { _zod: { def: Def } })._zod.def;
      if (def.type === 'optional') return kindOf(def.innerType);
      return def.type === 'string' ? `string:${def.format ?? 'free'}` : def.type;
    };
    const allowed = new Set(['enum', 'number', 'boolean', 'string:uuid', 'string:date']);
    const shapes: Array<[string, Record<string, unknown>]> = [...Object.entries(EVENTS).map(([name, schema]) => [name, schema.shape] as [string, Record<string, unknown>]), ['person', PERSON.shape]];
    for (const [name, shape] of shapes) {
      for (const [field, schema] of Object.entries(shape)) {
        expect(allowed.has(kindOf(schema)), `${name}.${field} is ${kindOf(schema)}`).toBe(true);
        expect((schema as { safeParse(v: unknown): { success: boolean } }).safeParse(CANARY).success, `${name}.${field} took free text`).toBe(false);
      }
    }
  });

  it('refuses an email, a name or a time zone on the person', () => {
    expect(PERSON.safeParse({ email: 'maya@example.com' }).success).toBe(false);
    expect(PERSON.safeParse({ name: 'Maya' }).success).toBe(false);
    expect(PERSON.safeParse({ time_zone: 'Europe/Paris' }).success).toBe(false);
    expect(PERSON.safeParse({ signed_up_on: '2026-12-05', sign_in_method: 'github', networks_connected: 2, assistants_connected: 0 }).success).toBe(true);
  });
});

describe('buckets', () => {
  const at = new Date('2026-12-05T10:00:00.000Z');
  const plus = (ms: number) => new Date(at.getTime() + ms);
  const MIN = 60_000;
  const HOUR = 60 * MIN;

  it('put the lead time on the right side of each edge', () => {
    expect(leadTimeOf(at, plus(-MIN))).toBe('under_1h');
    expect(leadTimeOf(at, plus(HOUR - 1))).toBe('under_1h');
    expect(leadTimeOf(at, plus(HOUR))).toBe('1h_to_24h');
    expect(leadTimeOf(at, plus(24 * HOUR - 1))).toBe('1h_to_24h');
    expect(leadTimeOf(at, plus(24 * HOUR))).toBe('1d_to_7d');
    expect(leadTimeOf(at, plus(7 * 24 * HOUR))).toBe('1d_to_7d');
    expect(leadTimeOf(at, plus(7 * 24 * HOUR + 1))).toBe('over_7d');
  });

  it('put the delay on the right side of each edge', () => {
    expect(delayOf(at, plus(-5_000))).toBe('under_1m');
    expect(delayOf(at, plus(MIN - 1))).toBe('under_1m');
    expect(delayOf(at, plus(MIN))).toBe('1m_to_5m');
    expect(delayOf(at, plus(5 * MIN))).toBe('5m_to_30m');
    expect(delayOf(at, plus(30 * MIN - 1))).toBe('5m_to_30m');
    expect(delayOf(at, plus(30 * MIN))).toBe('over_30m');
  });
});

describe('with no key', () => {
  it('is off: reads nothing, sends nothing, opens nothing', async () => {
    const analytics = analyticsFromEnv({});
    expect(analytics.on).toBe(false);
    analytics.sendEvent(untouchable, ACCOUNT, 'social_account_disconnected', { network: 'x' }, { seed: ACCOUNT, at: new Date() });
    analytics.setPerson(untouchable, ACCOUNT, { networks_connected: 1 });
    await analytics.shutdown();
  });

  it('treats a blank key as no key', () => {
    expect(analyticsFromEnv({ POSTHOG_KEY: '  ' }).on).toBe(false);
  });
});

describe('POSTHOG_KEY without the keys that delete at PostHog', () => {
  it('counts nothing, on the API and the worker alike, and the log names what is missing', async () => {
    const cases: Array<[NodeJS.ProcessEnv, string]> = [
      [{ POSTHOG_KEY: 'phc_test' }, 'POSTHOG_PERSONAL_API_KEY and POSTHOG_PROJECT_ID'],
      [{ POSTHOG_KEY: 'phc_test', POSTHOG_PROJECT_ID: '12' }, 'POSTHOG_PERSONAL_API_KEY'],
      [{ POSTHOG_KEY: 'phc_test', POSTHOG_PERSONAL_API_KEY: 'phx_test' }, 'POSTHOG_PROJECT_ID'],
      [{ POSTHOG_KEY: 'phc_test', POSTHOG_PERSONAL_API_KEY: 'phx_test', POSTHOG_PROJECT_ID: 'not-a-number' }, 'POSTHOG_PROJECT_ID'],
    ];
    for (const [env, missing] of cases) {
      const lines: string[] = [];
      const analytics = analyticsFromEnv(env, (line) => lines.push(line));
      expect(analytics.on).toBe(false);
      analytics.sendEvent(untouchable, ACCOUNT, 'social_account_disconnected', { network: 'x' }, { seed: ACCOUNT, at: new Date() });
      await analytics.shutdown();
      expect(lines).toEqual([`[analytics] POSTHOG_KEY is set without ${missing}, so nothing is counted: what is counted could not be deleted. ${missing.includes(' and ') ? 'Set them' : 'Set it'}, or unset POSTHOG_KEY.`]);
      expect(lines.join(' ')).not.toContain('phx_test');
    }
  });

  it('counts nothing while `allowed` says no (the worker, while the API cannot delete), and counts it as not sent', async () => {
    const transport = fakeTransport();
    const lines: string[] = [];
    // The database is never read: the untouchable handle throws on any read.
    const analytics = createAnalytics({ transport, log: (line) => lines.push(line), allowed: () => false });
    analytics.sendEvent(untouchable, ACCOUNT, 'social_account_disconnected', { network: 'x' }, { seed: ACCOUNT, at: new Date() });
    await analytics.shutdown();
    expect(transport.events).toEqual([]);
    expect(lines.join(' ')).toContain('deletion at PostHog not available');
  });

  it.each(['event', 'person'] as const)('drops a %s if deletion becomes unavailable while the account is read', async (kind) => {
    const { promise, resolve } = deferred<Array<{ offAt: null }>>();
    const limit = vi.fn(() => promise);
    const db = { select: () => ({ from: () => ({ where: () => ({ limit }) }) }) } as unknown as Database;
    const transport = fakeTransport();
    const lines: string[] = [];
    let allowed = true;
    const analytics = createAnalytics({ transport, log: (line) => lines.push(line), allowed: () => allowed });

    if (kind === 'event') {
      analytics.sendEvent(db, ACCOUNT, 'social_account_disconnected', { network: 'x' }, { seed: ACCOUNT, at: new Date() });
    } else {
      analytics.setPerson(db, ACCOUNT, { networks_connected: 1 });
    }
    expect(limit).toHaveBeenCalledOnce();
    allowed = false;
    resolve([{ offAt: null }]);
    await analytics.shutdown();
    expect(transport.events).toEqual([]);
    expect(transport.persons).toEqual([]);
    expect(lines.at(-1)).toContain('deletion_unavailable=1');
  });

  it('drops a person update if deletion becomes unavailable during its property read', async () => {
    const db = { select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ offAt: null }] }) }) }) } as unknown as Database;
    const started = deferred<void>();
    const properties = deferred<{ networks_connected: number }>();
    const transport = fakeTransport();
    const lines: string[] = [];
    let allowed = true;
    const analytics = createAnalytics({ transport, log: (line) => lines.push(line), allowed: () => allowed });
    analytics.setPersonFrom(db, ACCOUNT, () => {
      started.resolve();
      return properties.promise;
    });
    await started.promise;
    allowed = false;
    properties.resolve({ networks_connected: 1 });
    await analytics.shutdown();
    expect(transport.persons).toEqual([]);
    expect(lines.at(-1)).toContain('deletion_unavailable=1');
  });

  it('is on with all three set', async () => {
    const analytics = analyticsFromEnv({ POSTHOG_KEY: 'phc_test', POSTHOG_PERSONAL_API_KEY: 'phx_test', POSTHOG_PROJECT_ID: '12' }, () => undefined);
    expect(analytics.on).toBe(true);
    await analytics.shutdown(100);
  });
});

describe('a refused event', () => {
  it('summarizes losses by bounded cause, never by arbitrary event or transport error text', async () => {
    const transport = fakeTransport();
    const lines: string[] = [];
    const analytics = createAnalytics({ transport, allowed: () => false, log: (line) => lines.push(line) });
    analytics.sendEvent(untouchable, ACCOUNT, CANARY as 'account_created', { sign_in_method: 'email' }, { seed: ACCOUNT, at: new Date() });
    analytics.sendEvent(untouchable, ACCOUNT, 'account_created', { sign_in_method: 'email' }, { seed: ACCOUNT, at: new Date() });
    transport.onNotSent?.(CANARY, 3);
    await analytics.shutdown();
    expect(lines.join('\n')).not.toContain(CANARY);
    expect(lines.join('\n')).not.toContain(ACCOUNT);
    expect(lines.at(-1)).toContain('deletion_unavailable=1');
    expect(lines.at(-1)).toContain('transport=3');
    expect(lines.at(-1)).toContain('invalid=1');
  });

  it('never reaches the database or PostHog, never throws, and is logged by name without its values', () => {
    const transport = fakeTransport();
    const lines: string[] = [];
    const analytics = createAnalytics({ transport, log: (line) => lines.push(line) });
    const sneaky = { network: 'x', handle: CANARY } as unknown as { network: 'x' };
    expect(() => analytics.sendEvent(untouchable, ACCOUNT, 'social_account_disconnected', sneaky, { seed: ACCOUNT, at: new Date() })).not.toThrow();
    expect(() => analytics.sendEvent(untouchable, ACCOUNT, 'no_such_event' as 'social_account_disconnected', { network: 'x' }, { seed: ACCOUNT, at: new Date() })).not.toThrow();
    expect(transport.events).toEqual([]);
    // Invalid events share the same bounded summary as transport losses.
    expect(lines).toHaveLength(1);
    expect(lines.join('\n')).toContain('social_account_disconnected');
    expect(lines.join('\n')).not.toContain(CANARY);
  });

  it('on the test network is dropped without a word', () => {
    const transport = fakeTransport();
    const lines: string[] = [];
    const analytics = createAnalytics({ transport, log: (line) => lines.push(line) });
    analytics.sendEvent(untouchable, ACCOUNT, 'post_unconfirmed', { post_id: POST, network: 'fake' }, { seed: POST, at: new Date() });
    expect(transport.events).toEqual([]);
    expect(lines).toEqual([]);
  });
});

describe('the PostHog transport', () => {
  type Sent = { url: string; body: Record<string, unknown> };
  // The stub answers `{}`, which PostHog's library reads as an unparseable answer and reports as lost; no test here
  // relies on "nothing lost" from it.
  const stubFetch = (sent: Sent[], hang = false) =>
    (async (url: string, options: { body?: unknown; headers?: Record<string, string> }) => {
      if (hang) return new Promise(() => {});
      const raw = options.body instanceof Uint8Array || Buffer.isBuffer(options.body) ? Buffer.from(options.body as Uint8Array) : Buffer.from(String(options.body ?? ''));
      const text = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw).toString('utf8') : raw.toString('utf8');
      sent.push({ url, body: JSON.parse(text) as Record<string, unknown> });
      return { status: 200, text: async () => '{}', json: async () => ({}), headers: { get: () => null } };
    }) as never;

  it('makes no request when it is made, and sends to the EU with our id, our time, our fields and no GeoIP', async () => {
    const sent: Sent[] = [];
    const transport = posthogTransport('phc_test', { fetch: stubFetch(sent) });
    expect(sent).toEqual([]);
    const timestamp = new Date('2026-12-05T10:00:00.123Z');
    const uuid = eventId('post_unconfirmed', POST);
    transport.capture({ distinctId: ACCOUNT, event: 'post_unconfirmed', properties: { post_id: POST, network: 'x' }, uuid, timestamp });
    await transport.shutdown(2_000);
    expect(sent.length).toBeGreaterThan(0);
    expect(new URL(sent[0]!.url).host).toBe('eu.i.posthog.com');
    const batch = (sent[0]!.body.batch ?? [sent[0]!.body]) as Array<Record<string, unknown>>;
    const event = batch.find((e) => e.event === 'post_unconfirmed')!;
    expect(event.uuid).toBe(uuid);
    expect(new Date(event.timestamp as string).toISOString()).toBe(timestamp.toISOString());
    expect(event.distinct_id).toBe(ACCOUNT);
    const properties = event.properties as Record<string, unknown>;
    expect(properties.$geoip_disable).toBe(true);
    expect(properties.post_id).toBe(POST);
    // Only our fields and the library's own markers.
    expect(Object.keys(properties).filter((k) => !k.startsWith('$')).sort()).toEqual(['network', 'post_id']);
  });

  it('stops waiting at its limit when PostHog never answers, and reports what it lost', async () => {
    const lost: number[] = [];
    const transport = posthogTransport('phc_test', { fetch: stubFetch([], true) });
    transport.onNotSent = (_kind, count) => lost.push(count);
    transport.capture({ distinctId: ACCOUNT, event: 'post_unconfirmed', properties: { post_id: POST, network: 'x' }, uuid: eventId('post_unconfirmed', POST), timestamp: new Date() });
    const started = Date.now();
    await transport.shutdown(300);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(lost.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(1);
  });
});
