/** Keep one observation in progress at most, independent of scheduling and settlement. */
export async function observeDuring<T>(intervalMs: number, record: () => Promise<void>, work: () => Promise<T>): Promise<T> {
  if (!Number.isFinite(intervalMs) || intervalMs < 1 || intervalMs > 2_147_483_647) throw new Error('Invalid sample interval');
  let done = false;
  let wake: (() => void) | undefined;
  async function observe() {
    while (!done) {
      const started = Date.now();
      await record();
      if (done) return;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.max(1, intervalMs - (Date.now() - started)));
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      wake = undefined;
    }
  }
  const [, result] = await Promise.all([observe(), work().finally(() => {
    done = true;
    wake?.();
  })]);
  await record();
  return result;
}

type Observation = {
  at: string;
  workers: readonly { pid?: number; alive: boolean; rssMb: number | null }[];
  readyBacklog: { n: number; startedAt: number; finishedAt: number; databaseAt: number } | null;
  connections: readonly { app: string; n: number }[] | null;
};

export type Burst = { lastDue: number; scheduledAt: number; count: number; failed: number };

function pool(samples: Observation[], app: string) {
  const counts = samples.flatMap(({ connections }) => {
    const rows = connections?.filter((row) => row.app === app);
    return rows?.length ? [rows.reduce((n, row) => n + row.n, 0)] : [];
  });
  return {
    first: counts[0] ?? null,
    last: counts.at(-1) ?? null,
    peak: counts.length ? counts.reduce((a, b) => Math.max(a, b)) : null,
    missing: samples.length - counts.length,
  };
}

/** Descriptive evidence only. No sample is proof of what happened between observations. */
export function summarizeObservations(samples: Observation[], bursts: Burst[], start: number, end: number) {
  let previous = start;
  let maxGapMs = 0;
  for (const s of samples) {
    const at = Date.parse(s.at);
    maxGapMs = Math.max(maxGapMs, at - previous);
    previous = at;
  }
  return {
    start, end, samples: samples.length,
    maxGapMs: Math.max(maxGapMs, end - previous),
    workerUnavailable: samples.filter((s) => !s.workers[0]?.alive).length,
    missingRss: samples.filter((s) => s.workers[0]?.rssMb == null).length,
    missingBacklog: samples.filter((s) => !s.readyBacklog).length,
    workerPool: pool(samples, 'builtiz-worker'),
    queuePool: pool(samples, 'builtiz-worker-queue'),
    bursts: bursts.map((burst) => {
      const deadline = burst.lastDue + 120_000;
      const zero = samples.find(({ readyBacklog: q }) =>
        burst.failed === 0 && burst.scheduledAt <= burst.lastDue && q && q.n === 0 &&
        q.startedAt >= burst.lastDue && q.finishedAt <= deadline &&
        q.databaseAt >= burst.lastDue && q.databaseAt <= deadline,
      )?.readyBacklog;
      return { ...burst, drainMs: zero ? zero.finishedAt - burst.lastDue : null };
    }),
  };
}
