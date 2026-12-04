# Progress

Read this first in every session. Update it last. Public-safe: product state only.

## Now

As of 4 Dec 2026. Built one thin slice at a time, end to end (decided 20 Nov): table, API, screen and tests in one pull request.

- **Live** (a merge into `dev` deploys here within minutes):
  - **The app** at app.builtiz.com, with sign-ups off: Draft, Sign-in, Schedule and approve with the Calendar, one post to several accounts with a version per network.
  - **Networks:** Bluesky (app password), LinkedIn (personal profile), Mastodon (any server) and X. Each posts once through the publishing engine, and each is checked against the real network.
  - **Mastodon** (#45): connectable on app.builtiz.com by typing an address on any server, and covered by the privacy policy and the deletion page. The live check passed on mastodon.social on 28 Nov with the brand account @builtiz@mastodon.social, and the landing page lists Mastodon as live.
  - **X** (#46): connectable on app.builtiz.com through Builtiz's own X app, with the daily cap and link allowance on, and covered by the privacy policy and the deletion page. The live check passed on real X on 29 Nov with the brand account @builtiz, and the landing page lists X as live.
  - **Threads** (#44): built and checked against a stand-in, shown as soon on the landing page and covered by the privacy policy and the deletion page; Builtiz's Meta app exists in tester mode (29 Nov); offered on app.builtiz.com once its keys are on Render, to the app's testers until Meta's review passes (Task Board 44.891). builtiz.com keeps "built and opens soon" until then (Chintan, 29 Nov).
  - **AI assistants** on the app (sign-ups off): an assistant connects, reads, writes drafts the person approves in Approvals, and schedules or posts after the person's yes in the chat (10 a day, only allowed accounts, Post now waits 5 minutes with an emailed Undo). A real assistant reaches the hosted copy once Chintan's Vercel firewall rule lets `/mcp`, `/.well-known/*` and `/api/auth/oauth2/*` through.
  - **The public pages** at builtiz.com: the landing page with its live demo and "Email me at launch", and the privacy policy, Delete your Builtiz data, terms of service and refund policy. A deletion request is carried out by hand with the tested `delete-account` command.
- **The engine:** the queue part of the v1 publishing core passes the load test.
  - 0 posts were sent twice in every scenario.
  - 500 posts due in one minute went out within 1 second of their time.
  - A killed worker's posts were settled.
  - A 2-hour soak of 5,122 posts held steady.
- **Hosting:** API and worker on Render, web on Vercel, Postgres 17 on Supabase. `main` stays at the skeleton until v1.

## Done

| Date | What a person can do now | PR |
|---|---|---|
| 2026-12-04 | An assistant's post due within the hour now emails you an Undo too, as Post now does. On a phone, the menu shows all four places whole on their own row ("Approvals" was cut to "pprovals"). | Follow-up to PR 3 of the assistant slice |
| 2026-12-04 | On the app (sign-ups off), an AI assistant you allowed to post can schedule a post, post now or unschedule one, after your yes in the chat: only to the social accounts you chose for it, and at most 10 posts a day for all your assistants together. Post now from an assistant waits 5 minutes, and Builtiz emails you at once with an Undo that works without signing in. The Calendar, the lists and the open post say "Scheduled by Claude"; Settings shows "3 of 10 assistant posts today". The terms have a section on AI assistants. | PR 3 of the assistant slice |
| 2026-12-04 | On the app (sign-ups off), a connected AI assistant can read your social accounts, drafts and posts and write drafts; any assistant can preview a post on every network and read a Mastodon server's limit with no sign-in. Approvals lists the drafts assistants wrote, "From Claude", with their proposed times: Approve all schedules them in one press on a phone, and one Undo moves them back. Nothing posts without a press in Builtiz. | PR 2 of the assistant slice |
| 2026-12-02 | Nothing new to use on the pages, but builtiz.com can now be found and counted: robots.txt welcomes search, AI answer and training crawlers and names a sitemap of the live pages; the home page's title and description say "scheduler"; every page has link-card tags (no image until the brand kit) and the home page structured data. Visits can be counted without cookies on PostHog's EU Cloud, with three site events, once its key is set; until then nothing loads. New launch-list sign-ups agree to "Builtiz emails you when it opens, and may ask you up to 3 short questions before then."; earlier addresses keep their own sentence. The privacy policy says both. | #59 |
| 2026-12-02 | Nothing new to use: the public pages have written rules (docs/site-guide.md: a template per page type, friction rules, speed and accessibility budgets, previews before code), a 'What Builtiz never looks like' list, 11 more refused words, and a research recipe. | #56 |
| 2026-11-29 | See X listed as live on the landing page, with its own line: the live check passed on real X with the brand account (one post, the same words refused as a duplicate, read back by its words, deleted). | #53 |
| 2026-11-29 | Nothing new to use yet: Threads posts now wait about 30 seconds after the container is made before publishing, as Meta asks. The live check on real Threads found a publish 114 ms after the container was ready answered "cannot be found", which Builtiz read as a refusal; such an answer is now tried again with the same container, never a failure. Real Threads' answers are written in docs/connectors.md. | #51 |
| 2026-11-28 | On builtiz.com, the Threads card says why its count drops faster when the words hold an emoji. For every network in the app: the over-limit part has a dotted underline, not colour alone, and the ends-soon note is no longer read out as an alert. Ready for when Threads opens: the count's reason in the composer, a 6th link left out before Schedule with what to do, a reconnected private profile's new end at once, a post that went out before an edit saying the earlier text was posted, and a renewal Threads puts off no longer holding a post. | #50 |
| 2026-11-28 | Nothing new to use yet: Threads is built, reviewed and tested against a stand-in (connect on Threads' own page, a post as a container then its publish, a lost reply checked by the container, quiet renewal; a private profile is reminded a week before its 90 days end). The landing page shows it as built, not open, and the privacy policy and the deletion page cover Threads. It opens once Chintan's Meta app passes its live check (Task Board 20.1) | #44 |
| 2026-11-28 | Nothing new to use yet: a network Builtiz renews quietly can now say when its sign-in still ends (a private Threads profile's 90 days), so the person gets the week-ahead reminder and the end on time, as on LinkedIn; Threads uses it in its own pull request. A renewal waiting on a slow network no longer holds up scheduling a post for that account. | #47 |
| 2026-11-28 | See Mastodon listed as live on the landing page: the live check passed on mastodon.social with the brand account (one direct post, the same key answered with the same post, read back by its words, deleted). | #49 |
| 2026-11-28 | Connect a Mastodon account on any server by typing its address, and post to it once. The privacy policy and the deletion page cover Mastodon (what Builtiz keeps and reads, and how to remove Builtiz there). Built and checked against a stand-in; reviewed (a post that mentions someone on its own server is now found after a lost reply; the line before leaving says why Builtiz reads posts). The check against a real server passed the same day (#49). | #45 |
| 2026-11-29 | Connect X and post to it, checked against a stand-in X: X's own count under the words (a link 23, Chinese, Japanese, Korean and emoji 2; links found as twitter-text finds them), the link-post allowance under the words and the daily cap before Schedule, said in the person's own time, a lost reply found again by X's own text. The privacy policy and the deletion page cover X. Offered once Builtiz's X app values are set; X's live check comes first. Reviewed, and every finding fixed: a post that went out could have been marked failed after a lost reply; a duplicate refusal, a refused reconnect as someone else and a check outliving X's 2-hour pass are now settled right; the first week and the reset time are said. | #46 |
| 2026-11-27 | Nothing new to use: the worker refuses to start when its `DATABASE_URL` is the transaction pooler (port 6543), with a sentence that says to give it the direct connection, never printing the address. On 20 Nov the hosted worker and API were found with each other's addresses. | #28 |
| 2026-11-27 | On X, an account whose post waits, is on hold or went out is never swapped away by choosing the other X account, All, a mark or a saved choice; the press says what to do, and pressing that account takes its waiting post off with Undo. The editor's mark and the preview's cut are ready for a network's own count (X's and Threads', in their pull requests). | #43 |
| 2026-11-27 | Buttons and dialogs show the text size and colour their code asks for: small buttons are 13 px like the words beside them (they were 12 or 13 by style), dialog descriptions match the 13 px hints under their fields, the post sheet's Done is 15 px, and a network's tab in the composer is grey until chosen. `cn` now knows the app's named sizes, from tables compiled ahead of time | #42 |
| 2026-11-27 | The legal pages read cleanly: the contents list shows 10, 11 and 12 whole, section numbers sit in the heading's own ink, links in the text are blue and underlined, numbered steps and table rows are tighter, and the deletion button matches the landing page's. Checked against 21 legal pages on Mobbin | #41 |
| 2026-11-26 | Read the privacy policy, terms and refund policy, and ask for their data to be deleted, on builtiz.com; "Email me at launch" is open. A deletion is carried out by hand with the tested `delete-account` command. | #39 |
| 2026-11-26 | See LinkedIn listed as live on the landing page (the hosted copy posts to it, checked on the real network). | #37 |
| 2026-11-26 | Reach the sign-in screen about twice as fast when signed out (929 ms to 434 ms measured). | #36 |
| 2026-11-26 | Type a post on the landing page and see it shaped for each network; leave an email for the launch. | #35 |
| 2026-11-25 | Open builtiz.com as the public site, with the app on app.builtiz.com (one web app split by host). | #34 |
| 2026-11-25 | Nothing new to use yet: X, Mastodon and Threads are in every network list as stubs, and a post whose account has no room left is left out while the rest post. | #33 |
| Before 25 Nov | Everything else live: Draft, sign-in, Schedule and approve with the Calendar, one post to several accounts, Bluesky and LinkedIn, the queue and its load test, and the hosting. The older rows are in `docs/history.md`. | |

## Next

Order of work (Chintan, 2 Dec): the AI assistant connection slice (remote MCP server in the API, a command-line tool, a Claude Code plugin with an 'announce what I shipped' skill, a one-click approve-all screen that works on a phone, the first 6 assistant pages); then billing with the pricing page, and sign-ups open; then launch. Results and in-app AI drafting come right after launch. This week, beside it: site basics (robots.txt, sitemap, link cards, structured data, cookieless page views) and the measurement slice (PostHog EU, Sentry, Paddle revenue events), live before sign-ups open.

One pull request at a time on shared files:

1. **Finish the networks** (`docs/connectors.md`). X and Mastodon are live; Threads is left.
   - Mastodon is live (28 Nov). Left from its reviews:
     - Base changes, one pull request now that X and Threads have landed (card 44.883): a `scopes` column on `server_apps` with any new scope; register again when a server answers `invalid_client` (an app deleted there); `disconnectTip` saying Disconnect revokes Mastodon's sign-in; `previewOf` cutting by a network's own count; the F5 line on reconnect, untrue for Mastodon.
   - X is live (29 Nov): its values are on Render and the live check passed on real X. Decided 28 Nov 2026: read X before a retry only after a lost answer (`refusesBeforeWriting`; Threads keeps its read, as it can store a post and answer with a limit); X's full list of 1,574 endings; caps only on the hosted copy; the first week restarts after a reconnect. Later slice: moving a waiting post to another X account.
   - Threads is built (#44, merged 29 Nov) and its Meta app is set up (29 Nov, tester mode). Its keys are on Render and the live check passed on real Threads (29 Nov, after #51). Next: `threads-live-check -- --renew` after 9:15 AM PST on 30 Nov, then one small pull request with its answers in `docs/connectors.md` (card 44.891). builtiz.com keeps "built and opens soon" until Meta's App Review passes. What its reviews left for the shared base is fixed in #50. Known limit: a post Threads published under words changed afterwards, whose words Threads keeps differently than sent, shows as posted with the new words after 10 minutes.
2. **The AI assistant connection** (the slice above), starting with its research and brief.
   - Research done (docs/research/2026-12-02-ai-assistant/, PR #57); Chintan answered on 4 Dec (Register "4 Dec, 2" to "4 Dec, 5"): the yes typed in the chat counts, no Builtiz card for now; address `https://mcp.builtiz.com/mcp`; plugin and command-line tool in a public `builtiz/plugins` (MIT); pull requests 1 to 4 (about 9.5 days), then billing, then the command-line tool and the 6 assistant pages.
   - Pull request 1, the sign-in base, merged 4 Dec (#62): an assistant connects and disconnects.
   - Pull request 2, the tools and Approvals: the two free tools with no sign-in, the read and draft tools, "From Claude" on drafts, Approvals with Approve all and its Undo on a phone, the repeat check, calls per minute, and the self-host section in `README.md`. Left out: the events `assistant_connected`, `assistant_disconnected`, `assistant_tool_called` (the measurement slice is not on `dev` yet). Waiting on Chintan's hands before a real assistant can connect to the hosted copy: the Vercel firewall rule for `/mcp`, `/.well-known/*` and `/api/auth/oauth2/*`.
   - Pull request 3, posting from the chat: `schedule_post`, `post_now` and `unschedule_post`, the 10-a-day limit under a lock on the account, Post now's 5 minutes with its email and single-use Undo link, "Scheduled by", Settings' count, the terms section, and the hourly sweep of old records.
   - Follow-up: a post due within the hour emails its Undo too; the phone menu fits down to 320 px.
   - Next: pull request 4, the Claude Code plugin and its skill in the public `builtiz/plugins`. Open from pull requests 1 to 3: whether each real host shows its own confirm for the posting tools, handles the 403 step-up (posting allowed in Settings after "Drafts only"), what it sends as `resource`, and what it does with a 401 in the middle of a session (checked once the firewall rule is on); what each real host sends as `resource` and does with a 401 in the middle of a session (checked once the firewall rule is on); the description names userinfo, introspection and end-session, which answer 404 (the library cannot leave them out); All and None for many social accounts on the permission screen; a dotted scheme reads like a host on the permission screen.
3. **Public pages 4 and billing, then sign-ups open, then launch:** pricing, with the server-side local price. The shape is decided (Register, 27 Nov): a free plan instead of a trial, paid plans that differ by how much you post, and a monthly X limit per plan. The numbers are set in this slice. Paddle's sandbox checks come first. The legal addresses are in the Meta, Google, LinkedIn, X and GitHub app settings, and every service's data terms are in effect (checked 29 Nov); privacy@builtiz.com is read every day.
4. **Right after launch, one pull request each:** Results, then in-app AI drafting (a draft from a link, changelog or commit, shaped for each network).
   - Results also notices posts deleted on the network: each posted post is read back by its key on the results schedule (1 hour, 6 hours, 24 hours, 3 days, 7 days), and one that is gone shows "Deleted on Bluesky" without its link (decided 23 Nov). On Threads it needs `threads_manage_insights` added to the sign-in request (people reconnect to grant it) and to the Meta App Review; the Meta app already lists it (29 Nov).
   - Each read of an X post costs money, so Results weighs fewer read-backs on X.

Alongside, when due:

- Measurement slice: research done (docs/research/2026-12-04-measurement/, PR #60); build about 3.5 days after site basics (PR #59), before sign-ups open; 5 questions waiting on Chintan.
- Bluesky's live check passed on the hosted API on 29 Nov; a used key answers `500 InternalServerError` and stores nothing (`docs/connectors.md`). Whether to switch on an automatic second send with the same key is a decision for later.
- Before sign-ups open: the restore settle step and the release job (`docs/backup-and-restore.md`, gaps), the uptime alert on `/api/status`, the 24-hour soak, the first hosted restore drill, and Bluesky's own sign-in page.
- From 3 Dec, once sign-in at app.builtiz.com has been steady a week: remove the old builtiz.vercel.app return addresses, and point the GitHub sign-in app's homepage at builtiz.com (Task Board 44.839).
- Branch protection on `dev` and `main` at launch: GitHub's free plan offers it on public repos only.
- Later pieces, each with its own brief:
  - LinkedIn: Pages (the vetted Community Management API, once there is a company), images, mentions of LinkedIn people, Undo on the answer to an unclear post.
  - Bluesky: images (object storage first), the clean-up 30 days after a disconnect, the post's language.
  - X: pressing the other X account on a post that waits moves the post to it, with Undo (decided 28 Nov 2026 as a later slice; today the press says to take the post off first).

## Open decisions

- Launch date.
- A keyboard shortcut for "New draft". A single letter fires by accident for people who use voice input, and Alt+N is how a Mac types ñ, so none is set until there is a setting to change or turn it off.
- Whether to keep a history of a draft's earlier words. Today each save replaces the text; `revision` only counts saves.
- How long a deleted draft's row is kept before it is removed for good. Today it is kept without limit.
- A dark look. Airy is light only today.
