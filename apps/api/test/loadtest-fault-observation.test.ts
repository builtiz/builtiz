import type { DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { check, exactlyOnceHolds } from '../loadtest/check.ts';
import { observeFaultAfterDeadline, readFaultDeadline, validateFaultObservationSeconds } from '../loadtest/fault-observation.ts';
import { freshDb, seedPost, testDatabaseUrl } from './helpers.js';

test('diagnostic observation is opt-in and bounded from the original deadline', async () => {
  expect(validateFaultObservationSeconds(0)).toBe(0);
  expect(validateFaultObservationSeconds(3600)).toBe(3600);
  for (const invalid of [-1, 3601, 0.5, Infinity, NaN]) {
    expect(() => validateFaultObservationSeconds(invalid)).toThrow();
  }
  const deadline = 1000;
  const failure = { at: 1200, confirmed: false };
  const snapshot = vi.fn(async () => ({ dueWaiting: 2 }));
  const settle = vi.fn(async () => ({ at: 2500, confirmed: true }));
  expect(await observeFaultAfterDeadline(failure, deadline, 0, snapshot, settle)).toBeNull();
  expect(await observeFaultAfterDeadline({ at: 900, confirmed: true }, deadline, 10, snapshot, settle)).toBeNull();
  expect(snapshot).not.toHaveBeenCalled();
  expect(settle).not.toHaveBeenCalled();
  expect(await observeFaultAfterDeadline(failure, deadline, 10, snapshot, settle)).toEqual({
    state: { dueWaiting: 2 }, originalSettlement: failure, observationDeadline: 11000, finalSettlement: { at: 2500, confirmed: true },
  });
  expect(snapshot).toHaveBeenCalledTimes(1);
  expect(settle).toHaveBeenCalledWith(11000);
  expect(failure.confirmed).toBe(false);
  const posts = [{ id: 'synthetic', accountId: 'lane', publishAt: new Date(0), postedAt: null, status: 'failed' }];
  const evidence = {
    requested: 1, committed: new Map([['synthetic', 'lane']]), scheduleFailed: 0,
    allowFailures: true, network: { creates: 0, inFlight: 0, accountOverlaps: 0 },
  };
  expect(exactlyOnceHolds(check(posts, [], new Date(2500), { ...evidence, settled: failure.confirmed }))).toBe(false);
  expect(exactlyOnceHolds(check(posts, [], new Date(2500), { ...evidence, settled: true }))).toBe(true);
});

let handle: DbHandle;
let queue: Queue;
beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
});
afterAll(async () => {
  await queue?.stop();
  await handle?.pool.end();
});

test('captures chained protected waits and excludes an unrelated lane and misleading wakeup', async () => {
  const tag = 'loadtest fault-diagnostic';
  const { rows } = await handle.pool.query<{ at: Date }>('select now() as at');
  const now = rows[0]!.at.getTime();
  const first = await seedPost(handle, { text: tag + ' 1', publishAt: new Date(now - 720_000), status: 'failed' });
  const second = await seedPost(handle, { text: tag + ' 2', publishAt: new Date(now - 700_000), accountId: first.accountId });
  const third = await seedPost(handle, { text: tag + ' 3', publishAt: new Date(now - 680_000), accountId: first.accountId });
  const unrelated = await seedPost(handle, { text: tag + ' 4', publishAt: new Date(now - 680_000) });

  const ambiguousAttempt = (id: string) => handle.pool.query(
    "insert into publish_attempts(post_id, phase, outcome, armed_at) values ($1, 'done', 'unknown', now() - interval '5 minutes')",
    [id],
  );
  await ambiguousAttempt(first.id);
  await queue.schedulePublish(second.id, first.accountId, new Date(now + 15_000));
  await queue.schedulePublish(third.id, first.accountId, new Date(now + 15_000));
  // A job for a different lane is not evidence that the scheduled follower will wake.
  await queue.schedulePublish(unrelated.id, first.accountId, new Date(now + 15_000));

  const initial = await readFaultDeadline(handle, tag, now);
  expect(initial.byStatus).toEqual({ failed: 1, scheduled: 3 });
  expect(initial).toMatchObject({ dueWaiting: 3, protected: 2, protectedWithWake: 2, withWake: 2, earlierEligible: 1, withoutPeer: 1, activePeer: 0 });
  const secondRow = initial.waiting.find((row) => row.id === second.id)!;
  expect(Date.parse(secondRow.protectedUntil!)).toBeGreaterThan(now + 590_000);
  expect(Date.parse(secondRow.wakeAt!)).toBeGreaterThan(now);
  expect(initial.waiting.find((row) => row.id === unrelated.id)).toMatchObject({ protectedUntil: null, wakeAt: null, earlierEligible: false });

  // First protection expires, then the next attempt in the same lane is ambiguous.
  await handle.pool.query("update publish_attempts set armed_at = now() - interval '16 minutes' where post_id = $1", [first.id]);
  await handle.pool.query("update posts set status = 'failed' where id = $1", [second.id]);
  await ambiguousAttempt(second.id);
  const following = await readFaultDeadline(handle, tag, now);
  expect(following.byStatus).toEqual({ failed: 2, scheduled: 2 });
  expect(following).toMatchObject({ dueWaiting: 2, protected: 1, protectedWithWake: 1, earlierEligible: 0, withoutPeer: 1, withWake: 1 });
  expect(following.waiting.find((row) => row.id === third.id)?.protectedUntil).not.toBeNull();
  await handle.pool.query("update publish_attempts set armed_at = now() - interval '16 minutes' where post_id = $1", [second.id]);
  const expired = await readFaultDeadline(handle, tag, now);
  expect(expired).toMatchObject({ protected: 0, protectedWithWake: 0, withoutPeer: 2, withWake: 1 });
});
