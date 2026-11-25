/**
 * Queue load test. Runs the compiled worker (dist/worker.js) as separate
 * processes against real Postgres and the fake network server, injects
 * faults, and checks every post against the network's ledger.
 *
 *   pnpm build
 *   DATABASE_URL=... node loadtest/run.ts <scenario> [--posts 500] [--accounts 100] ...
 *
 * Scenarios: burst, faults, kill, pg-restart, drop, freeze, overlap, soak, all.
 * Results go to loadtest/results/ (not committed). See docs/load-test.md.
 */
import { spawn, type ChildProcess, execSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, createWriteStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { accounts, createDb, draftTexts, drafts, inTransaction, posts, runMigrations, type DbHandle } from '@builtiz/db';
import { createQueue, installQueue, type Queue } from '@builtiz/queue';
import { check, exactlyOnceHolds, summarize, type CheckResult, type PostRow } from './check.ts';
import type { LedgerRecord } from './fake-network-server.ts';
import { startFreezableProxy, type FreezableProxy } from './freezable-proxy.ts';

const apiDir = fileURLToPath(new URL('..', import.meta.url));
const resultsDir = fileURLToPath(new URL('./results/', import.meta.url));

// ---------- options ----------

const argv = process.argv.slice(2);
const scenarioArg = argv[0] ?? 'burst';
function opt(name: string, fallback: number): number {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0 && argv[i + 1] !== undefined) return Number(argv[i + 1]);
  const env = process.env[`LOADTEST_${name.toUpperCase().replace(/-/g, '_')}`];
  return env !== undefined ? Number(env) : fallback;
}
const options = {
  posts: opt('posts', 500),
  accounts: opt('accounts', 100),
  /** Posts are due across this many seconds. 60 means "the same minute". */
  spreadSeconds: opt('spread-seconds', 60),
  /** How far ahead of the first due time posts are scheduled. */
  leadSeconds: opt('lead-seconds', 45),
  latencyMedianMs: opt('latency-median-ms', 300),
  latencyP99Ms: opt('latency-p99-ms', 2000),
  sampleSeconds: opt('sample-seconds', 10),
  soakMinutes: opt('soak-minutes', 60),
  soakPerMinute: opt('soak-per-minute', 30),
  soakBurstEveryMinutes: opt('soak-burst-every-minutes', 15),
  soakBurstPosts: opt('soak-burst-posts', 200),
  /** How long after the last due time to wait for everything to settle. */
  settleSeconds: opt('settle-seconds', 600),
  /** How long the `freeze` scenario holds the database connection frozen. */
  freezeSeconds: opt('freeze-seconds', 45),
  port: opt('port', 4100),
};

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}
/**
 * How to restart Postgres for the pg-restart scenario, e.g. "docker compose restart postgres".
 * The operator sets it for their own machine; it runs through a shell on purpose.
 */
const pgRestartCmd = process.env.PG_RESTART_CMD;

// ---------- processes ----------

interface Proc {
  name: string;
  child: ChildProcess;
  startedAt: number;
  /** Set when the runner stops it on purpose, so it is not taken for a crash. */
  stopRequested?: boolean;
  exitedAt?: number;
  exitCode?: number | null;
  signal?: NodeJS.Signals | null;
}

/** Every process the runner started, so none outlives it if the runner itself fails. */
const allProcs: Proc[] = [];
process.on('exit', () => {
  for (const p of allProcs) if (p.exitedAt === undefined) p.child.kill('SIGKILL');
});
// A stop signal skips the exit handler unless we exit ourselves.
process.once('SIGTERM', () => process.exit(143));
process.once('SIGINT', () => process.exit(130));

function startProcess(name: string, args: string[], env: Record<string, string>, logFile: string): Proc {
  const out = createWriteStream(logFile, { flags: 'a' });
  const child = spawn(process.execPath, args, { cwd: apiDir, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  // Both streams write to one file, so neither may close it; it closes when the process has.
  child.stdout!.pipe(out, { end: false });
  child.stderr!.pipe(out, { end: false });
  child.on('close', () => out.end());
  const proc: Proc = { name, child, startedAt: Date.now() };
  allProcs.push(proc);
  child.on('exit', (code, signal) => {
    proc.exitedAt = Date.now();
    proc.exitCode = code;
    proc.signal = signal;
    console.log(`[run] ${name} exited (code ${code}, signal ${signal})`);
  });
  return proc;
}

function stop(proc: Proc, signal: NodeJS.Signals): void {
  proc.stopRequested = true;
  proc.child.kill(signal);
}

function rssMb(pid: number | undefined): number | null {
  if (!pid) return null;
  try {
    const status = readFileSync(`/proc/${pid}/status`, 'utf8');
    const kb = Number(status.match(/VmRSS:\s+(\d+)/)?.[1]);
    return Number.isFinite(kb) ? Math.round((kb / 1024) * 10) / 10 : null;
  } catch {
    return null;
  }
}

// ---------- the fake network ----------

class Network {
  readonly url: string;
  constructor(url: string) {
    this.url = url;
  }
  async get<T>(path: string): Promise<T> {
    const r = await fetch(new URL(path, this.url));
    return (await r.json()) as T;
  }
  async post(path: string, body: unknown): Promise<void> {
    await fetch(new URL(path, this.url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }
  ledger() {
    return this.get<{ records: LedgerRecord[] }>('/ledger').then((r) => r.records);
  }
  stats() {
    return this.get<Record<string, unknown> & { inFlight: number }>('/stats');
  }
}

// ---------- database helpers ----------

async function q<T = Record<string, unknown>>(handle: DbHandle, text: string, values: unknown[] = []): Promise<T[]> {
  const r = await handle.pool.query(text, values);
  return r.rows as T[];
}

async function sample(handle: DbHandle, runTag: string, workers: Proc[], network: Network) {
  const at = new Date().toISOString();
  const safe = async <T>(f: () => Promise<T>): Promise<T | null> => {
    try {
      return await f();
    } catch {
      return null;
    }
  };
  const connections = await safe(() =>
    q<{ app: string; state: string; n: number }>(
      handle,
      `select coalesce(nullif(application_name, ''), '(none)') as app, coalesce(state, '?') as state, count(*)::int as n
       from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() group by 1, 2 order by 1, 2`,
    ),
  );
  const totalConnections = await safe(() =>
    q<{ n: number }>(handle, `select count(*)::int as n from pg_stat_activity where datname = current_database()`).then((r) => r[0]!.n),
  );
  const jobs = await safe(() =>
    q<{ state: string; n: number }>(handle, `select state::text, count(*)::int as n from pgboss.job where name = 'publish-post' group by 1`),
  );
  const readyBacklog = await safe(() =>
    q<{ n: number; oldest: number | null }>(
      handle,
      `select count(*)::int as n, extract(epoch from now() - min(start_after))::float as oldest
       from pgboss.job where name = 'publish-post' and state in ('created', 'retry') and start_after <= now()`,
    ).then((r) => r[0]!),
  );
  const postStatus = await safe(() =>
    q<{ status: string; n: number }>(handle, `select status::text, count(*)::int as n from posts where text like $1 group by 1`, [`${runTag}%`]),
  );
  const overdue = await safe(() =>
    q<{ n: number }>(
      handle,
      `select count(*)::int as n from posts where text like $1 and status = 'scheduled' and publish_at < now() - interval '60 seconds'`,
      [`${runTag}%`],
    ).then((r) => r[0]!.n),
  );
  const pgbossBytes = await safe(() =>
    q<{ bytes: string }>(
      handle,
      `select coalesce(sum(pg_total_relation_size(c.oid)), 0)::bigint as bytes
       from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'pgboss' and c.relkind = 'r'`,
    ).then((r) => Number(r[0]!.bytes)),
  );
  const net = await safe(() => network.stats());
  return {
    at,
    workers: workers.map((w) => ({ name: w.name, pid: w.child.pid, alive: w.exitedAt === undefined, rssMb: w.exitedAt === undefined ? rssMb(w.child.pid) : null })),
    connections,
    totalConnections,
    jobs,
    readyBacklog,
    postStatus,
    overdue,
    pgbossBytes,
    networkInFlight: net?.inFlight ?? null,
  };
}

// ---------- scheduling posts the way the API does ----------

/** The load test's accounts, made once per database and reused by every later run. */
const loadTestAccountIds: string[] = [];
async function loadTestAccounts(handle: DbHandle, count: number): Promise<string[]> {
  while (loadTestAccountIds.length < count) {
    const [row] = await handle.db.insert(accounts).values({}).returning({ id: accounts.id });
    loadTestAccountIds.push(row!.id);
  }
  return loadTestAccountIds.slice(0, count);
}

async function schedulePosts(
  handle: DbHandle,
  queue: Queue,
  runTag: string,
  dueTimes: Date[],
  startIndex: number,
  concurrency = 8,
): Promise<number> {
  let next = 0;
  let failed = 0;
  // Every post belongs to a real account and comes from a draft, as Schedule makes it.
  const accountIds = await loadTestAccounts(handle, options.accounts);
  async function one(i: number) {
    try {
      await inTransaction(handle.db, async ({ db, executor }) => {
        const text = `${runTag} ${startIndex + i}`;
        const accountId = accountIds[(startIndex + i) % accountIds.length]!;
        const [draft] = await db.insert(drafts).values({ accountId }).returning({ id: drafts.id });
        await db.insert(draftTexts).values({ draftId: draft!.id, text });
        const [post] = await db
          .insert(posts)
          .values({ text, publishAt: dueTimes[i]!, accountId, draftId: draft!.id })
          .returning();
        await queue.schedulePublish(post!.id, post!.socialAccountId ?? post!.accountId, post!.publishAt, executor);
      });
    } catch (error) {
      failed += 1;
      console.error('[run] could not schedule a post', error);
    }
  }
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < dueTimes.length) {
        const i = next++;
        await one(i);
      }
    }),
  );
  return failed;
}

/**
 * Posts left over from an earlier run (a crashed worker, a stopped run) would be picked up by
 * this run's workers and skew its numbers. Mark them failed so the claim skips them. Refuses to
 * run on a database that holds any post the load test did not make.
 */
async function settleLeftovers(handle: DbHandle): Promise<number> {
  const foreign = await q<{ n: number }>(handle, `select count(*)::int as n from posts where text not like 'loadtest %'`);
  if (foreign[0]!.n > 0) {
    throw new Error('This database holds posts the load test did not make. Use a database only for the load test.');
  }
  const rows = await q<{ n: number }>(
    handle,
    `with s as (update posts set status = 'failed', last_error = 'left over from an earlier load test run'
                where status in ('scheduled', 'publishing', 'unconfirmed') returning 1)
     select count(*)::int as n from s`,
  );
  // Their queued jobs would still cost the worker a fetch and a poll each. The runner may touch
  // pg-boss's table here because this database holds nothing but load test posts (checked above).
  await q(handle, `delete from pgboss.job where name in ('publish-post', 'check-post') and state in ('created', 'retry')`);
  return rows[0]!.n;
}

async function readPosts(handle: DbHandle, runTag: string): Promise<PostRow[]> {
  const rows = await q<{ id: string; status: string; publish_at: Date; posted_at: Date | null }>(
    handle,
    `select id, status::text, publish_at, posted_at from posts where text like $1`,
    [`${runTag}%`],
  );
  return rows.map((r) => ({ id: r.id, status: r.status, publishAt: r.publish_at, postedAt: r.posted_at }));
}

const TERMINAL = new Set(['posted', 'failed']);

/** Waits until every post of the run is posted or failed, the network is idle, or the deadline passes. */
async function settle(handle: DbHandle, runTag: string, network: Network, deadline: number): Promise<number> {
  for (;;) {
    let open = -1;
    try {
      const rows = await q<{ n: number }>(handle, `select count(*)::int as n from posts where text like $1 and status not in ('posted', 'failed')`, [`${runTag}%`]);
      open = rows[0]!.n;
      const stats = await network.stats();
      if (open === 0 && stats.inFlight === 0) return Date.now();
    } catch {
      // the database may be restarting
    }
    if (Date.now() > deadline) return Date.now();
    await sleep(1_000);
  }
}

// ---------- one scenario ----------

interface ScenarioPlan {
  name: string;
  workers: number;
  /** Things to do while posts are due, in seconds after the first due time. */
  events: Array<{ atSeconds: number; label: string; run: (ctx: Ctx) => Promise<void> }>;
  network?: Partial<{ latencyMedianMs: number; latencyP99Ms: number; lostReplyRate: number; refuseRate: number; slowRate: number }>;
  /** Workers reach Postgres through a relay the scenario can freeze. */
  viaProxy?: boolean;
}

interface Ctx {
  handle: DbHandle;
  workers: Proc[];
  network: Network;
  startWorker: (name: string) => Proc;
  log: (line: string) => void;
  proxy: FreezableProxy | null;
}

/** Waits for the fake network this run started. Another process on the port would mix two runs' ledgers. */
async function waitForNetwork(network: Network, proc: Proc): Promise<void> {
  for (let i = 0; ; i++) {
    if (proc.exitedAt !== undefined) {
      throw new Error(`The fake network could not start: is port ${options.port} taken by an earlier run? Stop it, or pass --port.`);
    }
    try {
      await network.stats();
      if (proc.exitedAt === undefined) return;
    } catch {
      // not listening yet
    }
    if (i > 50) throw new Error('The fake network did not start.');
    await sleep(100);
  }
}

async function waitForInFlight(network: Network, min: number, timeoutMs: number): Promise<number> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const s = await network.stats();
    if (s.inFlight >= min || Date.now() > deadline) return s.inFlight;
    await sleep(50);
  }
}

async function runScenario(plan: ScenarioPlan, base: { handle: DbHandle; queue: Queue }) {
  const runId = `${plan.name}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const runTag = `loadtest ${randomUUID().slice(0, 8)}`;
  const dir = `${resultsDir}${runId}/`;
  mkdirSync(dir, { recursive: true });
  const events: Array<{ at: string; label: string }> = [];
  const log = (label: string) => {
    events.push({ at: new Date().toISOString(), label });
    console.log(`[run] ${label}`);
  };
  const leftovers = await settleLeftovers(base.handle);
  if (leftovers > 0) log(`marked ${leftovers} posts left over from an earlier run as failed`);

  // The network
  const networkProc = startProcess('fake-network', ['loadtest/fake-network-server.ts', String(options.port), `${dir}ledger.jsonl`], {}, `${dir}fake-network.log`);
  const network = new Network(`http://127.0.0.1:${options.port}`);
  await waitForNetwork(network, networkProc);
  await network.post('/config', { latencyMedianMs: options.latencyMedianMs, latencyP99Ms: options.latencyP99Ms, ...plan.network });

  // Workers
  const workers: Proc[] = [];
  let stopping = false;
  let restarts = 0;
  const proxy = plan.viaProxy ? await startFreezableProxy(databaseUrl!) : null;
  const workerDatabaseUrl = proxy?.url ?? databaseUrl!;
  const startWorker = (name: string): Proc => {
    const p = startProcess(name, ['dist/worker.js'], { DATABASE_URL: workerDatabaseUrl, FAKE_NETWORK_URL: network.url }, `${dir}${name}.log`);
    workers.push(p);
    log(`started ${name} (pid ${p.child.pid})`);
    // A worker that exits on its own (a crash) is restarted after 5 s, as the host would.
    // One stopped on purpose (SIGKILL or SIGTERM from a scenario) is not.
    p.child.on('exit', (code, signal) => {
      if (stopping || p.stopRequested) return;
      restarts += 1;
      log(`${name} crashed (code ${code}); restarting in 5 s, as the host would`);
      setTimeout(() => {
        if (!stopping) startWorker(`${name}-restart-${restarts}`);
      }, 5_000);
    });
    return p;
  };
  for (let i = 1; i <= plan.workers; i++) startWorker(`worker-${i}`);
  await sleep(3_000);

  // Posts, due across the spread, starting after the lead
  const t0 = Date.now() + options.leadSeconds * 1000;
  const due = Array.from({ length: options.posts }, (_, i) => new Date(t0 + Math.floor(((i + Math.random()) / options.posts) * options.spreadSeconds * 1000)));
  const scheduleStarted = Date.now();
  const scheduleFailed = await schedulePosts(base.handle, base.queue, runTag, due, 0);
  log(`scheduled ${options.posts - scheduleFailed} posts in ${((Date.now() - scheduleStarted) / 1000).toFixed(1)} s, due from ${new Date(t0).toISOString()} over ${options.spreadSeconds} s`);

  // Samples
  const samples: unknown[] = [];
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      const s = await sample(base.handle, runTag, workers, network);
      samples.push(s);
      // On disk as it happens, so a crash or a restart keeps everything sampled so far.
      appendFileSync(`${dir}samples.jsonl`, `${JSON.stringify(s)}\n`);
      await sleep(options.sampleSeconds * 1000);
    }
  })();

  // Events
  const ctx: Ctx = { handle: base.handle, workers, network, startWorker, log, proxy };
  for (const e of [...plan.events].sort((a, b) => a.atSeconds - b.atSeconds)) {
    const wait = t0 + e.atSeconds * 1000 - Date.now();
    if (wait > 0) await sleep(wait);
    log(`event: ${e.label}`);
    try {
      await e.run(ctx);
    } catch (error) {
      log(`event failed: ${e.label}: ${String(error)}`);
    }
  }

  // Settle
  const lastDue = t0 + options.spreadSeconds * 1000;
  const wait = lastDue - Date.now();
  if (wait > 0) await sleep(wait);
  const settledAt = await settle(base.handle, runTag, network, lastDue + options.settleSeconds * 1000);
  log(`settled ${((settledAt - lastDue) / 1000).toFixed(1)} s after the last due time`);
  await sleep(2_000);
  sampling = false;
  await sampler;

  const postsRows = await readPosts(base.handle, runTag);
  const ledger = await network.ledger();
  const runPostIds = new Set(postsRows.map((p) => p.id));
  const result = check(postsRows, ledger.filter((r) => runPostIds.has(r.postId)), new Date());
  const netStats = await network.stats();
  const workerSummary = workers.map((w) => ({
    name: w.name,
    exitCode: w.exitCode ?? null,
    signal: w.signal ?? null,
    crashed: w.exitedAt !== undefined && !w.stopRequested,
  }));

  stopping = true;
  for (const w of workers) if (w.exitedAt === undefined) stop(w, 'SIGTERM');
  await sleep(1_500);
  stop(networkProc, 'SIGTERM');
  await proxy?.close();

  const report = {
    runId,
    scenario: plan.name,
    crashRestarts: restarts,
    options,
    network: plan.network ?? {},
    events,
    workers: workerSummary,
    networkStats: netStats,
    result,
    exactlyOnce: exactlyOnceHolds(result),
    samples,
  };
  writeFileSync(`${dir}report.json`, JSON.stringify(report, null, 2));
  printReport(report.scenario, result, report.exactlyOnce, workerSummary, netStats, samples as Sample[]);
  return report;
}

type Sample = Awaited<ReturnType<typeof sample>>;

function printReport(name: string, r: CheckResult, ok: boolean, workers: unknown, net: Record<string, unknown>, samples: Sample[]) {
  const rss = samples.flatMap((s) => s.workers.map((w) => w.rssMb).filter((v): v is number => v !== null));
  const conns = samples.map((s) => s.totalConnections).filter((v): v is number => v !== null);
  const backlog = samples.map((s) => s.readyBacklog?.n).filter((v): v is number => v !== undefined && v !== null);
  console.log(`\n=== ${name} ===`);
  console.log(`every post settled once: ${ok ? 'yes' : 'NO'} (sent twice: ${r.sentTwice}, still claimed: ${r.stuckPublishing}, never sent: ${r.missed})`);
  console.log(JSON.stringify({ ...r, lateness: undefined }, null, 0));
  console.log(`lateness (s): ${JSON.stringify(r.lateness)}`);
  console.log(`worker RSS MB: ${JSON.stringify(summarize(rss))}; connections: max ${Math.max(0, ...conns)}; ready backlog: max ${Math.max(0, ...backlog)}`);
  console.log(`network: ${JSON.stringify({ requests: net.requests, creates: net.creates, maxInFlight: net.maxInFlight, maxInFlightPerAccount: net.maxInFlightPerAccount })}`);
  console.log(`workers: ${JSON.stringify(workers)}\n`);
}

// ---------- scenarios ----------

const killNow = (signal: NodeJS.Signals) => async (ctx: Ctx) => {
  const live = ctx.workers.find((w) => w.exitedAt === undefined);
  if (!live) return;
  const inFlight = await waitForInFlight(ctx.network, 1, 20_000);
  ctx.log(`sending ${signal} to ${live.name} with ${inFlight} requests in flight`);
  stop(live, signal);
};

const plans: Record<string, () => ScenarioPlan> = {
  burst: () => ({ name: 'burst', workers: 1, events: [] }),
  // Network faults on 12% of creates: refused before storing (a 503), reply lost after storing,
  // and a reply slower than the worker's 20 s timeout that is stored anyway. Every one of them is
  // an unclear send, so it must end "posted" if the network has it and "failed" if not, never sent twice.
  faults: () => ({
    name: 'faults',
    workers: 1,
    network: { refuseRate: 0.05, lostReplyRate: 0.05, slowRate: 0.02 },
    events: [],
  }),
  kill: () => ({
    name: 'kill',
    workers: 1,
    network: { latencyMedianMs: 1500, latencyP99Ms: 4000 },
    events: [
      { atSeconds: 10, label: 'kill -9 the worker mid-request', run: killNow('SIGKILL') },
      { atSeconds: 13, label: 'start a replacement worker, as the host would', run: async (ctx) => void ctx.startWorker('worker-2') },
    ],
  }),
  'pg-restart': () => ({
    name: 'pg-restart',
    workers: 1,
    events: [
      {
        atSeconds: 15,
        label: 'restart Postgres',
        run: async (ctx) => {
          if (!pgRestartCmd) throw new Error('PG_RESTART_CMD is not set');
          const started = Date.now();
          execSync(pgRestartCmd, { stdio: 'ignore' });
          ctx.log(`Postgres restarted in ${((Date.now() - started) / 1000).toFixed(1)} s`);
        },
      },
    ],
  }),
  drop: () => ({
    name: 'drop',
    workers: 1,
    events: [
      {
        atSeconds: 15,
        label: 'terminate every other database connection',
        run: async (ctx) => {
          const rows = await q<{ n: number }>(
            ctx.handle,
            `select count(pg_terminate_backend(pid))::int as n from pg_stat_activity
             where datname = current_database() and pid <> pg_backend_pid() and backend_type = 'client backend'`,
          );
          ctx.log(`terminated ${rows[0]?.n ?? 0} connections`);
        },
      },
    ],
  }),
  // The database stops answering without closing anything, as a hung server or a dead network
  // path does, then comes back. The worker reaches it through a relay the runner can freeze.
  freeze: () => ({
    name: 'freeze',
    workers: 1,
    viaProxy: true,
    events: [
      {
        atSeconds: 15,
        label: `freeze the database connection for ${options.freezeSeconds} s`,
        run: async (ctx) => ctx.proxy?.freeze(),
      },
      {
        atSeconds: 15 + options.freezeSeconds,
        label: 'unfreeze the database connection',
        run: async (ctx) => ctx.proxy?.unfreeze(),
      },
    ],
  }),
  overlap: () => ({
    name: 'overlap',
    workers: 1,
    events: [
      { atSeconds: 5, label: 'start the new worker (deploy begins)', run: async (ctx) => void ctx.startWorker('worker-2') },
      {
        atSeconds: 25,
        label: 'SIGTERM the old worker (deploy ends)',
        run: async (ctx) => {
          const old = ctx.workers[0];
          if (old) stop(old, 'SIGTERM');
        },
      },
    ],
  }),
};

// ---------- soak ----------

async function runSoak(base: { handle: DbHandle; queue: Queue }) {
  const runId = `soak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const runTag = `loadtest ${randomUUID().slice(0, 8)}`;
  const dir = `${resultsDir}${runId}/`;
  mkdirSync(dir, { recursive: true });
  await settleLeftovers(base.handle);
  const networkProc = startProcess('fake-network', ['loadtest/fake-network-server.ts', String(options.port), `${dir}ledger.jsonl`], {}, `${dir}fake-network.log`);
  const network = new Network(`http://127.0.0.1:${options.port}`);
  await waitForNetwork(network, networkProc);
  await network.post('/config', { latencyMedianMs: options.latencyMedianMs, latencyP99Ms: options.latencyP99Ms });
  const workers: Proc[] = [startProcess('worker-1', ['dist/worker.js'], { DATABASE_URL: databaseUrl!, FAKE_NETWORK_URL: `http://127.0.0.1:${options.port}` }, `${dir}worker-1.log`)];
  await sleep(3_000);

  const start = Date.now();
  const end = start + options.soakMinutes * 60_000;
  const samples: Sample[] = [];
  let index = 0;
  let scheduleFailed = 0;
  let nextBurst = start + 2 * 60_000;
  let nextSample = start;
  // Every 10 s, schedule the posts due in one 10-second window about a minute ahead.
  for (let windowStart = start + 60_000; windowStart < end; windowStart += 10_000) {
    const n = Math.round((options.soakPerMinute / 6) * (0.5 + Math.random()));
    let due = Array.from({ length: n }, () => new Date(windowStart + Math.random() * 10_000));
    if (windowStart >= nextBurst) {
      // A slot-time burst: many posts due in the same minute.
      due = due.concat(Array.from({ length: options.soakBurstPosts }, () => new Date(windowStart + Math.random() * 60_000)));
      nextBurst += options.soakBurstEveryMinutes * 60_000;
    }
    scheduleFailed += await schedulePosts(base.handle, base.queue, runTag, due, index, 4);
    index += due.length;
    while (Date.now() < windowStart - 50_000) {
      if (Date.now() >= nextSample) {
        const s = await sample(base.handle, runTag, workers, network);
        samples.push(s);
        appendFileSync(`${dir}samples.jsonl`, `${JSON.stringify(s)}\n`);
        nextSample += options.sampleSeconds * 1000;
      }
      await sleep(500);
    }
  }
  const settledAt = await settle(base.handle, runTag, network, end + 5 * 60_000);
  samples.push(await sample(base.handle, runTag, workers, network));
  const postsRows = await readPosts(base.handle, runTag);
  const ledger = (await network.ledger()).filter((r) => r.postId);
  const result = check(postsRows, ledger, new Date());
  const netStats = await network.stats();
  stop(workers[0]!, 'SIGTERM');
  await sleep(1_500);
  stop(networkProc, 'SIGTERM');

  // Memory slope after a 10-minute warm-up, in MB per hour.
  const points = samples
    .map((s) => ({ t: (Date.parse(s.at) - start) / 3_600_000, rss: s.workers[0]?.rssMb ?? null }))
    .filter((p): p is { t: number; rss: number } => p.rss !== null && p.t > 10 / 60);
  const n = points.length;
  const mt = points.reduce((a, p) => a + p.t, 0) / Math.max(1, n);
  const mr = points.reduce((a, p) => a + p.rss, 0) / Math.max(1, n);
  const slope = points.reduce((a, p) => a + (p.t - mt) * (p.rss - mr), 0) / Math.max(1e-9, points.reduce((a, p) => a + (p.t - mt) ** 2, 0));
  const report = {
    runId,
    scenario: 'soak',
    options,
    scheduled: index,
    scheduleFailed,
    settledSecondsAfterEnd: (settledAt - end) / 1000,
    result,
    exactlyOnce: exactlyOnceHolds(result),
    rssSlopeMbPerHour: Math.round(slope * 10) / 10,
    networkStats: netStats,
    samples,
  };
  writeFileSync(`${dir}report.json`, JSON.stringify(report, null, 2));
  printReport('soak', result, report.exactlyOnce, [{ name: 'worker-1', exitCode: workers[0]!.exitCode ?? null }], netStats, samples);
  console.log(`rss slope after warm-up: ${report.rssSlopeMbPerHour} MB/hour over ${n} samples; pgboss bytes first/last: ${samples[0]?.pgbossBytes} / ${samples.at(-1)?.pgbossBytes}`);
  return report;
}

// ---------- main ----------

async function main() {
  mkdirSync(resultsDir, { recursive: true });
  await runMigrations(databaseUrl!);
  await installQueue(databaseUrl!);
  const handle = createDb(databaseUrl!, 10);
  handle.pool.on('error', (error) => console.error('[run] pool error', error.message));
  // The runner schedules posts the way the API does, so it uses the API's queue role.
  const queue = await createQueue(databaseUrl!, { role: 'api' });
  const names =
    scenarioArg === 'all' ? ['burst', 'faults', 'kill', 'drop', 'freeze', 'overlap', ...(pgRestartCmd ? ['pg-restart'] : [])] : [scenarioArg];
  const summary: Array<{ scenario: string; exactlyOnce: boolean; result: CheckResult }> = [];
  for (const name of names) {
    if (name === 'soak') {
      const r = await runSoak({ handle, queue });
      summary.push({ scenario: 'soak', exactlyOnce: r.exactlyOnce, result: r.result });
      continue;
    }
    const plan = plans[name];
    if (!plan) throw new Error(`Unknown scenario ${name}. Use: ${Object.keys(plans).join(', ')}, soak, all`);
    const r = await runScenario(plan(), { handle, queue });
    summary.push({ scenario: name, exactlyOnce: r.exactlyOnce, result: r.result });
  }
  await queue.stop();
  await handle.pool.end();
  console.log('\nsummary');
  for (const s of summary) console.log(`${s.scenario.padEnd(12)} settled once: ${s.exactlyOnce ? 'yes' : 'NO '}  ${JSON.stringify(s.result.byStatus)}  sentTwice=${s.result.sentTwice}  lateness p50/p99/max=${s.result.lateness.p50}/${s.result.lateness.p99}/${s.result.lateness.max}s`);
  process.exit(summary.every((s) => s.exactlyOnce) ? 0 : 1);
}

await main();
