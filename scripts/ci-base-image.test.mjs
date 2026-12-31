import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { baseOf, download, WAITS } from './ci-base-image.mjs';

const file = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const digest = `sha256:${'a'.repeat(64)}`;
const aws = `public.ecr.aws/docker/library/node:22-slim@${digest}`;
const hub = `docker.io/library/node:22-slim@${digest}`;
const LIMIT = 'Error response from daemon: toomanyrequests: Data limit exceeded\n';

/** Runs the download with these answers in turn, and says what it asked for and how long it waited. */
async function run(...answers) {
  const asked = [];
  const waited = [];
  const got = await download(aws, (name) => { asked.push(name); return answers.shift(); }, (seconds) => { waited.push(seconds); }).catch((error) => error);
  return { got, asked, waited };
}

test('the registry the Dockerfile names is asked first, and is enough', async () => {
  assert.deepEqual(await run(undefined), { got: aws, asked: [aws], waited: [] });
});

test('when it is over its limit, Docker Hub is asked for the same digest at once', async () => {
  assert.deepEqual(await run(LIMIT, undefined), { got: hub, asked: [aws, hub], waited: [] });
});

test('when both are busy it waits longer each round, then gives up with an error', async () => {
  assert.deepEqual(await run(LIMIT, 'timed out after 120 seconds', LIMIT, undefined), { got: hub, asked: [aws, hub, aws, hub], waited: [WAITS[1]] });
  const { got, asked, waited } = await run(LIMIT, LIMIT, LIMIT, LIMIT, LIMIT, LIMIT, undefined);
  assert.match(got.message, /Neither registry gave the base image/);
  assert.equal(asked.length, 6);
  assert.deepEqual(waited, WAITS.slice(1));
  assert.ok(waited[0] < waited[1]);
});

test('any other failure, such as an image that does not exist, stops at once', async () => {
  for (const wrong of ['manifest unknown: manifest unknown', 'no space left on device', 'denied: requested access is denied', '']) {
    const { got, asked } = await run(wrong, undefined);
    assert.match(got.message, /not tried again/, wrong);
    assert.equal(asked.length, 1, wrong);
  }
});

test('every stage of both Dockerfiles is built on the one pinned base', () => {
  assert.match(baseOf([file('Dockerfile'), file('Dockerfile.web')]), /^public\.ecr\.aws\/docker\/library\/node:22-slim@sha256:[0-9a-f]{64}$/);
  assert.throws(() => baseOf([`FROM ${aws} AS build\n`, `FROM ${aws.replace('aaa', 'bbb')} AS build\n`]), /one base/);
  assert.throws(() => baseOf(['FROM public.ecr.aws/docker/library/node:22-slim\n']), /not a pinned image/);
  assert.throws(() => baseOf(['']), /one base/);
});

test('it never changes the Dockerfiles outside CI', () => {
  const { status, stderr } = spawnSync(process.execPath, ['scripts/ci-base-image.mjs'], { encoding: 'utf8', cwd: new URL('..', import.meta.url), env: { ...process.env, CI: '' } });
  assert.equal(status, 1);
  assert.match(stderr, /runs in CI only/);
});

test('the base is downloaded before the self-host check, and before a release builds anything', () => {
  const step = 'run: node scripts/ci-base-image.mjs';
  const job = (name, its) => file(name).split(`\n  ${its}:\n`)[1].split(/\n  [a-z-]+:\n/)[0];
  for (const [text, next] of [[job('.github/workflows/ci.yml', 'self-host'), 'self-host-smoke.mjs'], [job('.github/workflows/release-images.yml', 'build'), 'release-images.mjs build']]) {
    assert.ok(text.includes(step) && text.indexOf(step) < text.indexOf(next), next);
  }
  // The job that publishes has everything already: it neither builds on the base nor downloads it.
  assert.doesNotMatch(job('.github/workflows/release-images.yml', 'publish'), /ci-base-image|release-images\.mjs build/);
});
