# Builtiz

[![CI](https://github.com/builtiz/builtiz/actions/workflows/ci.yml/badge.svg?branch=dev&event=push)](https://github.com/builtiz/builtiz/actions/workflows/ci.yml?query=branch%3Adev)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)

Builtiz helps solo builders market what they ship. Write a post once; Builtiz shapes it for each network and publishes it on schedule.

[Website](https://builtiz.com) · [Run your own copy](docs/self-host.md) · [How it works inside](docs/architecture.md) · [Report a bug](https://github.com/builtiz/builtiz/issues/new/choose) · [Report a security problem](SECURITY.md)

**Status:** early development, not open to sign-ups yet. The hosted copy posts to Bluesky, Discord, LinkedIn, Mastodon, Telegram and X; Threads is built and not open yet: Builtiz's own account is connected in Meta's tester mode, and it opens to others after Meta's review. YouTube and Instagram are built and not open yet: Builtiz is getting ready to ask Google and Meta to check how it uses them, and has asked for neither review yet; until they approve, only Builtiz's test accounts can connect them. See `docs/PROGRESS.md`.

Builtiz is open source under the [GNU Affero General Public License v3.0](LICENSE). [Run your own copy](docs/self-host.md) with one command, or try it first with a made-up Bluesky and no real account.

Most of this code is written with AI assistance (Claude) and reviewed by the maintainer.

## Run your own copy

You need Docker with Compose 2.24.4 or later, and about 10 GB of free disk. To try Builtiz with a made-up Bluesky, no keys and no real account:

```bash
git clone https://github.com/builtiz/builtiz.git
cd builtiz
docker compose -f compose.demo.yml up -d --build
docker compose -f compose.demo.yml logs api | grep "enter this code"
```

Then open http://localhost:3002/set-up and enter the code. To post to your own accounts, use `compose.self-host.yml` in place of `compose.demo.yml` and port 3001. It starts Postgres, the API, the worker and the web app, makes its own keys, and can be reached only from your machine until you change that. [The guide](docs/self-host.md) covers settings, your own address, backups, restores and updates.

## Develop

Needs Node 22.22.0 or later in the 22.x series, pnpm 10 (`corepack enable`) and Docker. `docker-compose.yml` starts an empty Postgres for development and tests, and nothing else.

### Development tests

**Tests empty the tables they use.** `pnpm test` reads `DATABASE_URL` and empties tables (posts, queued jobs and more) in the database it names. The development Compose file exposes port 5432 on all interfaces with a default password. Use `docker compose up -d postgres` only on an isolated machine with inbound access blocked and a local Docker context. Give tests a database of their own, never the one you are trying the app on: make a second one in the same Postgres (`docker compose exec postgres createdb -U postgres builtiz_test`) and run `DATABASE_URL=postgresql://postgres:postgres@localhost:5432/builtiz_test pnpm test`. The tests migrate it themselves. The API's tests also run FFmpeg for real, so they need `ffmpeg` (with libx264) and `ffprobe` on the PATH. The web app's tests, which `pnpm test` also runs, need no database.

For development, run `API_URL=http://127.0.0.1:3000 pnpm --filter @builtiz/web dev` in a separate terminal when your API listens on port 3000. The web app uses port 3001.

Browser tests (Playwright): `pnpm e2e`, after `pnpm build`. They need Postgres on localhost:5432 and use their own database, `builtiz_e2e`, which each run drops and makes again, and ports 3100 and 3101. The first time, install the browser: `pnpm --filter @builtiz/e2e exec playwright install chromium`. It needs the `psql` client on the PATH. The run builds the web app into `apps/web/.next` with test settings, so run `pnpm build` again before starting the web app for anything else.

### The first account

A new copy lets one person create an account, and then closes sign-ups by itself (`SIGNUPS=first-person`, the default). That first account needs a one-time code, so a stranger who finds the address first cannot become the owner:

1. With `compose.self-host.yml` there is nothing to set. Without it, set `APP_URL` and `BETTER_AUTH_SECRET` in the API’s environment.
2. Start the API. With nobody signed up yet, it writes a line to its log that ends with the code.
3. Enter the code on the set-up screen, then create the account.

Set `SIGNUPS=open` to let anyone create an account, or `closed` to let nobody. Email (`SMTP_URL`, `MAIL_FROM`) and each sign-in network are optional and are set the same way.

### Images and video

A post can carry images on Bluesky, Mastodon, LinkedIn, X, Threads, Telegram, Discord and Instagram, each within its network's own limits, with a description where the network takes one. It needs an S3-compatible bucket (Cloudflare R2, MinIO, AWS S3) in the four `STORAGE_` values (`.env.example`), the same on the API and the worker, and a CORS rule on the bucket that lets the web app's address `PUT` a file. Without them a copy runs as before, and the composer shows no image control. Set `STORAGE_BACKUP_BUCKET` as well to keep a second copy of every file, made each night and kept 7 days after its image is deleted. The emoji list the composer shows is served by the web app itself; nothing is fetched from another site.

A post can carry one video on YouTube and, as a Reel, on Instagram; no other network posts a video yet. Videos are off until `VIDEO_OFFERED` is `on` and something converts them with FFmpeg: the worker, or a video worker of its own (`.env.example` says how).

### Social accounts

Social accounts need `TOKEN_KEYS`: `compose.self-host.yml` makes it; otherwise `.env.example` says how. Bluesky needs nothing more. LinkedIn needs a LinkedIn app of your own for posting, with its two values in `LINKEDIN_POSTING_CLIENT_ID` and `LINKEDIN_POSTING_CLIENT_SECRET`; `.env.example` lists the steps and the return address to give it.

Mastodon is built, offered and checked on a real server. X is built, offered once its two values below are set, and checked on real X. Threads is built and tested against a stand-in, and its live check ran on real Threads on 29 Nov 2026 (`docs/connectors.md` has what it answered); self-hosted copies offer it once the Meta app values are set. On `app.builtiz.com`, new connections default to off. Set `THREADS_OFFERED=accounts` to offer Threads only to the account IDs in `THREADS_ACCOUNTS`, `on` to offer it to everyone or `off` to stop new connections. Telegram is built and checked on a real bot, and offered once `TELEGRAM_OFFERED` is `on`, with no other values of yours: each person brings their own bot. Discord is built and checked on a real server; it is offered once its two values are set and `DISCORD_OFFERED` is `on`. YouTube is built and checked against a stand-in; once its Google values are set, `YOUTUBE_OFFERED=accounts` offers it only to the account ids in `YOUTUBE_ACCOUNTS`, and `on` to everyone (unset is off). Instagram is built and tested against a stand-in, and a first post from the hosted copy reached real Instagram on 15 Dec 2026; once `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` and `INSTAGRAM_CONFIG_ID` (a Facebook Login for Business configuration) are set, `INSTAGRAM_OFFERED` gates it the same way, with `INSTAGRAM_ACCOUNTS`.

- **X** needs an X app of your own for posting (`X_POSTING_CLIENT_ID`, `X_POSTING_CLIENT_SECRET`), used for your own accounts only. X's policy bars apps that ask people for their keys or make each user register an app, so a copy of Builtiz must never ask anyone for theirs. X bills every post to the app. A self-hosted copy has no X allowance or daily cap (`X_POST_CAPS` unset); the hosted copy sets it to `on`, since Builtiz pays X there. A self-hosted copy also leaves `BILLING` unset (`off`): no plans and no limits beyond these.
- **Mastodon** needs nothing: Builtiz registers itself on each person's server the first time someone from it connects.
- **Threads** needs a Meta app of your own with Threads added (`THREADS_APP_ID`, `THREADS_APP_SECRET`). Until Meta reviews it, only the people you add as its testers can connect, which is enough to post for yourself.
- **Discord** needs a Discord application of your own (`DISCORD_POSTING_CLIENT_ID`, `DISCORD_POSTING_CLIENT_SECRET`), with `APP_URL` plus `/api/social-accounts/discord/return` as its redirect. It asks only for `webhook.incoming`: Discord's page lets the person pick a channel, and Builtiz keeps the webhook it makes there. No review is needed.

### AI assistants

An AI assistant that supports MCP connects to your copy at `APP_URL` plus `/mcp`, through the web app. Claude, Claude Code, Codex and ChatGPT were tested against the hosted copy on 9 Dec 2026 (ChatGPT again on 10 Dec, Codex on 11 Dec, Claude Code and Claude on 12 Dec); builtiz.com/assistants has each one's steps. No new setting is needed. Paste that address into the assistant. It then opens your copy's sign-in and permission screen. `MCP_URL` moves the address, and every connected assistant then signs in again once.

- **What it can do:** with no sign-in, preview a post on every network and read a Mastodon server's character limit. Once connected, it reads your social accounts, drafts and posts, and writes and changes drafts. Its drafts wait in Approvals, where you approve them all with one press. If you allowed it to post, it also schedules, posts now or unschedules, after your yes in the chat. It posts only to the social accounts you chose, and at most 10 times a day for all your assistants together.
- **Post now from an assistant waits 5 minutes.** Any assistant post due within 1 hour, Post now included, emails you an Undo link that works without signing in, unless you turn these emails off in Settings, under AI assistants. The email needs your copy's mail settings (`SMTP_URL` and `MAIL_FROM`); without them the post still waits for its time, and you can unschedule it in the app.
- **Let the assistant's own server through.** It calls `/mcp`, `/.well-known/…` and `/api/auth/oauth2/…` from its maker's servers, not from a browser. A firewall or bot check in front of the web app must not block these paths.
- **Limits:** 120 calls a minute per connected assistant, and 600 a minute per caller address without sign-in. The API counts them in Postgres, so a restart or a second API process shares the count.
- **Outbound HTTPS:** to read a Mastodon limit, the API calls that Mastodon server, as it does to post there.

### Analytics and error reports

A self-hosted copy counts nothing, reports nothing and sends nothing anywhere: each part is off until its key is set, and with no key its code is never loaded. Leave all of these unset:

- `POSTHOG_KEY` (API and worker), and `POSTHOG_PERSONAL_API_KEY` and `POSTHOG_PROJECT_ID` (API): what accounts do. Unset, nothing is counted, and Settings shows no Privacy section, since there is nothing to share.
- `NEXT_PUBLIC_POSTHOG_KEY` (web build): visits to the public pages, which a self-hosted copy does not serve anyway.
- `SENTRY_DSN` (API and worker) and `NEXT_PUBLIC_SENTRY_DSN` (web build): error reports. Unset, errors stay in your own logs.

The hosted copy sets them to count what accounts do, such as connecting an account or scheduling a post, never what anyone writes, with a switch in Settings for each account, and to report errors with none of anyone's words. How they are turned on there: `docs/measurement-setup.md`.

### Public pages

The hosted copy also serves Builtiz's own public pages, on its own host (`SITE_HOST`, builtiz.com), with the app on another (app.builtiz.com). Leave `SITE_HOST` unset on your copy: it is then the app alone, and the pages never answer.

## Layout

- `apps/web`: web app (Next.js)
- `apps/api`: API, worker and video worker (NestJS)
- `apps/e2e`: browser tests (Playwright)
- `packages/db`: schema and migrations (Drizzle, Postgres)
- `packages/queue`: job queue in Postgres (pg-boss)
- `packages/connectors`: one connector per social network, with each network's rules and test stand-ins
- `packages/contracts`: the shapes of the API's answers, shared by the API and the web app
- `packages/analytics`: what the API and the worker count, off without a key

How it fits together: `docs/architecture.md`.

## Contributing

Bug reports, ideas and self-hosting reports are welcome. Code is by invitation for now: [CONTRIBUTING.md](CONTRIBUTING.md) says why. Security problems go through [a private form](SECURITY.md).

## Licence

AGPL-3.0-only. If you run a modified copy as a service, you must offer its source to the people who use it. Outside code will be accepted under a contributor agreement, to be added before the first outside contribution.
