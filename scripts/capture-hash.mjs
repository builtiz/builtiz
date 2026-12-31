// The hash that ties a picture of the app to the files that draw it (apps/web/lib/site-captures.json): its own
// sources and the shared ones, by path and content, in a fixed order. Shared by the capture job and the check.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

export function sourcesHash(capture, shared, root = '') {
  const files = [...new Set([...shared, ...capture.sources])].sort();
  const hash = createHash('sha256');
  for (const file of files) {
    if (!existsSync(`${root}${file}`)) throw new Error(`${file} is listed for the picture "${capture.id}" and does not exist: fix apps/web/lib/site-captures.json.`);
    hash.update(`${file}\n`);
    hash.update(readFileSync(`${root}${file}`));
  }
  return hash.digest('hex');
}

/** The hash of one file's bytes: the picture a `.json` was written for. */
export function fileHash(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export { withCaptureSources } from '../apps/web/lib/capture-sources.mjs';
