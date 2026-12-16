#!/usr/bin/env node
// Fails when the founder's name appears where the repo goes public: tracked files (their text, their path, and the
// metadata inside images and other binary files), and, with --commits <range>, commit messages, plus the pull
// request's title when PR_TITLE is set. Docs, code and research notes say "the founder" or "Builtiz" instead
// (docs/public-repo.md). `pnpm check:copy` runs it on the files; CI also runs it on the pull request's commits.
//
// The blocked words are in no file here. They come from BLOCKED_NAMES (comma-separated; in CI, the Actions secret of
// that name), or on a local run from the ignored file `.check-names.local` at the repo's root (one word per line).
// With no words the check cannot look, and says so: "skipped" on a local run, a warning on a pull request from a fork
// or one Dependabot opened (GitHub passes neither any secret), a failure anywhere else in CI. Matching ignores case. Only third-party licence
// texts are skipped: a file named LICENSE, LICENCE, COPYING or NOTICE, with no extension or .txt or .md, at the root or
// in a `licenses` or `licences` folder. A file such as notice.tsx is scanned. A tracked link is read as the text it
// points at, which is what git keeps, and never followed. It reads the whole repo from any folder inside it, and fails
// when git lists no files. Known limit: a word written with look-alike or zero-width letters is not found.
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const LOCAL_FILE = '.check-names.local';
const LICENCE_NAME = /^(LICEN[CS]E|COPYING|NOTICE)(\.(txt|md))?$/i;

/** True for a third-party licence text: its name, at the root or inside a licences folder. */
export function isLicenceText(path) {
  const parts = path.split('/');
  const name = parts.at(-1);
  if (!LICENCE_NAME.test(name)) return false;
  return parts.length === 1 || parts.slice(0, -1).some((folder) => /^licen[cs]es$/i.test(folder));
}

/** The words in a list: split at commas and line ends, with spaces and empty entries dropped. */
function wordsIn(text) {
  return text.split(/[,\r\n]/).map((word) => word.trim()).filter(Boolean);
}

/**
 * The blocked words: BLOCKED_NAMES, else the local file at the repo's root. In CI only the secret counts, so a missing
 * secret is never papered over by a file someone committed.
 */
export function blockedNames({ env = process.env, inCi = false, root = '.' } = {}) {
  const fromEnv = wordsIn(env.BLOCKED_NAMES ?? '');
  if (fromEnv.length > 0 || inCi) return fromEnv;
  try {
    return wordsIn(readFileSync(join(root, LOCAL_FILE), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

/** Dependabot's own login. A pull request's author is who opened it, which only GitHub sets. */
export const DEPENDABOT = 'dependabot[bot]';

/**
 * What to do when there are no blocked words to look for. GitHub passes no Actions secret to a pull request from a
 * fork or one Dependabot opened, so there the check warns; anywhere else in CI an empty secret is a failure. Each is
 * told by what GitHub says of the pull request (the workflow passes it), never by the secret being empty. When a
 * person pushes to Dependabot's branch the secret is there again, and the check runs in full.
 */
export function withoutNames({ inCi, env = process.env }) {
  if (!inCi) return 'skip';
  return env.PR_FROM_FORK === 'true' || env.PR_AUTHOR === DEPENDABOT ? 'warn' : 'fail';
}

/** One case-blind pattern for the words, each matched as written (a dot is a dot). */
export function patternFor(names) {
  return new RegExp(names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'i');
}

/**
 * Where a file's bytes name someone: line numbers for text. A binary file (a NUL byte) is read three ways, so the
 * metadata of an image (EXIF and XMP hold an author as plain or UTF-8 text) and UTF-16 text are both found.
 */
export function namesIn(bytes, pattern) {
  if (!bytes.includes(0)) {
    const lines = [];
    bytes.toString('utf8').split('\n').forEach((line, index) => {
      if (pattern.test(line)) lines.push(index + 1);
    });
    return lines;
  }
  // An even length, so the bytes can be read as UTF-16 the other way round.
  const swapped = Buffer.from(bytes.subarray(0, bytes.length - (bytes.length % 2)));
  swapped.swap16();
  const found = [bytes.toString('latin1'), bytes.toString('utf16le'), swapped.toString('utf16le')].some((text) => pattern.test(text));
  return found ? ['its bytes'] : [];
}

function main() {
  const args = process.argv.slice(2);
  const inCi = process.env.GITHUB_ACTIONS === 'true';
  // The repo's root, so a run from a folder inside it reads everything. Outside a git repo this throws, and the run fails.
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const names = blockedNames({ inCi, root });
  if (names.length === 0) {
    const skipped = `check-names: skipped, no blocked names set (BLOCKED_NAMES or ${LOCAL_FILE}).`;
    const then = withoutNames({ inCi });
    if (then === 'skip') return console.log(skipped);
    if (then === 'warn') return console.log(`::warning::${skipped}`);
    console.error('check-names: BLOCKED_NAMES is empty in CI; the check cannot run.');
    process.exit(1);
  }
  // GitHub masks a secret only as its whole value. Ask it to mask each word too, before anything else is printed.
  if (inCi) for (const name of names) console.log(`::add-mask::${name}`);
  const pattern = patternFor(names);
  const everywhere = new RegExp(pattern.source, 'gi');
  const found = [];
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
  if (files.length === 0) {
    console.error('check-names: git lists no tracked files here; the check read nothing.');
    process.exit(1);
  }
  for (const file of files) {
    // A file's path can name someone too.
    if (pattern.test(file)) found.push(`${file.replace(everywhere, '***')} (its path)`);
    if (isLicenceText(file)) continue;
    const onDisk = join(root, file);
    let kind;
    try {
      kind = lstatSync(onDisk);
    } catch (error) {
      if (error.code === 'ENOENT') continue; // listed but not on disk (deleted in the working tree)
      throw error;
    }
    if (kind.isSymbolicLink()) {
      // Git keeps a link as the text it points at. Read that text, and never what it leads to.
      if (pattern.test(readlinkSync(onDisk))) found.push(`${file.replace(everywhere, '***')} (where its link points)`);
      continue;
    }
    if (kind.isDirectory()) continue; // another repo kept inside this one: git lists its folder, not its files
    for (const where of namesIn(readFileSync(onDisk), pattern)) found.push(`${file.replace(everywhere, '***')}:${where}`);
  }
  const range = args[0] === '--commits' ? args[1] : undefined;
  if (range) {
    const log = execFileSync('git', ['log', range, '--format=%H%x00%B%x01'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    for (const entry of log.split('\u0001')) {
      const [sha, message] = entry.trim().split('\0');
      if (sha && message && pattern.test(message)) found.push(`commit ${sha.slice(0, 7)} (its message)`);
    }
  }
  if (process.env.PR_TITLE && pattern.test(process.env.PR_TITLE)) found.push('the pull request title');
  if (found.length > 0) {
    console.error(`check-names: ${found.length} place(s) name the founder. Write "the founder" or "Builtiz" instead (docs/public-repo.md):`);
    for (const where of found) console.error(`  ${where}`);
    process.exit(1);
  }
  console.log(`check-names: ${files.length} tracked files${range ? ` and the commits ${range}` : ''}, none names the founder.`);
}

// Compared as real paths, so a folder with a space in its name, or a link to this file, still runs the check.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main();
