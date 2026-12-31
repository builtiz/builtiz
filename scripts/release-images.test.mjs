import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { baseOf, CHECKS, checkSources, FETCH_SOURCE, isOut, isVersion, notGreen, published, sourceList, sourceOf, sourcesIn, unpublished, versionsIn } from './release-images.mjs';

const file = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

test('a release needs every check on dev passed, by the newest run of each', () => {
  const run = (name, conclusion = 'success', id = 1, slug = 'github-actions') => ({ id, name, status: conclusion ? 'completed' : 'queued', conclusion, app: { slug } });
  const all = CHECKS.map((name) => run(name));
  assert.deepEqual(notGreen(all), []);
  assert.deepEqual(notGreen(all.slice(1)), [`${CHECKS[0]}: never ran`]);
  assert.deepEqual(notGreen([...all, run('e2e', 'failure', 2)]), ['e2e: failure']);
  assert.deepEqual(notGreen([...all, run('e2e', null, 2)]), ['e2e: queued']);
  assert.deepEqual(notGreen([run('e2e', 'failure', 1), ...all.filter((one) => one.name !== 'e2e'), run('e2e', 'success', 2)]), []);
  assert.deepEqual(notGreen([...all.slice(1), run(CHECKS[0], 'success', 1, 'another-app')]), [`${CHECKS[0]}: never ran`]);
});

test('the checks a release needs are jobs in CI, and the release workflow has no job of the same name', () => {
  const jobs = (name) => [...file(name).split('\njobs:\n')[1].matchAll(/^  ([a-z0-9-]+):$/gm)].map((match) => match[1]);
  const ci = jobs('.github/workflows/ci.yml');
  for (const name of CHECKS) assert.ok(ci.includes(name), name);
  // It runs on the same commit, so its own unfinished job would be read as the check.
  for (const name of jobs('.github/workflows/release-images.yml')) assert.equal(CHECKS.includes(name), false, name);
});

test('only a person starts the release workflow, and only its publish job may write', () => {
  const text = file('.github/workflows/release-images.yml');
  const triggers = text.slice(text.indexOf('\non:\n'), text.indexOf('\npermissions:'));
  assert.deepEqual([...triggers.matchAll(/^  ([a-z_]+):/gm)].map((match) => match[1]), ['workflow_dispatch']);
  assert.match(text, /^permissions: \{\}$/m);
  assert.deepEqual([...text.matchAll(/^      ([a-z]+): write$/gm)].map((match) => match[1]), ['packages']);
  assert.match(text.slice(text.indexOf('\n  publish:\n'), text.indexOf('\n  verify:\n')), /^      packages: write$/m);
});

test('nothing is uploaded until every image was tried and every source is there', () => {
  const text = file('.github/workflows/release-images.yml');
  const job = (name) => text.split(`\n  ${name}:\n`)[1].split(/\n  [a-z]+:\n/)[0];
  assert.doesNotMatch(job('build'), /docker login|GITHUB_TOKEN|release-images\.mjs publish/);
  // `save` collects the sources, so a file of the images never leaves a build job without them.
  assert.match(job('build'), /self-host-smoke\.mjs --images --restore[^]*release-images\.mjs save [^]*upload-artifact@/);
  assert.match(job('publish'), /^    needs: build$/m);
  assert.match(job('publish'), /release-images\.mjs collect [^]*docker login [^]*release-images\.mjs publish /);
});

test('a version is three plain numbers', () => {
  for (const good of ['0.1.0', '1.20.3']) assert.equal(isVersion(good), true, good);
  for (const bad of ['v0.1.0', '0.1', '01.0.0', '0.1.0-rc1', '', undefined, '0.1.0\n']) assert.equal(isVersion(bad), false, String(bad));
});

const nothing = () => false;

test('only "no such package" or a list without it means a version is not out', async () => {
  const listed = (tags) => ({ metadata: { container: { tags } } });
  const answering = (...answers) => async () => answers.shift();
  assert.equal(await isOut('api', '0.1.0', answering({ status: 404, body: {} }), nothing), false);
  assert.equal(await isOut('api', '0.1.0', answering({ status: 200, body: [listed(['0.1.0-amd64'])] }), nothing), false);
  assert.equal(await isOut('api', '0.1.0', answering({ status: 200, body: [listed(['0.1.0'])] }), nothing), true);
  const full = { status: 200, body: Array.from({ length: 100 }, () => listed([])) };
  assert.equal(await isOut('api', '0.1.0', answering(full, { status: 200, body: [listed(['0.1.0'])] }), nothing), true, 'on the second page');
  for (const status of [401, 403, 429, 500]) await assert.rejects(isOut('api', '0.1.0', answering({ status, body: {} }), nothing), new RegExp(String(status)));
  for (const no of [{ status: 404, body: {} }, { status: 200, body: [] }]) {
    await assert.rejects(isOut('api', '0.1.0', answering(no), (name) => name === 'ghcr.io/builtiz/api:0.1.0'), /the registry has it/, 'the registry has what GitHub does not list');
  }
});

test('a Compose file names a version only where it runs one of our images by it', () => {
  assert.deepEqual(versionsIn('  a:\n    image: ghcr.io/builtiz/api:0.1.0\n  b:\n    image: ghcr.io/builtiz/web:0.2.0\n'), ['0.1.0', '0.2.0']);
  assert.deepEqual(versionsIn('  a: { build: . }\n    # image: ghcr.io/builtiz/api:0.1.0\n    image: postgres:17\n'), []);
});

test('the source is published before any image', () => {
  assert.deepEqual(published('0.1.0'), [['api', '0.1.0-source'], ['api', '0.1.0'], ['web', '0.1.0']]);
});

test('a second run publishes the source again unless the image it belongs to is out', async () => {
  const left = async (...out) => (await unpublished('0.1.0', async (image, tag) => out.includes(`${image}:${tag}`))).map((one) => one.join(':'));
  assert.deepEqual(await left('api:0.1.0-source'), ['api:0.1.0-source', 'api:0.1.0', 'web:0.1.0']);
  assert.deepEqual(await left('api:0.1.0-source', 'api:0.1.0'), ['web:0.1.0']);
});

test('the sources are fetched inside the pinned base that the images are built on', () => {
  assert.match(baseOf(file('Dockerfile')), /\/node:22-slim@sha256:[0-9a-f]{64}$/);
  assert.equal(baseOf(file('Dockerfile.web')), baseOf(file('Dockerfile')));
  assert.throws(() => baseOf('FROM node:22-slim AS runtime\n'), /no pinned base/);
});

test('the web image installs no package of its own, so a published source covers one that is built again', () => {
  assert.doesNotMatch(file('Dockerfile.web'), /\b(apt|apt-get|dpkg)\b/);
});

test('every installed package counts, by the source it was built from, and so does what is built into it', () => {
  const record = (...lines) => lines.join('\n');
  const status = [
    record('Package: bash', 'Status: install ok installed', 'Version: 5.2-1+b3', 'Source: bash (5.2-1)', 'Description: a shell', ' Source: not-this-one', ' .', ' More.'),
    record('Package: tzdata', 'Status: install ok installed', 'Version: 2026a-0'),
    record('Package: libfoo1', 'Status: hold ok installed', 'Source: foo', 'Version: 1:2.0-1'),
    record('Package: libfoo-extra', 'Status: install ok installed', 'Source: foo', 'Version: 1:2.0-1'),
    record('Package: libslang2', 'Status: install ok installed', 'Source: slang2', 'Version: 2.3-1', 'Built-Using: unicode-data (= 15.0.0-1), other (= 1:3-1)', 'Static-Built-Using: rust-x (= 0.1-2)'),
    record('Package: folded', 'Status: install ok half-configured', 'Version: 4-1', 'Built-Using: one (= 1-1),', ' two (= 2-1)'),
    record('Package: gone', 'Status: deinstall ok config-files', 'Version: 1-1'),
    record('Package: never', 'Status: unknown ok not-installed'),
  ].join('\n\n') + '\n';
  assert.deepEqual(sourcesIn(status), ['bash=5.2-1', 'folded=4-1', 'foo=1:2.0-1', 'one=1-1', 'other=1:3-1', 'rust-x=0.1-2', 'slang2=2.3-1', 'two=2-1', 'tzdata=2026a-0', 'unicode-data=15.0.0-1']);
  assert.throws(() => sourcesIn(''), /no Debian package/);
  for (const source of ['-oDir::Etc=x', 'foo (-1)', 'foo (1 --x)']) assert.throws(() => sourcesIn(`Package: foo\nStatus: install ok installed\nVersion: 1\nSource: ${source}\n`), source);
});

/** Runs the fetch as the base image does, with a stand-in for apt that has every source but `gone`, and a folder in place of the root. */
function fetchSource(t, { wanted, sources, gone = [], update = 0 }) {
  const root = mkdtempSync(join(tmpdir(), 'builtiz-source-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ['bin', 'source', 'lists']) mkdirSync(join(root, name));
  writeFileSync(join(root, 'bin/apt-get'), `#!/bin/sh
echo "$*" >> ${root}/asked
case " $* " in *" update "*) exit ${update};; esac
for one in "$@"; do case " ${gone.join(' ')} " in *" $one "*) exit 100;; esac; done
`);
  chmodSync(join(root, 'bin/apt-get'), 0o755);
  writeFileSync(join(root, 'lists/debian.sources'), sources);
  const script = FETCH_SOURCE.replaceAll('/etc/apt/sources.list.d', `${root}/lists`).replace(/(?<=\s)\/(wanted|source)\b/g, `${root}/$1`);
  const run = spawnSync('sh', ['-c', script], { encoding: 'utf8', input: wanted.map((one) => `${one}\n`).join(''), env: { ...process.env, PATH: `${join(root, 'bin')}:${process.env.PATH}` } });
  const read = (name) => existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';
  return { status: run.status, stderr: run.stderr, asked: read('asked').split('\n').filter(Boolean), live: read('lists/debian.sources'), dated: read('lists/snapshot.sources') };
}
const LIVE = 'URIs: http://deb.debian.org/debian\nSuites: bookworm\nSigned-By: /a/key.gpg\n';
const DATED = '# http://snapshot.debian.org/archive/debian/20261218T000000Z\n';

test('it asks Debian for exactly the versions wanted, from the live lists and the dated copy the base names', (t) => {
  const got = fetchSource(t, { wanted: ['ffmpeg=7:5.1-0+deb12u1', 'foo=1:2.0-1'], sources: `Types: deb\n${DATED}${LIVE}` });
  assert.equal(got.status, 0, got.stderr);
  assert.equal(got.asked.length, 2);
  assert.match(got.asked[1], / source --download-only --only-source -- ffmpeg=7:5\.1-0\+deb12u1 foo=1:2\.0-1$/);
  assert.equal(got.live, `Types: deb-src\n${DATED}${LIVE}`);
  assert.equal(got.dated, 'Types: deb-src\nURIs: http://snapshot.debian.org/archive/debian/20261218T000000Z\nCheck-Valid-Until: no\nSuites: bookworm\nSigned-By: /a/key.gpg\n');
});

test('a base that names no dated copy still works', (t) => {
  const got = fetchSource(t, { wanted: ['foo=1:2.0-1'], sources: `Types: deb\n${LIVE}` });
  assert.equal(got.status, 0, got.stderr);
  assert.equal(got.dated, '');
});

test('versions Debian does not have stop the release, each one named, and so do lists that cannot be read', (t) => {
  const got = fetchSource(t, { wanted: ['bar=3', 'foo=9-9', 'zoo=8-8'], sources: `Types: deb\n${LIVE}`, gone: ['foo=9-9', 'zoo=8-8'] });
  assert.notEqual(got.status, 0);
  assert.equal(got.stderr, 'No source for foo=9-9\nNo source for zoo=8-8\n');
  const unread = fetchSource(t, { wanted: ['bar=3'], sources: `Types: deb\n${LIVE}`, update: 100 });
  assert.notEqual(unread.status, 0);
  assert.equal(unread.asked.length, 1);
});

test('the sources must be whole, and match what the images hold: nothing missing, nothing else', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'builtiz-source-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const put = (name, text) => writeFileSync(join(folder, name), text);
  const sum = (text) => createHash('sha256').update(text).digest('hex');
  const dsc = (name, version, files) => put(`${name}_${version.replace(/^\d+:/, '')}.dsc`, `Hash: SHA512\n\nSource: ${name}\nVersion: ${version}\nChecksums-Sha256:\n${files.map(([one, text]) => ` ${sum(text)} ${text.length} ${one}\n`).join('')}Files:\n 0 0 x\n\n-----BEGIN PGP SIGNATURE-----\nVersion: GnuPG v1\n\nabc=\n`);
  dsc('foo', '1:2.0-1', [['foo_2.0.orig.tar.xz', 'original'], ['foo_2.0-1.debian.tar.xz', 'changes']]);
  dsc('bar', '3', [['bar_3.tar.xz', 'bar']]);
  put('foo_2.0.orig.tar.xz', 'original');
  put('foo_2.0-1.debian.tar.xz', 'changes');
  put('bar_3.tar.xz', 'bar');
  const wanted = ['bar=3', 'foo=1:2.0-1'];
  checkSources(folder, wanted);
  assert.throws(() => checkSources(folder, [...wanted, 'gone=1-1', 'lost=2-1']), /No source for gone=1-1, lost=2-1\./);
  assert.throws(() => checkSources(folder, ['bar=3', 'foo=1:2.0-2']), /No source for foo=1:2\.0-2\./);
  assert.throws(() => checkSources(folder, ['foo=1:2.0-1']), /built from bar=3/);
  put('stray.tar.xz', '');
  assert.throws(() => checkSources(folder, wanted), /built from stray\.tar\.xz/);
  rmSync(join(folder, 'stray.tar.xz'));
  symlinkSync('/etc/hosts', join(folder, 'link'));
  assert.throws(() => checkSources(folder, wanted), /link is not a plain file/);
  rmSync(join(folder, 'link'));
  put('bar_3.tar.xz', 'baz');
  assert.throws(() => checkSources(folder, wanted), /bar_3\.tar\.xz is not the file/);
  rmSync(join(folder, 'bar_3.tar.xz'));
  assert.throws(() => checkSources(folder, wanted), /needs bar_3\.tar\.xz, which is missing/);
});

test('each source is listed once, with every image that needs it', () => {
  assert.equal(sourceList({ 'api amd64': ['bash=5', 'ffmpeg=7:5'], 'web amd64': ['bash=5'], 'api arm64': ['bash=5'] }), 'bash=5  api amd64, web amd64, api arm64\nffmpeg=7:5  api amd64\n');
});

test('the licence page, which is in both images, names the published source', () => {
  const page = file('docs/image-licences.md');
  assert.ok(page.includes(`ghcr.io/builtiz/api:${sourceOf('VERSION')} `));
  assert.doesNotMatch(page, /snapshot\.debian\.org/);
  for (const name of ['Dockerfile', 'Dockerfile.web']) assert.match(file(name), /^COPY LICENSE docs\/image-licences\.md \.\/$/m);
});

test('every font the web app ships has its licence text in the image', () => {
  const listed = spawnSync('git', ['grep', '-hE', "from 'next/font/google'", '--', 'apps/web'], { encoding: 'utf8', cwd: new URL('..', import.meta.url) }).stdout;
  const fonts = [...new Set([...listed.matchAll(/import \{([^}]+)\}/g)].flatMap((match) => match[1].split(',')).map((name) => name.trim().toLowerCase().replaceAll('_', '-')))].sort();
  assert.ok(fonts.length >= 3, 'the fonts were not found');
  const texts = readdirSync(new URL('../docs/font-licences', import.meta.url)).map((name) => name.replace('.txt', ''));
  assert.deepEqual(texts.sort(), fonts);
  assert.match(file('Dockerfile.web'), /^COPY docs\/font-licences font-licences$/m);
  for (const name of texts) assert.match(file(`docs/font-licences/${name}.txt`), /^Copyright [^]*SIL OPEN FONT LICENSE Version 1\.1/);
});
