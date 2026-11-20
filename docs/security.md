# Security pass

As of 19 Nov 2026. A pass over what exists today: the code, CI and its logs, dependencies, secrets handling and the Docker image. Small fixes were made in the same pull request; the rest is listed with when it happens. The design it checks against is the v1 architecture's "Sign-in, tokens and security" section (approved 19 Nov).

## What was checked and found

| Area | Check | Found | Done |
| --- | --- | --- | --- |
| Secrets in history | gitleaks 8.30.1 over every commit on every branch | No leaks (10 commits). The only hits in the working tree are Next.js build output (`apps/web/.next`), which is ignored and never committed | CI now runs gitleaks on every pull request and push (`secrets` job), pinned to the image digest |
| Dependencies | `pnpm audit` | Production: no known vulnerabilities. Development: 1 moderate, in esbuild 0.18 under drizzle-kit; it affects only esbuild's own development server, which this repo never runs | Left as is; recheck when drizzle-kit drops `@esbuild-kit` |
| Install scripts | pnpm 10 | Packages' install scripts are blocked unless approved, which is the safe default | None needed |
| CI token | `.github/workflows/ci.yml` | The workflow token had the default permissions | `permissions: contents: read` for every job; checkout no longer keeps the token on disk (`persist-credentials: false`) |
| CI actions | `.github/workflows/ci.yml` | Outside actions were referenced by moving tags (`@v4`) | Pinned to the exact commits those tags point to today, with the release in a comment |
| CI logs | All steps | No step prints environment variables. The only database address is CI's own throwaway Postgres, with no password | None needed |
| API exposure | `apps/api` | There is no sign-in yet, so a public API address would let anyone schedule posts | The API now refuses every request but the health checks unless it carries the web app proxy's secret header (`PROXY_SECRETS`, up to two values for rotation, 32 characters or more, compared in constant time), as the architecture planned. Unset on a self-hosted copy |
| Server header | `apps/api` | Answers said `X-Powered-By: Express` | Removed |
| Lost database connections | `packages/db` | The pool had no error listener, so a database restart or a dropped idle connection would crash the process | The pool logs the lost connection and opens a new one; a test terminates its connections and checks it still answers |
| Connection names | API and worker | Connections had no name in `pg_stat_activity` | Named `builtiz-api`, `builtiz-worker` and `-queue` for each one's queue pool |
| Docker image | `Dockerfile` | Runs as the unprivileged `node` user, app files are read-only to it, no secrets or `.env` inside. npm, yarn, corepack and a 23 MB download cache were left in the final image | Package managers and caches removed after install (image 424 MB to 395 MB); checked end to end: migrate, API health, a scheduled post posted by the worker |
| Database TLS | `packages/db`, all pools | Nothing checked the database's certificate | `DATABASE_CA_FILE`: TLS on every connection, the server checked against Supabase's certificate and the public roots, address options that would weaken it ignored. Checked on a local TLS-only Postgres: the right certificate connects; a wrong one, or none, is refused |
| Migrations | `apps/api/src/migrate.ts` | Ran over `DATABASE_URL`, which on the host is the transaction pooler | Uses `DIRECT_DATABASE_URL` when set, as the architecture says |
| Log lines | API and worker | A failed database write was logged with Drizzle's message, which carries the whole statement and its values, so a post's text could reach the host's logs | Log lines carry the database's own error only (`logText` in `packages/db`), with a test. Postgres can still quote a bad value in its own message; the log redactor that comes with sign-in covers the rest |
| Supabase project | Created 20 Nov | Data API on by default; SSL not enforced by default | Data API off, SSL enforced, the IPv4 add-on on. After the first deploy: every Builtiz connection uses TLS; row-level security is on for all three app tables, with no policies; Supabase's public roles (`anon`, `authenticated`, `service_role`) cannot use the `pgboss` and `drizzle` schemas at all, so those tables need no row-level security. Advisor notes left as they are: "RLS enabled, no policy" (intended) and "function search path mutable" on 6 of pg-boss's functions (only the app's own role calls them). Supabase's root certificate ships in the image (`certs/supabase-ca.crt`, fetched from Supabase's public download store) and `render.yaml` sets `DATABASE_CA_FILE` for the API, migrations and worker |
| Input | `POST /api/posts`, `GET /api/posts/:id` | Text length checked (1 to 5,000), time parsed, IDs parsed as UUIDs, queries parameterized, 100 KB body limit (framework default), no CORS | None needed |
| Errors | API | A server error answers with a fixed message and no stack trace | None needed |

## Waits for hosting or a later feature

| Item | When |
| --- | --- |
| Pin the Docker base image by digest and rebuild weekly | Before the repo goes public (v1 polish in the architecture) |
| Scan the Docker image for known vulnerabilities in CI | Same; needs a scanner approved first |
| Dependabot alerts, CodeQL, secret scanning push protection | Repo settings, before the repo goes public; secret scanning is free once it is public |
| The proxy secret: set the same value on the web app proxy and in `PROXY_SECRETS` on the API host, from 1Password | When the hosted copy is set up |
| Supabase's certificate expires in April 2031 | Replace `certs/supabase-ca.crt` before then, when Supabase publishes the next one |
| Rate limits, sign-in, sessions, token encryption, the log redactor and its canary test | With sign-in and the first connector, as designed |
| An uptime check with an alert on `/api/status` (built 20 Nov: it fails when the worker stops, a post is 10 minutes late or the sweeper is late) | Better Stack's free plan (decided 20 Nov): one monitor, email alerts, every 3 minutes |
