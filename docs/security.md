# Security pass

As of 8 Dec 2026 (open items moved out 27 Nov; the checks below are as of 19 to 22 Nov; the scan exceptions as of 8 Dec). A pass over what exists today: the code, CI and its logs, dependencies, secrets handling and the Docker image. Small fixes were made in the same pull request; the rest is listed with when it happens. The design it checks against is the v1 architecture's "Sign-in, tokens and security" section (approved 19 Nov).

> A dated record. What is true now is in `docs/architecture.md`; what is still open is in its "Known gaps" and on the Task Board.

## Secrets scan exceptions

`.gitleaksignore` lists findings the `secrets` job skips. Each entry is one finding (commit, file, rule, line), never a file or a rule, and each needs a written reason here.

| Finding | Why it is skipped | Added |
| --- | --- | --- |
| `8adf70c…:docs/research/2026-12-04-measurement/handover.md:generic-api-key:265` | A research note quoted a made-up test key (`phc_` followed by sample text) from a test file. It was never a real key. The line was reworded the next day, but the squash-merged commit stays in `dev`'s history, which cannot be rewritten on a shared branch | 3 Dec 2026, Chintan's yes |
| `8eb901e…:apps/web/lib/telegram-connect.test.ts:telegram-bot-api-token:20`, `…social-accounts-api.test.ts:…:84`, `…packages/connectors/test/telegram.test.ts:…:93` and `:94` | Telegram's tests (#92) wrote made-up bot tokens in a real token's shape. None was ever a real token. The tests now build them at runtime (#99), but the squash-merged commit stays in `dev`'s history. Four spots, one finding: the scan on `dev` reported "leaks found: 1" and, run without `--verbose`, does not say which spot it was (the two at lines 93 and 94 hold 34 characters after the colon, likely below the rule's length, so the finding is probably line 20 or 84). Each entry names one exact spot (commit, file, rule, line), so the four together skip nothing else. Confirm with a verbose scan and drop the extra three when one is run | 8 Dec 2026, Chintan's yes ("gitleaks ok") |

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
| Input | `POST /api/drafts/:id/schedule`, `/api/posts` (Schedule and approve) | Words checked against the draft revision the person saw (1 to 280 characters), times parsed strictly and kept between 1 minute and a year ahead, IDs parsed as UUIDs, every query names the account, queries parameterized, 100 KB body limit, no CORS | None needed |
| Errors | API | A server error answers with a fixed message and no stack trace | None needed |

## Done since this pass

Every item of this pass that was still open is now in `docs/architecture.md`, "Known gaps" (image pinning and scanning, repository settings, the certificate date, secret rotation, Better Auth advisories, limits per email, the password reset command, the uptime check). Done:

| Item | What |
| --- | --- |
| Stored sign-ins of social accounts | Done 22 Nov with the first connector: encrypted with AES-256-GCM, bound to their row, keys in `TOKEN_KEYS` (set it on the API and the worker from 1Password; without it social accounts are off). A test looks for the app password and every pass in the log and the tables. There is no general log redactor. By convention a connector does not log, and the code that holds a sign-in logs only a problem's name and the network's own answer cut to one line; the test above is what checks it |
| Calls to addresses that come from outside (a handle's server, a link in a post) | Done 22 Nov: one guarded client refuses private, local and reserved addresses, plain http and odd ports, and connects to the address it checked (`apps/api/src/networks/guarded-http.ts`, with tests) |
| A person's picture | The address comes from the person's own Bluesky server, so it can name any https host. The browser loads it with no referrer, which still shows that host the viewer's address and when they looked. Only https addresses with no space, quote, angle bracket or control character are kept |
| Replacing a `TOKEN_KEYS` key | Put the new key first and keep the old one after it, on the API and the worker; run `pnpm --filter @builtiz/api run rekey`, which stores every sign-in again under the newest key and prints counts only; when it reports nothing unreadable, remove the old key |

## Sign-in pass

As of 20 Nov 2026, for the pull request that adds sign-in to the API. Each row has a test unless it says otherwise. Six reviews ran on it: three automated passes (9 findings) and three independent reviews that ran their own probes. The first two each found 1 must-fix and 5 should-fix; the third found no must-fix and 4 should-fix. All are fixed, or listed as not fixed.

| Area | What could go wrong | What was done |
| --- | --- | --- |
| A route left open | A new route answers without a signed-in person | Routes are closed by default: a guard refuses every route that is not on a short open list. A test calls every drafts and posts route with no cookie, and with a made-up cookie |
| Another person's data | One person reads or changes another's drafts or posts | Every query names the account, which comes only from the cookie. A second signed-in person gets "not found" on every draft route, on search and page marks, and on a post |
| Session fixation | An attacker plants a session the victim then signs in to | Each sign-in makes a new session with a new token; nothing a browser sends before signing in is kept. Tested: two sign-ins never share a token |
| Signing out | A copied cookie keeps working | The cookie is checked against the database on every request. Signing out, "sign out everywhere", a reset and an ended session are all refused at the next request |
| Cookie flags | Scripts read the cookie, or it travels in the clear or to other sites | `HttpOnly`, `SameSite=Lax`, and `Secure` with the `__Secure-` prefix when the app is on https |
| Requests forged from another site | A page elsewhere makes the browser act as the person | In the API itself, so it holds with or without the proxy: every call that is not a read must name the web app in `origin`, on our routes (the signed-in guard) and on the library's (the same rule in front of it, because the library checks only calls that carry a cookie; its own check is also on); only JSON bodies are read, on the library's routes too. On top: the cookie is `SameSite=Lax`, and the proxy refuses another origin, a call the browser marks cross-site, a change without the app's own header, and any body that is not JSON. An independent review found the first version checked only the library's routes and the proxy: a form posted from a sibling address could then plant a draft or set a password. Fixed, with a test for each route. A second review found the library's routes still took a call with no cookie from another site, so a page elsewhere could make Builtiz send a reset email: fixed the same way |
| One request stops the API | The sign-in library fails instead of answering (a request it cannot read, a database that does not answer) and the failure is not caught | Found by the second review, which stopped the built API with one request. The failure is now caught and answered in our words |
| Emailed links | A stranger makes Builtiz send a real email whose link opens where they choose | Where a reset or confirmation link leads is set by the API, whatever the caller asked for |
| A mistyped email on the first account | The copy closes with an owner who can never sign in | The copy closes only when someone has confirmed their email; until then the code works again and removes the unconfirmed try |
| Cookie values shown to scripts | The library's list of signed-in devices answers every device's cookie value | The proxy does not pass those calls on |
| Learning which emails have accounts | Different answers for known and unknown emails | The same body and the same time (about 106 ms, measured) for a wrong password and an unknown email; a sign-up for an existing email is answered like a new one; a reset request answers the same either way |
| Guessing passwords | Unlimited tries | 5 sign-ins a minute per address, counted in Postgres. The address cannot be made up: the API fills the header itself. Passwords are 10 to 128 characters, hashed with scrypt. Not built: a limit per email |
| Taking over a new copy | A stranger creates the first account | Sign-ups default to "first person only", and that account needs a code from the API's log. Of several people racing with the code, one gets in |
| Sign-ups that should be closed | A network sign-in creates an account anyway | One check runs before any account is created, for email and every network |
| Joining someone's account through a network | An unconfirmed address at a network is taken as proof | A network joins an existing account only when the network confirmed the email and the account's own email is confirmed; Microsoft, which does not say, confirms with us. Read from the library's code, not tested: no network keys or stand-in network exist yet |
| A stolen cookie adds a password | An account that signs in with a network gets a password the thief knows | Setting a first password works only within 10 minutes of signing in, signs out the other devices and emails the owner |
| Reset links | A copy of the database lets someone reset a password | Reset links are stored hashed, work once, and last 1 hour; a reset signs out every device |
| The sign-in library's other doors | Routes Builtiz does not use are reachable | Six are turned off in the library; the proxy passes on only the calls it names, takes no dot in a path part, and passes back only JSON, so the library's own pages never show on our address |
| The caller's address | A caller writes its own into `x-forwarded-for` to dodge the limits | The web app takes only the entry the outermost trusted proxy added (`TRUSTED_PROXY_HOPS`); the API takes it only with the proxy's secret, and otherwise uses the connection's address |
| Drafts from before sign-in | A stranger on an open copy is given them | Only the person who used the first-person code takes them |
| Known and accepted | | The session token is stored unhashed (the library has no option): a database copy is a copy of every sign-in. Sign-in at X and LinkedIn is wired but untried |
