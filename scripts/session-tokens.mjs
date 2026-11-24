#!/usr/bin/env node
// Measures one Claude Code session's token use from its transcript, for the token log (docs/slice-recipe.md,
// "Token log"). Prints counts only, never message text.
//
//   node scripts/session-tokens.mjs            the newest session of the folder it runs in
//   node scripts/session-tokens.mjs <file>     a transcript (.jsonl) by path
//
// Each model call is counted once: a reply split over several transcript lines shares one message id.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

function newestTranscript() {
  const dir = join(homedir(), '.claude', 'projects', process.cwd().replace(/[/.]/g, '-'));
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => ({ f: join(dir, f), t: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  if (!files.length) throw new Error(`no transcript in ${dir}`);
  return files[0].f;
}

const file = process.argv[2] ?? newestTranscript();
const calls = new Map();
const tools = {};
let agents = 0;
let compactions = 0;
let bigResults = 0;
let bigChars = 0;
let first = null;
let last = null;
for (const line of readFileSync(file, 'utf8').split('\n')) {
  if (!line) continue;
  let row;
  try {
    row = JSON.parse(line);
  } catch {
    continue;
  }
  if (row.timestamp) {
    first ??= row.timestamp;
    last = row.timestamp;
  }
  if (row.isCompactSummary) compactions += 1;
  const content = Array.isArray(row.message?.content) ? row.message.content : [];
  if (row.type === 'assistant') {
    if (row.message?.usage) calls.set(row.message.id ?? row.uuid, row.message.usage);
    for (const block of content) {
      if (block.type !== 'tool_use') continue;
      tools[block.name] = (tools[block.name] ?? 0) + 1;
      if (block.name === 'Agent') agents += 1;
    }
  }
  if (row.type === 'user') {
    for (const block of content) {
      if (block.type !== 'tool_result') continue;
      const size = JSON.stringify(block.content ?? '').length;
      if (size > 20_000) {
        bigResults += 1;
        bigChars += size;
      }
    }
  }
}

const usage = [...calls.values()];
const sum = (key) => usage.reduce((n, u) => n + (u[key] ?? 0), 0);
const contexts = usage.map((u) => (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0));
const sorted = [...contexts].sort((a, b) => a - b);
const thousands = (n) => `${Math.round(n / 1000)}K`;
const millions = (n) => `${(n / 1e6).toFixed(1)}M`;
const topTools = Object.entries(tools)
  .sort((a, b) => b[1] - a[1])
  .slice(0, 6)
  .map(([name, n]) => `${name.split('__').pop()} ${n}`)
  .join(', ');

const result = {
  steps: usage.length,
  minutes: first && last ? Math.round((Date.parse(last) - Date.parse(first)) / 60_000) : 0,
  reread: sum('cache_read_input_tokens'),
  written: sum('cache_creation_input_tokens'),
  output: sum('output_tokens'),
  contextStart: contexts[0] ?? 0,
  contextMedian: sorted[Math.floor(sorted.length / 2)] ?? 0,
  contextMax: sorted.at(-1) ?? 0,
  compactions,
  agents,
  bigResults,
  bigChars,
  tools: topTools,
};
console.log(
  [
    `steps ${result.steps} over ${result.minutes} min, compactions ${compactions}, agents ${agents}`,
    `re-read ${millions(result.reread)}, written ${millions(result.written)}, output ${thousands(result.output)}`,
    `context: start ${thousands(result.contextStart)}, median ${thousands(result.contextMedian)}, max ${thousands(result.contextMax)}`,
    `tool results over 20K characters: ${bigResults} (${thousands(bigChars)} characters)`,
    `tools: ${topTools}`,
  ].join('\n'),
);
console.log(JSON.stringify(result));
