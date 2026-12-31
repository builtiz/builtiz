import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { prepare } from '../self-host/secrets.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const envModule = join(root, 'self-host/env.mjs');
const owner = process.getuid();
const newTokenKey = () => `k20270101abcd:${'a'.repeat(43)}=`;

/** Empty folders for the keys and the database, as on a first start. */
function folders(t) {
  const base = mkdtempSync(join(tmpdir(), 'builtiz-self-host-'));
  t.after(() => rmSync(base, { recursive: true }));
  const [dir, database] = ['keys', 'database'].map((name) => mkdtempSync(join(base, name)));
  return { dir, database, newTokenKey, owners: { root: owner, postgres: owner, node: owner, web: owner } };
}
const contents = (dir) => Object.fromEntries(readdirSync(dir).map((name) => [name, readFileSync(join(dir, name), 'utf8')]));

/** What a program started with the env module sees. */
function seen(dir, env) {
  const names = ['DATABASE_URL', 'DIRECT_DATABASE_URL', 'PROXY_SECRETS', 'BETTER_AUTH_SECRET', 'TOKEN_KEYS'];
  const program = `console.log(JSON.stringify(Object.fromEntries(${JSON.stringify(names)}.map((name) => [name, process.env[name]]))))`;
  return JSON.parse(execFileSync(process.execPath, ['--import', envModule, '-e', program], { env: { PATH: process.env.PATH, BUILTIZ_SECRETS: dir, ...env }, encoding: 'utf8' }));
}

test('the keys are made once, and a second start keeps them', (t) => {
  const place = folders(t);
  assert.equal(prepare(place), true);
  const first = contents(place.dir);
  writeFileSync(join(place.database, 'PG_VERSION'), '17\n');
  assert.equal(prepare({ ...place, newTokenKey: () => assert.fail('a second key was made') }), false);
  assert.deepEqual(contents(place.dir), first);
});

test('two copies never share a key', (t) => {
  const [one, two] = [folders(t), folders(t)];
  prepare(one);
  prepare(two);
  for (const name of ['postgres-password', 'web.env', 'api.json']) assert.notEqual(contents(one.dir)[name], contents(two.dir)[name], name);
});

test('only its owner can read a key file, and nobody can write one', (t) => {
  const place = folders(t);
  prepare(place);
  for (const name of readdirSync(place.dir)) assert.equal(statSync(join(place.dir, name)).mode & 0o777, 0o400, name);
});

test('a database whose keys are gone stops the start and gets no new keys', (t) => {
  const place = folders(t);
  writeFileSync(join(place.database, 'PG_VERSION'), '17\n');
  assert.throws(() => prepare(place), (error) => {
    assert.match(error.message, /its keys are gone/);
    // The section it sends people to is in the guide.
    assert.ok(file('docs/self-host.md').includes(`### ${/See "([^"]+)"/.exec(error.message)[1]}\n`));
    return true;
  });
  assert.deepEqual(readdirSync(place.dir), []);
});

test('the web app and the API get the same secret, and the web app no other key', (t) => {
  const place = folders(t);
  prepare(place);
  const files = contents(place.dir);
  const { PROXY_SECRETS } = JSON.parse(files['api.json']);
  assert.equal(files['web.env'], `PROXY_SECRET=${PROXY_SECRETS}\n`);
});

test('a program gets the made keys when .env says nothing or leaves them empty', (t) => {
  const place = folders(t);
  prepare(place);
  const alone = seen(place.dir, {});
  assert.match(alone.DATABASE_URL, /^postgresql:\/\/postgres:[0-9a-f]{64}@postgres:5432\/builtiz$/);
  assert.equal(alone.TOKEN_KEYS, newTokenKey());
  assert.equal(alone.BETTER_AUTH_SECRET.length, 64);
  // .env.example, copied as it is, holds these names with no value and a developer's database.
  assert.deepEqual(seen(place.dir, { BETTER_AUTH_SECRET: '', TOKEN_KEYS: ' ', DATABASE_URL: 'postgresql://localhost/dev', DIRECT_DATABASE_URL: 'postgresql://localhost/dev' }), alone);
});

test('keys written in .env win, for a restore or a new key', (t) => {
  const place = folders(t);
  prepare(place);
  const own = seen(place.dir, { BETTER_AUTH_SECRET: 'restored-sign-in', TOKEN_KEYS: 'restored:key' });
  assert.equal(own.BETTER_AUTH_SECRET, 'restored-sign-in');
  assert.equal(own.TOKEN_KEYS, 'restored:key');
});

test('without its key files a program does not start', (t) => {
  const place = folders(t);
  prepare(place);
  unlinkSync(join(place.dir, 'api.json'));
  const { status } = spawnSync(process.execPath, ['--import', envModule, '-e', ''], { env: { PATH: process.env.PATH, BUILTIZ_SECRETS: place.dir }, encoding: 'utf8' });
  assert.notEqual(status, 0);
});

const file = (name) => readFileSync(join(root, name), 'utf8');

test('the self-hosted copy never shares a name, and so a database, with the development one', () => {
  const names = ['compose.self-host.yml', 'compose.demo.yml'].map((name) => /^name: (\S+)$/m.exec(file(name))?.[1]);
  assert.equal(new Set(names).size, 2);
  // docker-compose.yml has no name: Compose uses the folder's, "builtiz" for a plain clone.
  assert.equal(/^name:/m.test(file('docker-compose.yml')), false);
  for (const name of names) assert.ok(name && name !== 'builtiz', name);
});

test('every published port is on this machine only', () => {
  for (const name of ['compose.self-host.yml', 'compose.demo.yml']) {
    const ports = [...file(name).matchAll(/^\s+ports:.*\n((?:\s+- .*\n)+)/gm)].flatMap((match) => match[1].trim().split('\n'));
    assert.equal(ports.length, 1, name);
    for (const port of ports) assert.match(port, /^\s*- "127\.0\.0\.1:/, name);
  }
});

test('the two images and the two Postgres lines use the same pinned bytes', () => {
  const bases = ['Dockerfile', 'Dockerfile.web'].flatMap((name) => [...file(name).matchAll(/^FROM (\S+@sha256:\S+)/gm)].map((match) => match[1]));
  assert.equal(bases.length, 4);
  assert.equal(new Set(bases).size, 1);
  const postgres = ['docker-compose.yml', 'compose.self-host.yml'].map((name) => /image: (postgres:\S+)/.exec(file(name))?.[1]);
  assert.ok(postgres[0]);
  assert.equal(postgres[0], postgres[1]);
});
