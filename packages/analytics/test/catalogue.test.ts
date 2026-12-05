import type { Database } from '@builtiz/db';
import { describe, expect, it } from 'vitest';
import { analyticsFromEnv, createAnalytics, delayOf, eventId, EVENTS, fakeTransport, leadTimeOf, PERSON, uuidV5 } from '../src/index.js';

/** The catalogue, the event id and the off switch, with no database: a database a test touches here is a failure. */

const CANARY = 'BUILTIZ-CANARY-7f3a';
const POST = '6f1c2b9e-3d4a-4b5c-8d6e-7f8091a2b3c4';
const ACCOUNT = '0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d';

/** A database handle that fails the test if anything reads it. */
const untouchable = new Proxy({}, { get: () => { throw new Error('the database was read'); } }) as Database;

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
    const canaryEverywhere = (shape: Record<string, unknown>) => Object.fromEntries(Object.keys(shape).map((field) => [field, CANARY]));
    for (const [name, schema] of Object.entries(EVENTS)) {
      for (const field of Object.keys(schema.shape)) {
        const one = schema.shape[field as keyof typeof schema.shape] as { safeParse(v: unknown): { success: boolean } };
        expect(one.safeParse(CANARY).success, `${name}.${field} took free text`).toBe(false);
      }
      expect(schema.safeParse(canaryEverywhere(schema.shape)).success).toBe(false);
    }
    for (const field of Object.keys(PERSON.shape)) {
      const one = PERSON.shape[field as keyof typeof PERSON.shape] as { safeParse(v: unknown): { success: boolean } };
      expect(one.safeParse(CANARY).success, `person.${field} took free text`).toBe(false);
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

describe('a refused event', () => {
  it('never reaches the database or PostHog, never throws, and is logged by name without its values', () => {
    const transport = fakeTransport();
    const lines: string[] = [];
    const analytics = createAnalytics({ transport, log: (line) => lines.push(line) });
    const sneaky = { network: 'x', handle: CANARY } as unknown as { network: 'x' };
    expect(() => analytics.sendEvent(untouchable, ACCOUNT, 'social_account_disconnected', sneaky, { seed: ACCOUNT, at: new Date() })).not.toThrow();
    expect(() => analytics.sendEvent(untouchable, ACCOUNT, 'no_such_event' as 'social_account_disconnected', { network: 'x' }, { seed: ACCOUNT, at: new Date() })).not.toThrow();
    expect(transport.events).toEqual([]);
    expect(lines).toHaveLength(2);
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
