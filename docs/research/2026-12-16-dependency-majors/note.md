# Dependency majors Dependabot offered on 16 Dec 2026: what each would take

As of 16 Dec 2026. Dependabot's first run (the day `.github/dependabot.yml` arrived, #204) offered four major releases. `pnpm outdated -r` the same day shows one more waiting, `@nestjs/common` 12, held back only by its limit of five open npm pull requests. None is merged; this note is for the founder's decision on each. Sources are primary (the project's own release notes or docs, read 16 Dec) or our own measurement, marked as such. A point a reading tool only summarised is marked "secondhand".

| Offered | Pull request | What it would take | Recommendation |
|---|---|---|---|
| TypeScript 5.9 to 7.0 | #213 (closed) | Two scripts rewritten or a second TypeScript kept beside it; one tsconfig line | Wait for 7.1, or move to 6.0 first |
| NestJS 11 to 12 | #215, #216 (closed) | The three `@nestjs/*` packages moved together; nothing else found so far | Take it soon, as its own pull request |
| Node.js image 22 to 25 | #210 (closed) | Not offered for adoption: Node 25 is past its end of life | Stay on 22; plan 24 before April 2027 |
| `@types/node` 22 to 26 | #214 (closed) | Types for a runtime we do not run | Follow the runtime, never ahead of it |

## TypeScript 7

**What changes** (the TypeScript team's 7.0 and 6.0 announcements, devblogs.microsoft.com/typescript, read 16 Dec):
- 7.0 is the compiler rewritten in Go. Every option 6.0 deprecated is now an error, `baseUrl` among them; `strict` is on by default.
- 7.0 ships **no JavaScript API** (`require('typescript')`, `ts.createSourceFile`, `ts.ScriptKind`). The team expects one in 7.1. Until then, tools that need the API keep TypeScript 6 beside it, under the npm alias `@typescript/typescript6`.
- 6.0 is the bridge release between 5.9 and 7.0: it warns on everything 7.0 removes.
- `experimentalDecorators` and `emitDecoratorMetadata`, which NestJS needs, are not mentioned in either announcement. We measured them instead (below).

**What it touches here** (measured 16 Dec with `typescript@7.0.2`):
- `apps/api` builds, and its JavaScript is identical to 5.9's, decorator metadata (`design:paramtypes`) included; only the source maps differ, by the output folder's path. `apps/api`, `apps/e2e` and every package under `packages/` type-check with no error.
- `apps/web/tsconfig.json` sets `baseUrl`, a hard error now (#213's `e2e` job: `TS5102`). Its `paths` already start with `./`, so the line can simply go: the web app type-checks without it.
- `scripts/check-copy.mjs` (behind `pnpm check:copy`) and `apps/web/lib/site-claims.test.ts` parse our code with the TypeScript API. With 7.0 both fail (#213's `check` job: `Cannot read properties of undefined (reading 'TSX')`).
- Not checked: whether `next build` type-checks with 7.0 once `baseUrl` is gone (#213 stopped at that error), and whether the TypeScript in editors and `vitest` behaves the same.

**Options:**
1. **Wait for 7.1** (with its API): one pull request then, with the `baseUrl` line removed. Costs nothing now. Recommended.
2. **6.0 now, 7 later:** drop `baseUrl`, see what else 6.0 warns about, and be ready. Small, as an estimate (under an hour: 7.0 found only `baseUrl`, and 6.0 only warns where 7.0 fails; 6.0 itself not run); Dependabot would need `typescript` let through up to 6.
3. **7.0 now, with `@typescript/typescript6` for the two scripts:** a second compiler in the repo until 7.1, for faster type-checks. Our type-checks are not slow today, so it buys little.

## NestJS 12

**What changes** (docs.nestjs.com/migration-guide and the v12.0.0 release notes on github.com/nestjs/nest, read 16 Dec):
- Every Nest package moves to the same major at once. #215 and #216 each moved one alone, and that is why they failed: with `@nestjs/core` 12 beside `@nestjs/platform-express` 11 (or the reverse), the API cannot find its HTTP driver and does not start (`No driver (HTTP) has been selected`, in every `api-tests` part). That failure says nothing about NestJS 12 itself.
- Node.js 20.19 or later, or 22.12 or later; our image runs 22.23.
- The core packages ship as ESM. Our API is already ESM (`"type": "module"`).
- Lifecycle hooks run in order of the module tree; `@Optional()` on a subclass that declares its own constructor changed in 12.0 and was partly restored in 12.1.
- From the 12.6.3 notes (secondhand: summarised, not read in full): `@Body('key')` on a body that is a falsy primitive gives `undefined`; route conflicts are found case-insensitively on Express.
- The rest of the guide (NATS, GraphQL, the config module, Terminus, schematics) concerns packages we do not use.

**What it touches here** (our measurement, 16 Dec): with `@nestjs/common`, `@nestjs/core` and `@nestjs/platform-express` all at 12.6.3, on a fresh database, the API builds, type-checks, and all 91 test files pass (2,307 tests, 28 skipped, the same command as CI's `api-tests`). That run was on Node 24 on a Mac, not on Node 22 in CI. `@sentry/nestjs` already accepts Nest 12. Not checked: the browser tests (`e2e`) and the Docker image with Nest 12.

**Options:**
1. **Take it soon, as one pull request** with the three packages together (Dependabot's new `nestjs` group does this once the ignore line goes), CI green including `e2e` and `image`, then merged on its own and watched. About an hour of work, mostly waiting on CI. Recommended: the measurement found nothing to change, and each later major starts from further behind.
2. **Wait** until something needs it. Nothing breaks today; the gap grows.

## Node.js 25 and `@types/node` 26

- The 18 Nov 2026 stack decision chose Node.js 22 (`.nvmrc`, the Dockerfile's `node:22-slim`).
- Node 25 is not a long-term release and reached its end of life on 1 Jun 2026 (the Node.js release schedule, github.com/nodejs/Release, read 16 Dec). On #210 the image build also failed: `corepack enable` is not found in `node:25-slim` (exit 127), and the image needs corepack for pnpm.
- `@types/node` describes a runtime's API; types for 26 on a 22 runtime would let code use what production does not have.
- **For the founder, later:** Node 22 reaches its end of life on **30 Apr 2027** (same schedule). Node 24 is the long-term release now (until 30 Apr 2028), and 26 became one in Oct 2026. Moving the stack to 24 or 26 is a decision of its own, with the image, `.nvmrc`, CI and `@types/node` in one pull request, before April 2027.

## For the founder

1. **TypeScript 7: when?** It needs a decision because it changes the tool every check runs on. Found: our code compiles unchanged; two scripts need the API 7.0 lacks (above). Options: wait for 7.1 (nothing to do now, nothing gained now); 6.0 now (under an hour by estimate, readies the move, nothing a person sees); 7.0 now with TypeScript 6 beside it (faster checks, a second compiler to keep). **Recommendation: wait for 7.1**, because a person using Builtiz gets nothing from 7.0 and the scripts would need a stopgap. It would change if type-checks became slow enough to hold up work, or if 7.1 slips past spring 2027. Confidence 75%.
2. **NestJS 12: take it now?** It needs a decision because it is a major of the framework the API runs on and deploys straight to production. Found: all API tests pass with it; nothing in the migration guide touches our code. Options: take it this week, alone, with `e2e` and the image checked and production watched after (about an hour); or wait. **Recommendation: take it this week**, because the trial found no change to make, and waiting only widens the gap. It would change if the browser tests or the image fail with it. Confidence 70%.
3. **Node.js after 22: 24 or 26, and when?** It needs a decision because the 18 Nov 2026 stack decision named 22, which loses security fixes on 30 Apr 2027. Options: 24 (long-term until 30 Apr 2028, the safer step), 26 (long-term until 30 Apr 2029, newest), or wait. **Recommendation: 24, before March 2027**, with the image, `.nvmrc`, CI and `@types/node` in one pull request; a person sees nothing, and staying on 22 past April means unpatched security holes. It would change to 26 if a library we use needs it. Confidence 70%.

## What `.github/dependabot.yml` now does

In version updates a major never shares a pull request (security fixes still come together). `typescript` and `@nestjs/*` majors are ignored until decided (remove the line then); `@types/node` and the `node` image stay on 22, the local Postgres on 17. The three `@nestjs/*` packages come as one pull request. `pg-boss` comes alone (below).

## Found on the way: pg-boss changes the queue's tables in a minor release

The minor-and-patch group (#212) moves pg-boss from 12.38.2 to 12.41.0, which upgrades the queue's tables (schema 46 to 48, through 12.39 and 12.40; pg-boss's release notes). Measured on a throwaway database, 16 Dec: a 12.38.2 worker already running when the new install migrates keeps fetching and sending jobs; a 12.38.2 worker that **starts** afterwards refuses (`pg-boss database requires migrations`). So once #212 is deployed, going back to an earlier deploy stops posting until it is moved forward again. From 12.41.0 on, an instance starts on a newer schema too (12.41.0 notes), so this is the last upgrade with that trap. Each pg-boss release now comes as its own pull request, to be read for this.
