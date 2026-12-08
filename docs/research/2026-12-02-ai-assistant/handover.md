# Hand-over: AI assistant connection, phase 1 (research and brief)

As of 2 Dec 2026. Phase 1 of `docs/slice-recipe.md` (steps 1 to 4) for the AI assistant connection. Nothing is built. A new session needs only this folder:

- `handover.md` (this file): the brief, the data and API names, the order of pull requests, what is left.
- `questions.md`: the decisions only the founder can make, one batch. **The build waits for his answers.**
- `study.md`: the spec, the libraries, the hosts, competitors and references, each claim marked checked, reported or not found.
- `stress-cases.md`: the failure cases and what the design does about each.

## The decisions this builds on

The founder approved these on 2 Dec 2026. Each needs its own Decision Register row before code builds on it. On 2 Dec the Register still held the 19 Nov rows "posts from agents and the API arrive as drafts" and "no scope approves a post"; the records session is writing the replacing rows. **The build session checks they exist before it starts.**

1. **Order of work:** this slice next, then billing with sign-ups open, then launch. The slice holds: a remote MCP server inside the API (MCP TypeScript SDK v2, Better Auth `@better-auth/mcp` and `@better-auth/cimd`); a command-line tool with its own sign-in; a Claude Code plugin with an "announce what I shipped" skill (modelled on the structure of Meng To's MIT voice skill, never its text); a one-click "approve all" screen that works on a phone; the first 6 assistant pages.
2. **An assistant may schedule or post after the person's yes in the chat.** Drafting and posting are separate permissions; "Schedule after you confirm in the chat" is pre-selected at connect ("Drafts only" is the other choice). Safety net: Post now from an assistant waits 5 minutes, with an email and Undo; only the social accounts allowed for that assistant; at most 10 assistant posts a day; "Scheduled by {assistant}" in the Calendar and history; exactly-once tests for every new path; Builtiz's own approval card in the chat where the host supports MCP Apps. The promise: "Builtiz never posts without your yes, in Builtiz or in your assistant."
3. The two free tools ("see one post on every network" and the Mastodon server character-limit lookup) also run as MCP tools that need no sign-in, on the same server; account tools ask for sign-in only when used. Listed in Claude's directory as Community before launch.
4. Assistant pages: first Claude (with Cowork), Claude Code, Codex, Grok Build (formerly Cursor; confirmed in `study.md` section 5), VS Code, Antigravity. A page shows only while it was tested in the last 90 days.

Earlier decisions that still hold: MCP in v1 as one remote server inside the API, a thin layer over the API (18 Nov); the MCP SDK, the Better Auth plugins and zod are approved dependencies (19 Nov); `@modelcontextprotocol/ext-apps`, for the card, is not on that list (question 1); AI assistant is the word people see, never "agent" (`docs/ui-copy.md`).

## 1. The brief

### What a person can do when it is done

1. **Connect an assistant in one step.** Paste one address into Claude, Codex, Grok Build, VS Code or Antigravity, or press a one-click link on the assistant's page (Claude's prefilled link, `cursor://…`, `vscode:mcp/install?…`), or install the Claude Code plugin. The assistant opens Builtiz. A person who is signed in sees only the permission screen; one who is not signs in first (sign-ups closed: the screen says so and offers "Email me at launch").
2. **Choose what it may do, on one screen.** "Allow {assistant} to use Builtiz?" with:
   - What it may do: **Schedule after you confirm in the chat** (pre-selected) or **Drafts only**.
   - Which social accounts it may post to: every connected account, ticked, each one can be unticked.
   - What it can never do (one line each): post without your yes, post more than 10 times a day, reach accounts you did not tick.
   - Where the request came from (the assistant's own address, from its sign-in details), so a look-alike name is visible.
   - **Allow** (blue, the one approving colour) and **Not now**. Two presses from the assistant to a working connection.
3. **Announce what it shipped from the chat.** "Announce what I shipped today" in Claude Code (the plugin's skill reads the commits and changelog) or in any chat. The assistant drafts a post shaped for each network, shows it, and asks. On the person's yes (how a yes is counted: `questions.md`, question 1) Builtiz schedules it and answers "Scheduled for Tue, Dec 8, 9:03 AM (Los Angeles time) on Bluesky and Mastodon." with a link to the post.
4. **Post now, with a way back.** "Post it now" from an assistant waits 5 minutes. Builtiz emails at once: what will post, where, at what time, and an **Undo** button that works on a phone without signing in. After 5 minutes it posts like any other post.
5. **Approve many at once, on a phone.** When an assistant drafts several posts (a week of posts, or any assistant on "Drafts only"), its answer carries one link. The page lists each draft with its networks and proposed time; each can be opened, edited or skipped; one **Approve all {count}** button schedules the rest; one **Undo** reverses the whole batch. Two presses from the chat link to everything scheduled.
6. **See and change what each assistant may do.** Settings > AI assistants: each assistant with what it may do, its accounts, "Last used", "3 of 10 assistant posts today" (shared by all assistants), and **Disconnect**, which ends its access at its next call. The Calendar and each post say "Scheduled by Claude".
7. **Use the tools without an account.** "Preview this post on every network" and "What is the character limit on this Mastodon server?" answer in any assistant with no sign-in.
8. **Use a terminal.** `npx builtiz login` shows a code and opens the Builtiz page to approve it (the same permission screen); then `builtiz draft`, `builtiz schedule`, `builtiz posts`. The command-line tool is one more assistant, under every rule above.

### States and failures, in the person's words

Every answer follows `docs/ui-copy.md`, "API and MCP answers": the first sentence says the result and whether anything was posted or scheduled. Drafts below; the copy pass refines them.

| Case | Answer (draft) |
|---|---|
| Scheduled | "Scheduled for {weekday, date, time (city time)} on {networks}." |
| Post now | "Builtiz will post this on {networks} at {time (city time)}. Builtiz emailed you a link to undo it until then." |
| Account not allowed | "Claude may not post to {@name} on {network}. Nothing was scheduled. You can allow it in Builtiz: {link}" |
| 10 a day reached | "Your AI assistants have scheduled 10 posts today, the most Builtiz allows in one day. Nothing was scheduled. You can schedule it yourself in Builtiz: {link}" |
| Drafts only | "Claude can only write drafts. Nothing was scheduled. The draft is saved: {link}" |
| Too long for a network | "This post is too long for X ({count} of 280 characters). Nothing was scheduled." |
| The draft changed meanwhile | "This draft changed after Claude read it. Nothing was scheduled. Read it again and send the newest text." |
| Time passed or under 1 minute away | "That time has passed. Nothing was scheduled. Choose a time at least 1 minute from now." |
| Social account needs reconnecting | "{network} needs reconnecting. The post is saved and will post once you reconnect: {link}" |
| Disconnected or signed out | No answer: the host is told to sign in again (401), and asks the person. |
| Sign-ups closed, new person | Sign-in screen: "Builtiz opens on {date}. Email me at launch." |
| Builtiz cannot answer | "Builtiz couldn't do this right now. Nothing was scheduled or posted. Try again in a minute." plus a Reference. |

### What later slices add to the same screens

- Settings > AI assistants: API keys for the person's own scripts ("Can read", "Can read and create drafts", per the glossary), an activity log.
- Approve all: drafts that Builtiz writes itself (in-app AI drafting, after launch), Results beside posted posts.
- Earned auto-post (after launch, 19 Nov) would add a third choice to the permission screen; it is not offered now.
- More assistant pages (OpenClaw, Hermes, Perplexity Computer, Gemini app, Devin Desktop, ChatGPT once its directory approves) on the same page design.

### Connected pieces (for the founder to approve before anything connected is built)

1. **Landing page and `apps/web/lib/site-claims.ts`:** "Works with your AI assistant", only once the server is live; the promise sentence.
2. **Assistant pages:** the first 6, built on the site page kit (the site-guide docs pull request is another session's); real captures from a demo account.
3. **Privacy policy:** what an assistant sends and Builtiz keeps (tool calls, the assistant's name, its sign-in details); that MCP arguments are not sent to analytics. Must be live before the server is open, and before the directory listing.
4. **Terms:** assistant use is the person's responsibility; the daily limit; the right to disconnect an assistant that misbehaves.
5. **Public docs pages:** the server address, the tool list, the permission choices, the command-line tool. The directory needs a docs address and a support contact.
6. **Claude directory listing (Community):** needs a submission from a paid Claude plan, 7 policy acknowledgments by the founder, an icon (the brand kit) and screenshots if the card ships.
7. **A public repo for the Claude Code plugin** (Claude Code installs plugins only from a public GitHub repo; this repo stays private until launch): `questions.md`, question 3.
8. **An npm package for the command-line tool** (`builtiz`, free on npm on 2 Dec): question 3.
9. **Emails:** "Claude will post on Bluesky at 2:08 PM" with Undo; "Claude was connected to your Builtiz account" (a security email, like "your password changed"). Plain text, as today's four.
10. **Analytics (the measurement slice):** the "AI assistants" dashboard; MCP arguments stripped; assistant events keyed by account.
11. **Vercel firewall:** `/mcp`, `/.well-known/…` and `/api/auth/oauth2/…` are called by assistants' servers, not browsers (Claude's from `160.79.104.0/21`). The bot challenge that answered a cloud server with 403 on 2 Dec must skip these paths, or every connect fails. The founder's hands.
12. **Our own records:** the v1 journeys board's "An agent schedules a post" journey (still drafts-only), the Register rows, the Task Board card, `docs/architecture.md` (Access, Sign-in, a new "AI assistants" section), `README.md`, `apps/web/PRODUCT.md`.

### Design choices made here (the author's; recorded, not asked)

- **One enforcement point.** Every way in (the MCP server, the command-line tool, the plugin) is an OAuth client acting through an `assistants` row. The rules (allowed accounts, the cap, Drafts only, "Scheduled by", Disconnect) live in one API module the MCP tools call; none trusts the host or the model. No way in holds a full sign-in session.
- **Register both ways.** CIMD (the spec's way) and DCR (Grok Build documents no CIMD; Antigravity's remote agents skip it). DCR is rate-limited per caller address, and a registered client that no person allowed within 24 hours is deleted.
- **Disconnect works at the next call,** not when a token expires: every tool call reads the `assistants` row (one indexed read) and refuses a disconnected one. Access tokens last 15 minutes, refresh tokens rotate.
- **A name is never trusted.** The permission screen and "Scheduled by" show the name the person saw when allowing it, beside the client's own address. A DCR client gets no logo and shows its redirect host.
- **Versions:** `@better-auth/mcp`, `@better-auth/cimd` and `@better-auth/oauth-provider` pinned at exactly 1.7.27, matching core (checked). Moving core is its own pull request later.
- **Legacy clients:** the SDK's default `legacy: 'stateless'`, so hosts still on 2025 revisions work.
- **Day of the cap:** the account's calendar day in its time zone (`accounts.time_zone`), by the database clock; one post to 3 accounts counts as 1 post, as people see one post. Counted across all assistants of the account.
- **Post now's wait** is the existing Post now (`now: true`) with 5 minutes instead of 15 seconds (`ASSISTANT_POST_NOW_MINUTES`). Nothing in the publisher, sweeper, worker or `packages/queue` changes: the post is `scheduled` with `publish_at` 5 minutes ahead, and Undo is the existing Move to drafts.
- **The email Undo works without sign-in:** a single-use link that opens a page with one button (never a GET that changes something: mail scanners open links). Added to `OPEN_PATHS` with that reason.
- **A password change or reset disconnects every assistant,** as it signs out the other devices today, so an assistant an intruder added does not outlive a reset. The email says so and links to Settings to connect them again.
- **Self-hosted copies** (no `SITE_HOST`) serve the same routes on their own `APP_URL`, with no new setting; the self-host guide gets one section.
- **Free tools** are rate-limited per caller address with a limit sized for one shared address block (Claude's), since every Claude user arrives from it.

## 2. Data and API names

Names follow `packages/db/CLAUDE.md` and "One word per idea". Glossary words: AI assistant (`assistant` in code), Disconnect (never revoke in the UI), Unschedule, post (verb), Approve.

### New tables

| Table | Holds |
|---|---|
| `assistants` | One AI assistant a person allowed on an account: `id`, `account_id`, `user_id` (who allowed it), `client_id` (its sign-in client, a link to `auth_oauth_clients`), `name` (the name shown when allowed), `client_address` (the client's own address or redirect host, shown beside the name), `can_post` (false is "Drafts only"), `created_at`, `last_used_at` (to the day), `disconnected_at`. One live row per account and client (partial unique index where `disconnected_at` is null) |
| `assistant_social_accounts` | The social accounts an assistant may post to: `assistant_id`, `social_account_id`. Reached only through its assistant (the exception rule, like `draft_social_accounts`) |
| `assistant_actions` | Each tool call that changed something: `id`, `account_id`, `assistant_id`, `tool`, `request_hash` (the call's arguments, hashed), `draft_id`, `post_id`, `outcome` (`drafted`, `scheduled`, `posting_soon`, `refused`), `answer` (the answer sent, so a repeated call gets the same one), `created_at` (to the millisecond). Serves the cap, the repeat check and the activity list |
| `assistant_requests` | A post an assistant asked for that waits for the person's yes: `id`, `account_id`, `assistant_id`, `draft_id`, `revision` (the words asked for), `publish_at` (empty for Post now), `post_now`, `social_account_ids`, `status` (`waiting`, `approved`, `skipped`, `expired`), `expires_at`, `created_at` (to the millisecond). The card confirms one; Approve all lists the waiting ones; approving one is a conditional update from `waiting`, so it is single use |
| `undo_links` | A single-use Undo from an email: `id`, `account_id`, `post_id`, `token_hash`, `expires_at`, `used_at` |

The sign-in library's tables, with our column names and `auth_` names (as today): `auth_oauth_clients`, `auth_oauth_access_tokens`, `auth_oauth_refresh_tokens`, `auth_oauth_consents`, `auth_jwks`, `auth_device_codes`, and `auth_oauth_client_assertions`, `auth_oauth_resources`, `auth_oauth_client_resources` only if the plugins need them at 1.7.27 (checked at build). Whether `deviceCode` can be renamed is not confirmed; if not, the build says so in its brief.

### New columns

| Column | Holds |
|---|---|
| `drafts.assistant_id` | The assistant that wrote the draft, or empty. Lets Approve all show "From Claude" |
| `posts.assistant_id` | The assistant that scheduled the post, or empty: "Scheduled by Claude". Written only by the schedule path; the engine never reads it |

### Scopes

`openid`, `offline_access`, `drafts` (read social accounts and posts; create and change drafts), `posts` (schedule, post now, unschedule). "Drafts only" grants no `posts`. The `assistants` row is the live setting; the scope is the ceiling. A change in Settings from Drafts only to posting answers the next posting call with a step-up (`insufficient_scope`), and the host asks the person to allow it.

### MCP tools

| Tool | Needs | Annotations | Does |
|---|---|---|---|
| `preview_post` | Nothing | read-only | Text in; per network: fits or not, count, where X cuts it |
| `find_mastodon_limit` | Nothing | read-only, open-world | A server address in; its character limit |
| `list_social_accounts` | `drafts` | read-only | The account's social accounts, marked allowed or not for this assistant |
| `list_drafts`, `get_draft` | `drafts` | read-only | As the API's drafts list and draft |
| `create_draft` | `drafts` | not read-only, not destructive, not idempotent | A draft with its text, title and accounts; answers its link |
| `update_draft` | `drafts` | not destructive | Changes a draft at the revision read |
| `list_posts`, `get_post` | `drafts` | read-only | Scheduled, posted and failed posts |
| `schedule_post` | `posts` | destructive, open-world | A draft at a revision, a time, accounts: writes an `assistant_requests` row and asks for the person's yes (question 1); scheduled only on that yes |
| `post_now` | `posts` | destructive, open-world | The same, posting in 5 minutes |
| `unschedule_post` | `posts` | not destructive | Back to drafts (the app's Unschedule) |
| `get_approve_link` | `drafts` | read-only | The phone link to approve this assistant's waiting drafts |
| `confirm_post` | `posts`, card only (`visibility: ["app"]`) | destructive | The card's Schedule button, naming one `assistant_requests` row. Listed only to a host that declares the MCP Apps extension: a host without it ignores `visibility` and would show the tool to the model |

No write tool sets `idempotentHint` (Claude Code would repeat it). Every tool has a `title` (Claude's directory requires it).

### Routes

Through the web app's proxy (it passes only these; `lib/proxy-rules.ts`):

| Route | Does |
|---|---|
| `POST /mcp` | The MCP server (address: question 2). Bearer token, not a cookie |
| `GET /.well-known/oauth-protected-resource` (and `/mcp` after it) | The resource's metadata (RFC 9728) |
| `GET /.well-known/oauth-authorization-server` (and the issuer's path after it) | The sign-in server's metadata |
| `/api/auth/oauth2/…` | Better Auth's authorize, token, register, revoke, consent and device routes, by name |
| `GET /api/assistants` | Settings: the account's assistants, their accounts, today's count |
| `PATCH /api/assistants/:id {canPost, socialAccountIds}` | Change what one may do |
| `DELETE /api/assistants/:id` | Disconnect: sets `disconnected_at`, revokes its refresh tokens |
| `POST /api/assistants/allow {…, canPost, socialAccountIds}` | The permission screen's Allow: Better Auth's consent and our row in one transaction |
| `POST /api/drafts/schedule-many {items: [{id, revision, publishAt, socialAccountIds}]}` | Approve all: each item scheduled as `POST /api/drafts/:id/schedule` is, each answered |
| `POST /api/posts/cancel-many {ids}` | Undo of Approve all |
| `POST /api/undo-links/:id {token}` | The email's Undo (in `OPEN_PATHS`) |

Screens: `/assistants/allow` (the permission screen, Better Auth's `consentPage`), `/assistants/code` (the command-line code), `/settings/assistants`, `/approve` (Approve all).

### Rules the new path changes (each named in the build's pull request)

- **The proxy secret:** unchanged; assistants reach the API through the web app's proxy, which adds it.
- **The proxy's allowlist** gains the routes above. On the site host, nothing changes unless question 2 picks a host there.
- **`SignedInGuard`** reads only the cookie today. `/mcp` takes a bearer token checked by its own guard; no cookie route accepts a bearer token, and `/mcp` accepts no cookie.
- **`origin` = `APP_URL` on every write:** stays for cookie routes. `/mcp` and the token routes are called by servers with no `origin`; they are protected by the token, PKCE and the audience check instead.
- **`OPEN_PATHS`:** the free tools (inside `/mcp`, without a token), the metadata routes and the email Undo. Each reason goes in the pull request.
- **`auth_rate_limits`** count by caller address. Claude's calls share one block, so the token routes and the free tools count per client where they can, and per address with a higher limit.
- **The engine lane:** unchanged (see Post now above). `posts.assistant_id` is written by the schedule path only.

## 3. The order of pull requests

Each is its own pull request into `dev`, in this order; a later one waits for the earlier to merge.

No tool that can post is live before the person's yes exists.

| # | Pull request | Days | Live on `dev` at merge |
|---|---|---|---|
| 1 | **Sign-in for assistants (base):** the Better Auth plugins and tables, the metadata routes, the proxy's new routes, the permission screen, `assistants`, Settings > AI assistants with Disconnect | 2 | A tester can connect an assistant and disconnect it; it can do nothing yet |
| 2 | **The server with drafts and Approve all:** the free tools, the read and draft tools, `assistant_requests`, `get_approve_link`, the Approve all page, "From Claude" on drafts | 3 | An assistant can draft and ask; the person approves on the phone. Nothing posts without a press in Builtiz |
| 3 | **Posting from the chat and the safety net:** `schedule_post`, `post_now`, `unschedule_post`, the card, the form, the cap, allowed accounts, Post now's 5 minutes with its email and Undo, "Scheduled by", the repeat check, every exactly-once test | 3.5 | An assistant can schedule after the person's yes in the chat |
| 4 | **The Claude Code plugin and its skill** (in the public repo, question 3) | 1 | Installable by anyone; the account tools still need an account |
| 5 | **The command-line tool** | 1 | `npx builtiz login` for testers |
| 6 | **The 6 assistant pages** with real captures, the landing page line, privacy, terms, docs (connected pieces, once approved) | 2 | Public pages name the assistants |

Plus about 0.5 days for records and the last review: about 13 working days, against the 7 to 9 estimated on 2 Dec (question 4). The privacy policy update must be live before pull request 2 opens the server to anyone beyond testers.

## What is left for phase 1

- The founder's answers to `questions.md` (through the coordinator), each recorded as a Register row.
- His approval of the connected pieces above.

## Files that matter

`apps/api/src/sign-in/auth.ts`, `apps/api/src/sign-in/signed-in.guard.ts` (`OPEN_PATHS`), `apps/api/src/drafts.controller.ts` (schedule, `now: true`), `apps/api/src/posts.ts`, `apps/web/app/api/[[...path]]/route.ts`, `apps/web/lib/proxy-rules.ts`, `apps/web/proxy.ts`, `packages/db/src/schema.ts`, `docs/architecture.md` (Sign-in, Access, Hosts, Schedule and approve), `docs/ui-copy.md` (glossary, "API and MCP answers").
