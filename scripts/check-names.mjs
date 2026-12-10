#!/usr/bin/env node
// Fails when the founder's name appears where the repo goes public: tracked files (their text, their path, and the
// metadata inside images and other binary files), and, with --commits <range>, commit messages, plus the pull
// request's title when PR_TITLE is set. Docs, code and research notes say "the founder" or "Builtiz" instead
// (docs/public-repo.md). `pnpm check:copy` runs it on the files; CI also runs it on the pull request's commits.
//
// The blocked names are kept reversed here, so this file does not match itself. Matching ignores case. Only
// third-party licence texts are skipped: a file named LICENSE, LICENCE, COPYING or NOTICE, with no extension or
// .txt or .md, at the root or in a `licenses` or `licences` folder. A file such as notice.tsx is scanned.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export const BLOCKED = ['natnihc', 'rakkaht'].map((word) => [...word].reverse().join(''));
const pattern = new RegExp(BLOCKED.join('|'), 'i');
const LICENCE_NAME = /^(LICEN[CS]E|COPYING|NOTICE)(\.(txt|md))?$/i;

/** True for a third-party licence text: its name, at the root or inside a licences folder. */
export function isLicenceText(path) {
  const parts = path.split('/');
  const name = parts.at(-1);
  if (!LICENCE_NAME.test(name)) return false;
  return parts.length === 1 || parts.slice(0, -1).some((folder) => /^licen[cs]es$/i.test(folder));
}

/**
 * Where a file's bytes name someone: line numbers for text. A binary file (a NUL byte) is read three ways, so the
 * metadata of an image (EXIF and XMP hold an author as plain or UTF-8 text) and UTF-16 text are both found.
 */
export function namesIn(bytes) {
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
  const found = [];
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
  for (const file of files) {
    // A file's path can name someone too.
    if (pattern.test(file)) found.push(`${file} (its path)`);
    if (isLicenceText(file)) continue;
    let bytes;
    try {
      bytes = readFileSync(file);
    } catch {
      continue; // listed but not on disk (deleted in the working tree)
    }
    for (const where of namesIn(bytes)) found.push(`${file}:${where}`);
  }
  const range = args[0] === '--commits' ? args[1] : undefined;
  if (range) {
    const log = execFileSync('git', ['log', range, '--format=%H%x00%B%x01'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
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

if (import.meta.url === `file://${process.argv[1]}`) main();
