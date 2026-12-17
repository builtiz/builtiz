import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { touches } from './deploy-paths.mjs';
import { decide } from './vercel-ignore.mjs';

const SHA = 'c'.repeat(40);
const touchesWeb = (file) => touches('web', file);

test('a docs-only change since the last deployment skips the build', () => {
  const verdict = decide({ previous: SHA, files: ['docs/PROGRESS.md', 'README.md', 'apps/web/PRODUCT.md', 'reviews/shot.png'], touchesWeb });
  assert.equal(verdict.build, false);
});

test('a change to the web app, or to a package it imports, builds', () => {
  for (const file of ['apps/web/app/page.tsx', 'packages/contracts/src/index.ts', 'packages/connectors/src/rules.ts', 'pnpm-lock.yaml']) {
    assert.equal(decide({ previous: SHA, files: ['docs/a.md', file], touchesWeb }).build, true, file);
  }
});

test('a change to the API alone skips the build', () => {
  assert.equal(decide({ previous: SHA, files: ['apps/api/src/main.ts', 'packages/db/src/schema.ts', 'render.yaml'], touchesWeb }).build, false);
});

test('every doubt builds', () => {
  assert.equal(decide({ previous: '', files: [], touchesWeb }).build, true);
  assert.equal(decide({ previous: undefined, files: ['docs/a.md'], touchesWeb }).build, true);
  assert.equal(decide({ previous: 'main', files: ['docs/a.md'], touchesWeb }).build, true);
  assert.equal(decide({ previous: SHA, files: null, touchesWeb }).build, true);
  assert.equal(decide({ previous: SHA, files: [], touchesWeb }).build, true);
});

const run = (env) => spawnSync(process.execPath, ['scripts/vercel-ignore.mjs'], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });

test('run as Vercel runs it: exit 1 builds, with the reason printed', () => {
  const none = run({});
  assert.equal(none.status, 1);
  assert.match(none.stdout, /build: no earlier deployment/);
  // A commit no clone holds: the fetch fails, and the answer is to build.
  const unknown = run({ VERCEL_GIT_PREVIOUS_SHA: 'd'.repeat(40) });
  assert.equal(unknown.status, 1);
  assert.match(unknown.stdout, /could not be read/);
});

test('run as Vercel runs it: the commit already deployed is a redeploy, which builds', () => {
  const same = run({ VERCEL_GIT_PREVIOUS_SHA: spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim() });
  assert.equal(same.status, 1);
  assert.match(same.stdout, /a redeploy/);
});

test('run as Vercel runs it, in a repo of its own: docs since the last deployment exit 0, web code exits 1', () => {
  const repo = mkdtempSync(join(tmpdir(), 'builtiz-vercel-ignore-'));
  const script = join(process.cwd(), 'scripts/vercel-ignore.mjs');
  const git = (...args) => {
    const done = spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, env: { PATH: process.env.PATH }, encoding: 'utf8' });
    assert.equal(done.status, 0, done.stderr);
    return done.stdout.trim();
  };
  const write = (path, text) => {
    mkdirSync(join(repo, path, '..'), { recursive: true });
    writeFileSync(join(repo, path), text);
  };
  try {
    git('init', '-q');
    write('apps/web/app/page.tsx', 'one');
    git('add', '-A');
    git('commit', '-q', '-m', 'first');
    const deployed = git('rev-parse', 'HEAD');
    write('docs/PROGRESS.md', 'a note');
    write('apps/web/PRODUCT.md', 'words');
    git('add', '-A');
    git('commit', '-q', '-m', 'docs');
    const at = (previous) => spawnSync(process.execPath, [script], { cwd: repo, env: { PATH: process.env.PATH, VERCEL_GIT_PREVIOUS_SHA: previous }, encoding: 'utf8' });
    const docs = at(deployed);
    assert.equal(docs.status, 0, docs.stdout);
    assert.match(docs.stdout, /skip: none of the 2 changed files/);
    // A second merge lands before Vercel builds the first: the comparison still starts at the deployed commit.
    write('docs/more.md', 'more');
    write('apps/web/app/page.tsx', 'two');
    git('add', '-A');
    git('commit', '-q', '-m', 'code');
    write('docs/last.md', 'last');
    git('add', '-A');
    git('commit', '-q', '-m', 'docs again');
    const code = at(deployed);
    assert.equal(code.status, 1, code.stdout);
    assert.match(code.stdout, /apps\/web\/app\/page\.tsx/);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
