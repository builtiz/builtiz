#!/usr/bin/env node
// Fails when a tracked file names the founder. The repo goes public with its full history, and docs, code and
// research notes say "the founder" or "Builtiz" instead (docs/public-repo.md). Run from the repo root: pnpm check:copy
// runs it after the copy check.
//
// The blocked names are kept reversed here, so this file does not match itself. Matching ignores case and ignores
// third-party licence texts (a file named LICENSE, LICENCE, COPYING or NOTICE, or one in a `licenses` folder).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const BLOCKED = ['natnihc', 'rakkaht'].map((word) => [...word].reverse().join(''));
const pattern = new RegExp(BLOCKED.join('|'), 'i');
const LICENCE = /(^|\/)(LICEN[CS]E|COPYING|NOTICE)([.-][^/]*)?$|(^|\/)licen[cs]es\//i;

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
const found = [];
for (const file of files) {
  if (LICENCE.test(file)) continue;
  let text;
  try {
    text = readFileSync(file);
  } catch {
    continue; // listed but not on disk (deleted in the working tree)
  }
  // A file with a NUL byte is binary: an image or a font names no one.
  if (text.includes(0)) continue;
  text.toString('utf8').split('\n').forEach((line, index) => {
    if (pattern.test(line)) found.push(`${file}:${index + 1}`);
  });
}
// A file's path can name someone too.
for (const file of files) if (pattern.test(file)) found.push(`${file} (its path)`);

if (found.length > 0) {
  console.error(`check-names: ${found.length} line(s) name the founder. Write "the founder" or "Builtiz" instead (docs/public-repo.md):`);
  for (const where of found) console.error(`  ${where}`);
  process.exit(1);
}
console.log(`check-names: ${files.length} tracked files, none names the founder.`);
