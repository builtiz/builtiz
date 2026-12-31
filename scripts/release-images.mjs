#!/usr/bin/env node
// Builds and publishes the two images a numbered release runs on (.github/workflows/release-images.yml, the only
// thing that runs this; docs/releases/README.md says how to release). Each step is one word:
//
//   check <version> <commit>     refuses unless the commit is on dev, its checks passed, and nothing else has the version
//   build <version> <commit>     builds both images for this machine's processor, and a third that holds FFmpeg's source
//   push <version> <commit> <processor>   uploads them as <version>-<processor>
//   join <version> <commit>      gives <version> to both processors' images at once
//   verify <version>             reads them as a stranger does, with no sign-in
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const IMAGES = { api: 'Dockerfile', web: 'Dockerfile.web' };
export const PROCESSORS = ['amd64', 'arm64'];
const REPOSITORY = 'builtiz/builtiz';
export const nameOf = (image) => `ghcr.io/builtiz/${image}`;
/** What a version publishes, FFmpeg's source first: the API's image is never out without it. */
export const published = (version) => [['api', `${version}-source`], ['api', version], ['web', version]];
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
 * Downloads the Debian source of FFmpeg and of every package that came with it, at the version the image holds. The
 * API's image has FFmpeg under the GPL, whose source must be there for whoever gets the image (docs/image-licences.md).
 * apt checks each file against Debian's signed lists. Any version it cannot find stops the release.
 */
export const FETCH_SOURCE = `set -eu
export LC_ALL=C
dpkg-query -W -f '\${Package} \${source:Package}=\${source:Version}\\n' | sort > /after
comm -13 /before /after | cut -d ' ' -f 2 | sort -u > /wanted
grep -q '^ffmpeg=' /wanted || { echo 'The image has no FFmpeg of its own' >&2; exit 1; }
sed -i.bak 's/^Types: deb$/Types: deb deb-src/' /etc/apt/sources.list.d/debian.sources
apt-get update
mkdir /source
cd /source
xargs apt-get source --download-only --only-source < /wanted
while IFS='=' read -r name version; do
  grep -qFx "Version: $version" "\${name}_\${version#*:}.dsc" || { echo "No source for $name $version" >&2; exit 1; }
done < /wanted
cp /wanted SOURCES.txt
`;

/** The image of that source: what the API's image has and its base does not, so FFmpeg and what it brought. */
export function sourceDockerfile(dockerfile, image) {
  const base = dockerfile.match(/^FROM (\S+) AS runtime$/m)?.[1];
  if (!base) throw new Error('The Dockerfile names no base for its runtime stage.');
  return `FROM ${base} AS base
RUN LC_ALL=C dpkg-query -W -f '\${Package} \${source:Package}=\${source:Version}\\n' | LC_ALL=C sort > /before
FROM ${image} AS fetch
USER root
COPY --from=base /before /before
RUN <<'EOF'
${FETCH_SOURCE}EOF
FROM scratch
COPY --from=fetch /source /source
`;
}

/**
 * What is left to publish, by whether each image is out. The source follows its image: while the image is not out, a
 * second run has built both again, perhaps with a newer FFmpeg, so the source of the first run must not stay.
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

function build(version, commit) {
  if (git('rev-parse', 'HEAD') !== commit) throw new Error('This checkout is not the commit to release.');
  const labels = {
    source: `https://github.com/${REPOSITORY}`,
    revision: commit,
    version,
    documentation: `https://github.com/${REPOSITORY}/blob/v${version}/docs/self-host.md`,
  };
  const labelled = (more) => Object.entries({ ...labels, ...more }).flatMap(([key, value]) => ['--label', `org.opencontainers.image.${key}=${value}`]);
  for (const [image, dockerfile] of Object.entries(IMAGES)) {
    docker('build', '--provenance=false', '-t', `${nameOf(image)}:${version}`, '-f', dockerfile, ...labelled({ title: `Builtiz ${image}`, licenses: 'AGPL-3.0-only' }), '.');
  }
  const api = `${nameOf('api')}:${version}`;
  execFileSync('docker', ['build', '--provenance=false', '-t', `${api}-source`, ...labelled({ title: 'Source of FFmpeg in the Builtiz api image' }), '-'],
    { input: sourceDockerfile(readFileSync(IMAGES.api, 'utf8'), api), stdio: ['pipe', 'inherit', 'inherit'] });
}

async function push(version, commit, processor) {
  if (!PROCESSORS.includes(processor)) throw new Error(`The processor is one of ${PROCESSORS.join(', ')}.`);
  // Started again after it was published: what is out stays, its parts too.
  for (const [image, tag] of await unpublished(version, (image, tag) => alreadyOut(image, tag, commit))) {
    const local = `${nameOf(image)}:${tag}`;
    const built = execFileSync('docker', ['image', 'inspect', '--format', '{{.Architecture}}', local], { encoding: 'utf8' }).trim();
    if (built !== processor) throw new Error(`${local} is for ${built}, not ${processor}.`);
    docker('tag', local, `${local}-${processor}`);
    docker('push', `${local}-${processor}`);
  }
}

async function join(version, commit) {
  // A run that stopped partway is started again: what is out stays as it is.
  for (const [image, tag] of await unpublished(version, (image, tag) => alreadyOut(image, tag, commit))) {
    docker('buildx', 'imagetools', 'create', '-t', `${nameOf(image)}:${tag}`, ...PROCESSORS.map((processor) => `${nameOf(image)}:${tag}-${processor}`));
  }
}

function verify(version) {
  for (const [image, tag] of published(version)) {
    const name = `${nameOf(image)}:${tag}`;
    const { status, stdout } = spawnSync('docker', ['buildx', 'imagetools', 'inspect', name, '--format', '{{json .Manifest}}'], { encoding: 'utf8' });
    if (status !== 0) throw new Error(`Nobody can download ${name} without signing in. If it is new, an owner of the organization makes the package public in its settings, then runs this job again.`);
    const found = (JSON.parse(stdout).manifests ?? []).map((one) => one.platform?.architecture);
    for (const processor of PROCESSORS) if (!found.includes(processor)) throw new Error(`${name} has nothing for ${processor}.`);
    console.log(`[release] anyone can download ${name}, for ${PROCESSORS.join(' and ')}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [step, version, commit, processor] = process.argv.slice(2);
  const steps = { check, build, push, join, verify };
  try {
    if (!Object.hasOwn(steps, step ?? '')) throw new Error(`The step is one of ${Object.keys(steps).join(', ')}.`);
    if (!isVersion(version)) throw new Error('The version is three numbers, such as 0.1.0, with no "v".');
    if (step !== 'verify' && !isCommit(commit)) throw new Error('The commit is its full 40 characters.');
    await steps[step](version, commit, processor);
  } catch (error) {
    console.error(`[release] ${error.message}`);
    process.exit(1);
  }
}
