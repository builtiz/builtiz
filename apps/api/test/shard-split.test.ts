import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { splitByTime } from '../vitest.shard.ts';

// CI runs the API's tests in four parts split by measured time; a file dropped or run twice would go unseen.
describe('splitting the test files across CI parts', () => {
  const files = readdirSync(new URL('.', import.meta.url))
    .filter((name) => name.endsWith('.test.ts'))
    .map((name) => `test/${name}`);

  it('puts every test file in exactly one part', () => {
    const parts = splitByTime(files, 4);
    expect(parts).toHaveLength(4);
    expect(parts.flat().sort()).toEqual([...files].sort());
    for (const part of parts) expect(part.length).toBeGreaterThan(0);
  });

  it('places a file with no measured time too, once', () => {
    const parts = splitByTime([...files, 'test/brand-new.test.ts'], 4);
    expect(parts.flat().filter((name) => name === 'test/brand-new.test.ts')).toHaveLength(1);
  });

  it('gives the same split every time, whatever order the files come in', () => {
    expect(splitByTime([...files].reverse(), 4)).toEqual(splitByTime(files, 4));
  });

  it('sends each file, slowest first, to the part with the least time so far', () => {
    const times = { 'a.test.ts': 10, 'b.test.ts': 6, 'c.test.ts': 5, 'd.test.ts': 4 };
    // a (10) to part 1; b (6) and c (5) to part 2, which then has 11; d (4) to part 1, which has 10.
    expect(splitByTime(Object.keys(times), 2, times)).toEqual([
      ['a.test.ts', 'd.test.ts'],
      ['b.test.ts', 'c.test.ts'],
    ]);
  });
});
