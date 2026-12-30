#!/usr/bin/env node
// Prints the licence of every package the web app's image may carry, with its text. The build bundles packages into
// files that keep no licence, and their licences ask for the text to travel along (docs/image-licences.md).
// Dockerfile.web runs it. It lists all of the web app's production packages, so also some the build leaves out.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const TEXT = /^(licen[cs]e|copying|notice|third[-_]party)/i;

/** One package's part: its name, its licence, and the texts it came with. A package that says neither is refused. */
export function part({ name, version, license, homepage, folder }) {
  const files = readdirSync(folder).filter((file) => TEXT.test(file) && statSync(join(folder, file)).isFile());
  // sharp's own libraries: the table of what is inside, and under which licence, is in the README.
  if (name.startsWith('@img/sharp-libvips')) files.push('README.md');
  const known = license && !/^(unknown|unlicensed)$/i.test(license);
  if (!known && files.length === 0) throw new Error(`${name}@${version} names no licence and has no licence file.`);
  return [`${name}@${version}`, `Licence: ${known ? license : 'see the text'}`, ...(homepage ? [homepage] : []), ...files.map((file) => `\n${readFileSync(join(folder, file), 'utf8').trim()}`)].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const listed = JSON.parse(execFileSync('pnpm', ['licenses', 'list', '--prod', '--json', '--filter', '@builtiz/web...'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  const parts = Object.values(listed).flat()
    // Sentry's command line tool: Dockerfile.web checks that it is not in the image.
    .filter((one) => one.name !== 'sentry')
    .flatMap((one) => one.paths.map((folder, at) => ({ ...one, folder, version: one.versions[at] ?? one.versions[0] })))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(part);
  if (parts.length < 50) throw new Error(`Only ${parts.length} packages were listed, so the list is not whole.`);
  console.log(parts.join(`\n\n${'-'.repeat(80)}\n\n`));
}
