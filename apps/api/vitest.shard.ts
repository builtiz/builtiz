import { readFileSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

/**
 * Splits the test files across CI's parts (`vitest run --shard=N/4`) by how long each took, not by count, so the
 * parts end close together: vitest's own split put the four slowest files in one part (331 s against 47 s).
 * Times come from `test/durations.json` (`node scripts/api-test-durations.mjs <run id>`). A file not listed there
 * counts as the median time, so a new file always lands in exactly one part. Every part computes the same split.
 */
const durations: Record<string, number> = JSON.parse(readFileSync(new URL('./test/durations.json', import.meta.url), 'utf8'));

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)]! : 1;
}

/** Each file goes, slowest first, to the part with the least time so far; ties go to the lower part. */
export function splitByTime(names: string[], count: number, times: Record<string, number> = durations): string[][] {
  const typical = median(Object.values(times));
  const timed = names.map((name) => ({ name, seconds: times[name] ?? typical }));
  timed.sort((a, b) => b.seconds - a.seconds || (a.name < b.name ? -1 : 1));
  const parts: string[][] = Array.from({ length: count }, () => []);
  const loads: number[] = Array.from({ length: count }, () => 0);
  for (const { name, seconds } of timed) {
    const lightest = loads.indexOf(Math.min(...loads));
    parts[lightest]!.push(name);
    loads[lightest]! += seconds;
  }
  return parts;
}

export class DurationSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!;
    const root = this.ctx.config.root;
    const byName = new Map(files.map((spec) => [relative(root, spec.moduleId).split(sep).join('/'), spec]));
    return splitByTime([...byName.keys()], count)[index - 1]!.map((name) => byName.get(name)!);
  }
}
