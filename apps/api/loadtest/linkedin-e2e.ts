/**
 * Connect LinkedIn, end to end, with every piece in its own process: the compiled API, the compiled worker and
 * the stand-in LinkedIn (dist/dev-linkedin.js), against real Postgres. A person is signed up through the API,
 * connects LinkedIn through the stand-in's sign-in page, schedules posts, and the worker posts them. Each case
 * is judged by the stand-in's own ledger: what "LinkedIn" really has.
 *
 *   pnpm build
 *   DATABASE_URL=postgresql://…/an_empty_database node loadtest/linkedin-e2e.ts
 *
 * The database is emptied of nothing and must not be one someone is using: it gets a new account per run.
 * Prints one line per case and exits 1 when any fails.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const apiDir = fileURLToPath(new URL('..', import.meta.url));
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}
const API_PORT = 3111;
const WEB = 'http://localhost:3999'; // APP_URL: the return address the API names; nothing listens there.
const LINKEDIN_PORT = 4111;
const LINKEDIN = `http://127.0.0.1:${LINKEDIN_PORT}`;
const API = `http://127.0.0.1:${API_PORT}`;

const env = {
  ...process.env,
  DATABASE_URL: databaseUrl,
  PORT: String(API_PORT),
  APP_URL: WEB,
  BETTER_AUTH_SECRET: randomBytes(32).toString('base64'),
  SIGNUPS: 'open',
  // A name of its own each run: a name stands for one key on a database (networks/key-records.ts).
  TOKEN_KEYS: `e2e${randomBytes(3).toString('hex')}:${randomBytes(32).toString('base64')}`,
  LINKEDIN_DEV_URL: LINKEDIN,
  LINKEDIN_DEV_PORT: String(LINKEDIN_PORT),
  LINKEDIN_POSTING_CLIENT_ID: 'stand-in-client',
  LINKEDIN_POSTING_CLIENT_SECRET: 'stand-in-secret',
  NODE_ENV: 'development',
};

const children: ChildProcess[] = [];
function start(script: string, ready: RegExp): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], { cwd: apiDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child);
    const timer = setTimeout(() => reject(new Error(`${script} did not start`)), 30_000);
    child.stdout!.on('data', (chunk: Buffer) => {
      if (ready.test(chunk.toString())) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr!.on('data', () => undefined);
    child.on('exit', (code) => code && reject(new Error(`${script} stopped with ${code}`)));
  });
}

let cookie = '';
async function call(method: string, path: string, body?: unknown) {
  const response = await fetch(`${API}${path}`, {
    method,
    redirect: 'manual',
    headers: { origin: WEB, cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const set = response.headers.getSetCookie();
  if (set.length) cookie = set.map((line) => line.split(';')[0]).join('; ');
  const text = await response.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, location: response.headers.get('location') };
}
const ledger = async () => (await (await fetch(`${LINKEDIN}/ledger`)).json()) as { posts: Array<{ commentary: string }>; creates: number };
const control = (step: string) => fetch(`${LINKEDIN}/control/next?step=${step}`, { method: 'POST' });

/** Connect LinkedIn as a person would: press Connect, press Allow on LinkedIn's page, come back. */
async function connectLinkedIn(socialAccountId: string | null = null): Promise<string> {
  const started = await call('POST', '/api/social-accounts/linkedin/start', { socialAccountId });
  const address = new URL(started.json.address);
  const form = new URLSearchParams({ redirect_uri: address.searchParams.get('redirect_uri')!, state: address.searchParams.get('state')!, scope: 'openid,profile,w_member_social', sub: 'demo01', post: 'yes', answer: 'allow' });
  const allowed = await fetch(`${LINKEDIN}/oauth/v2/authorization/answer`, { method: 'POST', body: form, redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  const back = new URL(allowed.headers.get('location')!);
  const landed = await call('GET', `${back.pathname}${back.search}`);
  const connected = new URL(landed.location!).searchParams.get('connected');
  if (!connected) throw new Error(`connect did not finish: ${landed.location}`);
  return connected;
}

async function schedule(text: string, socialAccountId: string, inSeconds: number): Promise<string> {
  const draft = await call('POST', '/api/drafts', { title: '', text });
  // Under a minute away: Post now (it posts 15 seconds after the press). Scheduling takes a minute or more.
  const when = inSeconds < 60 ? { now: true } : { publishAt: new Date(Date.now() + inSeconds * 1000).toISOString() };
  const scheduled = await call('POST', `/api/drafts/${draft.json.id}/schedule`, { revision: draft.json.revision, ...when, socialAccountId });
  if (scheduled.status !== 201) throw new Error(`schedule answered ${scheduled.status} ${JSON.stringify(scheduled.json)}`);
  return scheduled.json.posts[0].id as string;
}
async function waitFor(postId: string, done: (post: any) => boolean, seconds = 120) {
  for (let i = 0; i < seconds; i += 1) {
    const post = (await call('GET', `/api/posts/${postId}`)).json;
    if (done(post)) return post;
    await sleep(1000);
  }
  throw new Error(`post ${postId} did not settle`);
}

const results: Array<{ name: string; ok: boolean; note: string }> = [];
async function step(name: string, run: () => Promise<string>) {
  try {
    results.push({ name, ok: true, note: await run() });
  } catch (error) {
    results.push({ name, ok: false, note: error instanceof Error ? error.message : String(error) });
  }
  const last = results.at(-1)!;
  console.log(`${last.ok ? 'PASS' : 'FAIL'}  ${name}${last.note ? `: ${last.note}` : ''}`);
}

try {
  await start('dist/migrate.js', /done/);
  await start('dist/dev-linkedin.js', /listening/);
  await start('dist/main.js', /listening/);
  await start('dist/worker.js', /started/);
  const email = `e2e-${Date.now()}@builtiz.test`;
  await call('POST', '/api/auth/sign-up/email', { email, password: 'e2e-password-123', name: '' });
  await call('POST', '/api/auth/sign-in/email', { email, password: 'e2e-password-123' });
  let account = '';

  await step('connect through the sign-in page', async () => {
    account = await connectLinkedIn();
    const listed = (await call('GET', '/api/social-accounts')).json.accounts[0];
    if (listed.state !== 'connected' || !listed.signInEndsAt) throw new Error(JSON.stringify(listed));
    return `connected until ${listed.signInEndsAt}`;
  });

  await step('a scheduled post goes out once, by the worker', async () => {
    const id = await schedule('e2e: scheduled #shipit', account, 5);
    const post = await waitFor(id, (p) => p.state !== 'scheduled' && p.state !== 'posting');
    const posts = (await ledger()).posts.filter((p) => p.commentary.startsWith('e2e: scheduled'));
    if (post.state !== 'posted' || posts.length !== 1) throw new Error(`state ${post.state}, ledger ${posts.length}`);
    return `ledger holds 1, ${post.url}`;
  });

  await step('a refused post fails with our own reason, and is not sent again', async () => {
    await control('refused');
    const before = (await ledger()).creates;
    const id = await schedule('e2e: refused', account, 3);
    const post = await waitFor(id, (p) => p.state === 'failed');
    await sleep(5000);
    const after = await ledger();
    if (post.problem !== 'refused' || after.creates - before !== 1 || after.posts.some((p) => p.commentary === 'e2e: refused')) throw new Error(JSON.stringify(post));
    return '1 create, 0 posts';
  });

  await step('a lost reply asks the person, and is never sent again', async () => {
    await control('lost_reply');
    const before = (await ledger()).creates;
    const id = await schedule('e2e: lost reply', account, 3);
    const post = await waitFor(id, (p) => p.state === 'checking' && p.problem === 'unclear');
    await sleep(70_000); // past the first check
    const after = await ledger();
    const again = (await call('GET', `/api/posts/${id}`)).json;
    if (after.creates - before !== 1 || after.posts.filter((p) => p.commentary === 'e2e: lost reply').length !== 1 || again.problem !== 'unclear') throw new Error(JSON.stringify(again));
    const settled = await call('POST', `/api/posts/${id}/settle`, { posted: true });
    return `ledger holds 1, settled as ${settled.json.state}; ${post.state}`;
  });

  await step('a sign-in LinkedIn refuses holds the post and every scheduled one, and a reconnect schedules them', async () => {
    await control('revoked');
    const later = await schedule('e2e: later', account, 3600);
    const id = await schedule('e2e: revoked', account, 3);
    await waitFor(id, (p) => p.state === 'on_hold');
    const held = (await call('GET', `/api/posts/${later}`)).json;
    if (held.state !== 'on_hold') throw new Error(`later is ${held.state}`);
    await connectLinkedIn(account);
    const back = (await call('GET', `/api/posts/${later}`)).json;
    if (back.state !== 'scheduled') throw new Error(`after reconnect later is ${back.state}`);
    if ((await ledger()).posts.some((p) => p.commentary === 'e2e: revoked')) throw new Error('posted while refused');
    return 'on hold, then scheduled again';
  });

  await step('disconnect while a post is scheduled: nothing is sent', async () => {
    const id = await schedule('e2e: disconnect', account, 8);
    const gone = await call('DELETE', `/api/social-accounts/${account}`);
    if (gone.status !== 200) throw new Error(`disconnect ${gone.status}`);
    await sleep(25_000);
    const post = (await call('GET', `/api/posts/${id}`)).json;
    if (post.state !== 'on_hold' || (await ledger()).posts.some((p) => p.commentary === 'e2e: disconnect')) throw new Error(JSON.stringify(post));
    return 'on hold, ledger untouched';
  });
} finally {
  for (const child of children) child.kill('SIGTERM');
}
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
