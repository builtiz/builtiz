#!/usr/bin/env node
// Fails when a file that draws a screen the public pages show has changed since its picture was taken. Each picture
// has a `.json` beside it (written by `pnpm --filter @builtiz/e2e captures`) with the hash of its sources at the time
// and the hash of the picture written; the list is apps/web/lib/site-captures.json. Needs no git history: it compares
// what is in the tree.
import { existsSync, readFileSync } from 'node:fs';
import { fileHash, sourcesHash } from './capture-hash.mjs';

const { sharedSources, captures } = JSON.parse(readFileSync('apps/web/lib/site-captures.json', 'utf8'));
let problems = 0;
const fail = (message) => {
  console.error(`error    ${message}`);
  problems += 1;
};
for (const capture of captures) {
  const sidecar = `${capture.file}.json`;
  if (!existsSync(capture.file) || !existsSync(sidecar)) {
    fail(`${capture.file}: the picture "${capture.id}" or its .json is missing. Run: pnpm --filter @builtiz/e2e captures`);
    continue;
  }
  let now;
  try {
    now = sourcesHash(capture, sharedSources);
  } catch (error) {
    fail(error.message);
    continue;
  }
  const taken = JSON.parse(readFileSync(sidecar, 'utf8'));
  if (taken.sources !== now) fail(`the files that draw "${capture.id}" changed since its picture was taken. Run: pnpm --filter @builtiz/e2e captures, then commit ${capture.file} and its .json`);
  // The picture itself is the one the capture job wrote with this .json: a picture swapped or edited by hand, or a .json
  // copied without its picture, fails too.
  else if (taken.webp !== fileHash(capture.file)) fail(`${capture.file} is not the picture its .json was written for. Run: pnpm --filter @builtiz/e2e captures, then commit ${capture.file} and its .json`);
}
console.log(`check-captures: ${problems} ${problems === 1 ? 'error' : 'errors'}, ${captures.length} pictures.`);
process.exit(problems > 0 ? 1 : 0);
