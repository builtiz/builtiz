# Connectors: how Builtiz posts to a network

As of 28 Nov 2026. How to add a network, the contract and the shared suite; what each network's documentation says, and the sources, are in `docs/connectors-research.md`. The framework, the Bluesky connector (the Connect Bluesky slice) and the LinkedIn connector with the sign-in round trip (the Connect LinkedIn slice) are built, and so is the shared base for X, Mastodon and Threads (below). Mastodon is built; X and Threads are stubs until their own pull requests. What is true of the code is in `docs/architecture.md`, "Social accounts and networks".

## What it does

A person connects a social account once. A post scheduled to it is posted there once, by that network's connector, through the same publishing engine that posts to the test network. If the reply is lost, Builtiz checks and settles it without asking the person.

**Adding a network is four things, and no engine change:**

1. A folder in `packages/connectors/src/<network>/` with a connector that fills the contract (`contract.ts`), and an `index.ts` that `../index.ts` re-exports.
2. Its rules as data in its own `packages/connectors/src/<network>/rules.ts` (length, how characters are counted, who builds the link preview, whether a lost reply can be checked); `rules.ts` only collects them. The composer and the poster read the same rules.
3. One line in the registry (`connectors()` in `packages/connectors/src/index.ts`) and the network's name in `SOCIAL_NETWORKS` (the database's check and the shared shapes). For X, Mastodon and Threads these are already there, from the shared base.
4. It passes the shared suite (`describeConnector` in `apps/api/test/connector-suite.ts`) against a stand-in for the network, and gets a table of "what each answer means" with a test per row.

A network that signs people in on its own page (LinkedIn, X; Threads when built) uses the sign-in round trip, built with LinkedIn: its connector fills `signInAddress` and `finishConnect` instead of `connect`, its rules say `signIn: 'network-page'`, and the start route, the return route and the `connect_starts` row (`apps/api/src/networks/connect-starts.ts`) need no change. Its name goes in `SIGN_IN_PAGE_NETWORKS` in the web proxy (`apps/web/lib/proxy-rules.ts`). A network that gives no way to renew a sign-in says `renewal: 'person'`, and its connect answers the date the sign-in ends: the engine ends it on time and the worker reminds the person.

## The shared base for X, Mastodon and Threads (25 Nov 2026)

Decided 25 Nov (Register, "More networks, five choices"): X, then Mastodon, then Threads, built in parallel after one shared base. Hosted X posts go through Builtiz's own X app, with an allowance of link posts and a daily cap; one X account per post; Threads in tester mode until a verified business exists; Mastodon on any server. The research behind it is in `docs/connectors-research.md`.

What the base added, each proven in the shared tests against the fake connector or a made-up network that signs in by address:

- **F1, a check by words** (`check: 'words'`). `findPost(ctx, { postKey, text, sentAfter })`: the account's newest posts with the same words, sent from the post's time on. Nothing of Builtiz's is sent before a post's time, so the same words posted by hand earlier are never taken as Builtiz's (test). The same words posted by hand after the time would be: said here, accepted.
- **F2, a key the network names.** `prepare` may answer `postKey` (Threads' container id); the engine saves it before `publish`, in place of its own key, only for this try (a check of the earlier key said absent first).
- **F3, a count per network**, in the network's own `rules.ts`: `text.count` is `seen`, `code-points` or a function. The X, Mastodon and Threads rows are stubs (code points or what people see, the documented limit); each network's pull request writes its real count there. For a count of its own, the editor's mark and the preview's cut fall where the longest start that fits ends (`fittingLength`, apps/web/lib/social-accounts.ts), never inside a link: a count that weighs links says where they are (`CountFunction.links`), and outside links a count only grows, so the place is found by halving.
- **F4, an account's own limit:** `social_accounts.text_max` (empty: the network's), read at connect (`Connection.textMax`). `overLimit(network, text, textMax)`; the count under the words counts to the shortest chosen account and names it when limits differ ("141 over for @sam@small.example"); the rail, the preview and the link card count to the accounts that get the post, and an account over its own limit is left out by name while the network still posts to the others. The API refuses by the account's own.
- **F5, connect by address** (`signIn: 'network-page-by-address'`). `findServer(address)`, `registerApp(serverUrl, returnTo)` per server and return address (`server_apps`, the secret encrypted, `return_to` kept so a new address registers again). The call to the server runs outside any transaction; two connects at once may both register, and the row saved first is the one every connect uses (a spare app on the server is harmless), then `signInAddress({ state, returnTo, codeChallenge, app, address })`. Every network page now gets a PKCE challenge; the verifier waits encrypted on `connect_starts`, with the server. A reconnect sends the account's own address, so the server's page asks for the right person. `findServer` answers a bare lower-case `https` origin; anything else is refused as `address_not_found`.
- **F6, a check before Schedule** (`beforeSchedule`, `checksBeforeSchedule`). The engine hands the connector the date the account was connected (`connectedAt`, for X's smaller first week) and the account's posts from a time on (`postsSince`, one index walk: 0.40 ms for a month on 60,000 posts); the connector counts its own way and answers `fits` (with what it uses of an allowance) or `left_out` (`allowance_used`, `daily_cap`). Asked by the rail (`POST /api/drafts/:id/schedule-check`) and by Schedule itself under a lock per account, so two drafts at once cannot both take the last one (test). At the press a full account is left out and the others still post (`leftOut` in the answer); only a press where nothing fits is refused.
- **F7, Builtiz's own account cannot post** (`held_by_builtiz`, X's 402). The post stays scheduled until `retryAt` with the problem `held_by_builtiz` ("Builtiz can't post on X" on its row), `held_networks` holds the network, `/api/status` fails with a sentence, and `OWNER_EMAIL` is emailed once per hold. Each waiting post is tried again at its `retryAt`; nothing requeues posts when the hold ends. The next post that goes out there ends the hold.
- **F8, one account per post** (`onePerPost`, X). The rail swaps the first for the second and says so; an account holding a post of the draft (not failed; on hold too, its chip then takes the post off) is never swapped: the other is refused with what to do, and All, the mark and Only count it as on. The API refuses two at Schedule, in a draft's accounts (counting the accounts that hold a post), in a saved choice, when a post moves and on the Undo of a take-off.
- **F9, a wait before publishing** (`publishWaitSeconds`, Threads). After `prepare` (whose extras keep their own 30 s), the engine calls the connector's `waitUntilReady` on a clock of its own of that many seconds (at most 120 s, inside the job's 5 minutes), before the try is armed: a crash while waiting sends nothing.
- **Stubs:** a connector that is not built says so (`notBuilt`) and is never offered, whatever the environment holds. `networks.ts` reads every network's values already; `ADDRESS_NETWORK_DEMO_URL` puts the made-up address network in Mastodon's place for a local demo.

### X

Built 27 Nov 2026 (`packages/connectors/src/x/`), against a stand-in; not yet run against real X (it needs Builtiz's X developer app). Read from docs.x.com on 25 Nov 2026.

- **Sign-in:** OAuth 2.0 with PKCE (S256) on Builtiz's own X app for posting, apart from Sign in with X (X keeps one live grant per person per app). Scopes `tweet.read tweet.write users.read offline.access media.write`; a sign-in without the first four is refused as "posting not allowed". The access token lasts 2 hours and is renewed 5 minutes before; the refresh token is single-use, so the engine's row lock and save-before-use matter (a test: two posts due at once renew once). Only a refresh X refuses with `invalid_grant` (or `invalid_request`) ends the sign-in; a refused app secret, a limit or a server error is tried again, so a wrong secret never marks every account. Disconnect revokes the refresh token.
- **Count** (`count.ts`, hand-written, decided 25 Nov): after NFC, code points in X's ranges (0–4351, 8192–8205, 8208–8223, 8242–8247) count 1, others 2, an emoji 2 however many code points it joins, any link 23. Links are found as twitter-text finds them, with X's own list of 1,574 endings (twitter-text's `tlds.yml`, Apache-2.0, in `x/endings.ts`; decided 28 Nov 2026), checked against its conformance files: 90 of 91 link cases, 22 of 22 weighted counts, every ending. The same finder decides what is a post with a link for the allowance.
- **Before Schedule** (`xScheduleCheck`): 25 posts with a link a month, 25 posts a day, 10 a day in the account's first 7 days on Builtiz (from `connectedAt`, which starts again after a disconnect and a reconnect; kept, decided 28 Nov 2026). Counted by the post's own time, in UTC. Only on the hosted copy (`X_POST_CAPS=on`, where Builtiz pays X); a self-hosted copy has no caps and X no check before Schedule (decided 28 Nov 2026, replacing "the same caps for now" of 27 Nov). Moving a waiting post to another X account (with Undo) is a later slice (decided 28 Nov 2026). **Pricing must pass the person's plan into `ScheduleInput` and replace the default of 25 from `XConfig`; the pricing slice sets each plan's number (27 Nov).**
- **A lost reply** (`check: 'words'`): the account's posts from 5 seconds before the post's time (X writes whole seconds), newest first, 10 a page, at most 3 pages ($0.005 a post read). Matched by X's own text: each t.co link stands for one run without spaces in ours, so the match never depends on Builtiz finding the same links as X; only X's side is unescaped (`&`, `<`, `>`), so a person's own `&amp;` stays as written. An answer that is not X's list of posts (an error, HTML, an empty body) is tried again, never read as absent. "Absent" only once every post since then was read; past three pages the person is asked. A post X has not listed yet reads as absent: the engine checks a minute after the send.

What each answer to a create means (`classifyXCreate`, a test per row):

| X answers | Builtiz does |
|---|---|
| 201 with an id | Posted, at `https://x.com/<name>/status/<id>` |
| 201 without an id, 5xx, 408, 409, a timeout | Unknown: looked for by its words before any second try |
| 403 duplicate content | The same words are there, maybe an earlier try of ours: looked for at once over a day; found is posted with that link, absent fails as `duplicate` ("X refused this post because it matches one of your earlier posts there.") |
| 402 `CreditsDepleted` (no credit, or the spending limit) | Held by Builtiz for an hour, X held, the owner told; never the person's problem |
| 429 `usage-capped`, 403 `client-forbidden` | Held by Builtiz (the app's own cap or access) |
| 429 | Waits until `x-rate-limit-reset`, else 15 minutes |
| 401 | Renews the sign-in once and sends once more |
| 403 suspended or locked | The account cannot post |
| 403 "not permitted to perform this action" (anti-spam) | Waits an hour (X says retrying while it holds does not help) |
| 403 anything else (an @mention X refuses), 400, 404 | Refused, nothing written |

**To confirm against real X** (once Builtiz's X app is set up, `pnpm --filter @builtiz/api run x-live-check -- --post --duplicate`): the 402 body; the duplicate 403's words; whether an @mention in a new post is refused; how a reused refresh token is refused (`invalid_grant` or `invalid_request`); whether Premium accounts may post past 280 through the API (every account counts to 280 until then); how long X takes to list a new post (the engine checks after a minute); whether Disconnect's revoke also takes Builtiz off "Apps and sessions" on X; how long X refuses the same words as a duplicate (Builtiz looks back a day); whether a new sign-in to the app ends the person's earlier one (the stand-in does, and a refused reconnect as someone else saves the new sign-in onto that account); that the posting app is named "Builtiz" in "Apps and sessions", as the deletion page says. The live check posts one public post without a link, finds it again by its paid read, and deletes it (about $0.03).

Tests: `packages/connectors/test/x.test.ts` (the count, the answer map, the sign-in address, renewal, the check by words against the stand-in with t.co links, a listing lag and the read budget, billing, the counts at month and day edges), `apps/api/test/x.test.ts` (the shared suite against the stand-in, the round trip through the API with PKCE, Cancel and posting not allowed, renewal with a single-use token, two posts at once, the 402 hold, a lost reply settled by words, the allowance through `schedule-check`). The stand-in (`testing/x-stand-in.ts`, `pnpm --filter @builtiz/api run x-stand-in`, port 4640) answers in X's shapes, including t.co links, escaping, a listing lag and a billing ledger.

### Mastodon

Built 27 Nov 2026 (`packages/connectors/src/mastodon/`), read from docs.joinmastodon.org and Mastodon's source code. Any server, no app values of ours, so it is offered wherever the API runs.

- **Connect by address.** `@name@server`, `name@server` or a profile address `https://server/@name`. WebFinger names the server that holds the account (its actor's host, which may differ from the address's domain); the server must be a plain https host. Builtiz registers once per server (`POST /api/v1/apps`, 5 in 10 minutes from one address: a 429 is "wait"), then the server's own page, with PKCE (4.3 and later; an older server ignores it).
- **Scopes:** `read:accounts read:statuses write:statuses`, one set for every server (an app's scopes are fixed when it is registered, and a server older than 4.3 refuses `profile`). `read:statuses` lets a lost reply be read back whatever the post's visibility.
- **The account:** id `<id>@<host>` (ids are per server), address `name@<domain>` with the domain from `GET /api/v2/instance` (a server may give addresses on another domain: kept only when it is the host or a domain above it whose own WebFinger sends the person to this server), and the server's limit (`max_characters`) into `text_max` when it is not 500, at most 100,000.
- **A server's answers are not trusted.** An address in numbers is asked nothing. Ids, usernames, the app's keys, the sign-in, the name and the picture are refused or cut when Mastodon would never send them (an `@` or `/` in an id or username, past 64 characters, a picture that is not plain https). A post's link is kept only on the account's server or its proved domain. Every pattern that reads a server's text or a person's post reads it in one pass: a 1 MB post of `<` took 464 s with the first pattern.
- **The count** (`countMastodon`, `mastodon/rules.ts`): what a person sees, every `http://` or `https://` link 23, a mention `@name@server` as `@name`. A closing mark after a link is counted on its own; a name without a scheme is plain text.
- **Posting:** `POST /api/v1/statuses` with `Idempotency-Key` = the post's key, which the server keeps for an hour per account. No `visibility` (the person's own default), never `scheduled_at`. The server makes the link card.
- **A lost reply** (`check: 'words'`): the account's posts from the post's time on (a minute for clocks), 40 a page, up to 5 pages, a short page that names a next one read on; never "absent" without having read back to that time, nor from an answer that is not a list of posts or a source with no words. Matched first by the letters and digits of the shown HTML, then by the post's source (`GET /api/v1/statuses/:id/source`), word for word except mentions: the server keeps a mention of someone on its own server as `@name`, as the account spells it. The key cannot be looked up, so it protects only a second send inside the hour; after that only the words check does.
- **Sign-ins never end** (`renewal: 'builtiz'`, no refresh token). "Renewing" checks the sign-in with `verify_credentials`: after a 401, once, before the account is marked, and by the worker now and then. Disconnect revokes the token on the server.

| Answer to a post | Means |
|---|---|
| 200 with a post | Posted; its `url` is kept |
| 401 | The sign-in is checked once; then reconnect (on hold) |
| 403 "outside the authorized scopes" | Reconnect |
| 403 otherwise (disabled, pending approval) | The account cannot post (on hold) |
| 422 "character limit" | Too long |
| 422 otherwise, 400, 404, 410 | Refused |
| 429 | Wait until `X-RateLimit-Reset`, at least a minute; 5 minutes when it names none |
| 5xx, a 200 that is not a post, a cut connection | Unclear: read back by its words |
| A connection that never opened | Not sent |

**Tests:** the shared suite against a stand-in Mastodon (`testing/mastodon-stand-in.ts`; its "pass ended" is a 401 until the next check, which Mastodon does not do on its own), `packages/connectors/test/mastodon.test.ts` (the count, every answer, connect, the key's hour, reading back) and `apps/api/test/mastodon.test.ts` (connect by address through the API, a second person on one server, Deny, a reconnect as someone else, Disconnect, and a lost reply settled two hours later with one post). `pnpm --filter @builtiz/api run mastodon-stand-in` runs it for a demo (port 4650, `MASTODON_DEV_URL`).

**Against a real server:** `pnpm --filter @builtiz/api run mastodon-live-check -- --post` uses a Mastodon account already connected in Builtiz: it checks the sign-in and the server's limit, posts one direct post only the person sees, sends it again with the same key (the server must answer the first post), reads it back by its words, deletes it, and checks it is gone. Run on the hosted API on 28 Nov 2026 with the brand account @builtiz@mastodon.social, which stays connected: every step passed, the dry run and then one post run (the sign-in accepted for the same person, the server's limit read as 500, one direct post, the same key answered with the same post, read back by its words, deleted, then not found). Mastodon's page listed the scopes as reading the account and reading and writing posts. The run prints PASS or FAIL per step, not which way the read-back matched; mastodon.social runs 5.0 (its `/api/v2/instance`, 28 Nov), so `/source` answers there and the 404 path for older servers did not run. So the real server confirms the token exchange sent as JSON, that the account's own direct post is listed in its statuses, and that a post with a line break, an `&`, a link and a mention by full address is found by its words; by the reasoning above, also that `/source` takes `read:statuses` and gives the text as sent, with the mention kept as `@name`. Still unconfirmed: the real text of a 403 for a missing scope.

**Scopes are fixed per server once registered.** `server_apps` registers again only when Builtiz's return address changes, so changing `MASTODON_SCOPES` later (dropping `read:statuses`, adding `write:media` for images) would break connect on every server already registered until the base also registers again when the scopes change. That change belongs in the same pull request as any new scope: a `scopes` column on `server_apps`, filled with today's set for the rows already there, and a new registration when it differs. Accounts connected before a new scope keep their old sign-in and reconnect to use it.

### Threads

Not built. Its pull request writes `packages/connectors/src/threads/`, `testing/threads-stand-in.ts`, `apps/api/src/threads-live-check.ts`, `apps/api/src/dev-threads.ts`, `apps/web/components/previews/threads.tsx`, and this section.

## The contract

`packages/connectors/src/contract.ts`. A connector never touches the database or the queue, and never logs. It is given what it needs (the account, its sign-in, an HTTP client) and answers in the shapes the contract names.

The contract itself is the file: read `packages/connectors/src/contract.ts` for the outcomes (including `held_by_builtiz`), the connector's methods (`connect`, `signInAddress`, `finishConnect`, `findServer`, `registerApp`, `beforeSchedule`, `prepare`, `waitUntilReady`, `publish`, `findPost`, …) and the sign-in kinds (`app-password`, `network-page`, `network-page-by-address`). A copy here went stale within a week, so there is none.

- **`detail` is the network's own text,** kept on the attempt row for support. A person sees our sentence for the `problem` code, never `detail`.
- **One HTTP client, given to every connector** (`apps/api/src/networks/guarded-http.ts`). It decides "was it sent" in one place (not sent only if the connection never opened), and it never calls an address inside a private network: the name is resolved there, every address checked, and the connection made to the checked address. A handle's server, a link in a post and a redirect all go through it.
- **The engine does the rest** (`apps/api/src/networks/`): loads the social account, renews its sign-in under a row lock and saves the new one before using it, saves the post's key before sending, asks the network whether an earlier try already posted (where it can say exactly), and turns an `Outcome` into the publisher's own terms.
- **The extras of a post get about 30 seconds.** Mentions looked up and the link preview share one deadline; after it the post is sent without what was not found.
- **A sign-in that ended** (answered before any write) is renewed and the post sent once more (decided 19 Nov, case 1). A renewal the network refuses for good marks the account "needs reconnecting" and puts its scheduled posts on hold.

## The shared suite

`describeConnector(name, harness)` runs every case through the real publisher against real Postgres and ends by counting the network's own records. It runs for Bluesky (against a stand-in Bluesky server, `packages/connectors/src/testing/bluesky-stand-in.ts`), for LinkedIn (against a stand-in LinkedIn, `linkedin-stand-in.ts`, signing in through its sign-in page), for a made-up network with an exact check, and for one that cannot check at all. Each harness signs in the way a person would (`signIn()`), and counts the network's records by the post's key, or by its words where the network takes no key of ours. The two renewal cases run only for a network Builtiz renews; for one the person renews, two others run instead.

| Case | Must hold |
|---|---|
| Ten racing deliveries | 1 create call, 1 record |
| Reply lost, post stored | Checking, then Posted with 1 record (exact check); stays Checking where the network cannot check |
| Unclear answer, nothing stored | Failed with 0 records (exact check) |
| The pass ended | Posted once, 1 renewal, the new pass saved before use |
| The renewal is refused | On hold with every other scheduled post of the account; the account needs reconnecting; no create call afterwards |
| Limited | Scheduled for the time the network named; no second create before it |
| Refused | Failed with our own reason; no second try |
| The account cannot post | On hold |
| Disconnected | Nothing sent; reconnecting schedules the posts still ahead, and a post whose time passed waits for the person |
| A disconnect racing a claim | Posted once or on hold, never both |
| A second try after one that reached the network | No second post |
| Several tries | One key |
| The sign-in reached its end date (`renewal: 'person'`) | On hold with every scheduled post, nothing sent; a reconnect sets a new date and schedules the posts still ahead |
| The worker's sweep (`renewal: 'person'`) | Never renews it; ends it once its date passes, before its posts come due |

LinkedIn's own tests (`apps/api/test/linkedin.test.ts`, `packages/connectors/test/linkedin.test.ts`): each row of its answer map, the text escaping and hashtags, the sign-in address and its three scopes, the whole round trip through the API (offered only with its app values, used once, only by its own account, 10 minutes, Cancel, posting unticked, a reconnect as someone else, the return path), 3,000 characters, a post with a hashtag and a link card, a lost reply settled both ways, a refused sign-in, the reminder emails and their timing, and that no sign-in or app secret is in a log line, an answer or stored unencrypted. `node loadtest/linkedin-e2e.ts` runs the same path with the API, the worker and the stand-in in separate processes.

**Against LinkedIn's real servers:** LinkedIn signs people in only on its own page, so `pnpm --filter @builtiz/api run linkedin-live-check -- --post` uses a LinkedIn account already connected in Builtiz (with `DATABASE_URL` and `TOKEN_KEYS`, the API's values): it checks the stored sign-in with LinkedIn, posts one short post that only the person's connections see, and deletes it (`--keep-seconds 60` waits first, so it can be seen). Without `--post` it only names the account. An unclear answer is never sent again: it says so and stops. Run on the hosted API on 26 Nov 2026: every step passed (the stored sign-in read, LinkedIn accepted it for the same person with 200, the post prepared, one connections-only post, its delete; a second delete of an already-deleted post also answers success).

Bluesky's own tests (`apps/api/test/social-accounts.test.ts`, `packages/connectors/test/rules.test.ts`): each row of its error map, counting in six scripts, links, mentions and hashtags by byte, the link preview, a used key, and that no app password or pass is in a log line or stored unencrypted.

**Not proven here:** anything against Bluesky's real servers. `pnpm --filter @builtiz/api run bluesky-live-check` runs the same connector against a real account (post with a key, read it back, send the same key again, renew, delete) and prints pass or fail per step; its result is recorded here when it has been run. No automatic second send is switched on before it.

## Later, each its own brief

Images (they need object storage first), Bluesky's own sign-in page, results, the clean-up 30 days after a disconnect, LinkedIn Pages (the vetted Community Management API), mentions of LinkedIn people (a self-serve app cannot look people up).
