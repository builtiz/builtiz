import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CHECKS, FETCH_SOURCE, isOut, isVersion, notGreen, published, sourceDockerfile, unpublished, versionsIn } from './release-images.mjs';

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

test('only a person starts the release workflow, and only its last two steps may write', () => {
  const text = file('.github/workflows/release-images.yml');
  const triggers = text.slice(text.indexOf('\non:\n'), text.indexOf('\npermissions:'));
  assert.deepEqual([...triggers.matchAll(/^  ([a-z_]+):/gm)].map((match) => match[1]), ['workflow_dispatch']);
  assert.match(text, /^permissions: \{\}$/m);
  assert.deepEqual([...text.matchAll(/^      ([a-z]+): write$/gm)].map((match) => match[1]), ['packages', 'packages']);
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


test("FFmpeg's source is published before the image that holds FFmpeg", () => {
  assert.deepEqual(published('0.1.0'), [['api', '0.1.0-source'], ['api', '0.1.0'], ['web', '0.1.0']]);
});

test('a second run publishes the source again unless the image it belongs to is out', async () => {
  const left = async (...out) => (await unpublished('0.1.0', async (image, tag) => out.includes(`${image}:${tag}`))).map((one) => one.join(':'));
  assert.deepEqual(await left('api:0.1.0-source'), ['api:0.1.0-source', 'api:0.1.0', 'web:0.1.0']);
  assert.deepEqual(await left('api:0.1.0-source', 'api:0.1.0'), ['web:0.1.0']);
});

test('the source is worked out against the base the image is really built on', () => {
  const dockerfile = file('Dockerfile');
  const base = dockerfile.match(/^FROM (\S+@sha256:[0-9a-f]{64}) AS runtime$/m)[1];
  assert.ok(sourceDockerfile(dockerfile, 'the-api-image').startsWith(`FROM ${base} AS base\n`));
  assert.throws(() => sourceDockerfile('FROM scratch\n', 'x'), /names no base/);
});

/** Runs the fetch as the image does, with stand-ins for Debian's tools and a folder in place of the root. */
function fetchSource(t, { installed, served }) {
  const root = mkdtempSync(join(tmpdir(), 'builtiz-source-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const tool = (name, text) => { writeFileSync(join(bin, name), `#!/bin/sh\n${text}\n`); chmodSync(join(bin, name), 0o755); };
  writeFileSync(join(root, 'installed'), installed.join('\n') + '\n');
  writeFileSync(join(root, 'before'), 'bash bash=5.2-1\nlibfoo1 foo=1:2.0-1\n');
  writeFileSync(join(root, 'debian.sources'), 'Types: deb\nURIs: http://deb.debian.org/debian\n');
  tool('dpkg-query', `cat ${root}/installed`);
  // Serves each package asked for at the version in `served`, whatever was asked.
  tool('apt-get', `[ "$1" = source ] || exit 0\nfor one in "$@"; do case "$one" in *=*) echo "$one" >> ${root}/asked;; esac; done\n` +
    served.map(([name, version]) => `printf 'Format: 3.0\\nVersion: ${version}\\n' > '${name}_${version.replace(/^\d+:/, '')}.dsc'`).join('\n'));
  const script = FETCH_SOURCE.replaceAll('/etc/apt/sources.list.d', root).replace(/(?<=\s)\/(before|after|wanted|source)\b/g, `${root}/$1`);
  const { status, stderr } = spawnSync('sh', ['-c', script], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  const read = (name) => existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '';
  return { status, stderr, asked: read('asked').split('\n').filter(Boolean), sources: read('debian.sources'), files: existsSync(join(root, 'source')) ? readdirSync(join(root, 'source')).sort() : [] };
}
const INSTALLED = ['bash bash=5.2-1', 'ffmpeg ffmpeg=7:5.1-0+deb12u1', 'libavcodec59 ffmpeg=7:5.1-0+deb12u1', 'libfoo-extra foo=1:2.0-1', 'libfoo1 foo=1:2.0-1', 'libx264-164 x264=2:0.164-1'];

test('it asks for the source of FFmpeg and of all that came with it, once each, and of nothing else', (t) => {
  const got = fetchSource(t, { installed: INSTALLED, served: [['ffmpeg', '7:5.1-0+deb12u1'], ['foo', '1:2.0-1'], ['x264', '2:0.164-1']] });
  assert.equal(got.status, 0, got.stderr);
  // foo's library was there before; the package that came with FFmpeg has the same source, so it counts.
  assert.deepEqual(got.asked, ['ffmpeg=7:5.1-0+deb12u1', 'foo=1:2.0-1', 'x264=2:0.164-1']);
  assert.match(got.sources, /^Types: deb deb-src$/m);
  assert.deepEqual(got.files, ['SOURCES.txt', 'ffmpeg_5.1-0+deb12u1.dsc', 'foo_2.0-1.dsc', 'x264_0.164-1.dsc']);
});

test('a source at another version, or an image without FFmpeg, stops the release', (t) => {
  const other = fetchSource(t, { installed: INSTALLED, served: [['ffmpeg', '7:5.1-0+deb12u2'], ['foo', '1:2.0-1'], ['x264', '2:0.164-1']] });
  assert.notEqual(other.status, 0);
  assert.match(other.stderr, /No source for ffmpeg 7:5\.1-0\+deb12u1/);
  const without = fetchSource(t, { installed: INSTALLED.filter((one) => !one.includes('ffmpeg')), served: [['foo', '1:2.0-1'], ['x264', '2:0.164-1']] });
  assert.notEqual(without.status, 0);
  assert.match(without.stderr, /no FFmpeg of its own/);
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
