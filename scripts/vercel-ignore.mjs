#!/usr/bin/env node
// Vercel's ignored build step for the web app (apps/web/vercel.json): skip a build when nothing the web app is
// built from changed since the last deployment of this branch, so a docs-only merge builds nothing.
// Vercel reads the exit code: 0 skips the build, anything else builds. Every doubt builds: no earlier deployment,
// a commit this shallow clone cannot reach, a git error, a crash here. A skipped build can hide a change; an
// extra build costs a minute.
//
// It compares with VERCEL_GIT_PREVIOUS_SHA (the last successful deployment of this project and branch), never with
// the commit before: when two merges land close together Vercel may build only the newer one, and the older one's
// change must still count. Which files matter comes from scripts/deploy-paths.mjs, the list Render's filters use.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const BUILD = 1;
const SKIP = 0;

/** Pure: what to do, given the last deployed commit and the files changed since. `files` is null when unknown. */
export function decide({ previous, files, touchesWeb }) {
  if (!previous) return { build: true, why: 'no earlier deployment of this branch to compare with' };
  if (!/^[0-9a-f]{40}$/.test(previous)) return { build: true, why: 'the last deployed commit is not a commit id' };
  if (files === null) return { build: true, why: 'the changes since the last deployment could not be read' };
  if (files.length === 0) return { build: true, why: 'no file changed since the last deployment (a redeploy)' };
  const changed = files.filter(touchesWeb);
  if (changed.length > 0) return { build: true, why: `${changed.length} changed ${changed.length === 1 ? 'file is' : 'files are'} part of the web app, the first: ${changed[0]}` };
  return { build: false, why: `none of the ${files.length} changed files is part of the web app` };
}

function changedSince(previous) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  try {
    try {
      git('cat-file', '-e', `${previous}^{commit}`);
    } catch {
      // Vercel clones the last 10 commits; an older one is fetched by its id.
      git('fetch', '--depth=1', 'origin', previous);
    }
    // --no-renames: a moved file counts at its old path and its new one.
    return git('diff', '--name-only', '--no-renames', '-z', previous, 'HEAD').split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

async function main() {
  const previous = process.env.VERCEL_GIT_PREVIOUS_SHA ?? '';
  const { touches } = await import('./deploy-paths.mjs');
  const files = /^[0-9a-f]{40}$/.test(previous) ? changedSince(previous) : [];
  const verdict = decide({ previous, files, touchesWeb: (file) => touches('web', file) });
  console.log(`vercel-ignore: ${verdict.build ? 'build' : 'skip'}: ${verdict.why}.`);
  return verdict.build ? BUILD : SKIP;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let code = BUILD;
  try {
    code = await main();
  } catch (error) {
    console.log(`vercel-ignore: build: the check itself failed (${error.message}).`);
  }
  process.exit(code);
}
