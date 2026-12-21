import type { IncomingMessage, Server, ServerResponse } from 'node:http';

const SUMMARY_INTERVAL_MS = 60_000;
const HEALTH_POLL = /^\/api\/(?:healthz|readyz|status(?:\/publishing)?)\/?(?:\?|$)/i;

// Approximate nearest-rank percentiles use fixed latency bucket ceilings. The final bucket
// includes every duration above 120 seconds and uses the observed maximum as its ceiling.
const LATENCY_CEILINGS_MS = [
  1, 2, 5, 10, 20, 50, 75, 100, 150, 250, 400, 600, 1_000, 1_500, 2_000,
  3_000, 5_000, 8_000, 12_000, 20_000, 30_000, 45_000, 60_000, 90_000, 120_000, Infinity,
];

export function requestMetrics({
  now = () => performance.timeOrigin + performance.now(),
  monotonicNow = () => performance.now(),
  write = (line: string) => console.info(line),
} = {}) {
  let windowStart = now();
  let requests = 0;
  let failures = 0;
  let maxMs = 0;
  const buckets = new Array<number>(LATENCY_CEILINGS_MS.length).fill(0);

  function record(startedAt: number, failed: boolean): void {
    const milliseconds = Math.max(0, Math.round(monotonicNow() - startedAt));
    const bucket = LATENCY_CEILINGS_MS.findIndex((ceiling) => milliseconds <= ceiling);
    buckets[bucket]! += 1;
    requests += 1;
    if (failed) failures += 1;
    maxMs = Math.max(milliseconds, maxMs);
  }

  function observe(request: IncomingMessage, response: ServerResponse): void {
    // Inspect the URL only to exclude the monitor. No request attributes are stored or logged.
    if (HEALTH_POLL.test(request.url ?? '')) return;
    const startedAt = monotonicNow();
    const finished = () => {
      response.removeListener('close', closed);
      record(startedAt, response.statusCode >= 500 && response.statusCode < 600);
    };
    const closed = () => {
      response.removeListener('finish', finished);
      record(startedAt, true);
    };
    response.once('finish', finished);
    response.once('close', closed);
  }

  function percentile(fraction: number): number {
    const rank = Math.ceil(requests * fraction);
    let count = 0;
    for (const [index, bucket] of buckets.entries()) {
      count += bucket;
      if (count >= rank) return Math.min(LATENCY_CEILINGS_MS[index]!, maxMs);
    }
    return maxMs;
  }

  // Attribute a response to the window in which it finished or disconnected. Timer delays
  // extend the current interval without dropping samples. Idle intervals emit no log line.
  function flush(): void {
    const windowEnd = now();
    const summary = requests === 0 ? undefined : {
      event: 'api_request_summary',
      windowStart: new Date(windowStart).toISOString(),
      windowEnd: new Date(windowEnd).toISOString(),
      requests, failures, p50Ms: percentile(0.5), p95Ms: percentile(0.95), p99Ms: percentile(0.99),
    };
    windowStart = windowEnd;
    requests = failures = maxMs = 0;
    buckets.fill(0);
    if (summary) write(JSON.stringify(summary));
  }

  return { observe, flush };
}

/** Watch the HTTP server before routing, including failures returned by early middleware. */
export function startRequestMetrics(server: Server): () => void {
  const { observe, flush } = requestMetrics();
  server.prependListener('request', observe);
  const timer = setInterval(flush, SUMMARY_INTERVAL_MS).unref();
  return () => {
    clearInterval(timer);
    server.removeListener('request', observe);
    flush();
  };
}
