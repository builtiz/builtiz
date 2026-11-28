# Connectors: how Builtiz posts to a network

As of 28 Nov 2026. How to add a network, the contract and the shared suite; what each network's documentation says, and the sources, are in `docs/connectors-research.md`. The framework, the Bluesky connector (the Connect Bluesky slice) and the LinkedIn connector with the sign-in round trip (the Connect LinkedIn slice) are built, and so is the shared base for X, Mastodon and Threads (below). Mastodon is built; X and Threads are stubs until their own pull requests. What is true of the code is in `docs/architecture.md`, "Social accounts and networks".

## What it does

A person connects a social account once. A post scheduled to it is posted there once, by that network's connector, through the same publishing engine that posts to the test network. If the reply is lost, Builtiz checks and settles it without asking the person.

**Adding a network is four things, and no engine change:**

1. A folder in `packages/connectors/src/<network>/` with a connector that fills the contract (`contract.ts`), and an `index.ts` that `../index.ts` re-exports.
2. Its rules as data in its own `packages/connectors/src/<network>/rules.ts` (length, how characters are counted, who builds the link preview, whether a lost reply can be checked); `rules.ts` only collects them. The composer and the poster read the same rules.
3. One line in the registry (`connectors()` in `packages/connectors/src/index.ts`) and the network's name in `SOCIAL_NETWORKS` (the database's check and the shared shapes). For X, Mastodon and Threads these are already there, from the shared base.
4. It passes the shared suite (`describeConnector` in `apps/api/test/connector-suite.ts`) against a stand-in for the network, and gets a table of "what each answer means" with a test per row.

A network that signs people in on its own page (LinkedIn; X and Threads when built) uses the sign-in round trip, built with LinkedIn: its connector fills `signInAddress` and `finishConnect` instead of `connect`, its rules say `signIn: 'network-page'`, and the start route, the return route and the `connect_starts` row (`apps/api/src/networks/connect-starts.ts`) need no change. Its name goes in `SIGN_IN_PAGE_NETWORKS` in the web proxy (`apps/web/lib/proxy-rules.ts`). A network that gives no way to renew a sign-in says `renewal: 'person'`, and its connect answers the date the sign-in ends: the engine ends it on time and the worker reminds the person.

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

Not built. Its pull request writes `packages/connectors/src/x/` (connector, `rules.ts` with the weighted count), `testing/x-stand-in.ts`, `apps/api/src/x-live-check.ts`, `apps/api/src/dev-x.ts`, `apps/web/components/previews/x.tsx`, and this section.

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

Built 27 Nov 2026 against a stand-in (`packages/connectors/src/threads/`, `testing/threads-stand-in.ts`), on Builtiz's Meta app, which stays in tester mode until Meta's review passes (Register, 25 Nov): only the app's Threads testers can connect. Not yet run against real Threads (Task Board 20.1).

- **Sign-in:** Threads' own page, asking for `threads_basic` and `threads_content_publish` only. The code becomes a one-hour token, exchanged at once for a 60-day one. `debug_token` (with the app's own token) says whether the person left publishing ticked (unticked: `posting_not_allowed`) and when their permission ends. The person's id is read from `/me` as a string: the number in the token answer is too large to keep exactly.
- **Renewal:** Builtiz renews quietly (`renewal: 'builtiz'`): the worker after 30 days, or before a post when under 7 days are left. Threads renews only a token at least a day old; a younger one is kept as it is. A token past its 60 days, or refused for its token or a permission (190, 10, 200–299), ends the sign-in; a limit or a server error is tried again at the next renewal. Facts that read but name no end, where one was known, mean no end. Meta's words in a log line have anything shaped like a token or an app secret cut out. A private profile's permission ends 90 days after the person allowed it, and a renewal does not move it; Meta gives no way to tell a private profile at connect. So `refresh` compares the permission's end (`debug_token`'s `data_access_expires_at`) with the one known before: unmoved (within an hour), it answers a `Renewal` with that end, and the account gets the week-ahead reminder ("every 90 days", `signInDays`) and ends on the date like LinkedIn; moved on (a public profile), it answers no end; when the facts cannot be read or nothing was known before, bare secrets leave the date as it was. The first renewal comes 30 days after connect at the latest, well before the 83rd day. A renewal past the end still ends the sign-in. That a public profile's end moves and a private one's stays is the stand-in's reading of Meta's pages, not yet seen on real Threads: before Threads opens, Chintan's token is renewed a day after connect and the two ends compared by hand (the live check prints them). If public ends do not move, every public profile would be reminded and ended at 90 days. A stored end alone never ends a sign-in: Threads is asked first.
- **A post is two calls.** `prepare` makes a container with the words and answers the post's key (F2), saved before the publish: the container's id and a 12-letter mark of its words (`<id>:<mark>`); `waitUntilReady` reads its status every 2 seconds until `FINISHED` (F9, 60 seconds at most); `publish` publishes that container. A container from an earlier try that is still `FINISHED` or `IN_PROGRESS` is used again for the same words, never a second one, so a container published late can never become a second post. A person who edited the post while it waited (a limit, a hold) gets a container of the new words; the old one is never published and lapses at Threads. `ERROR` is refused; `EXPIRED` or gone gets a new container on the next try.
- **Exact check by the container:** `PUBLISHED` means it went out, and the post is found among the person's newest by its words (the status names no post); published but not listed yet is thrown, so the check runs again, never "absent"; still not listed 10 minutes after the post's time (deleted or changed on Threads; a post sent late by a limit gets less), it counts as posted, with the profile as its address. Published with words the person changed afterwards also counts as posted, with the profile; the screen does not yet say the earlier words went out (a base follow-up). Anything else is absent. Builtiz's own key (before a container exists) is absent: nothing was made under it.
- **A refused sign-in at the container step** is carried to `publish`, which answers it without calling Threads, so the engine marks the account and holds its posts as for any refused sign-in. If the engine renewed it in between, the post is tried again and builds its container then.
- **Length:** 500, an emoji counted as its UTF-8 bytes (`threadsCount`), every other character one per code point, so the count is never lower than Threads'. More than 5 different links is refused before calling Threads.

What each answer means (`classifyThreadsAnswer`; Threads documents almost none of its codes, so they are read by what they do), each with a test:

| Answer | Means |
|---|---|
| 190 | The sign-in is refused: needs reconnecting. Subcode 463 (ran out): renewed once and sent again |
| 10, 200–299 | A permission is missing: needs reconnecting |
| 368 | The profile is blocked from posting: on hold, `account_cannot_post` |
| 429, 4, 17, 32, 613 | Limited: waits an hour |
| 9007 | The container is not ready: not sent, the next try uses it |
| 5xx, 1, 2, `is_transient` | At the container: not sent. At the publish: unclear, checked by the container |
| `THREADS_API__LINK_LIMIT_EXCEEDED`, any other 4xx | Refused. At the publish, the container is read again: refused when it reads clearly as not published, or is gone; published or unreadable is unclear, never failed |

Tests: `packages/connectors/test/threads.test.ts` (count, links, the answer map, the sign-in address, connect, the two steps, the wait, reuse of a container, a lost reply both ways, a second publish, renewal and the 24-hour rule, a private profile's end, no token in an answer or a POST's address) and `apps/api/test/threads.test.ts` (the shared suite, and through the API: offered only with its app values, connect, Cancel, publishing unticked, a reconnect as someone else, a post with its address, a lost reply never published twice even where Threads would allow it, a limit then the same container, a refusal at the container step, the worker's renewal, a private profile's end). `pnpm --filter @builtiz/api run threads-stand-in` runs the stand-in for a demo (Allow and Cancel to press by hand).

**Against Threads' real servers:** `pnpm --filter @builtiz/api run threads-live-check` uses a Threads account already connected in Builtiz. Without `--post` it reads only: the token's permissions and end dates, the profile, the day's posts, and the real answers to a container over 500 characters and one with 6 links (never published). `--post` publishes one post, public on Threads; Builtiz asks for no permission to delete, so it prints the address to delete it by hand. `--second-publish` publishes the same container again, to learn what Threads does. To confirm there: a second publish of one container, the real error bodies, how characters count, whether an @name becomes a mention, the address of Threads' "Website permissions" page (`removeAccessAt`), and that the `threads.com` hosts (sign-in page and API) answer as the older `threads.net` ones did.

**What the stand-in assumes that Meta does not say** (each to confirm in the live check): a token renewed stays usable until its own end (posts already on their way with it still go); a token that Threads refuses as run out (190, subcode 463) can still be renewed, which the shared suite's two renewal cases rely on (in real use Builtiz renews before the end, tested on its own); a container Threads no longer has answers 100 with subcode 33.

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
