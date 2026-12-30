#!/usr/bin/env node
// Builds and publishes the two images a numbered release runs on (.github/workflows/release-images.yml, the only
// thing that runs this; docs/releases/README.md says how to release). Each step is one word:
//
//   check <version> <commit>     refuses unless the commit is on dev, its checks passed, and nothing else has the version
//   build <version> <commit>     builds both images for this machine's processor
//   push <version> <commit> <processor>   uploads them as <version>-<processor>
//   join <version> <commit>      gives <version> to both processors' images at once
//   verify <version>             reads them as a stranger does, with no sign-in
import { execFileSync, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const IMAGES = { api: 'Dockerfile', web: 'Dockerfile.web' };
export const PROCESSORS = ['amd64', 'arm64'];
const REPOSITORY = 'builtiz/builtiz';
export const nameOf = (image) => `ghcr.io/builtiz/${image}`;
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
 * Whether a version is out, from GitHub's answers about the package. Only its own "no such package" (404) means no:
 * the registry itself answers 403 for a package that does not exist yet, as it does for one we may not read.
 */
export async function isOut(image, version, ask) {
  for (let page = 1; ; page++) {
    const { status, body } = await ask(`https://api.github.com/orgs/builtiz/packages/container/${image}/versions?per_page=100&page=${page}`);
    if (status === 404) return false;
    if (status !== 200) throw new Error(`GitHub answered ${status} when asked which versions of ${nameOf(image)} are published.`);
    if (body.some((one) => one.metadata?.container?.tags?.includes(version))) return true;
    if (body.length < 100) return false;
  }
}

async function ask(url) {
  const response = await fetch(url, { headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json' } });
  return { status: response.status, body: await response.json() };
}

/** The commits a published version was built from, one for each processor. */
function builtFrom(image, version) {
  const found = JSON.parse(execFileSync('docker', ['buildx', 'imagetools', 'inspect', `${nameOf(image)}:${version}`, '--format', '{{json .Image}}'], { encoding: 'utf8' }));
  const configs = found.config ? [found] : Object.values(found);
  if (configs.length === 0) throw new Error(`${nameOf(image)}:${version} is published, but it does not say from which commit.`);
  return configs.map((one) => one.config?.Labels?.['org.opencontainers.image.revision'] ?? 'an unknown commit');
}

/** A published version never changes: someone may be running it. Answers whether this image is already out. */
async function alreadyOut(image, version, commit) {
  if (!(await isOut(image, version, ask))) return false;
  const from = builtFrom(image, version);
  if (from.some((one) => one !== commit)) throw new Error(`${nameOf(image)}:${version} is already published from ${from.join(', ')}. Use a new version.`);
  return true;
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
  for (const image of Object.keys(IMAGES)) await alreadyOut(image, version, commit);
}

function build(version, commit) {
  if (git('rev-parse', 'HEAD') !== commit) throw new Error('This checkout is not the commit to release.');
  const labels = {
    source: `https://github.com/${REPOSITORY}`,
    revision: commit,
    version,
    licenses: 'AGPL-3.0-only',
    documentation: `https://github.com/${REPOSITORY}/blob/v${version}/docs/self-host.md`,
  };
  for (const [image, dockerfile] of Object.entries(IMAGES)) {
    docker('build', '--provenance=false', '-t', `${nameOf(image)}:${version}`, '-f', dockerfile,
      ...Object.entries({ ...labels, title: `Builtiz ${image}` }).flatMap(([key, value]) => ['--label', `org.opencontainers.image.${key}=${value}`]), '.');
  }
}

async function push(version, commit, processor) {
  if (!PROCESSORS.includes(processor)) throw new Error(`The processor is one of ${PROCESSORS.join(', ')}.`);
  for (const image of Object.keys(IMAGES)) {
    // Started again after it was published: what is out stays, its parts too.
    if (await alreadyOut(image, version, commit)) continue;
    const built = execFileSync('docker', ['image', 'inspect', '--format', '{{.Architecture}}', `${nameOf(image)}:${version}`], { encoding: 'utf8' }).trim();
    if (built !== processor) throw new Error(`The ${image} image is for ${built}, not ${processor}.`);
    docker('tag', `${nameOf(image)}:${version}`, `${nameOf(image)}:${version}-${processor}`);
    docker('push', `${nameOf(image)}:${version}-${processor}`);
  }
}

async function join(version, commit) {
  for (const image of Object.keys(IMAGES)) {
    // A run that stopped between the two images is started again: the one that is out stays as it is.
    if (await alreadyOut(image, version, commit)) continue;
    const parts = PROCESSORS.map((processor) => `${nameOf(image)}:${version}-${processor}`);
    docker('buildx', 'imagetools', 'create', '-t', `${nameOf(image)}:${version}`, ...parts);
  }
}

function verify(version) {
  for (const image of Object.keys(IMAGES)) {
    const { status, stdout } = spawnSync('docker', ['buildx', 'imagetools', 'inspect', `${nameOf(image)}:${version}`, '--format', '{{json .Manifest}}'], { encoding: 'utf8' });
    if (status !== 0) throw new Error(`Nobody can download ${nameOf(image)}:${version} without signing in. If it is new, an owner of the organization makes the package public in its settings, then runs this job again.`);
    const found = (JSON.parse(stdout).manifests ?? []).map((one) => one.platform?.architecture);
    for (const processor of PROCESSORS) if (!found.includes(processor)) throw new Error(`${nameOf(image)}:${version} has no ${processor} image.`);
    console.log(`[release] anyone can download ${nameOf(image)}:${version}, for ${PROCESSORS.join(' and ')}`);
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
