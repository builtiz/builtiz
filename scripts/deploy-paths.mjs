// Which files each deployed thing is built from, derived from the workspace: a package's folder, the folders of the
// workspace packages it depends on (and theirs), and the root files its build reads. One list, used three ways:
// - render.yaml's build filters (scripts/deploy-paths.test.mjs fails when they differ from this list), so a merge
//   that changes none of these files restarts no service;
// - Vercel's ignored build step (scripts/vercel-ignore.mjs), so such a merge builds no web app;
// - the after-deploy check (scripts/check-deploy.mjs), which works out which commit each should be running.
// A path missing here is code that never deploys, so the test also reads the Dockerfile's COPY lines, every
// `@builtiz/…` import and every path that leaves a package, and fails when one is not covered.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Never a reason to deploy: no code reads a Markdown file (the test greps the sources for one). Both images copy
 * `docs/image-licences.md`, so the hosted copy may hold an older one until its next deploy; a release builds afresh. */
export const IGNORED = ['**/*.md'];

/** What every pnpm install and TypeScript build in this repo reads from the root. */
const ROOT_FOR_ALL = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', '.pnpmfile.cjs', 'tsconfig.base.json'];

/**
 * The deployed things. `image` is the one Docker image Render runs as the API, the worker and the video worker;
 * `web` is the Next.js app on Vercel. `root` lists what each reads outside the workspace packages.
 */
export const TARGETS = {
  image: {
    package: '@builtiz/api',
    services: ['builtiz-api', 'builtiz-worker', 'builtiz-video-worker'],
    root: [...ROOT_FOR_ALL, 'Dockerfile', '.dockerignore', 'render.yaml', 'LICENSE', 'certs/**'],
  },
  web: { package: '@builtiz/web', services: [], root: [...ROOT_FOR_ALL, '.nvmrc'] },
};

/** The workspace's packages: name → its folder and the workspace packages it names in any dependency list. */
export function workspacePackages(root = REPO_ROOT) {
  const globs = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')
    .split('\n')
    .map((line) => /^\s*-\s*["']?([^"'#\s]+)["']?\s*$/.exec(line)?.[1])
    .filter(Boolean);
  const packages = new Map();
  for (const glob of globs) {
    if (!/^[^*]+\/\*$/.test(glob)) throw new Error(`pnpm-workspace.yaml lists "${glob}"; deploy-paths.mjs reads only "folder/*".`);
    const parent = glob.slice(0, -2);
    for (const entry of readdirSync(join(root, parent), { withFileTypes: true })) {
      const manifest = join(root, parent, entry.name, 'package.json');
      if (!entry.isDirectory() || !existsSync(manifest)) continue;
      const json = JSON.parse(readFileSync(manifest, 'utf8'));
      const named = Object.keys({ ...json.dependencies, ...json.devDependencies, ...json.optionalDependencies, ...json.peerDependencies });
      packages.set(json.name, { dir: `${parent}/${entry.name}`, named });
    }
  }
  for (const item of packages.values()) item.deps = item.named.filter((name) => packages.has(name));
  return packages;
}

/** A package and every workspace package it depends on, directly or through another, by name. */
export function withDependencies(packages, name) {
  const seen = new Set();
  const visit = (current) => {
    if (seen.has(current)) return;
    const item = packages.get(current);
    if (!item) throw new Error(`No workspace package is named "${current}".`);
    seen.add(current);
    item.deps.forEach(visit);
  };
  visit(name);
  return [...seen].sort();
}

/** The paths a target is built from, as globs from the repo's root: package folders first, then root files. */
export function pathsFor(target, packages = workspacePackages()) {
  const spec = TARGETS[target];
  if (!spec) throw new Error(`No deploy target is named "${target}".`);
  const folders = withDependencies(packages, spec.package).map((name) => `${packages.get(name).dir}/**`).sort();
  return [...folders, ...spec.root];
}

/** One glob as a pattern: `**` crosses folders (none included), `*` stays inside one, as Render's filters read them. */
export function globPattern(glob) {
  let source = '';
  for (let i = 0; i < glob.length; i += 1) {
    if (glob.startsWith('**/', i)) {
      source += '(?:.*/)?';
      i += 2;
    } else if (glob.startsWith('**', i)) {
      source += '.*';
      i += 1;
    } else if (glob[i] === '*') source += '[^/]*';
    else source += glob[i].replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`);
}

/** Whether a changed file is one the target is built from. An ignored path never counts, as in Render's filters. */
export function touches(target, file, paths = pathsFor(target)) {
  if (IGNORED.some((glob) => globPattern(glob).test(file))) return false;
  return paths.some((glob) => globPattern(glob).test(file));
}

/** Whether this clone was cut short (`git clone --depth`, or CI's default checkout). */
export function isShallow(cwd = REPO_ROOT) {
  return execFileSync('git', ['rev-parse', '--is-shallow-repository'], { cwd, encoding: 'utf8' }).trim() === 'true';
}

/** dev's own commits from `sha` back, newest first, each with the files it changed (a moved file at both paths). */
export function historyOf(sha, { cwd = REPO_ROOT, limit = 500, shallow = isShallow(cwd) } = {}) {
  // In a shallow clone git shows the oldest commit it holds as adding every file, which would pass for "changed
  // this target's files". So a shallow clone is refused outright.
  if (shallow) throw new Error('This clone does not hold the full history, so which commit changed which files cannot be read. Fetch it all (git fetch --unshallow, or actions/checkout with fetch-depth: 0).');
  // --first-parent: one commit per pull request. -m shows a merge commit's files too.
  const log = execFileSync('git', ['log', '--first-parent', '-m', '--no-renames', '--name-only', '--format=%x00%H', `-${limit}`, sha], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  return log.split('\0').filter(Boolean).map((entry) => {
    const [commit, ...files] = entry.split('\n').filter(Boolean);
    return { commit, files };
  });
}

/**
 * The commits a target may rightly be running, newest first: from the newest commit in `history` back to the
 * newest one that changed one of the target's files. That last one is the commit its deploy was made for; the ones
 * before it changed nothing it is built from, so a deploy of any of them holds the same code. Null when the
 * history given ends before such a commit (it is longer than `historyOf`'s limit): then the answer is unknown.
 */
export function commitsFor(target, history, paths = pathsFor(target)) {
  const commits = [];
  for (const { commit, files } of history) {
    commits.push(commit);
    if (files.some((file) => touches(target, file, paths))) return commits;
  }
  return null;
}
