# Queue load test

As of 19 Nov 2026. The brief for the one-day load test of the posting queue, owed under the 18 Nov stack decision (the queue lives in Postgres, through pg-boss) before the first real network connector. Results are at the end, with the date and build they came from.

> A dated record. What is true now is in `docs/architecture.md`; what is still open is in its "Known gaps" and on the Task Board.

## The question

Does the posting queue post every post once, or mark it failed, and never post it twice, at the load and under the failures v1 will meet? A second question rides along: is pg-boss inside Postgres fast and steady enough, or does the stack choice need another look?

## What we measure

| Measure | How |
| --- | --- |
| Posts sent twice | The fake network runs in its own process and keeps a ledger of every post it accepts. A post with two ledger entries was sent twice. Killing a worker does not touch the ledger. |
| Right outcome | Each post's final status against the ledger: posted means exactly 1 entry, failed means 0. A post still claimed (`publishing`) or still `scheduled` after its time counts as lost. |
| Lateness | Seconds from the post's time to when the network received it: median, 90th and 99th percentile, worst. |
| Recovery | Time from a fault to the next post sent, and to every post settled. |
| Worker memory | Resident memory of each worker process every 10 seconds; in the soak, the slope after a 10-minute warm-up. |
| Database connections | `pg_stat_activity` grouped by connection name (`builtiz-worker`, `builtiz-worker-queue`, `builtiz-api`, `builtiz-api-queue`). |
| Queue backlog | Jobs ready to run and the oldest one's wait; pg-boss table size. |
| Posts at once per account | The network counts requests in flight for each account; more than 1 means one account had two posts going at once. |

## Targets

Pass or fail, per scenario.

| Target | Value | Why this number |
| --- | --- | --- |
| Posts sent twice | 0, in every scenario | The product's promise. |
| Lost posts | 0: every post ends posted once, failed with nothing sent, or (once the v1 states exist) "checking" with a check queued | A post nobody settles is a silent miss. |
| Burst lateness | median 5 s or less, 99th percentile 30 s or less, worst 60 s or less, for 500 posts due in one minute across 100 accounts, network median 300 ms and 99th percentile 2 s | The status check turns red at 10 minutes late, and a post more than 15 minutes late records why. 500 in one minute is far above v1's expected volume (about 10 a minute on average at 1,000 accounts posting 5 times a day on 3 networks), and slot times already spread posts 1 to 7 minutes off the quarter hour. |
| After `kill -9` | Every post settled within 15 minutes, none twice | The sweeper settles a stuck post 10 minutes after its claim or its send; one sweep period on top. |
| After a Postgres restart or dropped connections | The worker keeps running, posts again within 30 s of the database answering, none twice | A database blip must not need a person. |
| Deploy overlap | None twice, none lost; posts at once per account measured | The host runs the old and new worker together for about a minute. |
| Soak | Memory slope under 5 MB an hour after warm-up; connections flat and inside the budget; backlog back to 0 within 2 minutes of each burst | A slow leak or a growing backlog shows up in hours, not minutes. |

## Scenarios

| Scenario | Load | Fault |
| --- | --- | --- |
| `burst` | 500 posts due across one minute, 100 accounts, 1 worker | None |
| `faults` | 500 posts due in one minute; 5% refused before storing, 5% stored with the reply lost, 2% stored after the worker's 20 s timeout | None on our side: every one is an unclear send that must end posted if the network has it, failed if not |
| `kill` | 150 posts, network median 1.5 s so requests are in flight | `kill -9` the worker while it is sending; a new worker starts 3 s later, as the host would |
| `pg-restart` | 150 posts | Postgres restarts (fast shutdown) 15 s in |
| `drop` | 150 posts | The publishing worker's application and queue connections are terminated 15 s in. The producer and observer keep their connections. |
| `freeze` | 150 posts | 15 s in, the worker's database connection stops passing bytes without closing, for 45 s or 150 s, then resumes |
| `overlap` | 150 posts | A second worker starts 5 s in; the first gets SIGTERM 25 s in, as in a deploy |
| `soak` | 30 posts a minute, plus 200 due in one minute every 15 minutes, for 2 hours here and 24 hours on the hosted copy | None |

## How it runs

Plain Node scripts in `apps/api/loadtest/`, run as TypeScript by Node 22 with no build step and no new dependency:

- `fake-network-server.ts`: the stand-in network, over HTTP, with latency on a log-normal curve and three faults: refused before storing, reply lost after storing, reply after the client gave up.
- `run.ts`: runs the compiled worker (`dist/worker.js`) as separate processes, schedules posts the same way the API does (post and job in one transaction), injects the fault, samples every 10 seconds and checks every post against the ledger at the end.
- `check.ts`: the outcome rules above.

Faults use only what Postgres and the operating system already have: `kill -9`, `pg_ctl restart` (or `docker compose restart postgres`, through `PG_RESTART_CMD`) and `pg_terminate_backend`.

Use a disposable Postgres instance with a dedicated database named `builtiz_loadtest`. Start with an empty database. The first run marks it for reuse. A restored copy, missing marker or unrelated data can require a fresh database. The runner ignores the app's `DATABASE_URL` and does not load its environment file. Give it a direct URL including a user, host and port, with no query or fragment. The example uses a local fixture. Keep real passwords in the environment.

```sh
pnpm build
cd apps/api
createdb -h 127.0.0.1 -p 5432 -U postgres builtiz_loadtest
export LOADTEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/builtiz_loadtest
node loadtest/run.ts burst
node loadtest/run.ts all
node loadtest/run.ts soak --soak-minutes 120
```

Set `PG_RESTART_CMD` only for an isolated server you intend to restart. A restart affects every database on that server. Without this setting, `all` skips the restart. The restart command runs with a limited environment. For a dedicated remote target, supply `DATABASE_CA_FILE` and run scenarios individually. The freeze relay needs local non-TLS Postgres. Never aim a load run at a shared service.

Each run writes `loadtest/results/<run>/report.json` (not committed), with every sample.

The exit code checks delivery integrity and account order separately. For `drop`, it also requires a confirmed worker disconnect. The report's `disconnect` records the number of worker sessions targeted, successfully signalled and observed gone within the confirmation window. A zero or partial disconnect leaves the run unverified. Each run needs a positive workload, a successful commit for every requested post and a confirmed stop to network activity before the deadline. The runner reconciles post IDs and account IDs against every stored row for the run and the entire dedicated network ledger after workers stop. Burst and soak require one delivery per post. Fault scenarios also allow a failed post with no delivery.

As of 27 Dec 2026 the ledger sequence must start at one and have no gaps. `outOfOrder` counts receipts stored after any later-due post on the same test account, ignoring equal times. `accountOverlaps` counts overlapping requests on one account. Either count above zero fails the run even if `exactlyOnce` passes. Investigate retry waits and eligibility before interpreting a reversal. The fake network records storage order only.

The default fault run allows 600 seconds to settle. A failed check can still block a follower for the 15-minute late-success window. Treat a deadline miss as a failed run. Review the failed attempt, later jobs and recovery separately before changing any acceptance target. For the same run, opt in with `--fault-observation-seconds 1800` (0 by default, maximum 3600). It saves a database snapshot immediately after the timeout in `fault-deadline.json`, including the database observation time, eligible waiting posts, unresolved peers, late-success protection expiry and queued same-lane wakeups. The snapshot shows present conditions and may lag the deadline; a queued job is evidence of a wakeup, not proof that it will run. It keeps the workers running up to the extra observation deadline and records a separate final reconciliation. The original run still fails if it missed its original deadline, regardless of later settlement.

The soak records samples independently of scheduling, including the final wait for delivery. Check `observations` in the report for actual times (epoch milliseconds), the longest gap between samples, missing readings and unavailable workers. Worker and queue pool counts sum all states for each application name. A missing label can mean an idle pool with no open connection. Inspect the series before judging a trend.

For each burst, `drainMs` measures when a query first confirmed zero ready jobs after the last burst post fell due. The whole query and the database timestamp must fit inside the next two minutes. A late or incomplete scheduling batch, an absent reading or no qualifying zero leaves this value null. Inspect the samples to distinguish a slow drain from a measurement gap. An empty ready queue can still have active sends.

Check fault injection, sample coverage, timing, memory, connections and backlog against the targets separately. Missing measurements leave that target unverified. A short local run cannot certify the hosted soak.

## What this test does not prove

- **Real networks.** Their speed, limits, what their errors mean, and whether Bluesky refuses a reused record key. Each connector's research pass and recorded fixtures cover those.
- **The hosted stack.** The Supabase pooler, TLS, a 1 GB database, a 0.5 CPU worker, and the host's own deploy timing. The test is repeated there (below).
- **Other slow failures.** A frozen database connection is covered by the `freeze` scenario (a small relay in `loadtest/freezable-proxy.ts`, no new tool). Not covered: a slow database that still answers, lost packets, and a freeze on the network's side.
- **Months of data.** pg-boss keeps finished jobs 7 days; a 2-hour soak shows the growth rate, not the steady state.
- **The API and the web app under load,** and many people signing in.
- **Clocks on different machines.** Everything here runs on one machine and one clock.

## On the hosted copy

For an opening build with Free limits, set `LOADTEST_WORKER_POLICY=free` on the isolated runner. It starts the publishing worker with `BILLING=free` and `X_POST_CAPS=on` and records the policy in the report. The default remains `off`. The runner never inherits production billing credentials. The synthetic network bypasses customer quotas. Verify the final slot, reconnect and over-limit holds separately with the account and publishing tests.

Open: see `docs/architecture.md`, "Known gaps". The plan: repeat `burst`, `drop`, `overlap` and a 24-hour `soak` on the hosted copy (running since 20 Nov), with the worker on the host and the fake network beside it. What changes:

- **Connections.** Measure direct worker connections separately from the API transaction pooler. One publishing worker uses up to `PUBLISH_CONCURRENCY + 2` application connections (12 by default) and four queue connections. Include the video worker's two application and four queue connections, migration jobs and concurrent instances during deploys. Verify actual database limits and pooler settings on the isolated target before running.
- **Deploys.** The host starts the new worker, sends the old one SIGTERM about 60 seconds later and kills it after `maxShutdownDelaySeconds` (90 in `render.yaml`).
- **Faults.** There is no `kill -9` on the host; a restart from its dashboard sends SIGTERM. A database restart comes from the Supabase dashboard; dropped connections from `pg_terminate_backend`.
- **Speed.** Every query crosses the network between the host and the database, about 1 to 2 ms in one region, and the worker has half a CPU.

## pg-boss facts the design relies on

Read in the installed pg-boss 12.38.2 and its documentation (pgboss.io), 19 Nov 2026.

- A worker loop fetches one job, runs it, then waits for the polling interval. With one loop, the queue posts at most about one post a second. More posts at once need more loops (`localConcurrency`).
- Jobs are fetched in creation order. The publisher checks eligible posts in due order when claiming a job (see “How a post goes out” in `docs/architecture.md`).
- A job whose worker died is failed after its heartbeat window plus the larger of the supervise and monitor intervals (both 60 s by default): about 150 s with a 90 s heartbeat. Lowering both intervals to 15 s gives about 105 s.
- `expireInSeconds` is a hard limit: at the limit pg-boss fails the job and aborts `job.signal`.
- `stop()` waits 30 s by default for running jobs, then fails them.
- `groupConcurrency` (one job at a time per account) re-counts after each fetch and gives back extra jobs (fixed in 12.38.1). The `singleton` policy is enforced by a unique index instead. Neither stops a post from going out twice; the claim does.
- pg-boss uses only transaction-scoped advisory locks and no named prepared statements, so sending jobs through a transaction pooler should work; its LISTEN/NOTIFY does not, and it falls back to polling.

## Results

### Baseline: today's skeleton, 19 Nov 2026

The code as it was before this pass (one worker loop, pg-boss defaults, no sweeper, no pool error listener), on Postgres 16.15 on a 4-CPU Linux machine, network median 300 ms and 99th percentile 2 s unless noted. It measures where we start, not the v1 design.

| Scenario | Posts | Sent twice | Settled | Lateness median / 99th / worst | What happened |
| --- | --- | --- | --- | --- | --- |
| `burst` | 500 | 0 | 500 posted | 227 s / 450 s / 455 s | Every post went out once, but one at a time: never more than 1 request in flight, about 1 post a second. Backlog peaked at 437 ready jobs. Worker memory 64 to 107 MB |
| `kill` (network median 1.5 s) | 150 | 0 | 149 posted, 1 stuck in `publishing` | 96 s / 193 s / 194 s | The killed worker had 1 request in flight. The network got that post, but it stays "publishing" for good: nothing settles a claimed post whose worker died |
| `drop` | 150 | 0 | 15 posted, 135 never sent | 5 s / 9 s / 9 s | The worker crashed: its database pool had no error listener, so the terminated idle connection killed the process. The host would restart it; here nothing did. pg-boss's own pool logged the error and carried on |
| `overlap` | 150 | 0 | 150 posted | 122 s / 170 s / 170 s | Two workers ran together, then the old one stopped cleanly. Up to 2 requests in flight. The run also picked up the 135 posts the `drop` run left behind (285 requests in all), which inflates its lateness; the runner now settles leftovers before each run |
| `pg-restart` | 150 | not counted | not counted | not counted | The worker crashed when Postgres restarted, for the same reason as `drop`. The runner then stopped on its own bug (two output streams closing one log file), now fixed, so this run has no final count |
| `soak`, 1 hour | 2,562 | 0 | 2,562 posted | 34 s / 202 s / 219 s | Each 200-post burst took about 7 minutes to clear at one post a second. Memory 64 to 107 MB, growing 6.6 MB an hour; 4 to 10 connections |

### After this pass's fixes, same day

The same code plus the pool error listeners, with the runner now settling leftovers from earlier runs, restarting a crashed worker after 5 s as the host would, and refusing to share a network port with an earlier run.

| Scenario | Posts | Sent twice | Settled | Lateness median / 99th / worst | What happened |
| --- | --- | --- | --- | --- | --- |
| `drop` | 150 | 0 | 150 posted | 49 s / 97 s / 99 s | 5 connections terminated; the worker logged it and kept posting, no crash |
| `pg-restart` | 150 | 0 | 150 posted | 46 s / 92 s / 92 s | Postgres restarted in 0.2 s; the worker kept running and posted the rest, no crash |
| `overlap` | 150 | 0 | 150 posted | 28 s / 74 s / 74 s | Two workers together (up to 2 requests in flight), then the old one stopped cleanly on SIGTERM |

Lateness is still the one-post-at-a-time limit, not the faults. `kill` is unchanged: the claimed post still waits for a sweeper.

### The v1 queue core, 19 and 20 Nov 2026

The queue part of the publishing core (`docs/architecture.md`, "How a post goes out"): 10 posts at once per worker, one at a time per account, attempt phases, the "checking" state, the sweeper. Same machine, Postgres 16.15, network median 300 ms and 99th percentile 2 s unless noted.

| Scenario | Posts | Sent twice | Settled | Lateness median / 99th / worst | Target met | What happened |
| --- | --- | --- | --- | --- | --- | --- |
| `burst` | 500 in one minute, 100 accounts | 0 | 500 posted | 0.26 s / 0.87 s / 1.0 s | Yes (5 / 30 / 60 s) | 10 requests in flight, never more than 1 per account; backlog peaked at 2 jobs. Was 227 s / 450 s / 455 s |
| `burst`, after Schedule and approve (21 Nov, Postgres 17) | 500 in one minute, 100 accounts, each post with a real account and draft | 0 | 500 posted | 0.17 s / 0.91 s / 0.97 s | Yes | The new columns and indexes changed nothing measurable: at most 9 requests in flight, never more than 1 per account, backlog at most 3 jobs |
| `burst`, after Connect Bluesky (22 Nov, Postgres 16 in a container) | 500 in one minute, 100 accounts, no social account (the test network path) | 0 | 500 posted | 0.17 s / 0.81 s / 1.03 s | Yes | The prepare step, the new outcomes and the router changed nothing measurable for a post with no social account: at most 10 requests in flight, never more than 1 per account, backlog at most 3 jobs. A post with a social account is not load tested yet |
| `faults` | 500, 12% faulty creates | 0 | 470 posted, 30 failed | 13.6 s / 23 s / 24 s | Outcomes yes; median over the burst target | 69 sends were unclear. The check found 39 on the network (posted) and not the other 30 (failed). No post ended failed while the network had it. Slow replies hold a slot for 20 s, and a slot takes at most one post a second, so lateness rises |
| `kill` (network median 1.5 s) | 150 | 0 | 150 posted | 0.17 s / 75 s / 76 s | Yes (settled in 11.5 min, under 15) | Killed with 5 requests in flight. 10 minutes later the sweeper marked those 5 "checking"; the checks found all 5: posted. Their accounts' next posts waited about 90 s for the dead worker's heartbeat to lapse |
| `drop` | 150 | 0 | 150 posted | 0.23 s / 0.98 s / 0.99 s | Yes | 8 connections terminated; no crash, no pause |
| `pg-restart` | 150 | 0 | 150 posted | 0.14 s / 0.73 s / 0.82 s | Yes | Postgres restarted in 0.2 s; no crash, no pause |
| `overlap` | 150 | 0 | 150 posted | 0.22 s / 0.78 s / 0.89 s | Yes | Two workers, then the old one stopped cleanly; never more than 1 request per account |
| `soak`, 2 hours | 5,122 (30 a minute plus 200 in one minute every 15 minutes) | 0 | 5,122 posted | 0.1 s / 0.71 s / 1.84 s | Yes | Worker memory 75 to 108 MB, growing 3.4 MB an hour after warm-up (target under 5). The worker used at most 9 connections (5 from its pool, 4 from the queue). The backlog never passed 2 jobs, so every burst cleared at once. pg-boss's tables grew 2.9 MB; finished jobs are kept 7 days |
| `freeze`, 45 s | 150, 50 accounts | 0 | 150 posted | 21.9 s / 44.6 s / 45.0 s | Yes (no crash, none twice) | The worker's database connection stopped passing bytes for 45 s. Calls gave up at their limits and tried again; posting went on within a second of the freeze ending. The lateness is the freeze itself |
| `freeze`, 150 s, before the retry fix | 150, 50 accounts | 0 | 150 posted | 128.6 s / 667 s / 668 s | None twice, no crash; 4 posts 11 minutes late | 4 job pick-ups sent during the freeze reached the database after the worker's 60 s reply limit, so the database handed out 4 jobs nobody was running. With no retries, pg-boss failed them when their heartbeat lapsed, 102 s later, and the 4 posts waited for the sweeper's 10-minute late drain (sent once each). Their accounts' next posts waited about 4 minutes for those jobs |
| `freeze`, 150 s, with retries | 150, 50 accounts | 0 | 150 posted | 127.5 s / 259 s / 259 s | Yes | The same 4 jobs were lost; each ran again once, 5 s after its heartbeat lapsed, and its post went out 259 s late instead of 668 s, with no sweeper needed. The lateness is the freeze plus the 90 s heartbeat window. Publish jobs now retry up to 3 times (`docs/architecture.md, "How a post goes out"`) |

Worker memory stayed between 65 and 116 MB and the database never saw more than 14 connections from the test (worker and runner together), 16 in the 150 s freeze while timed-out connections were replaced, inside the worker's budget of 12 plus 4 for its queue. A first 2-hour soak was cut short by a machine restart after 31 minutes; the runner now writes every sample to disk as it goes, and the run was repeated. One measurement note: in `faults`, the network saw up to 14 requests at once and 2 for one account. Those are replies slower than the worker's 20 s timeout: the worker had already given up on them (and checked them later) while the network was still holding them open.

**Headroom.** Each worker takes at most about 10 posts a second (10 slots, one post a second each). That covers 500 posts due in one minute with 20% to spare, but not with many slow replies at once. The knobs are `PUBLISH_CONCURRENCY` and the polling interval; both cost database connections or queries, so they are set from the hosted test, not here.

### What the baseline says

- **Exactly once held in every run:** no post was sent twice, including with a worker killed mid-request and two workers at once. The claim does its job.
- **pg-boss and Postgres were not the limit.** The worker was: one job at a time caps posting at about 1 a second, far below the burst target.
- **Recovery is missing,** as expected: a post claimed by a dead worker is never settled (needs the sweeper, the attempt phases and the "checking" state), and a dropped connection crashed the worker (fixed in this pass).
