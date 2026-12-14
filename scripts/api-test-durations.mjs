#!/usr/bin/env node
// Writes apps/api/test/durations.json: how long each API test file took in a CI run, read from that run's log.
// CI's api-tests parts split the files by these times (apps/api/vitest.shard.ts), so each part takes about as long.
// Run it when a part runs much longer than the others: node scripts/api-test-durations.mjs <run id>
// (the run id is in the run's address: github.com/<repo>/actions/runs/<run id>). Needs the gh command, signed in.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const run = process.argv[2];
if (!/^\d+$/.test(run ?? '')) {
  console.error('Usage: node scripts/api-test-durations.mjs <run id>');
  process.exit(1);
}

const log = execFileSync('gh', ['run', 'view', run, '--log'], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
const durations = {};
for (const line of log.split('\n')) {
  if (!line.startsWith('api-tests (part')) continue;
  // vitest's line for a finished file: "✓ test/x.test.ts (12 tests | 1 skipped) 3456ms", colours stripped first
  // (gh prints them as the escape character, or as the text "^[").
  const plain = line.replace(/(\u001b|\^\[)\[[0-9;]*m/g, '');
  const match = /[✓❯×] (test\/\S+\.test\.ts) \([^)]*\) (\d+)ms/.exec(plain);
  if (match) durations[match[1]] = Math.round(Number(match[2]) / 100) / 10;
}

const files = Object.keys(durations).sort();
if (files.length === 0) {
  console.error(`No API test file times in run ${run}: is it a CI run with api-tests parts that finished?`);
  process.exit(1);
}
const sorted = Object.fromEntries(files.map((file) => [file, durations[file]]));
writeFileSync(new URL('../apps/api/test/durations.json', import.meta.url), `${JSON.stringify(sorted, null, 2)}\n`);
const total = files.reduce((sum, file) => sum + durations[file], 0);
console.log(`apps/api/test/durations.json: ${files.length} files, ${Math.round(total)} s in all, from run ${run}`);
