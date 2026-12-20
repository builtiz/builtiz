import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { observeDuring, summarizeObservations } from '../loadtest/soak-observations.js';

function sample(at: number, backlog = 0) {
  return {
    at: new Date(at).toISOString(),
    workers: [{ pid: 12, alive: true, rssMb: 80 }],
    readyBacklog: { n: backlog, startedAt: at - 1, finishedAt: at, databaseAt: at },
    connections: [
      { app: 'builtiz-worker', n: 1 }, { app: 'builtiz-worker', n: 2 },
      { app: 'builtiz-worker-queue', n: 4 }, { app: 'builtiz-api', n: 11 },
    ],
  };
}

test('samples slow scheduling and drain serially and persists a final observation', async () => {
  vi.useFakeTimers({ now: 0 });
  try {
    const at: number[] = [];
    const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    const result = observeDuring(1000, async () => {
      at.push(Date.now());
      await delay(1300);
    }, async () => {
      await delay(2600);
      await delay(2150);
      return 'settled';
    });
    await vi.runAllTimersAsync();
    assert.equal(await result, 'settled');
    assert.ok(at.length >= 3);
    assert.ok(at.at(-1)! >= 4750);
    assert.ok(at.every((t, i) => !i || t - at[i - 1]! >= 1300));
    assert.equal(vi.getTimerCount(), 0);
  } finally {
    vi.useRealTimers();
  }
});

test('rejects invalid cadence before starting work and propagates failed writes', async () => {
  for (const interval of [0, -1, NaN, Infinity]) {
    await assert.rejects(observeDuring(interval, async () => {}, async () => assert.fail()), /interval/);
  }
  await assert.rejects(observeDuring(1000, async () => { throw new Error('disk full'); }, async () => {}), /disk full/);
});

test('observes only completed queries after the last due post, within two minutes', () => {
  const burst = { lastDue: 10_000, scheduledAt: 100, count: 200, failed: 0 };
  const rows = [sample(9999), sample(10_001, 4), sample(130_000)];
  const boundary = summarizeObservations(rows, [burst], 0, 130_000);
  assert.equal(boundary.bursts[0]?.drainMs, 120_000);
  const straddling = { ...sample(10_002), readyBacklog: { n: 0, startedAt: 9999, finishedAt: 10_002, databaseAt: 10_001 } };
  const missing = summarizeObservations([straddling, sample(130_001)], [burst], 0, 130_001);
  assert.equal(missing.bursts[0]?.drainMs, null);
  const skewed = { ...sample(12_000), readyBacklog: { ...sample(12_000).readyBacklog, databaseAt: 9999 } };
  assert.equal(summarizeObservations([skewed], [burst], 0, 13_000).bursts[0]?.drainMs, null);
  assert.equal(summarizeObservations(rows, [{ ...burst, failed: 1 }], 0, 130_000).bursts[0]?.drainMs, null);
  const late = summarizeObservations([sample(12_000)], [{ ...burst, scheduledAt: 13_000 }], 0, 13_000);
  assert.equal(late.bursts[0]?.drainMs, null);
});

test('separates worker pools and exposes missing observations and coverage gaps', () => {
  const gap = { ...sample(4000), readyBacklog: null, connections: null, workers: [{ pid: 12, alive: false, rssMb: null }] };
  const result = summarizeObservations([sample(1000), gap, sample(31_000)], [], 0, 34_000);
  assert.equal(result.maxGapMs, 27_000);
  assert.equal(result.workerPool.peak, 3);
  assert.equal(result.queuePool.peak, 4);
  assert.equal(result.workerPool.missing, 1);
  assert.equal(result.workerUnavailable, 1);
  assert.equal(result.missingRss, 1);
  assert.equal(result.missingBacklog, 1);
  const empty = summarizeObservations([{ ...sample(1000), connections: [] }], [], 0, 60_000);
  assert.equal(empty.maxGapMs, 59_000);
  assert.equal(empty.queuePool.peak, null);
  assert.equal(empty.workerPool.peak, null);
});
