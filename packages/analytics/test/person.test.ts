import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DELETE_BATCH, deleterFromEnv, IN_FLIGHT_MS, posthogDeleter } from '../src/index.js';
import { startPostHogStandIn, type PostHogStandIn } from '../src/testing.js';

/**
 * Deleting at PostHog (stress case 12), against a stand-in PostHog over real HTTP. The key here is made up and
 * shaped like no real one.
 */

const KEY = 'test-personal-key';
const ADA = '0b6f3c52-8a4e-4d1b-9a77-2f1e6c3d5b10';
let stand: PostHogStandIn;

beforeAll(async () => {
  stand = await startPostHogStandIn();
});
afterAll(async () => {
  await stand.close();
});
beforeEach(() => {
  stand.received.length = 0;
  stand.deleteAnswer = { status: 202 };
});

const deleter = () => posthogDeleter({ key: KEY, projectId: '12345', apiHost: stand.url });

describe('deleterFromEnv', () => {
  it('is off without POSTHOG_KEY, whatever else is set', () => {
    expect(deleterFromEnv({ POSTHOG_PERSONAL_API_KEY: KEY, POSTHOG_PROJECT_ID: '1' })).toEqual({ kind: 'off' });
    expect(deleterFromEnv({ POSTHOG_KEY: '  ' })).toEqual({ kind: 'off' });
  });

  it('names what is missing when POSTHOG_KEY is set without the personal key or a project number', () => {
    expect(deleterFromEnv({ POSTHOG_KEY: 'project-key' })).toEqual({ kind: 'missing', names: ['POSTHOG_PERSONAL_API_KEY', 'POSTHOG_PROJECT_ID'] });
    expect(deleterFromEnv({ POSTHOG_KEY: 'project-key', POSTHOG_PERSONAL_API_KEY: KEY, POSTHOG_PROJECT_ID: '12/../34' })).toEqual({ kind: 'missing', names: ['POSTHOG_PROJECT_ID'] });
    expect(deleterFromEnv({ POSTHOG_KEY: 'project-key', POSTHOG_PERSONAL_API_KEY: KEY, POSTHOG_PROJECT_ID: '12345' }).kind).toBe('on');
  });
});

describe('posthogDeleter', () => {
  it('makes one bulk delete by distinct id, with the events and recordings, in the project, with the personal key', async () => {
    expect(await deleter().deletePersons([ADA])).toEqual({ deleted: true });
    expect(stand.received).toEqual([
      { kind: 'delete', projectId: '12345', distinctIds: [ADA], deleteEvents: true, deleteRecordings: true, authorization: `Bearer ${KEY}` },
    ]);
  });

  it('counts an id PostHog never saw as deleted: there is nothing to delete', async () => {
    stand.deleteAnswer = { status: 202, body: { persons_found: 0, persons_deleted: 0, persons_queued_for_deletion: 0, events_queued_for_deletion: true, recordings_queued_for_deletion: true } };
    expect(await deleter().deletePersons([ADA])).toEqual({ deleted: true });
  });

  it('says why in a word when PostHog refuses, never with its answer', async () => {
    stand.deleteAnswer = { status: 403, body: { detail: 'secret detail' } };
    expect(await deleter().deletePersons([ADA])).toEqual({ deleted: false, kind: 'HTTP 403' });
    stand.deleteAnswer = { status: 202, raw: '<html>busy</html>' };
    expect(await deleter().deletePersons([ADA])).toEqual({ deleted: false, kind: 'unreadable answer' });
    stand.deleteAnswer = { status: 202, body: { deletion_errors: 'oops' } };
    expect(await deleter().deletePersons([ADA])).toEqual({ deleted: false, kind: 'unreadable answer' });
  });

  it('fails on a person PostHog lists as not deleted, but not on its own bookkeeping steps', async () => {
    stand.deleteAnswer = { status: 202, body: { deletion_errors: [{ person_uuid: 'p', step: 'log_activity' }, { person_uuid: 'q', step: 'publish_clickhouse_tombstone' }] } };
    expect(await deleter().deletePersons([ADA])).toEqual({ deleted: true });
    stand.deleteAnswer = { status: 202, body: { deletion_errors: [{ person_uuid: 'p', step: 'delete_person' }] } };
    expect(await deleter().deletePersons([ADA])).toEqual({ deleted: false, kind: '1 not deleted' });
  });

  it('gives up on a call PostHog never answers, and says so', async () => {
    stand.deleteAnswer = 'hang';
    const slow = posthogDeleter({ key: KEY, projectId: '1', apiHost: stand.url, timeoutMs: 200 });
    expect(await slow.deletePersons([ADA])).toEqual({ deleted: false, kind: 'TimeoutError' });
  });

  it('takes only an object as a yes', async () => {
    for (const body of [null, [], 7]) {
      stand.deleteAnswer = { status: 202, body };
      expect(await deleter().deletePersons([ADA])).toEqual({ deleted: false, kind: 'unreadable answer' });
    }
  });

  it('never throws when PostHog cannot be reached', async () => {
    const unreachable = posthogDeleter({ key: KEY, projectId: '1', apiHost: 'http://127.0.0.1:9' });
    const result = await unreachable.deletePersons([ADA]);
    expect(result.deleted).toBe(false);
  });

  it(`asks at most ${DELETE_BATCH} ids at a time`, async () => {
    const ids = Array.from({ length: DELETE_BATCH + 1 }, (_, n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`);
    expect(await deleter().deletePersons(ids)).toEqual({ deleted: true });
    expect(stand.received.map((call) => (call.kind === 'delete' ? call.distinctIds.length : 0))).toEqual([DELETE_BATCH, 1]);
  });
});


describe('IN_FLIGHT_MS', () => {
  it('is the 60 seconds the runbook and the architecture say', () => {
    expect(IN_FLIGHT_MS).toBe(60_000);
  });
});
