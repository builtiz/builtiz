import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CHECKS, isOut, isVersion, notGreen } from './release-images.mjs';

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

test('only "no such package" or a list without it means a version is not out', async () => {
  const listed = (tags) => ({ metadata: { container: { tags } } });
  const answering = (...answers) => async () => answers.shift();
  assert.equal(await isOut('api', '0.1.0', answering({ status: 404, body: {} })), false);
  assert.equal(await isOut('api', '0.1.0', answering({ status: 200, body: [listed(['0.1.0-amd64'])] })), false);
  assert.equal(await isOut('api', '0.1.0', answering({ status: 200, body: [listed(['0.1.0'])] })), true);
  const full = { status: 200, body: Array.from({ length: 100 }, () => listed([])) };
  assert.equal(await isOut('api', '0.1.0', answering(full, { status: 200, body: [listed(['0.1.0'])] })), true, 'on the second page');
  for (const status of [401, 403, 429, 500]) await assert.rejects(isOut('api', '0.1.0', answering({ status, body: {} })), new RegExp(String(status)));
});
