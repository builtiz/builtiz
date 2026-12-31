#!/usr/bin/env node
// Fails when the build pulls something that can change under it: a GitHub Action not pinned to a full commit, or a
// container image not pinned by digest. A tag (`@v4`, `node:22-slim`) is moved by whoever owns it, and this repo
// deploys what it builds within minutes of a merge. `pnpm check:pins` runs it; CI runs it in the `check` job.
//
// It reads the tracked workflows and local actions under .github, every Dockerfile and every compose file:
// - `uses:` names a full 40-character commit, with the release in a comment (`# v4.4.0`), so a reader and Dependabot
//   can tell what the commit is. An action in this repo (`./…`) needs no pin.
// - `image:`, `container:`, `FROM`, `COPY --from=<image>`, `RUN --mount=…,from=<image>`, `docker://…` and an image named by its registry in a run step carry
//   `name:tag@sha256:…`: the digest is what is pulled, and the tag is kept so Dependabot can offer the next one
//   (in a run step, which Dependabot does not read, the digest alone will do).
// Builtiz's own images in the Compose files carry their version alone: release-images.mjs never changes a published one.
// What it cannot see: an image a run step names without its registry (`docker run postgres:17`), or one whose name
// a script builds at run time. It fails when git lists no workflow or no Dockerfile.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const COMMIT = /^[0-9a-f]{40}$/;
const RELEASE = /^v?\d+(\.\d+)*\b/;
const WITH_DIGEST = /^[^\s@]+:[^\s@:/]+@sha256:[0-9a-f]{64}$/;
const REGISTRY_IMAGE = /(?:^|[\s"'=])((?:ghcr\.io|docker\.io|quay\.io|gcr\.io|registry\.k8s\.io|public\.ecr\.aws|mcr\.microsoft\.com)\/[^\s"']+)/g;

const WORKFLOW = /^\.github\/(workflows\/[^/]+|actions\/.+\/action)\.ya?ml$/;
const DOCKERFILE = /(^|\/)((Dockerfile|Containerfile)(\.(?!md$)[^/.]+)?|[^/]+\.Dockerfile)$/;
const COMPOSE = /(^|\/)(docker-)?compose(\.[^/]+)?\.ya?ml$/;

export function isPinnedFile(path) {
  return WORKFLOW.test(path) || DOCKERFILE.test(path) || COMPOSE.test(path);
}

/** Builtiz's own images in the Compose files, by version: their digest exists only after the commit that names them. */
const OWN_IMAGE = /^ghcr\.io\/builtiz\/(?:api|web):\d+\.\d+\.\d+$/;

const unquote = (value) => value.replace(/^(["'])(.*)\1$/, '$2');

const ANY_DIGEST = /^[^\s@]+@sha256:[0-9a-f]{64}$/;

/** `tagToo`: where Dependabot reads the line, the tag stays beside the digest so it can offer the next one. */
function image(value, what, tagToo = true) {
  return (tagToo ? WITH_DIGEST : ANY_DIGEST).test(value) ? null : `${what} "${value}" is not pinned by digest. Write it as name:tag@sha256:… (docker buildx imagetools inspect name:tag gives the digest).`;
}

function yamlLine(line, compose) {
  const found = [];
  // A YAML comment starts at a # that follows a space or begins the line.
  const [code, ...rest] = line.split(/(?:^|\s)#/);
  const comment = rest.join('#').trim();
  const uses = /^\s*(?:-\s*)?uses:\s*(\S+)\s*$/.exec(code);
  if (uses) {
    const value = unquote(uses[1]);
    if (value.startsWith('./')) return found;
    if (value.startsWith('docker://')) {
      const problem = image(value.slice('docker://'.length), 'The image');
      return problem ? [problem] : found;
    }
    const at = value.lastIndexOf('@');
    const ref = at === -1 ? '' : value.slice(at + 1);
    if (!COMMIT.test(ref)) found.push(`The action "${value}" is not pinned to a full commit. Write it as owner/name@<40-character commit> # <release>.`);
    else if (!RELEASE.test(comment)) found.push(`The action "${value}" has no release in a comment. End the line with # <release>, such as # v4.4.0.`);
    return found;
  }
  // `image:` anywhere, and a job's `container:` when it names the image on its own line. The whole value is read,
  // so one built from an expression (${{ matrix.image }}) fails: nothing here can tell what it pulls.
  const named = /^\s*(?:-\s*)?(?:image|container):\s*(\S.*?)\s*$/.exec(code);
  if (named) {
    // `!reset null` (compose.*.build.yml) takes the image away.
    if (compose && (OWN_IMAGE.test(unquote(named[1])) || named[1] === '!reset null')) return found;
    const problem = image(unquote(named[1]), 'The image');
    return problem ? [problem] : found;
  }
  for (const match of code.matchAll(REGISTRY_IMAGE)) {
    const problem = image(match[1], 'The image', false);
    if (problem) found.push(problem);
  }
  return found;
}

function dockerfileProblems(lines) {
  const found = [];
  const stages = new Set();
  let count = 0;
  lines.forEach((line, index) => {
    if (/^\s*#/.test(line)) return;
    const from = /^\s*FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/i.exec(line);
    if (from) {
      const [, base, name] = from;
      if (base !== 'scratch' && !stages.has(base.toLowerCase())) {
        const problem = image(base, 'The base image');
        if (problem) found.push([index, problem]);
      }
      stages.add(String(count));
      if (name) stages.add(name.toLowerCase());
      count += 1;
      return;
    }
    // COPY --from=<image> and RUN --mount=…,from=<image>: files taken from another image.
    const taken = /^\s*COPY\s+(?:--\S+\s+)*?--from=(\S+)/i.exec(line) ?? /^\s*RUN\s+.*--mount=\S*?\bfrom=([^,\s]+)/i.exec(line);
    if (taken && !stages.has(taken[1].toLowerCase())) {
      const problem = image(taken[1], 'The image files are taken from,');
      if (problem) found.push([index, problem]);
    }
  });
  return found;
}

/** The unpinned things in one file's text, each as "path:line: sentence". */
export function unpinned(path, text) {
  const lines = text.split('\n');
  const found = DOCKERFILE.test(path)
    ? dockerfileProblems(lines)
    : lines.flatMap((line, index) => yamlLine(line, COMPOSE.test(path)).map((problem) => [index, problem]));
  return found.map(([index, problem]) => `${path}:${index + 1}: ${problem}`);
}

function main() {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(isPinnedFile);
  const kinds = [['a workflow', WORKFLOW], ['a Dockerfile', DOCKERFILE]].filter(([, pattern]) => !files.some((file) => pattern.test(file)));
  if (kinds.length > 0) {
    console.error(`check-pins: git lists no ${kinds.map(([name]) => name.replace(/^a /, '')).join(' and no ')} here; the check read nothing it is for.`);
    process.exit(1);
  }
  const found = files.flatMap((file) => unpinned(file, readFileSync(join(root, file), 'utf8')));
  if (found.length > 0) {
    for (const line of found) console.error(`error    ${line}`);
    console.error(`check-pins: ${found.length} unpinned in ${files.length} files.`);
    process.exit(1);
  }
  console.log(`check-pins: ok, ${files.length} files read, every action on a full commit and every image on a digest.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
