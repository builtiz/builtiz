# Progress

Read this first in every session. Update it last. Public-safe: product state only.

## Now

As of 9 Dec 2026. Built one thin slice at a time, end to end (decided 20 Nov): table, API, screen and tests in one pull request. Pull requests #96 to #121, #124 and #125 are merged.

- **Live** (a merge into `dev` deploys here within minutes):
  - **The app** at app.builtiz.com, with sign-ups off: Draft, Sign-in, Schedule and approve with the Calendar, one post to several accounts with a version per network.
  - **Networks:** Bluesky (app password), LinkedIn (personal profile), Mastodon (any server), X, Telegram (each person's own bot, a channel or a group) and Discord (a channel picked on Discord's own page; a post pings no one). Each posts once through the publishing engine, each passed its live check on the real network, and builtiz.com lists each as live with its network page. `TELEGRAM_OFFERED` and `DISCORD_OFFERED` are on in production. The privacy policy and the deletion page cover all six.
  - **Threads** (#44): built and checked on real Threads (29 Nov) in Meta's tester mode; builtiz.com shows it as "built and opens soon" until Meta's App Review passes.
  - **Billing** (#95, #98, #115): plans and limits and the Paddle provider with its webhooks are built. `BILLING=sandbox` is on in production for one listed account; nobody else's posting changes. Paddle's sandbox catalog holds Builder ($29 a month, $290 a year) and Pro ($59 a month, $590 a year) and two 20% founding discounts; the webhook verifies, and simulated events are accepted on the sandbox only. Live billing is refused until checkout ships. Decided 8 Dec: a refund or a chargeback limits every network to Free (posts past Free's 15 a month off X are held ahead, and a plan taken again sends them); an ordinary cancel holds only X.
  - **AI assistants** on the app (sign-ups off): an assistant connects, reads, writes drafts the person approves in Approvals, and schedules or posts after the person's yes in the chat (10 a day, only allowed accounts, Post now waits 5 minutes with an emailed Undo). The Claude Code plugin is published in the public `builtiz/plugins` (#1 and #3 there).
  - **Measurement:** PostHog counts from the API, the worker and the site; Sentry reports errors from the API and the worker (the web app's reports wait for the notice email).
  - **The public pages** at builtiz.com: the landing page with its live demo and "Email me at launch", `/networks` with a page per live network, the free tool `/tools/mastodon-character-limit` (any Mastodon server's limit read live, a list of 8 servers, and a check that a post fits), and the privacy policy, Delete your Builtiz data, terms of service and refund policy. A deletion request is carried out by hand with the tested `delete-account` command.
- **The engine:** the queue part of the v1 publishing core passes the load test: 0 posts sent twice in every scenario; 500 posts due in one minute went out within 1 second of their time; a killed worker's posts were settled; a 2-hour soak of 5,122 posts held steady.
- **Hosting:** API and worker on Render, web on Vercel, Postgres 17 on Supabase. `main` stays at the skeleton until v1.

## Done

| Date | What a person can do now | PR |
|---|---|---|
| 9 Dec | Anyone can look up a Mastodon server's character limit at builtiz.com/tools/mastodon-character-limit, read from the server itself, with no account: the page opens on a list of 8 servers with the date each was read, a lookup can be shared by its address, and "Check a post" counts a post the way Mastodon does against that limit, in the browser. Linked from Home, the Mastodon page and the footer's new Free tools column. Nothing a visitor types is saved | #121 |
| 9 Dec | Anyone can see which commit app.builtiz.com runs, so a merge can be checked live: `/api/healthz` answers the API's commit, and the header `x-builtiz-web-commit` the web app's. The posting status stays off the web app. | #125 |
| 9 Dec | One Allow lets an AI assistant schedule: Builtiz asks for drafts and posts when the assistant signs in, so Claude no longer needs a second Allow. An assistant shows in Settings, emails "An AI assistant connected to Builtiz" and counts as connected only once its app has collected its sign-in, so a sign-in the app never finishes leaves nothing behind (it goes after 15 minutes, old ones included); Settings shows a new one when the person comes back to it, and a key whose assistant Settings does not show is refused. A browser that opens the sign-in link while Builtiz is down sees a page with Try again, not code; the assistant's token call waits 55 seconds, not 15; the permission screen keeps the person's choices when they sign in again midway. | #124 |
| 9 Dec | In Settings > AI assistants, a row says when social accounts the assistant may post to need reconnecting: how many, where (Social accounts), and that its posts there wait on hold and post at their time only if the person reconnects first. Their pictures stay, each named "(needs reconnecting)" on hover and to screen readers. The API already held such posts and told the assistant, and Change already marked them, so neither changes. | #120 |
| 9 Dec | Settings shows each AI assistant with a plain mark (a globe for a web address, a laptop for an app on this computer), its name and address, then "May post to" with its social accounts' pictures or "Drafts only", and an amber sign on one that can't post yet; the promise is said once under the title, and Disconnect sits in its "…" menu. Social accounts shows a tile per network to connect, with one line for all of them, and a new Discord channel opens a short box with the steps Discord's page asks for. The network pages' steps and pictures match. | #119 |
| 9 Dec | The home page drops its numbered "How it works" steps (decided 9 Dec, after a skim test of the page), and the bar links "Networks" in place of How it works: scrolling fast, a visitor goes from the demo to where Builtiz posts, the Calendar and the post states, with one less screen of text, and every page of the site reaches the list of networks from its top bar. | #117 |
| 9 Dec | An AI assistant stays connected without reconnecting every 15 seconds; a sign-in the assistant's app never finishes shows as waiting (Settings updates by itself), then goes; when Builtiz does not answer, the assistant is told it may have worked and to check first; Settings, the permission screen and the email say what is true when something fails; the Codex page says older versions fail to sign in. | #118 |
| Earlier | Everything through 8 Dec is in `docs/history.md`, newest first. | |

## Next

Order of work: billing with the pricing page, then sign-ups open, then launch. The public pages run alongside, in the order the founder set on 9 Dec: the Mastodon limit tool (done), the three proof pages (`/posts-once`, `/security`, `/changelog`), the switching page from Postiz, the bar with Pricing (menu D; Free tools joins it at 3 tools), and the headline "A post scheduler for people who ship software." The next free tool and the use-case pages wait on the founder's answers. Results and in-app AI drafting come right after launch. One pull request at a time on shared files.

1. **The pricing session:** the pricing page, with the server-side local price (`docs/research/2026-12-08-billing/`). Its layout is billing question 1, still open.
2. **Checkout** (billing pull request 4), with Settings › Plan, payment failed and plan ended, then go-live. Live billing stays refused until it ships.
3. **The CLI and the assistant pages:** the command-line tool, then the assistant pages (`/assistants`, built hidden), each shown once its steps are tested on the real assistant; the app's "Which assistant do you use?" waits for the same tests. A real assistant reaches the hosted copy once the founder's Vercel firewall rule lets `/mcp`, `/.well-known/*` and `/api/auth/oauth2/*` through. The AI assistant test runs began 9 Dec on the hosted copy. Claude Code and Codex connected, drafted, read and scheduled: Claude Code asks its own confirm before a posting tool, `codex exec` does not (Builtiz's yes-in-the-chat rule held); both send `resource` as the `/mcp` address; Claude Code tells the person to sign in again on a 401 in a session. What they found is fixed in #118 (listen stream, rows left by a failed sign-in, the Codex version line). Still to run: Claude Code again once it deploys, then Claude (claude.ai, with Drafts only for the 403 step-up), ChatGPT, Grok Build, VS Code, Antigravity and Zed. `lastTested` is set per assistant only after its pass.
4. **Right after launch, one pull request each:** Results, then in-app AI drafting (a draft from a link, changelog or commit, shaped for each network).
   - Results also notices posts deleted on the network: each posted post is read back on the results schedule (1 hour, 6 hours, 24 hours, 3 days, 7 days), and one that is gone shows "Deleted on Bluesky" without its link (decided 23 Nov). On Threads it needs `threads_manage_insights` in the sign-in request and in Meta's App Review.
   - Each read of an X post costs money, so Results weighs fewer read-backs on X.

Waiting:

- **Threads** waits on Meta's App Review. Its `threads-live-check -- --renew` check can run now, then one small pull request with its answers in `docs/connectors.md` (card 44.891). Known limit: a post Threads published under words changed afterwards shows as posted with the new words after 10 minutes.

Alongside, when due:

- Mastodon base changes, one pull request (card 44.883): a `scopes` column on `server_apps`; register again when a server answers `invalid_client`; `disconnectTip` saying Disconnect revokes Mastodon's sign-in; `previewOf` cutting by a network's own count; the F5 line on reconnect, untrue for Mastodon.
- Assistant connection, open from its reviews: the description names userinfo, introspection and end-session, which answer 404 (the library cannot leave them out); All and None for many social accounts on the permission screen; a dotted scheme reads like a host on the permission screen; a sign-in link the library refuses (an unknown app) lands a signed-in person on Write without saying why (checked 9 Dec).
- Measurement, the steps left in `docs/measurement-setup.md`: Sentry's uptime monitor on `/api/status` (step 4), the six dashboards, the notice email to existing account holders, and the question to PostHog about its backups. `NEXT_PUBLIC_SENTRY_DSN` waits 30 days after the notice email, unless every existing account is the owner's or a test account. Run `delete-account --analytics --confirm` the day after each account deletion.
- Each network page's quoted labels are read again monthly (next by 7 Jan 2027).
- Bluesky: a used key answers `500 InternalServerError` and stores nothing (`docs/connectors.md`). Whether to switch on an automatic second send with the same key is a decision for later.
- Before sign-ups open: Global Privacy Control on in every browser that visits builtiz.com for Builtiz (`docs/measurement-setup.md` step 6), the restore settle step and the release job (`docs/backup-and-restore.md`, gaps), the 24-hour soak, the first hosted restore drill, and Bluesky's own sign-in page.
- Once sign-in at app.builtiz.com has been steady a week: remove the old builtiz.vercel.app return addresses, and point the GitHub sign-in app's homepage at builtiz.com (Task Board 44.839).
- Branch protection on `dev` and `main` at launch: GitHub's free plan offers it on public repos only.
- Later pieces, each with its own brief:
  - LinkedIn: Pages (the vetted Community Management API, once there is a company), images, mentions of LinkedIn people, Undo on the answer to an unclear post.
  - Bluesky: images (object storage first), the clean-up 30 days after a disconnect, the post's language.
  - X: pressing the other X account on a post that waits moves the post to it, with Undo (decided 28 Nov 2026 as a later slice).

## Open decisions

- Launch date.
- The pricing page's layout (billing question 1, `docs/research/2026-12-08-billing/questions.md`): the pricing page waits for it.
- A keyboard shortcut for "New draft". A single letter fires by accident for people who use voice input, and Alt+N is how a Mac types ñ, so none is set until there is a setting to change or turn it off.
- Whether to keep a history of a draft's earlier words. Today each save replaces the text; `revision` only counts saves.
- How long a deleted draft's row is kept before it is removed for good. Today it is kept without limit.
- A dark look. Airy is light only today.
