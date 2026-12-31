#!/usr/bin/env node
// Proves that a stranger can run Builtiz (docs/self-host.md): starts compose.demo.yml, creates the first account with
// the code from the log, connects the simulator, posts once, restarts everything, and reads the account and the post
// again. CI's `self-host` job runs it. It needs Docker only.
//
//   node scripts/self-host-smoke.mjs             the demo
//   node scripts/self-host-smoke.mjs --restore   then also the real copy (compose.self-host.yml): a backup, the keys
//                                                lost, all its data removed, and a restore. It writes a .env file
//                                                while it runs, so it refuses where there is one.
//
// Each is a copy of its own (names and port below), removed with its data at the end. A copy you keep is not touched.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';

const PORT = process.env.SMOKE_PORT ?? '3909';
const APP = `http://localhost:${PORT}`;
const env = { ...process.env, BUILTIZ_DEMO_PORT: PORT, BUILTIZ_PORT: PORT };
const DEMO = ['builtiz-smoke', 'compose.demo.yml'];
const REAL = ['builtiz-smoke-restore', 'compose.self-host.yml'];
let [project, file] = DEMO;
const compose = (...args) => ['compose', '-p', project, '-f', file, ...args];
const run = (...args) => {
  const { status } = spawnSync('docker', compose(...args), { env, stdio: 'inherit' });
  if (status !== 0) throw new Error(`docker compose ${args[0]} failed`);
};
const read = (...args) => execFileSync('docker', compose(...args), { env, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
const say = (line) => console.log(`[smoke] ${line}`);

function check(ok, sentence) {
  if (!ok) throw new Error(`not true: ${sentence}`);
  say(`ok: ${sentence}`);
}

async function until(what, seconds, attempt) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const value = await attempt().catch(() => undefined);
    if (value) return value;
    if (Date.now() > end) throw new Error(`gave up after ${seconds} seconds waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

const cookies = new Map();
const email = 'builder@example.test';
const password = randomUUID();
let account;
async function call(method, path, body) {
  const response = await fetch(`${APP}/api/${path}`, {
    method,
    headers: {
      origin: APP,
      cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
      ...(account ? { 'x-builtiz-account': account } : {}),
      ...(method === 'GET' ? {} : { 'content-type': 'application/json', 'x-builtiz-client': 'web' }),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  for (const cookie of response.headers.getSetCookie()) {
    const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie);
    cookies.set(name, value);
  }
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : undefined;
}

/** Whether something on this address of the machine takes a connection on the port. */
const answers = (host, port) => new Promise((resolve) => {
  const socket = connect({ host, port: Number(port), timeout: 2000 });
  const done = (value) => { socket.destroy(); resolve(value); };
  socket.once('connect', () => done(true)).once('error', () => done(false)).once('timeout', () => done(false));
});

/** Whether a service's own user can open a file. */
const opens = (service, path) => spawnSync('docker', compose('exec', '-T', service, 'cat', path), { env, stdio: 'ignore' }).status === 0;

/** `down` deletes the logs with the containers, so this runs before each one too. `more` holds keys from elsewhere (.env). */
function noKeyInLogs(when, more = '') {
  const logs = read('logs', '--no-log-prefix');
  // The values alone, without the `NAME=` before them: a leak would not carry it.
  const keys = (read('exec', '-T', 'api', 'cat', '/secrets/keys.env', '/secrets/api.json') + more).match(/[0-9a-zA-Z+/]{40,}/g);
  check(logs.includes('[secrets]') && keys.length >= 4 && keys.every((key) => !logs.includes(key)), `no key is in the logs ${when}`);
}

const signUps = async () => (await call('GET', 'sign-in-options')).signUps;

async function firstAccount() {
  run('up', '-d', '--build');
  await until('the web app', 120, signUps);

  check((await signUps()) === 'set_up', 'a new copy asks for the set-up code');
  // Answered like any sign-up, so that a stranger learns nothing, but nobody is made.
  await call('POST', 'auth/sign-up/email', { email, password, name: '' });
  const refused = await call('POST', 'auth/sign-in/email', { email, password }).then(() => '', (error) => error.message);
  check(refused.includes(' answered 401') && (await signUps()) === 'set_up', 'without the code nobody can create the first account');
  const code = await until('the set-up code in the log', 30, async () => /enter this code: (\S+)/.exec(read('logs', '--no-log-prefix', 'api'))?.[1]);
  await call('POST', 'setup', { code });
  await call('POST', 'auth/sign-up/email', { email, password, name: '' });
  // Creating an account never signs in by itself (sign-in/auth.ts, `autoSignIn`): the app's screen does this next too.
  await call('POST', 'auth/sign-in/email', { email, password });
  account = (await call('GET', 'me')).accountId;
  check(Boolean(account), 'the first account is created and signed in');
  check((await signUps()) === 'closed', 'sign-ups close after the first account');
  const others = ['all.json', 'api.json', 'keys.env', 'postgres-password'];
  check(opens('web', '/secrets/web.env') && !others.some((name) => opens('web', `/secrets/${name}`)), 'the web app can read its own key file and no other');
}

/** The image holds the demo's made-up Bluesky and no other test server (Dockerfile). */
function onlyTheSimulator() {
  const files = read('exec', '-T', 'api', 'find', 'apps', 'packages', '-name', 'node_modules', '-prune', '-o', '-name', '*.js', '-print').trim().split('\n');
  // `video-stand-in` is no server: the worker loads it, and refuses to use it in production mode.
  const left = files.filter((path) => /\/dev-|stand-in|\/testing/.test(path) && !path.endsWith('/media/video-stand-in.js')).sort();
  check(files.includes('apps/api/dist/main.js') && left.join() === 'apps/api/dist/dev-bluesky.js,packages/connectors/dist/testing/bluesky-stand-in.js', `the image holds no test server but the simulator (found: ${left.join(', ')})`);
}

async function demo() {
  await firstAccount();
  onlyTheSimulator();
  const login = /handles: ([^,\s]+).*App password for both: (\S+)/.exec(read('logs', '--no-log-prefix', 'simulator'));
  const { account: bluesky } = await call('POST', 'social-accounts/bluesky', { handle: login[1], appPassword: login[2] });
  check(bluesky.state === 'connected', 'the simulator is connected');

  const words = 'Hello from my own copy of Builtiz.';
  const draft = await call('POST', 'drafts', { text: words });
  await call('POST', `drafts/${draft.id}/schedule`, { revision: draft.revision, socialAccountIds: [bluesky.id], now: true });
  const states = async () => (await call('GET', `drafts/${draft.id}`)).posts.map((post) => post.state).join();
  await until('the post to go out', 90, async () => (await states()) === 'posted');
  const record = `fetch('http://127.0.0.1:4010/xrpc/com.atproto.repo.listRecords?repo=${bluesky.networkAccountId}').then((r) => r.json()).then((l) => console.log(JSON.stringify(l.records.map((r) => r.value.text))))`;
  check(read('exec', '-T', 'simulator', 'node', '-e', record).trim() === JSON.stringify([words]), 'the simulator holds the post once');

  // Only the web app is published, and only to this machine.
  const published = read('ps', '--format', 'json').trim().split('\n').flatMap((line) => (JSON.parse(line).Publishers ?? []).filter((one) => one.PublishedPort));
  check(published.length > 0 && published.every((one) => one.URL === '127.0.0.1' && String(one.PublishedPort) === PORT), 'nothing but the web app is published, on 127.0.0.1');
  const outside = Object.values(networkInterfaces()).flat().filter((one) => one.family === 'IPv4' && !one.internal).map((one) => one.address);
  if (outside.length === 0) say('skipped: this machine has no other address to try the port on');
  for (const address of outside) check(!(await answers(address, PORT)), 'the machine\'s other addresses do not answer on the port');

  // `down` removes every container, so only what the volumes hold comes back.
  noKeyInLogs('of the first start');
  run('down');
  run('up', '-d');
  await until('the web app after the restart', 120, signUps);
  check((await call('GET', 'me')).accountId === account, 'after a restart the same sign-in still works');
  check((await states()) === 'posted', 'after a restart the post is still there');
  await until('the connected account', 30, async () => (await call('GET', 'social-accounts')).accounts.some((one) => one.id === bluesky.id));
  check((await signUps()) === 'closed', 'after a restart sign-ups stay closed');

  noKeyInLogs('after a restart');
}

/** docs/self-host.md, "If only the keys are gone": the start is refused, and the data can still be saved. */
async function keysGone(words) {
  run('down');
  execFileSync('docker', ['volume', 'rm', `${project}_secrets`]);
  const { status } = spawnSync('docker', compose('up', '-d'), { env, stdio: 'ignore' });
  check(status !== 0 && read('logs', '--no-log-prefix', 'secrets').includes('its keys are gone'), 'a copy whose keys are gone does not start, and says why');
  const rescue = `${project}-rescue`;
  const image = /image: (postgres:\S+)/.exec(readFileSync(file, 'utf8'))[1];
  try {
    execFileSync('docker', ['run', '-d', '--name', rescue, '--network', 'none', '-v', `${project}_database:/var/lib/postgresql/data`, image]);
    const saved = await until('the rescued database', 60, async () => execFileSync('docker', ['exec', rescue, 'pg_dump', '-U', 'postgres', '-Fc', 'builtiz'], { maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }));
    const rows = execFileSync('docker', ['exec', '-i', rescue, 'pg_restore', '--data-only', '-f', '-'], { input: saved, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    check(rows.includes(words), 'the drafts of a copy whose keys are gone can still be saved');
  } finally {
    spawnSync('docker', ['rm', '-f', rescue], { stdio: 'ignore' });
  }
}

/**
 * docs/self-host.md, "Back up" and "Restore", in the same order. Not covered: the guide's way of copying the key file, the
 * pause, the settling with `--confirm`, and a connected account.
 */
async function restore() {
  await firstAccount();
  const words = 'Words worth a backup.';
  const draft = await call('POST', 'drafts', { text: words });
  const dump = execFileSync('docker', compose('exec', '-T', 'postgres', 'pg_dump', '-U', 'postgres', '-Fc', 'builtiz'), { env, maxBuffer: 256 * 1024 * 1024 });
  const keys = read('exec', '-T', 'api', 'cat', '/secrets/keys.env');
  const at = new Date().toISOString();
  noKeyInLogs('of the real copy');
  await keysGone(words);

  run('down', '--volumes');
  writeFileSync('.env', keys, { mode: 0o600, flag: 'wx' });
  wroteEnv = true;
  run('up', '-d', '--wait', 'postgres');
  execFileSync('docker', compose('exec', '-T', 'postgres', 'pg_restore', '-U', 'postgres', '-d', 'builtiz', '--exit-on-error'), { env, input: dump, stdio: ['pipe', 'inherit', 'inherit'] });
  run('run', '--rm', 'migrate');
  run('run', '--rm', '--no-deps', 'worker', 'node', 'apps/api/dist/restore-settle-command.js', '--backup-at', at);
  run('up', '-d');
  await until('the web app after the restore', 120, signUps);
  check((await call('GET', 'me')).accountId === account, 'after a restore the same sign-in still works, so the old key is in use');
  check((await call('GET', `drafts/${draft.id}`)).text === words, 'after a restore the draft is there');
  cookies.clear();
  await call('POST', 'auth/sign-in/email', { email, password });
  check((await call('GET', 'me')).accountId === account, 'after a restore the password still works');
  const old = /^TOKEN_KEYS=(.+)$/m.exec(keys)[1];
  const used = read('exec', '-T', 'worker', 'node', '-e', 'console.log(process.env.TOKEN_KEYS)').trim();
  check(used === old, 'after a restore the worker uses the key that encrypted the connected accounts');
  noKeyInLogs('after a restore', keys);
}

/** One copy, from its first start to its removal. Its own made-up data goes with it, by its own name. */
async function on(copy, walk) {
  [project, file] = copy;
  cookies.clear();
  account = undefined;
  try {
    await walk();
  } catch (error) {
    spawnSync('docker', compose('ps', '-a'), { env, stdio: 'inherit' });
    spawnSync('docker', compose('logs', '--tail', '40'), { env, stdio: 'inherit' });
    throw error;
  } finally {
    spawnSync('docker', compose('down', '--volumes'), { env, stdio: 'inherit' });
  }
}

const unknown = process.argv.slice(2).filter((flag) => flag !== '--restore');
if (unknown.length > 0) {
  console.error(`[smoke] There is no ${unknown.join(' ')}. Nothing was started.`);
  process.exit(1);
}
const withRestore = process.argv.includes('--restore');
if (withRestore && existsSync('.env')) {
  console.error('[smoke] There is a .env file here, and --restore writes one. Run it in a fresh clone. Nothing was started.');
  process.exit(1);
}
let wroteEnv = false;
let failed = false;
try {
  await on(DEMO, demo);
  if (withRestore) await on(REAL, restore);
  say('everything passed');
} catch (error) {
  failed = true;
  console.error(`[smoke] FAILED: ${error.message}`);
} finally {
  if (wroteEnv) rmSync('.env');
}
process.exit(failed ? 1 : 0);
