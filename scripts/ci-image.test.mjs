import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const helper = fileURLToPath(new URL('./ci-image.mjs', import.meta.url));
const digest = 'sha256:' + 'a'.repeat(64);
const primary = 'public.ecr.aws/docker/library/node:22-slim@' + digest;
const alternate = 'docker.io/library/node:22-slim@' + digest;
const manifest = 'https://public.ecr.aws/v2/docker/library/node/manifests/' + digest;
const source = `# fixture
FROM ${primary} AS build
RUN do-build
FROM ${primary} AS runtime
COPY --from=build /app /app
`;
const rateLimit = `ERROR: failed to build: failed to solve: ${primary}: failed to resolve source metadata for ${primary}: failed to copy: unexpected status from GET request to ${manifest}: 429 Too Many Requests`;

const fakeDocker = `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] !== 'build' || !args.includes('--progress=plain') || args.at(-1) !== '.') process.exit(12);
const source = fs.readFileSync(args[args.indexOf('-f') + 1], 'utf8');
const call = { args, source };
fs.appendFileSync(process.env.CALL_LOG, JSON.stringify(call) + '\\n');
const mode = process.env.FAILURE_MODE;
const isAlternate = source.includes('FROM docker.io/library/node:22-slim@');
if (isAlternate) {
  if (mode === 'hub-refused') {
    fs.writeSync(2, 'ERROR: failed to build: Docker Hub returned 401 Unauthorized');
    process.exit(17);
  }
  if (mode === 'fallback-fails') process.exit(17);
  process.exit(0);
}
if (mode === 'success') process.exit(0);
if (mode === 'layer-429') {
  fs.writeSync(1, 'downloading a layer\\n');
  fs.writeSync(2, process.env.MIRROR_ERROR);
  process.exit(8);
}
if (mode === 'app-error') { console.error('ERROR: failed to build: failed to solve: process "/bin/sh -c pnpm install" did not complete'); process.exit(7); }
if (mode === 'other-429') { console.error('ERROR: failed to build: failed to solve: pnpm registry: 429 Too Many Requests'); process.exit(8); }
if (mode === 'wrong-manifest') { console.error(process.env.OTHER_ERROR); process.exit(9); }
if (mode === 'multiple-errors') console.error('ERROR: failed to build: another unrelated failure');
console.error(process.env.MIRROR_ERROR);
process.exit(6);
`;

function run(t, { mode = 'success', content = source, tag = 'builtiz-api:ci', error = rateLimit } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'builtiz-ci-image-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dockerfile = join(dir, 'Dockerfile');
  const output = join(dir, 'output');
  const log = join(dir, 'calls');
  writeFileSync(dockerfile, content);
  writeFileSync(output, '');
  writeFileSync(log, '');
  writeFileSync(join(dir, 'docker'), fakeDocker, { mode: 0o755 });
  const result = spawnSync(process.execPath, [helper, tag, dockerfile], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 10_000,
    env: {
      PATH: [dir, dirname(process.execPath)].join(delimiter),
      RUNNER_TEMP: dir,
      GITHUB_OUTPUT: output,
      CALL_LOG: log,
      FAILURE_MODE: mode,
      MIRROR_ERROR: error,
      OTHER_ERROR: rateLimit.replace(manifest, manifest.replace(digest, 'sha256:' + 'b'.repeat(64))),
    },
  });
  assert.ifError(result.error);
  assert.equal(readFileSync(dockerfile, 'utf8'), content, 'Tracked Dockerfile must stay unchanged');
  return { result, calls: readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse),
    output: readFileSync(output, 'utf8'), dockerfile };
}

function verifyFallback(runResult) {
  const { result, calls, output } = runResult;
  assert.equal(result.status, 0, result.stderr);
  assert.equal(calls.length, 2);
  const expected = calls[0].source.replaceAll(primary, alternate);
  assert.equal(calls[1].source, expected);
  const selected = output.trim().replace(/^dockerfile=/, '');
  assert.equal(readFileSync(selected, 'utf8'), expected);
  assert.equal(calls[1].args[calls[1].args.indexOf('-f') + 1], selected);
}

test('uses the original Dockerfile and reports the original path when build succeeds', t => {
  const { result, calls, output, dockerfile } = run(t);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].source, source);
  assert.equal(output, `dockerfile=${dockerfile}\n`);
});

test('retries exact ECR manifest 429 once with both FROM lines preserving their digest', t => {
  verifyFallback(run(t, { mode: 'ecr-429' }));
});

test('retries when ECR answers 429 to the HEAD request that comes before the GET', t => {
  const error = rateLimit.replace('failed to copy: unexpected status from GET request', 'unexpected status from HEAD request');
  assert.notEqual(error, rateLimit);
  verifyFallback(run(t, { mode: 'ecr-429', error }));
});

test('the real Dockerfile qualifies for the fallback, so a changed base line cannot quietly turn it off', t => {
  const content = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
  const image = /^FROM (\S+)/m.exec(content)[1];
  const [name, imageDigest] = image.split('@');
  const error = rateLimit.replaceAll(primary, image).replaceAll(digest, imageDigest);
  const { result, calls } = run(t, { mode: 'ecr-429', content, error });
  assert.equal(calls.length, 2, `No retry for the base ${name}: update NODE_BASE in scripts/ci-image.mjs`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(calls[1].source, content.replaceAll(image, image.replace('public.ecr.aws/docker/library/', 'docker.io/library/')));
  assert.doesNotMatch(calls[1].source, /^FROM public\.ecr\.aws/m);
});

test('does not retry the pinned manifest when ECR answers anything but 429', t => {
  for (const answer of ['403 Forbidden', '404 Not Found', '500 Internal Server Error']) {
    const { result, calls, output } = run(t, { mode: 'ecr-error', error: rateLimit.replace('429 Too Many Requests', answer) });
    assert.equal(result.status, 6, answer);
    assert.equal(calls.length, 1, answer);
    assert.equal(output, '', answer);
  }
});

test('does not retry a manifest 429 when the image that failed to resolve is not the pinned base', t => {
  const other = 'public.ecr.aws/docker/library/other:1@' + digest;
  const { result, calls, output } = run(t, { mode: 'ecr-error', error: rateLimit.replaceAll(primary, other) });
  assert.equal(result.status, 6);
  assert.equal(calls.length, 1);
  assert.equal(output, '');
});

test('preserves app build errors and unrelated 429 without retry', t => {
  for (const [mode, code] of [['app-error', 7], ['other-429', 8]]) {
    const { result, calls, output } = run(t, { mode });
    assert.equal(result.status, code);
    assert.equal(calls.length, 1);
    assert.equal(output, '');
  }
});

test('does not retry a different manifest digest', t => {
  const { result, calls, output } = run(t, { mode: 'wrong-manifest' });
  assert.equal(result.status, 9);
  assert.equal(calls.length, 1);
  assert.equal(output, '');
});

test('does not retry when two base stages use different digests', t => {
  const mismatch = source.replace(`FROM ${primary} AS runtime`, `FROM ${primary.replace(digest, 'sha256:' + 'c'.repeat(64))} AS runtime`);
  const { result, calls, output } = run(t, { mode: 'ecr-429', content: mismatch });
  assert.equal(result.status, 6);
  assert.equal(calls.length, 1);
  assert.equal(output, '');
});

test('multiple final errors do not qualify for the fallback', t => {
  const { result, calls, output } = run(t, { mode: 'multiple-errors' });
  assert.equal(result.status, 6);
  assert.equal(calls.length, 1);
  assert.equal(output, '');
});

test('a failed alternate remains failed and publishes no selected Dockerfile', t => {
  const { result, calls, output } = run(t, { mode: 'fallback-fails' });
  assert.equal(result.status, 17);
  assert.equal(calls.length, 2);
  assert.equal(output, '');
});

test('keeps both registry errors on stderr when Docker Hub refuses the retry', t => {
  const { result, calls, output } = run(t, { mode: 'hub-refused' });
  assert.equal(result.status, 17);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].source, source.replaceAll(primary, alternate));
  assert.equal(output, '');
  assert.deepEqual(result.stderr.trimEnd().split('\n'), [
    rateLimit,
    'ERROR: failed to build: Docker Hub returned 401 Unauthorized',
  ]);
  assert.doesNotMatch(result.stdout, /ERROR: failed to build/);
});

test('forwards an unterminated layer 429 on stderr and skips the retry', t => {
  const error = rateLimit.replace('/manifests/', '/blobs/');
  const { result, calls, output } = run(t, { mode: 'layer-429', error });
  assert.equal(result.status, 8);
  assert.equal(calls.length, 1);
  assert.equal(output, '');
  assert.equal(result.stdout, 'downloading a layer\n');
  assert.equal(result.stderr, error + '\n');
});

const videoStage = 'FROM runtime\nWORKDIR /checks/apps/api\nCOPY --from=build /app/node_modules /checks/node_modules\nUSER node\n';

test('FFmpeg test image uses the already selected alternate without changing its extra stage', t => {
  const content = source.replaceAll(primary, alternate) + videoStage;
  const { result, calls } = run(t, { tag: 'builtiz-video-tests:ci', content });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].source, content);
});

test('a new ECR 429 on the FFmpeg test image can fallback with the original extra stage', t => {
  verifyFallback(run(t, { tag: 'builtiz-video-tests:ci', content: source + videoStage, mode: 'ecr-429' }));
});
