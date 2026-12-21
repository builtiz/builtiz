import assert from 'node:assert/strict';
import { test } from 'vitest';
import { measureWorkerRssMb, summarizeSoakMemory } from '../loadtest/worker-memory.js';

const start = Date.parse('2026-12-19T18:00:00Z');
function sample(minutes: number, rssMb: number | null) {
  return { at: new Date(start + minutes * 60_000).toISOString(), workers: [{ rssMb }] };
}

test.skipIf(!['darwin', 'linux'].includes(process.platform))('measures the memory of this process', () => {
  const rssMb = measureWorkerRssMb(process.pid);
  assert.ok(rssMb !== null && rssMb > 0);
});

test('rejects absent and invalid process IDs', () => {
  for (const pid of [undefined, -1, 0, 1.5, NaN, Infinity]) {
    assert.equal(measureWorkerRssMb(pid), null);
  }
});

test('reports an inconclusive slope with no usable post-warm-up samples', () => {
  assert.deepEqual(summarizeSoakMemory([sample(3, 90), sample(10, 91), sample(20, null)], start), {
    rssSlopeMbPerHour: null,
    rssSamplesAfterWarmup: 0,
  });
});

test('requires valid samples at two distinct times', () => {
  assert.equal(summarizeSoakMemory([sample(15, 90)], start).rssSlopeMbPerHour, null);
  assert.equal(summarizeSoakMemory([sample(15, 90), sample(15, 90)], start).rssSlopeMbPerHour, null);
});

test('preserves a measured zero slope and computes a nonzero slope per hour', () => {
  assert.deepEqual(summarizeSoakMemory([sample(3, 80), sample(15, 90), sample(45, 90)], start), {
    rssSlopeMbPerHour: 0,
    rssSamplesAfterWarmup: 2,
  });
  assert.equal(summarizeSoakMemory([sample(15, 90), sample(45, 92)], start).rssSlopeMbPerHour, 4);
});
