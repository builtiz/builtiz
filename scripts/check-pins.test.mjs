import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPinnedFile, unpinned } from './check-pins.mjs';

const SHA = 'a'.repeat(40);
const DIGEST = `sha256:${'b'.repeat(64)}`;
const workflow = (text) => unpinned('.github/workflows/ci.yml', text);
const dockerfile = (text) => unpinned('Dockerfile', text);

test('an action pinned to a full commit, with its release in a comment, passes', () => {
  assert.deepEqual(workflow(`      - uses: actions/checkout@${SHA} # v4.4.0\n`), []);
  assert.deepEqual(workflow(`        uses: actions/cache/restore@${SHA} # v6.1.0\n`), []);
});

test('an action on a tag, a branch or a short commit fails', () => {
  for (const ref of ['v4', 'v4.4.0', 'main', SHA.slice(0, 7)]) {
    assert.equal(workflow(`      - uses: actions/checkout@${ref} # v4.4.0\n`).length, 1, ref);
  }
  assert.equal(workflow('      - uses: actions/checkout\n').length, 1);
});

test('a pinned action with no release in a comment fails: nobody can tell what the commit is', () => {
  assert.equal(workflow(`      - uses: actions/checkout@${SHA}\n`).length, 1);
  assert.equal(workflow(`      - uses: actions/checkout@${SHA} # pinned\n`).length, 1);
});

test("an action in this repo needs no pin, and one written in quotes is still read", () => {
  assert.deepEqual(workflow('      - uses: ./.github/actions/setup\n'), []);
  assert.equal(workflow('      - uses: "actions/checkout@v4"\n').length, 1);
  assert.deepEqual(workflow(`      - uses: 'actions/checkout@${SHA}' # v4.4.0\n`), []);
});

test('a container image in a workflow is pinned by digest, with its tag kept', () => {
  assert.deepEqual(workflow(`        image: postgres:17@${DIGEST}\n`), []);
  assert.equal(workflow('        image: postgres:17\n').length, 1);
  assert.equal(workflow(`        image: postgres@${DIGEST}\n`).length, 1);
  assert.equal(workflow(`      - uses: docker://alpine:3.20\n`).length, 1);
  assert.deepEqual(workflow(`      - uses: docker://alpine:3.20@${DIGEST}\n`), []);
});

test('an image named in a run step is pinned by digest', () => {
  assert.deepEqual(workflow(`          ghcr.io/gitleaks/gitleaks@${DIGEST}\n`), []);
  assert.equal(workflow('          docker run --rm ghcr.io/gitleaks/gitleaks:latest git /repo\n').length, 1);
  assert.equal(workflow('        run: docker pull docker.io/library/node:22\n').length, 1);
});

test('a job that runs in a container names a pinned image, in either form', () => {
  assert.equal(workflow('    container: node:22-slim\n').length, 1);
  assert.deepEqual(workflow(`    container: node:22-slim@${DIGEST}\n`), []);
  assert.equal(workflow('    container:\n      image: node:22\n').length, 1);
  assert.deepEqual(workflow(`    container:\n      image: node:22@${DIGEST}\n`), []);
});

test('an image given by an expression cannot be read, so it fails', () => {
  assert.equal(workflow('        image: ${{ matrix.image }}\n').length, 1);
  assert.equal(workflow('    container: ${{ matrix.image }}\n').length, 1);
});

test('a build step that mounts another image needs it pinned', () => {
  assert.equal(dockerfile(`FROM node:22-slim@${DIGEST} AS build\nRUN --mount=type=bind,from=alpine:3,target=/x true\n`).length, 1);
  assert.deepEqual(dockerfile(`FROM node:22-slim@${DIGEST} AS build\nRUN --mount=type=bind,from=build,target=/x true\n`), []);
});

test('a commented-out line is not read', () => {
  assert.deepEqual(workflow('      # - uses: actions/checkout@v4\n'), []);
  assert.deepEqual(dockerfile('# FROM node:22-slim\n'), []);
});

test('a Dockerfile base is pinned by digest with its tag, in every stage', () => {
  assert.deepEqual(dockerfile(`FROM node:22-slim@${DIGEST} AS build\nFROM node:22-slim@${DIGEST} AS runtime\n`), []);
  assert.equal(dockerfile(`FROM node:22-slim AS build\nFROM node:22-slim@${DIGEST}\n`).length, 1);
  assert.equal(dockerfile(`FROM node@${DIGEST}\n`).length, 1);
  assert.equal(dockerfile(`from --platform=linux/amd64 node:22-slim as build\n`).length, 1);
  assert.equal(dockerfile('FROM ${BASE}\n').length, 1);
});

test('a stage built on an earlier stage, or on nothing, needs no pin', () => {
  assert.deepEqual(dockerfile(`FROM node:22-slim@${DIGEST} AS build\nFROM build AS runtime\nFROM scratch\n`), []);
});

test('files copied from another image need that image pinned too', () => {
  assert.equal(dockerfile(`FROM node:22-slim@${DIGEST} AS build\nCOPY --from=ghcr.io/astral-sh/uv:latest /uv /bin/uv\n`).length, 1);
  assert.deepEqual(dockerfile(`FROM node:22-slim@${DIGEST} AS build\nFROM build\nCOPY --from=build /app /app\nCOPY --from=0 /a /a\n`), []);
});

test('a compose file is read for its images', () => {
  assert.equal(unpinned('docker-compose.yml', '    image: postgres:17\n').length, 1);
  assert.deepEqual(unpinned('docker-compose.yml', `    image: "postgres:17@${DIGEST}"\n`), []);
});

test("Builtiz's own images are named by version, in a compose file only", () => {
  assert.deepEqual(unpinned('compose.self-host.yml', 'services:\n  api:\n    image: ghcr.io/builtiz/api:0.1.0\n'), []);
  assert.equal(unpinned('compose.self-host.yml', '    image: ghcr.io/builtiz/api:latest\n').length, 1);
  assert.equal(unpinned('compose.self-host.yml', '    image: ghcr.io/other/api:0.1.0\n').length, 1);
  assert.equal(unpinned('.github/workflows/ci.yml', '    image: ghcr.io/builtiz/api:0.1.0\n').length, 1);
});

test('a problem names its file and line', () => {
  assert.match(workflow('\n\n      - uses: actions/checkout@v4\n')[0], /^\.github\/workflows\/ci\.yml:3: /);
});

test('which files are read', () => {
  for (const path of ['.github/workflows/ci.yml', '.github/workflows/x.yaml', '.github/actions/a/action.yml', 'Dockerfile', 'apps/x/Dockerfile.dev', 'docker/api.Dockerfile', 'Containerfile', 'docker-compose.yml', 'infra/compose.yaml']) {
    assert.equal(isPinnedFile(path), true, path);
  }
  for (const path of ['render.yaml', 'docs/Dockerfile.md', 'apps/web/lib/workflows/ci.yml', '.github/dependabot.yml']) {
    assert.equal(isPinnedFile(path), false, path);
  }
});
