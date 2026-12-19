import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export function measureWorkerRssMb(pid: number | undefined): number | null {
  if (pid === undefined || !Number.isSafeInteger(pid) || pid <= 0) return null;
  try {
    let rssKib: number;
    if (process.platform === 'linux') {
      const status = readFileSync(`/proc/${pid}/status`, 'utf8');
      rssKib = Number(status.match(/^VmRSS:[ \t]+(\d+)[ \t]+kB$/m)?.[1]);
    } else if (process.platform === 'darwin') {
      // Query just this PID. A worker can exit between sampling and the lookup.
      const rss = execFileSync('/bin/ps', ['-o', 'rss=', '-p', String(pid)], {
        encoding: 'utf8',
        timeout: 1_000,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      rssKib = Number(rss);
    } else {
      return null;
    }
    return Number.isSafeInteger(rssKib) && rssKib > 0 ? Math.round((rssKib / 1024) * 10) / 10 : null;
  } catch {
    return null;
  }
}

type MemorySample = { at: string; workers: readonly { rssMb: number | null }[] };

export function summarizeSoakMemory(samples: readonly MemorySample[], startedAt: number) {
  // The soak uses one worker. Exclude its first ten minutes before estimating the slope.
  const points = samples.flatMap(({ at, workers }) => {
    const elapsed = Date.parse(at) - startedAt;
    const rssMb = workers[0]?.rssMb;
    return Number.isFinite(elapsed) && elapsed > 600_000 && rssMb != null && Number.isFinite(rssMb)
      ? [{ hours: elapsed / 3_600_000, rssMb }]
      : [];
  });
  const rssSamplesAfterWarmup = points.length;
  if (new Set(points.map(({ hours }) => hours)).size < 2) {
    return { rssSlopeMbPerHour: null, rssSamplesAfterWarmup };
  }

  const meanHours = points.reduce((sum, point) => sum + point.hours, 0) / rssSamplesAfterWarmup;
  const meanRss = points.reduce((sum, point) => sum + point.rssMb, 0) / rssSamplesAfterWarmup;
  const crossProduct = points.reduce((sum, point) => sum + (point.hours - meanHours) * (point.rssMb - meanRss), 0);
  const timeVariance = points.reduce((sum, point) => sum + (point.hours - meanHours) ** 2, 0);
  return { rssSlopeMbPerHour: Math.round((crossProduct / timeVariance) * 10) / 10, rssSamplesAfterWarmup };
}
