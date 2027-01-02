#!/usr/bin/env node
// Builds and publishes the two images a numbered release runs on (.github/workflows/release-images.yml, the only
// thing that runs this; docs/releases/README.md says how to release). Each step is one word:
//
//   check <version> <commit>     refuses unless the commit is on dev, its checks passed, and nothing else has the version
//   build <version> <commit>     builds both images for this machine's processor
//   save <version> <commit> <processor> <folder>   writes them to a file there, once they were tried, beside the source of
//                                every Debian package in them
//   collect <version> <commit> <folder>   takes every processor's images and sources from there, and builds one more image
//                                that holds each source once
//   publish <version> <commit>   uploads the source, then the images, and gives each its version
//   verify <version>             reads them as a stranger does, with no sign-in
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const IMAGES = { api: 'Dockerfile', web: 'Dockerfile.web' };
export const PROCESSORS = ['amd64', 'arm64'];
const REPOSITORY = 'builtiz/builtiz';
export const nameOf = (image) => `ghcr.io/builtiz/${image}`;
/** The one image that holds the Debian source of both images, for every processor. */
export const sourceOf = (version) => `${version}-source`;
/** What a version publishes, the source first: no image is ever out without it. */
export const published = (version) => [['api', sourceOf(version)], ['api', version], ['web', version]];
/** The jobs in ci.yml that a push to dev must have passed. `names` runs on pull requests only. */
export const CHECKS = ['check', 'api-tests-done', 'e2e', 'secrets', 'image', 'self-host'];

export const isVersion = (text) => /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(text ?? '');
export const isCommit = (text) => /^[0-9a-f]{40}$/.test(text ?? '');

/** Every version a Compose file gives Builtiz's own images. */
export const versionsIn = (compose) => [...compose.matchAll(/^\s*image: ghcr\.io\/builtiz\/[a-z]+:(\S+)$/gm)].map((match) => match[1]);

/** The needed checks that did not pass, each with what it said. Of several runs of one check, the newest counts. */
export function notGreen(runs, needed = CHECKS) {
  return needed.flatMap((name) => {
    const [newest] = runs.filter((run) => run.name === name && run.app?.slug === 'github-actions').sort((a, b) => b.id - a.id);
    if (newest?.status === 'completed' && newest.conclusion === 'success') return [];
    return [`${name}: ${newest ? newest.conclusion ?? newest.status : 'never ran'}`];
  });
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const docker = (...args) => execFileSync('docker', args, { stdio: 'inherit' });

/**
 * Whether a version is out, from GitHub's answers about the package. The registry alone cannot say: it answers 403 for
 * a package that does not exist yet, as it does for one we may not read. GitHub in turn may answer 404 for one we may
 * not read, so a no counts only when the registry (`holds`) has nothing under the name either.
 */
export async function isOut(image, version, ask, holds) {
  const no = () => {
    if (holds(`${nameOf(image)}:${version}`)) throw new Error(`GitHub does not list ${nameOf(image)}:${version}, but the registry has it. Nothing is published over it.`);
    return false;
  };
  for (let page = 1; ; page++) {
    const { status, body } = await ask(`https://api.github.com/orgs/builtiz/packages/container/${image}/versions?per_page=100&page=${page}`);
    if (status === 404) return no();
    if (status !== 200) throw new Error(`GitHub answered ${status} when asked which versions of ${nameOf(image)} are published.`);
    if (body.some((one) => one.metadata?.container?.tags?.includes(version))) return true;
    if (body.length < 100) return no();
  }
}

async function ask(url) {
  const response = await fetch(url, { headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json' } });
  return { status: response.status, body: await response.json() };
}

/** Whether the registry gives this image to the token we are signed in with. */
const inRegistry = (name) => spawnSync('docker', ['buildx', 'imagetools', 'inspect', name], { stdio: 'ignore' }).status === 0;

/** The commits a published version was built from, one for each processor. */
function builtFrom(image, version) {
  const found = JSON.parse(execFileSync('docker', ['buildx', 'imagetools', 'inspect', `${nameOf(image)}:${version}`, '--format', '{{json .Image}}'], { encoding: 'utf8' }));
  const configs = found.config ? [found] : Object.values(found);
  if (configs.length === 0) throw new Error(`${nameOf(image)}:${version} is published, but it does not say from which commit.`);
  return configs.map((one) => one.config?.Labels?.['org.opencontainers.image.revision'] ?? 'an unknown commit');
}

/** A published version never changes: someone may be running it. Answers whether this image is already out. */
async function alreadyOut(image, version, commit) {
  if (!(await isOut(image, version, ask, inRegistry))) return false;
  const from = builtFrom(image, version);
  if (from.some((one) => one !== commit)) throw new Error(`${nameOf(image)}:${version} is already published from ${from.join(', ')}. Use a new version.`);
  return true;
}

/**
 * The Debian sources an image's packages were built from, each as name=version, read from dpkg's own record in the
 * image. `Built-Using` names a source whose parts are inside a package without being installed: it counts too.
 */
export function sourcesIn(status) {
  const found = new Set();
  for (const record of status.replace(/\n[ \t]+/g, ' ').split(/\n{2,}/)) {
    const field = (name) => record.match(new RegExp(`^${name}: (.+)$`, 'm'))?.[1].trim();
    // Removed, with at most its settings left. Any other state, half installed too, has files in the image.
    if (!field('Package') || /(not-installed|config-files)$/.test(field('Status') ?? '')) continue;
    const [, name, version] = (field('Source') ?? field('Package')).match(/^(\S+)(?: \((\S+)\))?$/);
    found.add(`${name}=${version ?? field('Version')}`);
    for (const list of [field('Built-Using'), field('Static-Built-Using')]) {
      for (const [, other, its] of (list ?? '').matchAll(/(\S+) \(= (\S+)\)/g)) found.add(`${other}=${its}`);
    }
  }
  if (found.size === 0) throw new Error('The image lists no Debian package.');
  // They are handed to apt, so each must be a name and a version by Debian's rules, and never an option.
  for (const one of found) if (!/^[a-z0-9][a-z0-9+.-]+=[0-9][A-Za-z0-9.+:~-]*$/.test(one)) throw new Error(`"${one}" is not a Debian source and version.`);
  return [...found].sort();
}

/**
 * Downloads the sources named on its input into /source, inside the base the API's image is built on, which has
 * Debian's lists and keys. apt checks each file against those signed lists. A
 * version it cannot find stops it, and every such one is named. Debian's live lists drop a version once a newer one is out, so the dated copy that the base image says it was built from is asked too.
 */
export const FETCH_SOURCE = `set -eu
export LC_ALL=C
cat > /wanted
cd /etc/apt/sources.list.d
if grep -q '^# http://snapshot.debian.org/' debian.sources; then
  awk '/^Types:/ { print "Types: deb-src"; next } /^URIs:/ { next }
    /^# http:\\/\\/snapshot\\.debian\\.org\\// { print "URIs: " $2; print "Check-Valid-Until: no"; next } { print }' debian.sources > snapshot.sources
fi
sed -i.bak 's/^Types: deb$/Types: deb-src/' debian.sources
apt-get -o Acquire::Retries=3 update
cd /source
xargs apt-get -o Acquire::Retries=3 source --download-only --only-source -- < /wanted || {
  while read -r one; do
    apt-get source --print-uris --only-source -- "$one" > /dev/null 2>&1 || echo "No source for $one" >&2
  done < /wanted
  exit 1
}
`;

/** The pinned base of an image. */
export function baseOf(dockerfile) {
  const base = dockerfile.match(/^FROM (\S+@sha256:[0-9a-f]{64}) AS runtime$/m)?.[1];
  if (!base) throw new Error('The Dockerfile names no pinned base for its runtime stage.');
  return base;
}

/** A container filled this folder. A link in it could point at a file of this machine, so only plain files count. */
function onlyFiles(folder) {
  const names = readdirSync(folder);
  for (const name of names) if (!lstatSync(join(folder, name)).isFile()) throw new Error(`${name} is not a plain file.`);
  return names;
}

/** Throws unless the folder holds the source of every name=version wanted, whole, and nothing else. */
export function checkSources(folder, wanted) {
  const here = new Set(onlyFiles(folder));
  const expected = new Set();
  const found = new Set();
  for (const file of [...here].filter((name) => name.endsWith('.dsc'))) {
    const text = readFileSync(join(folder, file), 'utf8');
    found.add(`${text.match(/^Source: (\S+)$/m)?.[1]}=${text.match(/^Version: (\S+)$/m)?.[1]}`);
    expected.add(file);
    const listed = [...(text.match(/^Checksums-Sha256: *\n((?: .+\n)+)/m)?.[1] ?? '').matchAll(/^ ([0-9a-f]{64}) \d+ (\S+)$/gm)];
    if (listed.length === 0) throw new Error(`${file} lists no files.`);
    for (const [, sum, name] of listed) {
      expected.add(name);
      if (!here.has(name)) throw new Error(`${file} needs ${name}, which is missing.`);
      if (createHash('sha256').update(readFileSync(join(folder, name))).digest('hex') !== sum) throw new Error(`${name} is not the file that ${file} names.`);
    }
  }
  const missing = wanted.filter((one) => !found.has(one));
  if (missing.length > 0) throw new Error(`No source for ${missing.join(', ')}.`);
  const extra = [...[...found].filter((one) => !wanted.includes(one)), ...[...here].filter((name) => !expected.has(name))];
  if (extra.length > 0) throw new Error(`No image holds a package built from ${extra.join(', ')}.`);
}

/** SOURCES.txt: each source once, with the images that hold a package built from it. */
export function sourceList(byImage) {
  const wanted = [...new Set(Object.values(byImage).flat())].sort();
  return wanted.map((one) => `${one}  ${Object.keys(byImage).filter((image) => byImage[image].includes(one)).join(', ')}\n`).join('');
}

/**
 * What is left to publish, by whether each image is out. The source follows the API's image: while that is not out, a
 * second run has built it again, perhaps with a newer FFmpeg, so the source of the first run must not stay. Once it is
 * out, that source also covers a web image built again: it holds the pinned base's packages and installs none.
 */
export async function unpublished(version, out) {
  const left = [];
  for (const one of published(version)) if (!(await out(one[0], version))) left.push(one);
  return left;
}

async function check(version, commit) {
  if (spawnSync('git', ['merge-base', '--is-ancestor', commit, 'origin/dev']).status !== 0) throw new Error('This commit is not on dev.');
  for (const file of ['compose.self-host.yml', 'compose.demo.yml']) {
    const named = versionsIn(git('show', `${commit}:${file}`));
    if (named.length === 0 || named.some((one) => one !== version)) throw new Error(`${file} in this commit names version ${named.join(', ') || 'none'}, not ${version}.`);
  }
  const tagged = git('ls-remote', 'origin', `refs/tags/v${version}`, `refs/tags/v${version}^{}`).split('\n').filter(Boolean);
  if (tagged.length > 0 && !tagged.some((line) => line.startsWith(commit))) throw new Error(`The tag v${version} already names another commit.`);
  const { status, body } = await ask(`https://api.github.com/repos/${REPOSITORY}/commits/${commit}/check-runs?filter=latest&per_page=100`);
  if (status !== 200) throw new Error(`GitHub answered ${status} when asked about this commit's checks.`);
  const { check_runs: runs, total_count: total } = body;
  if (total > runs.length) throw new Error('This commit has more checks than one answer holds, so they were not all read.');
  const missing = notGreen(runs);
  if (missing.length > 0) throw new Error(`This commit's checks on dev have not all passed. ${missing.join('; ')}.`);
  for (const [image, tag] of published(version)) await alreadyOut(image, tag, commit);
}

function labels(version, commit, more) {
  const all = {
    source: `https://github.com/${REPOSITORY}`,
    revision: commit,
    version,
    documentation: `https://github.com/${REPOSITORY}/blob/v${version}/docs/self-host.md`,
    ...more,
  };
  return Object.entries(all).flatMap(([key, value]) => ['--label', `org.opencontainers.image.${key}=${value}`]);
}

function build(version, commit) {
  if (git('rev-parse', 'HEAD') !== commit) throw new Error('This checkout is not the commit to release.');
  for (const [image, dockerfile] of Object.entries(IMAGES)) {
    docker('build', '--provenance=false', '-t', `${nameOf(image)}:${version}`, '-f', dockerfile, ...labels(version, commit, { title: `Builtiz ${image}`, licenses: 'AGPL-3.0-only' }), '.');
  }
}

/** A processor's part of an image. */
const partOf = (image, version, processor) => `${nameOf(image)}:${version}-${processor}`;
const FILE = 'images.tar';

function mustBeFor(name, processor) {
  const built = execFileSync('docker', ['image', 'inspect', '--format', '{{.Architecture}}', name], { encoding: 'utf8' }).trim();
  if (built !== processor) throw new Error(`${name} is for ${built}, not ${processor}.`);
}

/** dpkg's record in an image. Copied out, not run: the image may be for another processor. */
function packageRecord(name, processor) {
  const folder = mkdtempSync(join(tmpdir(), 'builtiz-packages-'));
  const container = execFileSync('docker', ['create', '--platform', `linux/${processor}`, name], { encoding: 'utf8' }).trim();
  try {
    docker('cp', `${container}:/var/lib/dpkg/status`, join(folder, 'status'));
    onlyFiles(folder);
    return readFileSync(join(folder, 'status'), 'utf8');
  } finally {
    docker('rm', container);
    rmSync(folder, { recursive: true });
  }
}

const folderOf = (folder, processor) => join(folder, `images-${processor}`);

function save(version, commit, processor, folder) {
  if (!PROCESSORS.includes(processor)) throw new Error(`The processor is one of ${PROCESSORS.join(', ')}.`);
  const parts = Object.keys(IMAGES).map((image) => {
    mustBeFor(`${nameOf(image)}:${version}`, processor);
    docker('tag', `${nameOf(image)}:${version}`, partOf(image, version, processor));
    return partOf(image, version, processor);
  });
  const source = join(resolve(folderOf(folder, processor)), 'source');
  mkdirSync(source, { recursive: true });
  const wanted = [...new Set(parts.flatMap((part) => sourcesIn(packageRecord(part, processor))))].sort();
  const base = baseOf(readFileSync(IMAGES.api, 'utf8'));
  const { status } = spawnSync('docker', ['run', '--rm', '-i', '--user', 'root', '-v', `${source}:/source`, '--entrypoint', 'sh', base, '-c', FETCH_SOURCE],
    { input: `${wanted.join('\n')}\n`, stdio: ['pipe', 'inherit', 'inherit'] });
  if (status !== 0) throw new Error('Debian did not give every source these images need. The lines above say why, and name what is missing.');
  checkSources(source, wanted);
  // Last, so that no file of the images exists without their source beside it.
  docker('save', '-o', join(folderOf(folder, processor), FILE), ...parts);
}

function collect(version, commit, folder) {
  const byImage = {};
  const source = mkdtempSync(join(tmpdir(), 'builtiz-source-'));
  for (const processor of PROCESSORS) {
    const from = folderOf(folder, processor);
    docker('load', '-i', join(from, FILE));
    rmSync(join(from, FILE));
    for (const image of Object.keys(IMAGES)) {
      const name = partOf(image, version, processor);
      mustBeFor(name, processor);
      byImage[`${image} ${processor}`] = sourcesIn(packageRecord(name, processor));
    }
    // A source both processors need has the same files, so it is kept once.
    for (const name of onlyFiles(join(from, 'source'))) copyFileSync(join(from, 'source', name), join(source, name));
    rmSync(join(from, 'source'), { recursive: true });
  }
  const wanted = [...new Set(Object.values(byImage).flat())].sort();
  checkSources(source, wanted);
  const bytes = readdirSync(source).reduce((sum, name) => sum + statSync(join(source, name)).size, 0);
  console.log(`[release] the source of the Debian packages is whole: ${wanted.length} sources, ${Math.round(bytes / 1e6)} MB`);
  writeFileSync(join(source, 'SOURCES.txt'), sourceList(byImage));
  execFileSync('docker', ['build', '--provenance=false', '--platform', 'linux/amd64', '-t', `${nameOf('api')}:${sourceOf(version)}`, ...labels(version, commit, { title: 'Source of the Debian packages in the Builtiz images' }), '-f', '-', source],
    { input: 'FROM scratch\nCOPY . /source\n', stdio: ['pipe', 'inherit', 'inherit'] });
}

async function publish(version, commit) {
  // A run that stopped partway is started again: what is out stays as it is, its parts too.
  for (const [image, tag] of await unpublished(version, (image, tag) => alreadyOut(image, tag, commit))) {
    if (tag === sourceOf(version)) {
      docker('push', `${nameOf(image)}:${tag}`);
      continue;
    }
    const parts = PROCESSORS.map((processor) => partOf(image, version, processor));
    for (const part of parts) docker('push', part);
    docker('buildx', 'imagetools', 'create', '-t', `${nameOf(image)}:${tag}`, ...parts);
  }
}

function verify(version) {
  for (const [image, tag] of published(version)) {
    const name = `${nameOf(image)}:${tag}`;
    const { status, stdout } = spawnSync('docker', ['buildx', 'imagetools', 'inspect', name, '--format', '{{json .Manifest}}'], { encoding: 'utf8' });
    if (status !== 0) throw new Error(`Nobody can download ${name} without signing in. If it is new, an owner of the organization makes the package public in its settings, then runs this job again.`);
    if (tag === sourceOf(version)) {
      console.log(`[release] anyone can download ${name}`);
      continue;
    }
    const found = (JSON.parse(stdout).manifests ?? []).map((one) => one.platform?.architecture);
    for (const processor of PROCESSORS) if (!found.includes(processor)) throw new Error(`${name} has nothing for ${processor}.`);
    console.log(`[release] anyone can download ${name}, for ${PROCESSORS.join(' and ')}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [step, version, commit, ...rest] = process.argv.slice(2);
  const steps = { check, build, save, collect, publish, verify };
  try {
    if (!Object.hasOwn(steps, step ?? '')) throw new Error(`The step is one of ${Object.keys(steps).join(', ')}.`);
    if (!isVersion(version)) throw new Error('The version is three numbers, such as 0.1.0, with no "v".');
    if (step !== 'verify' && !isCommit(commit)) throw new Error('The commit is its full 40 characters.');
    await steps[step](version, commit, ...rest);
  } catch (error) {
    console.error(`[release] ${error.message}`);
    process.exit(1);
  }
}
