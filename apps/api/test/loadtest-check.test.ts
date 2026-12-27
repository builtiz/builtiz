import assert from 'node:assert/strict';
import { test } from 'vitest';
import { check, exactlyOnceHolds, orderHolds } from '../loadtest/check.js';

const now = new Date('2026-12-19T20:00:00Z');
const post = { id: 'a', accountId: 'one', status: 'posted', publishAt: now, postedAt: now };
const receipt = {
  seq: 1, postId: post.id, accountId: post.accountId, receivedAt: now.toISOString(),
  storedAt: now.toISOString(), outcome: 'ok' as const,
};
const evidence = {
  requested: 1, committed: new Map([[post.id, post.accountId]]), scheduleFailed: 0,
  settled: true, allowFailures: false, network: { creates: 1, inFlight: 0, accountOverlaps: 0 },
};
const empty = { creates: 0, inFlight: 0, accountOverlaps: 0 };

test('checks fake storage order and overlaps independently of exactly-once delivery', () => {
  const earlier = { ...post, id: 'b', publishAt: new Date(now.getTime() - 10) };
  const receipts = [receipt, { ...receipt, seq: 2, postId: earlier.id }];
  const two = { ...evidence, requested: 2, committed: new Map([['a', 'one'], ['b', 'one']]), network: { ...empty, creates: 2 } };
  const reversed = check([earlier, post], receipts, now, two);
  assert.ok(exactlyOnceHolds(reversed));
  assert.equal(reversed.outOfOrder, 1);
  assert.equal(orderHolds(reversed), false);
  assert.equal(orderHolds({ ...reversed, allowFailures: true }), false);
  assert.ok(orderHolds(check([post, { ...earlier, publishAt: now }], receipts, now, two)));
  assert.equal(orderHolds(check([post], [receipt], now, { ...evidence, network: { ...evidence.network, accountOverlaps: 1 } })), false);
  assert.equal(exactlyOnceHolds(check([post], [{ ...receipt, seq: 2 }], now, evidence)), false);
  const independent = check([post, { ...earlier, accountId: 'two' }], [receipt, { ...receipts[1]!, accountId: 'two' }], now,
    { ...two, committed: new Map([['a', 'one'], ['b', 'two']]) });
  assert.ok(orderHolds(independent) && exactlyOnceHolds(independent));
});

test('requires a positive workload with every insert committed', () => {
  assert.ok(exactlyOnceHolds(check([post], [receipt], now, evidence)));
  for (const requested of [0, 1]) {
    assert.equal(exactlyOnceHolds(check([], [], now, {
      ...evidence, requested, committed: new Map(), network: empty, scheduleFailed: requested,
    })), false);
  }
  assert.equal(exactlyOnceHolds(check([post], [receipt], now, { ...evidence, requested: 2, scheduleFailed: 1 })), false);
  assert.equal(exactlyOnceHolds(check([], [], now, { ...evidence, network: empty })), false);
});

test('checks post and account identity, even if totals match', () => {
  const replacement = { ...post, id: 'other' };
  const wrongOwner = { ...post, accountId: 'two' };
  assert.equal(exactlyOnceHolds(check([replacement], [{ ...receipt, postId: replacement.id }], now, evidence)), false);
  assert.equal(exactlyOnceHolds(check([wrongOwner], [receipt], now, evidence)), false);
  assert.equal(exactlyOnceHolds(check([post], [{ ...receipt, accountId: 'two' }], now, evidence)), false);
  assert.equal(exactlyOnceHolds(check([post, post], [receipt], now, {
    ...evidence, requested: 2, committed: new Map([['a', 'one'], ['b', 'two']]),
  })), false);
});

test('rejects duplicate, additional or truncated receipts', () => {
  for (const postId of [post.id, 'other', '']) {
    assert.equal(exactlyOnceHolds(check([post], [receipt, { ...receipt, seq: 2, postId }], now, {
      ...evidence, network: { ...empty, creates: 2 },
    })), false);
  }
  assert.equal(exactlyOnceHolds(check([post], [receipt], now, { ...evidence, network: { ...empty, creates: 2 } })), false);
});

test('a timeout or in-flight request invalidates a seemingly complete run', () => {
  assert.equal(exactlyOnceHolds(check([post], [receipt], now, { ...evidence, settled: false })), false);
  assert.equal(exactlyOnceHolds(check([post], [receipt], now, { ...evidence, network: { ...empty, creates: 1, inFlight: 1 } })), false);
});

test('only fault scenarios permit failure without a send', () => {
  const failed = { ...post, status: 'failed', postedAt: null };
  const faults = { ...evidence, allowFailures: true };
  assert.equal(exactlyOnceHolds(check([failed], [], now, { ...evidence, network: empty })), false);
  assert.ok(exactlyOnceHolds(check([failed], [], now, { ...faults, network: empty })));
  assert.equal(exactlyOnceHolds(check([failed], [receipt], now, faults)), false);
  assert.equal(exactlyOnceHolds(check([post], [], now, { ...faults, network: empty })), false);
});
