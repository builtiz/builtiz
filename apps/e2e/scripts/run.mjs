#!/usr/bin/env node
/**
 * Runs the browser tests end to end, the same way locally and in CI:
 *
 *   1. recreates the database `builtiz_e2e` (never any other) and applies the migrations;
 *   2. starts a stand-in for file storage on port 3102 (images are kept in memory), then the API on port 3100, with sign-ups at their default (first person only), and reads the set-up code
 *      it writes to its log;
 *   3. builds the web app as the hosted copy is built (public pages on builtiz.com, a PostHog key and a Sentry
 *      address that the tests catch in the browser, so nothing reaches either service), and starts it on port 3101;
 *   4. runs Playwright, then stops them all. The worker runs too: it checks each uploaded image, as on the hosted copy.
 *
 * It needs Postgres on localhost:5432 (`docker compose up -d`), the `psql` client on the PATH, and a build of the API
 * (`pnpm build`).
 * `E2E_POSTGRES_URL` is the server without a database name (default postgresql://postgres:postgres@localhost:5432).
 * `E2E_SKIP_BUILD=1` reuses the web app's last e2e build (never for the captures, `E2E_CAPTURES=1`, which also refuse an
 * API build older than its sources). Arguments are passed on to Playwright.
 *
 * The web build lands in apps/web/.next, as any build does: run `pnpm build` again before `next start` for anything else.
 */
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { E2E } from '../ports.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..');
const api = join(root, 'apps', 'api');
const web = join(root, 'apps', 'web');

const server = (process.env.E2E_POSTGRES_URL ?? 'postgresql://postgres:postgres@localhost:5432').replace(/\/+$/, '');
if (!/^postgres(ql)?:\/\/[^/]+$/.test(server)) throw new Error('E2E_POSTGRES_URL must name a server with no database, such as postgresql://postgres@localhost:5432.');
const databaseUrl = `${server}/${E2E.database}`;

const children = [];
const stopAll = () => {
  for (const child of children) if (child.exitCode === null) child.kill('SIGTERM');
};
process.on('exit', stopAll);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(130));

/**
 * The environment for the API and the web app: only what a process needs to run (from this shell) and `over`. Nothing
 * else from the shell reaches them, so a developer's own keys and settings never change the run. A key set to null
 * is left out.
 */
const KEPT = /^(PATH|HOME|USER|LANG|LC_\w+|TZ|TMPDIR|TEMP|TMP|SHELL|NODE_OPTIONS|NODE_EXTRA_CA_CERTS|COREPACK_\w+|PNPM_\w+|CI)$/;
function envWith(over) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => KEPT.test(key)));
  for (const [key, value] of Object.entries(over)) {
    if (value === null) delete env[key];
    else env[key] = value;
  }
  return env;
}

/** When a build was last made: the newest file in its folder (tsc writes every file again, and a file left from a removed source stays old). */
function builtAt(folder) {
  let newest = 0;
  for (const entry of readdirSync(folder, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) newest = Math.max(newest, statSync(join(entry.parentPath ?? entry.path, entry.name)).mtimeMs);
  }
  return newest;
}

/** The first source file under `folders` changed after `time` (ms), or null: a build made before it is stale. Tests are not built. */
function newerThan(time, folders) {
  for (const folder of folders) {
    if (!existsSync(folder)) continue;
    for (const entry of readdirSync(folder, { withFileTypes: true, recursive: true })) {
      if (!entry.isFile() || !/\.(ts|tsx|mts|js|mjs|sql|json)$/.test(entry.name) || /\.test\.[mc]?[tj]sx?$/.test(entry.name)) continue;
      const path = join(entry.parentPath ?? entry.path, entry.name);
      if (statSync(path).mtimeMs > time) return path;
    }
  }
  return null;
}

function psql(sql) {
  execFileSync('psql', [`${server}/postgres`, '-v', 'ON_ERROR_STOP=1', '-q', '-c', sql], { stdio: 'inherit' });
}

function run(command, args, options = {}) {
  execFileSync(command, args, { stdio: 'inherit', ...options });
}

/** Starts a long-running process, prefixing its log lines, and answers it with a promise of the first line matching `ready`. */
function start(name, command, args, { env, cwd, ready, onLine = () => {} }) {
  const child = spawn(command, args, { cwd, env: envWith(env), stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let found;
  const seen = new Promise((resolve, reject) => {
    found = resolve;
    child.once('exit', (code) => reject(new Error(`${name} stopped (exit ${code}) before it was ready.`)));
  });
  const timer = setTimeout(() => found(undefined), 60_000);
  for (const stream of [child.stdout, child.stderr]) {
    let rest = '';
    stream.on('data', (chunk) => {
      rest += chunk.toString();
      const lines = rest.split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        // The set-up code is a password until it is used: never print it.
        process.stdout.write(`[${name}] ${line.replace(/enter this code: \S+/, 'enter this code: <hidden>')}\n`);
        onLine(line);
        const match = ready.exec(line);
        if (match) {
          clearTimeout(timer);
          found(match);
        }
      }
    });
  }
  return seen.then((match) => {
    if (!match) throw new Error(`${name} did not say it was ready within 60 seconds.`);
    return match;
  });
}

async function waitFor(url) {
  for (let i = 0; i < 120; i++) {
    try {
      const response = await fetch(url, { redirect: 'manual' });
      if (response.status < 500) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${url} did not answer within 60 seconds.`);
}

if (!existsSync(join(api, 'dist', 'main.js'))) throw new Error('Build the API first: pnpm build');

// The pictures of the app on the public pages are taken from the code in the tree, never an older build: their .json
// says which files drew them (scripts/check-captures.mjs), so a picture from a stale build would pass that check.
if (process.env.E2E_CAPTURES === '1') {
  if (process.env.E2E_SKIP_BUILD === '1') throw new Error('The captures are taken from a fresh build of the web app: run them without E2E_SKIP_BUILD.');
  // Each package against its own build: the API loads the packages from their `dist`, not from the API's.
  for (const folder of [api, ...readdirSync(join(root, 'packages')).map((name) => join(root, 'packages', name))]) {
    if (!existsSync(join(folder, 'src')) || !existsSync(join(folder, 'dist'))) continue;
    const stale = newerThan(builtAt(join(folder, 'dist')), [join(folder, 'src')]);
    if (stale) throw new Error(`The build of ${relative(root, folder)} is older than ${relative(root, stale)}. Build it first (pnpm build), then take the captures.`);
  }
}

// 1. A fresh database each run: nobody has an account, so the API makes a set-up code, and no sign-in limits remain.
psql(`DROP DATABASE IF EXISTS ${E2E.database} WITH (FORCE)`);
psql(`CREATE DATABASE ${E2E.database}`);
run('node', ['dist/migrate.js'], { cwd: api, env: envWith({ DATABASE_URL: databaseUrl, DIRECT_DATABASE_URL: null }) });

// 2. File storage's stand-in, then the API. Its secrets are made for this run only. Analytics and error reports stay off on the server.
await start('storage', 'node', [join(here, 'storage-stand-in.mjs')], { cwd: here, env: {}, ready: /listening on/ });
const tokenKeys = execFileSync('node', ['dist/keygen.js'], { cwd: api }).toString().trim().split('\n').pop();
const apiEnv = {
  DATABASE_URL: databaseUrl,
  DIRECT_DATABASE_URL: null,
  PORT: String(E2E.apiPort),
  APP_URL: E2E.appUrl,
  BETTER_AUTH_SECRET: randomBytes(32).toString('base64'),
  TOKEN_KEYS: tokenKeys,
  SIGNUPS: null,
  POSTHOG_KEY: null,
  SENTRY_DSN: null,
  SMTP_URL: null,
  NODE_ENV: 'production',
  // Images on, against the stand-in (its keys are its own, not secrets).
  STORAGE_ENDPOINT: E2E.storageUrl,
  STORAGE_BUCKET: 'files',
  STORAGE_ACCESS_KEY_ID: 'stand-in-key',
  STORAGE_SECRET_ACCESS_KEY: 'stand-in-secret',
  STORAGE_REGION: null,
  STORAGE_BACKUP_BUCKET: null,
  // For the pictures of the public pages only: LinkedIn, X, Telegram, Discord, YouTube and Instagram are offered, so their rows in
  // Social accounts show (YouTube's and Instagram's tiles only in their own pictures: it is in review, captures.capture.ts). The values are
  // made up and never reach a network; the capture job opens Telegram's form and presses nothing in it.
  ...(process.env.E2E_CAPTURES === '1'
    ? { LINKEDIN_POSTING_CLIENT_ID: 'capture', LINKEDIN_POSTING_CLIENT_SECRET: 'capture', X_POSTING_CLIENT_ID: 'capture', X_POSTING_CLIENT_SECRET: 'capture', TELEGRAM_OFFERED: 'on', DISCORD_POSTING_CLIENT_ID: 'capture', DISCORD_POSTING_CLIENT_SECRET: 'capture', DISCORD_OFFERED: 'on', YOUTUBE_CLIENT_ID: 'capture', YOUTUBE_CLIENT_SECRET: 'capture', YOUTUBE_OFFERED: 'on', INSTAGRAM_APP_ID: 'capture', INSTAGRAM_APP_SECRET: 'capture', INSTAGRAM_CONFIG_ID: 'capture', INSTAGRAM_OFFERED: 'on' }
    : { LINKEDIN_POSTING_CLIENT_ID: null, LINKEDIN_POSTING_CLIENT_SECRET: null, X_POSTING_CLIENT_ID: null, X_POSTING_CLIENT_SECRET: null, TELEGRAM_OFFERED: null, DISCORD_POSTING_CLIENT_ID: null, DISCORD_POSTING_CLIENT_SECRET: null, DISCORD_OFFERED: null, YOUTUBE_CLIENT_ID: null, YOUTUBE_CLIENT_SECRET: null, YOUTUBE_OFFERED: null, INSTAGRAM_APP_ID: null, INSTAGRAM_APP_SECRET: null, INSTAGRAM_CONFIG_ID: null, INSTAGRAM_OFFERED: null }),
};
let setupCode;
const startApi = (env) =>
  start('api', 'node', ['dist/main.js'], {
    cwd: api,
    env,
    ready: /listening on/,
    // Written before "listening on".
    onLine: (line) => {
      const code = /enter this code: (\S+)/.exec(line);
      if (code) setupCode = code[1];
    },
  });
await startApi(apiEnv);
const firstApi = children.at(-1);
if (!setupCode) throw new Error('The API did not write a set-up code to its log.');
// The dated sample week must stay still. In a capture run no worker may pick up
// its fictional scheduled posts. All other runs use the normal image and delivery worker.
if (process.env.E2E_CAPTURES !== '1') await start('worker', 'node', ['dist/worker.js'], { cwd: api, env: apiEnv, ready: /\[worker\] started/ });

// 3. The web app, built as the hosted copy is: with its public pages, a PostHog key and a Sentry address.
const webEnv = {
  SUPPORT_IN_APP: 'on',
  BILLING: 'off',
  SITE_HOST: E2E.siteHost,
  APP_URL: E2E.appUrl,
  API_URL: E2E.apiUrl,
  SIGNUPS: null,
  PROXY_SECRET: null,
  NEXT_PUBLIC_POSTHOG_KEY: E2E.posthogKey,
  NEXT_PUBLIC_SENTRY_DSN: E2E.sentryDsn,
  NEXT_TELEMETRY_DISABLED: '1',
};
const next = join(web, 'node_modules', '.bin', 'next');
if (process.env.E2E_SKIP_BUILD !== '1') run(next, ['build'], { cwd: web, env: envWith(webEnv) });
const built = readFileSync(join(web, '.next', 'BUILD_ID'), 'utf8').trim();
console.log(`[e2e] web build ${built}`);
// Waited for, so a stale server already on the port cannot answer in its place.
await start('web', next, ['start', '--port', String(E2E.webPort)], { cwd: web, env: webEnv, ready: /Ready in/ });
const firstWeb = children.at(-1);
await waitFor(`${E2E.appUrl}/sign-in`);

// 4. The tests, with plans off, as the hosted copy runs today.
const playwright = join(here, '..', 'node_modules', '.bin', 'playwright');
const asked = process.argv.slice(2);
const tests = (args, env = {}) =>
  new Promise((resolve) => {
    const child = spawn(playwright, ['test', '--trace', 'off', ...args], {
      cwd: join(here, '..'),
      stdio: 'inherit',
      env: { ...process.env, E2E_SETUP_CODE: setupCode, E2E_DATABASE_URL: databaseUrl, ...env },
    });
    children.push(child);
    child.on('exit', (code) => resolve(code ?? 1));
  });
// The tests with plans on (*.billing.ts) run after the others, alone or with the whole run: never with a filter that
// names other tests, and never with the captures.
const onlyBilling = asked.includes('--project=billing');
const withBilling = process.env.E2E_CAPTURES !== '1' && (asked.length === 0 || onlyBilling);
const first = await tests(onlyBilling ? ['--project=set-up'] : asked);
if (first !== 0 || !withBilling) process.exit(first);

// 5. The tests with plans on. Plans are read when the API starts and, on the sandbox, name their accounts by id, so
// the API starts again once the first account exists: that account is on Free, and nothing else changes.
const account = execFileSync('psql', ['-X', databaseUrl, '-At', '-v', 'ON_ERROR_STOP=1', '-c', 'select id from accounts order by created_at limit 1']).toString().trim();
if (!/^[0-9a-f-]{36}$/.test(account)) throw new Error('The tests with plans on need the first account, and the database has none.');
const stopped = new Promise((resolve) => firstApi.once('exit', resolve));
firstApi.kill('SIGTERM');
await stopped;
// Reuse the production build, serving the sandbox configuration only for the billing project.
const webStopped = new Promise((resolve) => firstWeb.once('exit', resolve));
firstWeb.kill('SIGTERM');
await webStopped;
const sandboxWeb = {
  ...webEnv,
  BILLING: 'sandbox',
  PADDLE_SANDBOX_CLIENT_TOKEN: 'test_builtiz_checkout',
  PADDLE_SANDBOX_PORTAL_URL: 'https://sandbox-customer-portal.paddle.com/cpl_' + 'e'.repeat(26),
};
// Start a loopback payment provider stand-in with fictional settings. The worker retains its original plans-off
// settings, and the browser project intercepts the Paddle.js script, so there are no calls to Paddle.
const madeUp = (length) => randomBytes(length).toString('hex').slice(0, length);
const prices = {
  PADDLE_PRICE_BUILDER_MONTH: `pri_${madeUp(26)}`,
  PADDLE_PRICE_BUILDER_YEAR: `pri_${madeUp(26)}`,
  PADDLE_PRICE_PRO_MONTH: `pri_${madeUp(26)}`,
  PADDLE_PRICE_PRO_YEAR: `pri_${madeUp(26)}`,
};
const [, paddleFixture] = await start('paddle', 'node', [join(here, 'paddle-stand-in.mjs')], {
  cwd: here,
  env: { ...prices, PADDLE_FIXTURE_ACCOUNT_ID: account },
  ready: /listening on (http:\/\/127\.0\.0\.1:\d+)$/,
});
await startApi({
  ...apiEnv,
  // The production configuration rejects local provider overrides.
  NODE_ENV: 'test',
  BILLING: 'sandbox',
  BILLING_SANDBOX_CHECKOUT: 'on',
  BILLING_ACCOUNTS: `${account}=free`,
  X_POST_CAPS: 'on',
  PADDLE_DEV_URL: paddleFixture,
  PADDLE_API_KEY: `pdl_sdbx_apikey_${madeUp(40)}`,
  PADDLE_WEBHOOK_SECRETS: madeUp(40),
  ...prices,
});
await start('web', next, ['start', '--port', String(E2E.webPort)], { cwd: web, env: sandboxWeb, ready: /Ready in/ });
await waitFor(`${E2E.appUrl}/sign-in`);
process.exit(await tests(['--project=billing'], { E2E_BILLING: '1', E2E_PADDLE_FIXTURE: paddleFixture }));
