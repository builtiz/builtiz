import { posts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, PUBLISH_QUEUE, type Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { checkPost, publishPost } from '../src/publisher.js';
import { sweep } from '../src/sweeper.js';
import { forgetEveryone, freshDb, queuedJobs, seedPost, testApp, testDatabaseUrl, waitFor, type TestApp, type TestPerson } from './helpers.js';

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  api = await testApp(handle, queue);
});
beforeEach(async () => {
  await forgetEveryone(handle);
  await handle.pool.query("delete from pgboss.job where name in ('publish-post', 'check-post')");
});
afterAll(async () => {
  await api.close();
  await queue.stop();
  await handle.pool.end();
});
const read = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
async function destination(person: TestPerson, name: string) {
  const [place] = await handle.db.insert(socialAccounts).values({
    accountId: person.accountId, network: 'mastodon', networkAccountId: name, handle: name,
  }).returning();
  return place!.id;
}
async function due(person: TestPerson, place: string, name: string, ageMinutes: number) {
  const post = await seedPost(handle, {
    accountId: person.accountId, socialAccountId: place, network: 'mastodon',
    text: 'Synthetic ' + name, publishAt: new Date(),
  });
  await handle.pool.query('update posts set publish_at = now() - make_interval(mins => $2) where id = $1', [post.id, ageMinutes]);
  return post.id;
}
async function visible(person: TestPerson, id: string) {
  return (await person.agent.get(`/api/posts/${id}`).expect(200)).body;
}
async function assertWake(id: string, lane: string) {
  const { rows } = await handle.pool.query('select now() as at');
  const queued = await queuedJobs(handle, PUBLISH_QUEUE, id);
  expect(queued.every(job => job.lane === lane)).toBe(true);
  expect(queued.some(job => {
    const remaining = job.startAfter.getTime() - new Date(rows[0].at).getTime();
    return remaining >= 10_000 && remaining <= 16_000 && job.state === 'created';
  })).toBe(true);
}

it('does not allocate unusable slots while protected, and allocates independent lanes once under concurrent sweeps', async () => {
  const person = await api.person();
  const otherPerson = await api.person();
  const place = await destination(person, 'private-lane');
  const ownedOther = await destination(person, 'same-owner-different-lane');
  const foreignOther = await destination(otherPerson, 'other-owner-lane');
  const first = await due(person, place, 'first', 3);
  const second = await due(person, place, 'second', 2);
  const third = await due(person, place, 'third', 1);
  const network = new FakeNetwork().next('unknown_unsent');
  const worker = { db: handle.db, queue, network };

  expect(await publishPost(worker, first)).toBe('unconfirmed');
  expect(await checkPost(worker, first)).toBe('failed');
  expect(await visible(person, first)).toMatchObject({ state: 'failed', problem: 'not_found_after_check' });
  expect(await publishPost(worker, second)).toBe('skipped');
  await assertWake(second, place);
  expect(await visible(person, second)).toMatchObject({ state: 'scheduled', waitingForDelivery: true });

  await handle.pool.query("update posts set publish_at = publish_at - interval '11 minutes' where social_account_id = $1", [place]);
  await handle.pool.query("update publish_attempts set armed_at = now() - interval '11 minutes' where post_id = $1", [first]);
  const other1 = await due(person, ownedOther, 'same owner', 13);
  const other2 = await due(otherPerson, foreignOther, 'other owner', 12);
  const [one, two] = await Promise.all([sweep(worker), sweep(worker)]);
  expect(one.spaced + two.spaced).toBe(2);
  for (const post of [second, third]) {
    expect(await read(post)).toMatchObject({ status: 'scheduled', attempts: 0, notBefore: null });
    expect(await visible(person, post)).toMatchObject({ waitingForDelivery: true });
  }
  expect(await publishPost(worker, other1)).toBe('posted');
  expect(await publishPost(worker, other2)).toBe('posted');
  expect(await publishPost(worker, second)).toBe('skipped');
  expect(network.published.map(row => row.postId)).toEqual([other1, other2]);

  await handle.pool.query("update publish_attempts set armed_at = now() - interval '16 minutes' where post_id = $1", [first]);
  expect((await sweep(worker)).spaced).toBe(2);
  const next = await read(second);
  const later = await read(third);
  expect(later.notBefore!.getTime() - next.notBefore!.getTime()).toBe(30 * 60_000);
  expect((await sweep(worker)).spaced).toBe(0);
  for (const [id, slot] of [[second, next.notBefore!], [third, later.notBefore!]] as const) {
    const jobs = await queuedJobs(handle, PUBLISH_QUEUE, id);
    expect(jobs.every(job => job.lane === place)).toBe(true);
    expect(jobs.some(job => job.startAfter.getTime() === slot.getTime())).toBe(true);
  }
  expect(await visible(person, second)).not.toHaveProperty('waitingForDelivery');
  expect(await visible(person, third)).toMatchObject({ rescheduledFor: later.notBefore!.toISOString() });
  expect(await publishPost(worker, third)).toBe('skipped');
  expect(await publishPost(worker, second)).toBe('posted');
  await handle.pool.query(`update posts set publish_at = publish_at - interval '30 minutes 2 seconds',
    not_before = not_before - interval '30 minutes 2 seconds',
    requeued_at = requeued_at - interval '30 minutes 2 seconds' where social_account_id = $1`, [place]);
  expect(await publishPost(worker, third)).toBe('posted');
  expect(network.published.map(row => row.postId)).toEqual([other1, other2, second, third]);
  expect(network.calls).toBe(5);
});

it('keeps already allocated legacy late rows in original order without moving a reserved slot earlier', async () => {
  const person = await api.person();
  const place = await destination(person, 'legacy-repeat-sweep-lane');
  const first = await due(person, place, 'first', 14);
  const second = await due(person, place, 'second', 13);
  const third = await due(person, place, 'third', 12);
  const network = new FakeNetwork().next('unknown_unsent');
  const worker = { db: handle.db, queue, network };
  await handle.pool.query("update posts set not_before = now() - interval '1 minute', requeued_at = now() - interval '2 minutes' where id = $1", [first]);
  expect(await publishPost(worker, first)).toBe('unconfirmed');
  expect(await checkPost(worker, first)).toBe('failed');

  // Existing storage from an earlier deployment: old sweeper assigned these two moments while blocked.
  await handle.pool.query(`update posts set requeued_at = now(), not_before = case when id = $1
      then now() else now() + interval '30 minutes' end where id in ($1, $2)`, [second, third]);
  const secondBefore = await read(second);
  const thirdBefore = await read(third);
  expect(thirdBefore.notBefore!.getTime() - secondBefore.notBefore!.getTime()).toBe(30 * 60_000);
  await advance(place, '11 minutes');
  await handle.pool.query("update publish_attempts set armed_at = now() - interval '11 minutes' where post_id = $1", [first]);
  const expired = await read(second);
  const reservation = await read(third);
  expect((await sweep(worker)).spaced).toBe(0);
  expect((await read(second)).notBefore).toEqual(expired.notBefore);
  expect((await read(third)).notBefore).toEqual(reservation.notBefore);
  expect(await visible(person, second)).toMatchObject({ waitingForDelivery: true });

  await handle.pool.query("update publish_attempts set armed_at = now() - interval '16 minutes' where post_id = $1", [first]);
  expect((await sweep(worker)).spaced).toBe(1);
  const secondAfter = await read(second);
  const thirdAfter = await read(third);
  expect(secondAfter.notBefore!.getTime() - thirdAfter.notBefore!.getTime()).toBe(30 * 60_000);
  expect(thirdAfter.notBefore).toEqual(reservation.notBefore);
  expect(await visible(person, second)).toMatchObject({ rescheduledFor: secondAfter.notBefore!.toISOString() });
  await advance(place, '19 minutes 2 seconds');
  expect(await publishPost(worker, third)).toBe('skipped');
  expect(await visible(person, third)).toMatchObject({ waitingForDelivery: true });
  await assertWake(third, place);
  expect(await publishPost(worker, second)).toBe('skipped');

  // The younger slot expires while waiting for the older reserved slot, then receives its own
  // new moment after the older. Neither row can bypass the other through an obsolete job.
  await advance(place, '11 minutes');
  expect((await sweep(worker)).spaced).toBe(1);
  expect((await read(third)).notBefore!.getTime() - (await read(second)).notBefore!.getTime()).toBe(30 * 60_000);
  expect((await sweep(worker)).spaced).toBe(0);
  await advance(place, '19 minutes');
  expect(await publishPost(worker, second)).toBe('posted');
  expect(await publishPost(worker, third)).toBe('skipped');
  await advance(place, '30 minutes');
  expect(await publishPost(worker, third)).toBe('posted');
  expect(network.published.map(row => row.postId)).toEqual([second, third]);
  expect(network.records(second)).toBe(1);
  expect(network.records(third)).toBe(1);
  expect(network.calls).toBe(3);
});

async function advance(place: string, shift: string) {
  await handle.pool.query(`update posts set publish_at = publish_at - $2::interval,
    requeued_at = requeued_at - $2::interval, not_before = not_before - $2::interval,
    posted_at = posted_at - $2::interval where social_account_id = $1 and status = 'scheduled'`, [place, shift]);
}

it('a future network wait, ordinary user schedule, and older slot beyond the hard cap do not reserve a destination for this exception', async () => {
  const person = await api.person();
  const place = await destination(person, 'independent-waits');
  const networkWait = await due(person, place, 'network wait', 35);
  const beyondCap = await due(person, place, 'future beyond cap', 23 * 60 + 50);
  const userSchedule = await due(person, place, 'future user schedule', -2);
  const younger = await due(person, place, 'eligible assigned', 15);
  await handle.pool.query("update posts set attempts = 1, problem = 'limited', not_before = now() + interval '1 hour' where id = $1", [networkWait]);
  await handle.pool.query("update posts set requeued_at = now() - interval '1 minute', not_before = now() + interval '1 hour' where id = $1", [beyondCap]);
  await handle.pool.query("update posts set requeued_at = now() - interval '1 minute', not_before = now() where id = $1", [younger]);
  const worker = { db: handle.db, queue, network: new FakeNetwork() };
  expect(await visible(person, younger)).not.toHaveProperty('waitingForDelivery');
  expect(await publishPost(worker, younger)).toBe('posted');
  expect(await read(networkWait)).toMatchObject({ status: 'scheduled', attempts: 1, problem: 'limited' });
  expect(await read(userSchedule)).toMatchObject({ status: 'scheduled', attempts: 0 });
  expect(await read(beyondCap)).toMatchObject({ status: 'scheduled', attempts: 0 });
  await handle.pool.query("update posts set publish_at = now() - interval '24 hours 1 minute' where id = $1", [beyondCap]);
  expect((await sweep(worker)).tooLate).toBe(1);
  expect(await read(beyondCap)).toMatchObject({ status: 'on_hold', problem: 'too_late' });
});

it('a later unallocated ordinary post still inside its claim window cannot overtake the overdue unallocated follower after protection expires', async () => {
  const person = await api.person();
  const place = await destination(person, 'mixed-age-lane');
  const first = await due(person, place, 'first', 2);
  const older = await due(person, place, 'older', 1);
  const younger = await due(person, place, 'younger', -7);
  const network = new FakeNetwork().next('unknown_unsent');
  const worker = { db: handle.db, queue, network };
  expect(await publishPost(worker, first)).toBe('unconfirmed');
  expect(await checkPost(worker, first)).toBe('failed');
  await advance(place, '12 minutes');
  await handle.pool.query("update publish_attempts set armed_at = now() - interval '12 minutes' where post_id = $1", [first]);
  expect((await sweep(worker)).spaced).toBe(0);
  expect((await read(older)).notBefore).toBeNull();
  expect(await publishPost(worker, younger)).toBe('skipped');
  await advance(place, '4 minutes');
  await handle.pool.query("update publish_attempts set armed_at = now() - interval '16 minutes' where post_id = $1", [first]);
  // Age of the younger original time is now 9 minutes and the older is still awaiting a sweep.
  expect(await visible(person, younger)).toMatchObject({ state: 'scheduled', waitingForDelivery: true });
  expect(await publishPost(worker, younger)).toBe('skipped');
  expect((await sweep(worker)).spaced).toBe(1);
  expect(await publishPost(worker, older)).toBe('posted');
  expect(await publishPost(worker, younger)).toBe('posted');
  expect(network.published.map(post => post.postId)).toEqual([older, younger]);
});

it('fresh peer reads after a lane-lock wait recognize a slot reallocated after the claim transaction began', async () => {
  const person = await api.person();
  const place = await destination(person, 'lock-wait-lane');
  const older = await due(person, place, 'older', 45);
  const younger = await due(person, place, 'younger', 30);
  // Existing automatic moments: older expired while younger remains eligible.
  await handle.pool.query(`update posts set requeued_at = now() - interval '12 minutes',
    not_before = case when id = $1 then now() - interval '11 minutes' else now() end
    where id in ($1, $2)`, [older, younger]);
  const worker = { db: handle.db, queue, network: new FakeNetwork() };
  const gate = await handle.pool.connect();
  let claim: ReturnType<typeof publishPost> | undefined;
  let originalStart: Date | undefined;
  try {
    await gate.query('begin');
    await gate.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", ['builtiz.publish:' + place]);
    claim = publishPost(worker, younger);
    originalStart = await waitFor(async () => {
      const { rows } = await handle.pool.query(`select min(a.xact_start) as at from pg_locks l
        join pg_stat_activity a on l.pid = a.pid where l.locktype = 'advisory' and not l.granted`);
      return rows[0].at ? new Date(rows[0].at) : undefined;
    }, 3_000, 10);
    expect((await sweep(worker)).spaced).toBe(1);
    const reallocated = await read(older);
    expect(reallocated.requeuedAt!.getTime()).toBeGreaterThan(originalStart.getTime());
    expect(reallocated.notBefore!.getTime()).toBeGreaterThan((await read(younger)).notBefore!.getTime());
    await gate.query('commit');
    expect(await claim).toBe('skipped');
    await assertWake(younger, place);
    expect(await visible(person, younger)).toMatchObject({ state: 'scheduled', waitingForDelivery: true });
  } finally {
    await gate.query('rollback').catch(() => {});
    gate.release();
    await claim?.catch(() => {});
  }
  expect(worker.network.calls).toBe(0);
});

it('fresh arrivals every fifteen minutes remain on time behind an earlier future automatic reservation', async () => {
  const person = await api.person();
  const place = await destination(person, 'sustained-arrivals');
  const reserved = await due(person, place, 'earlier reserved', 35);
  await handle.pool.query("update posts set requeued_at = now() - interval '1 minute', not_before = now() + interval '45 minutes' where id = $1", [reserved]);
  const network = new FakeNetwork();
  const worker = { db: handle.db, queue, network };
  const sent: string[] = [];
  for (let index = 0; index < 3; index += 1) {
    const oldReserved = await read(reserved);
    const fresh = await due(person, place, 'fresh ordinary ' + index, 1);
    expect(await visible(person, fresh)).not.toHaveProperty('waitingForDelivery');
    expect(await publishPost(worker, fresh)).toBe('posted');
    expect((await sweep(worker)).spaced).toBe(0);
    expect((await read(reserved)).notBefore).toEqual(oldReserved.notBefore);
    sent.push(fresh);
    await advance(place, '15 minutes');
  }
  expect(await publishPost(worker, reserved)).toBe('posted');
  expect(network.published.map(row => row.postId)).toEqual([...sent, reserved]);
});

it('a normal arrival yields to an earlier expired moment only until the sweep assigns a future slot', async () => {
  const person = await api.person();
  const place = await destination(person, 'ordinary-sweep-gap');
  const older = await due(person, place, 'expired', 45);
  const reserved = await due(person, place, 'existing reservation', 30);
  const normal = await due(person, place, 'on time', 1);
  await handle.pool.query("update posts set requeued_at = now() - interval '1 minute', not_before = now() + interval '15 minutes' where id = $1", [reserved]);
  const originalReservation = (await read(reserved)).notBefore;
  const worker = { db: handle.db, queue, network: new FakeNetwork() };
  expect(await visible(person, normal)).toMatchObject({ waitingForDelivery: true });
  expect(await publishPost(worker, normal)).toBe('skipped');
  expect((await sweep(worker)).spaced).toBe(1);
  expect((await read(older)).notBefore!.getTime()).toBeGreaterThan(Date.now());
  expect((await read(reserved)).notBefore).toEqual(originalReservation);
  expect(await visible(person, normal)).not.toHaveProperty('waitingForDelivery');
  expect(await publishPost(worker, normal)).toBe('posted');
});

it('protected lanes still allocate expired nonordinary network/backoff waits and retain future network waits', async () => {
  const person = await api.person();
  const place = await destination(person, 'protected-network-retry');
  const first = await due(person, place, 'ambiguous predecessor', 3);
  const ordinary = await due(person, place, 'older ordinary', 2);
  const limited = await due(person, place, 'limited expired', 1);
  const backoff = await due(person, place, 'backoff expired', 1);
  const waiting = await due(person, place, 'network wait future', 1);
  const worker = { db: handle.db, queue, network: new FakeNetwork().next('unknown_unsent') };
  expect(await publishPost(worker, first)).toBe('unconfirmed');
  expect(await checkPost(worker, first)).toBe('failed');
  await advance(place, '12 minutes');
  await handle.pool.query("update publish_attempts set armed_at = now() - interval '12 minutes' where post_id = $1", [first]);
  await handle.pool.query("update posts set attempts=1, not_before=now()-interval '11 minutes', problem = 'limited' where id = $1", [limited]);
  await handle.pool.query("update posts set attempts=1, not_before=now()-interval '11 minutes' where id = $1", [backoff]);
  await handle.pool.query("update posts set attempts=1, not_before=now()+interval '20 minutes', problem='limited' where id = $1", [waiting]);
  const future = await read(waiting);
  expect((await sweep(worker)).spaced).toBe(2);
  expect((await read(limited)).notBefore!.getTime()).toBeGreaterThan(Date.now());
  expect((await read(backoff)).notBefore!.getTime()).toBeGreaterThan(Date.now());
  expect(await read(waiting)).toMatchObject({ notBefore: future.notBefore, problem: 'limited', attempts: 1 });
  expect(await read(ordinary)).toMatchObject({ notBefore: null, attempts: 0, status: 'scheduled' });
  expect(await visible(person, ordinary)).toMatchObject({ waitingForDelivery: true });
  expect(await publishPost(worker, limited)).toBe('skipped');
  expect(worker.network.calls).toBe(1);
});

it.each([false, true])('a normal younger claim recognizes a freshly allocated older slot (threshold crosses: %s)', async (crossesThreshold) => {
  const person = await api.person();
  const place = await destination(person, 'lock-wait-immediate');
  const older = await due(person, place, 'older expired', 14);
  const younger = await due(person, place, 'normal younger', 7);
  const worker = { db: handle.db, queue, network: new FakeNetwork() };
  const gate = await handle.pool.connect();
  let claim: ReturnType<typeof publishPost> | undefined;
  try {
    await gate.query('begin');
    await gate.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", ['builtiz.publish:' + place]);
    claim = publishPost(worker, younger);
    const began = await waitFor(async () => {
      const { rows } = await handle.pool.query(`select min(a.xact_start) as at from pg_locks l
        join pg_stat_activity a on l.pid = a.pid where l.locktype = 'advisory' and not l.granted`);
      return rows[0].at ? new Date(rows[0].at) : undefined;
    }, 3_000, 10);
    if (crossesThreshold) {
      // Put the original time just inside the normal claim window at the captured younger
      // transaction's start, then let the database clock actually cross that boundary.
      await handle.pool.query("update posts set publish_at = $2::timestamptz - interval '10 minutes' + interval '2 milliseconds' where id = $1", [older, began.toISOString()]);
      expect((await read(older)).publishAt.getTime()).toBeGreaterThan(began.getTime() - 10 * 60_000);
      await waitFor(async () => {
        const { rows } = await handle.pool.query("select statement_timestamp() >= publish_at + interval '10 minutes' as late from posts where id = $1", [older]);
        return rows[0].late ? true : undefined;
      }, 2_000, 10);
    }
    expect((await sweep(worker)).spaced).toBe(1);
    const allocated = await read(older);
    const { rows } = await handle.pool.query('select statement_timestamp() as at');
    expect(allocated.notBefore!.getTime()).toBeGreaterThan(began.getTime());
    expect(allocated.notBefore!.getTime()).toBeLessThanOrEqual(new Date(rows[0].at).getTime());
    await gate.query('commit');
    expect(await claim).toBe('skipped');
    expect(await visible(person, younger)).toMatchObject({ state: 'scheduled', waitingForDelivery: true });
  } finally {
    await gate.query('rollback').catch(() => {});
    gate.release();
    await claim?.catch(() => {});
  }
  expect(await publishPost(worker, older)).toBe('posted');
  expect(await publishPost(worker, younger)).toBe('posted');
  expect(worker.network.published.map(row => row.postId)).toEqual([older, younger]);
});
