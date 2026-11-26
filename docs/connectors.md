# Connectors: how Builtiz posts to a network

As of 25 Nov 2026. The framework, the Bluesky connector (the Connect Bluesky slice) and the LinkedIn connector with the sign-in round trip (the Connect LinkedIn slice) are built. The shared base for X, Mastodon and Threads is built (below, "The shared base"); each of the three is a stub until its own pull request. What is true of the code is in `docs/architecture.md`, "Social accounts and networks"; this page holds the research, the contract and how to add a network.

## What it does

A person connects a social account once. A post scheduled to it is posted there once, by that network's connector, through the same publishing engine that posts to the test network. If the reply is lost, Builtiz checks and settles it without asking the person.

**Adding a network is four things, and no engine change:**

1. A folder in `packages/connectors/src/<network>/` with a connector that fills the contract (`contract.ts`), and an `index.ts` that `../index.ts` re-exports.
2. Its rules as data in its own `packages/connectors/src/<network>/rules.ts` (length, how characters are counted, who builds the link preview, whether a lost reply can be checked); `rules.ts` only collects them. The composer and the poster read the same rules.
3. One line in the registry (`connectors()` in `packages/connectors/src/index.ts`) and the network's name in `SOCIAL_NETWORKS` (the database's check and the shared shapes). For X, Mastodon and Threads these are already there, from the shared base.
4. It passes the shared suite (`describeConnector` in `apps/api/test/connector-suite.ts`) against a stand-in for the network, and gets a table of "what each answer means" with a test per row.

A network that signs people in on its own page (LinkedIn, and X next) uses the sign-in round trip, built with LinkedIn: its connector fills `signInAddress` and `finishConnect` instead of `connect`, its rules say `signIn: 'network-page'`, and the start route, the return route and the `connect_starts` row (`apps/api/src/networks/connect-starts.ts`) need no change. Its name goes in `SIGN_IN_PAGE_NETWORKS` in the web proxy (`apps/web/lib/proxy-rules.ts`). A network that gives no way to renew a sign-in says `renewal: 'person'`, and its connect answers the date the sign-in ends: the engine ends it on time and the worker reminds the person.

## What the three networks do

Read on 20 Nov 2026 from each network's own documentation, published source and staff answers. "Not documented" means the official pages do not say; nothing in the design may rest on it until a live test proves it.

| | Bluesky | X | LinkedIn (personal profile, self-serve app) |
|---|---|---|---|
| **Sign-in** | An app password (`createSession`) or OAuth with a signed, key-bound client. Bluesky asks apps with user sign-in to use OAuth and allows app passwords for bots and tools. No end date for app passwords is documented | OAuth 2.0 with PKCE. OAuth 1.0a stops on 31 Jan 2027 | OAuth 2.0 authorization code. PKCE is documented for native apps only |
| **Token life and refresh** | App password: access 2 hours, refresh 90 days; a refresh gives a new refresh token and the old one works 2 more hours. OAuth: access about 1 hour, refresh single use, session up to 2 years | Access 2 hours. Refresh about 6 months, single use; X keeps one live grant per user per app, so two refreshes at once lose the account | Access 60 days (`expires_in` 5184000). No refresh for self-serve apps (only for approved partners, 365 days): the person signs in again in a browser. Asking for a different set of scopes ends every earlier sign-in of the person, so Builtiz asks for the same three every time, from an app of its own for posting |
| **Posting limits** | Per account: 5,000 points an hour and 35,000 a day; a create costs 3 (about 1,666 posts an hour). 3,000 requests per 5 minutes per IP address. 30 sign-ins per 5 minutes and 300 a day per account | 100 creates per 15 minutes per user, 10,000 a day per app. Every create is billed: $0.015, or $0.20 when the text holds a link. A depleted balance answers 402 | 150 creates a day per person, 100,000 a day per app, reset at 00:00 UTC |
| **Limit headers** | `RateLimit-Limit`, `-Remaining`, `-Reset`, and `Retry-After` on a 429 | `x-rate-limit-*`, plus `x-user-limit-24hour-*` and `x-app-limit-24hour-*` | None documented |
| **Text length** | 300 characters as people see them (grapheme clusters) and 3,000 bytes. A link counts in full unless we shorten what is shown | 280 weighted: most scripts 1, emoji and Chinese, Japanese, Korean 2, any link 23. Up to 25,000 with X Premium | Not documented; Builtiz takes 3,000 counted by code points (never fewer than a person sees). Fifteen characters must be escaped with a backslash: `\| { } @ [ ] ( ) < > # \\ * _ ~`; a hashtag is written `{hashtag\|\#\|tag}` |
| **Links** | We mark each link, mention and tag by byte position | X wraps links itself | Plain text; the API reads no link ("does not support URL scraping") |
| **Link previews** | We read the page, upload a thumbnail (up to 1 MB) and attach the card | X builds it | We supply title, description and thumbnail (`content.article`, the picture through the Images API) |
| **Images** | Upload the bytes, then name them in the post. 4 per post, 2 MB each; an image description is required by the schema; we strip location data. An upload not used within about an hour is removed | Start, append, finish, then wait for processing. 4 per post, 5 MB each. An upload lasts 24 hours | Ask for an upload address, then PUT the bytes. A self-serve app cannot read whether processing finished |
| **Find a post by our own ID** | **Yes, exactly.** We choose the record key before sending. A read on the person's own server needs no sign-in and answers at once: found, or `400 RecordNotFound` | No. A paid read of the person's recent posts, matched on text and time | No. A self-serve app cannot read a person's posts at all |
| **Sending twice** | Same key twice: not documented. The published server code refuses it with a plain 500, and nothing is overwritten. Identical text with a new key posts again | Refused: 403 with the words "duplicate content" and no code. People report false alarms | Not documented |
| **Delete** | `deleteRecord`; deleting twice is fine | `DELETE /2/tweets/:id`, billed | `DELETE /rest/posts/{id}`; deleting twice is fine |
| **Results** | Likes, reposts, replies, quotes, bookmarks: free, 25 posts a call, no sign-in. Views only to the author, and only from 100 | Likes, reposts, replies, quotes, bookmarks, views: $0.005 per post per day, so five reads cost $0.020 to $0.025 | None for a self-serve app |

### What each answer means for a post

Every adapter maps every answer to one of six outcomes. The map is data with a test per row.

| Outcome | Bluesky | X | LinkedIn |
|---|---|---|---|
| **Posted** | 200 | 201 | 201 with the ID in `x-restli-id` |
| **Not sent** (safe to send again) | The connection never opened; `ExpiredToken` and `InvalidToken` (both 400, answered before any write); `InvalidSwap` | The connection never opened; 402 | The connection never opened; 426 |
| **Refused** (will not work unchanged) | `InvalidRequest`, `InvalidMimeType`, 413, and any other 4xx (408, 409 and 425 are unclear) | 400; 403 naming a reply rule or a video rule | 400, 422 |
| **Sign-in refused** | `AuthMissing`, `AuthenticationRequired`; a refused refresh (`ExpiredToken`, `invalid_grant`) means reconnect. `AccountTakedown`, `AccountDeactivated`: the person must fix the account on Bluesky | 401; a refused refresh (400 `invalid_request`) means reconnect. 403 "not permitted": the account is locked or limited | 401 expired, revoked or invalid: reconnect. 403 `ACCESS_DENIED` |
| **Limited** (wait until a known time) | 429 `RateLimitExceeded`, with the reset time | 429, with the reset time from the 15-minute or the 24-hour headers | 429, until 00:00 UTC |
| **Unclear** (never send again without a check) | 500 (also what a used key answers), 502, 503, 504, a timeout or a reset after sending | 403 "duplicate content", every 5xx, a timeout or a reset after sending | 409, 408, every 5xx, a timeout or a reset after sending |

## What the 23 Nov LinkedIn research found

Read on 23 Nov 2026 from learn.microsoft.com/linkedin and LinkedIn's API terms; the full notes are with the slice's records.

1. **The products are self-serve.** "Share on LinkedIn" (`w_member_social`) and "Sign In with LinkedIn using OpenID Connect" (`openid`, `profile`, `email`) are added at once from the app's Products tab, with no review. The app must be tied to a LinkedIn Page. Posting as a Page needs the vetted Community Management API (a legal organisation, a verified Page, its own app, a screencast review): a later slice.
2. **The API terms (13 Dec 2022, 3.1(26)) forbid "automate posting".** Scheduling a post the person wrote, approved and timed is not named. Decided 23 Nov: Builtiz is a scheduler, and offers LinkedIn like the other networks. A self-serve app is limited to 100,000 lifetime members.
3. **Posting:** `POST https://api.linkedin.com/rest/posts` with `LinkedIn-Version: 202611` (served until at least Nov 2027; each version for at least a year), `X-Restli-Protocol-Version: 2.0.0`; the id comes back in `x-restli-id` (`urn:li:share:` or `urn:li:ugcPost:`). The author is `urn:li:person:{sub}`, `sub` read from `/v2/userinfo`.
4. **Limits:** 150 posts a person a day, 100,000 an app a day, reset at 00:00 UTC, no headers.
5. **Errors** come as `{message, serviceErrorCode, status}`. LinkedIn gives no way to tell an expired sign-in from a revoked one in a 401 without a second call, and either way the person signs in again. A duplicate (422 "Content is a duplicate") is reported by others, not documented.
6. **No way to read back, no revocation:** `r_member_social` is closed to self-serve apps, and no call ends a person's sign-in. Disconnect deletes Builtiz's copy and tells the person where to remove Builtiz on LinkedIn.

## What the 22 Nov research changed

Bluesky's documentation and published server code were read again on 22 Nov 2026 (the 20 Nov pass is the table above).

1. **App passwords have no end date,** and Bluesky still allows them for tools. Its own sign-in page is its stated path for apps with many users. Decided 22 Nov: an app password now, on the hosted copy too; Bluesky's sign-in page before sign-ups open to others.
2. **The app password is never stored.** Bluesky gives a pass that renews (2 hours, renewed with a second pass that lasts 90 days and is replaced at each renewal). Builtiz keeps only those, encrypted, and renews any pass not renewed for 30 days, so an account never needs reconnecting only because time passed.
3. **A used key answers a plain server error** (read from the published server code; the hosted servers are not open). So every server error goes to the check, and the check by key is the proof. No automatic second send is switched on.
4. **A link preview's image may be 1,000,000 bytes;** a post's own images 2,000,000 (was 1,000,000).
5. **A limit is answered before anything is written,** with the time to come back, so the post waits for that time instead of failing.

X needs a decision before it is built; what was found about its rules for apps is recorded with the decisions, not here. X's public price list bills every post to the app ($0.015, or $0.20 with a link; read 22 Nov).

## The shared base for X, Mastodon and Threads (25 Nov 2026)

Decided 25 Nov (Register, "More networks, five choices"): X, then Mastodon, then Threads, built in parallel after one shared base. Hosted X posts go through Builtiz's own X app, with an allowance of link posts and a daily cap; one X account per post; Threads in tester mode until a verified business exists; Mastodon on any server. The research behind it, read on 25 Nov 2026 from each network's official pages:

| | X | Mastodon | Threads |
|---|---|---|---|
| Sign-in | OAuth 2.0 + PKCE on X's page, Builtiz's own posting app | OAuth on the person's own server, after Builtiz registers there once; PKCE from 4.3 | OAuth on Threads' page; testers only until Meta's review |
| Renewal | Access 2 h, refresh about 6 months, single use: Builtiz renews | Tokens do not end | 60 days, renewable after 24 h: Builtiz renews quietly. A private profile's ends at 90 days |
| Text | 280 weighted (a link 23, emoji and CJK 2); longer with Premium | Per server (500 on most), a link 23, a mention only its `@name` | 500; emoji counted by bytes (to confirm live) |
| Lost reply | No key: read the account's newest posts and match the words ($0.005 a post read) | `Idempotency-Key` for 1 hour, then the newest posts by words | Exact: the container's own status |
| Cost | $0.015 a post, $0.20 with a link | Free | Free |
| Publish | One call | One call | A container, about 30 s, then publish |

What the base added, each proven in the shared tests against the fake connector or a made-up network that signs in by address:

- **F1, a check by words** (`check: 'words'`). `findPost(ctx, { postKey, text, sentAfter })`: the account's newest posts with the same words, sent from the post's time on. Nothing of Builtiz's is sent before a post's time, so the same words posted by hand earlier are never taken as Builtiz's (test). The same words posted by hand after the time would be: said here, accepted.
- **F2, a key the network names.** `prepare` may answer `postKey` (Threads' container id); the engine saves it before `publish`, in place of its own key, only for this try (a check of the earlier key said absent first).
- **F3, a count per network**, in the network's own `rules.ts`: `text.count` is `seen`, `code-points` or a function. The X, Mastodon and Threads rows are stubs (code points or what people see, the documented limit); each network's pull request writes its real count there.
- **F4, an account's own limit:** `social_accounts.text_max` (empty: the network's), read at connect (`Connection.textMax`). `overLimit(network, text, textMax)`; the count under the words counts to the shortest chosen account and names it when limits differ ("141 over for @sam@small.example"); the rail, the preview and the link card count to the accounts that get the post, and an account over its own limit is left out by name while the network still posts to the others. The API refuses by the account's own.
- **F5, connect by address** (`signIn: 'network-page-by-address'`). `findServer(address)`, `registerApp(serverUrl, returnTo)` per server and return address (`server_apps`, the secret encrypted, `return_to` kept so a new address registers again). The call to the server runs outside any transaction; two connects at once may both register, and the row saved first is the one every connect uses (a spare app on the server is harmless), then `signInAddress({ state, returnTo, codeChallenge, app, address })`. Every network page now gets a PKCE challenge; the verifier waits encrypted on `connect_starts`, with the server. A reconnect sends the account's own address, so the server's page asks for the right person. `findServer` answers a bare lower-case `https` origin; anything else is refused as `address_not_found`.
- **F6, a check before Schedule** (`beforeSchedule`, `checksBeforeSchedule`). The engine hands the connector the account's posts from a time on (`postsSince`, one index walk: 0.40 ms for a month on 60,000 posts); the connector counts its own way and answers `fits` (with what it uses of an allowance) or `left_out` (`allowance_used`, `daily_cap`). Asked by the rail (`POST /api/drafts/:id/schedule-check`) and by Schedule itself under a lock per account, so two drafts at once cannot both take the last one (test). At the press a full account is left out and the others still post (`leftOut` in the answer); only a press where nothing fits is refused.
- **F7, Builtiz's own account cannot post** (`held_by_builtiz`, X's 402). The post stays scheduled until `retryAt` with the problem `held_by_builtiz` ("Builtiz can't post on X" on its row), `held_networks` holds the network, `/api/status` fails with a sentence, and `OWNER_EMAIL` is emailed once per hold. Each waiting post is tried again at its `retryAt`; nothing requeues posts when the hold ends. The next post that goes out there ends the hold.
- **F8, one account per post** (`onePerPost`, X). The rail swaps the first for the second and says so; the API refuses two at Schedule, in a draft's accounts, in a saved choice and when a post moves.
- **F9, a wait before publishing** (`publishWaitSeconds`, Threads). After `prepare` (whose extras keep their own 30 s), the engine calls the connector's `waitUntilReady` on a clock of its own of that many seconds (at most 120 s, inside the job's 5 minutes), before the try is armed: a crash while waiting sends nothing.
- **Stubs:** a connector that is not built says so (`notBuilt`) and is never offered, whatever the environment holds. `networks.ts` reads every network's values already; `ADDRESS_NETWORK_DEMO_URL` puts the made-up address network in Mastodon's place for a local demo.

### X

Not built. Its pull request writes `packages/connectors/src/x/` (connector, `rules.ts` with the weighted count), `testing/x-stand-in.ts`, `apps/api/src/x-live-check.ts`, `apps/api/src/dev-x.ts`, `apps/web/components/previews/x.tsx`, and this section.

### Mastodon

Not built. Its pull request writes `packages/connectors/src/mastodon/`, `testing/mastodon-stand-in.ts`, `apps/api/src/mastodon-live-check.ts`, `apps/api/src/dev-mastodon.ts`, `apps/web/components/previews/mastodon.tsx`, and this section.

### Threads

Not built. Its pull request writes `packages/connectors/src/threads/`, `testing/threads-stand-in.ts`, `apps/api/src/threads-live-check.ts`, `apps/api/src/dev-threads.ts`, `apps/web/components/previews/threads.tsx`, and this section.

## The contract

`packages/connectors/src/contract.ts`. A connector never touches the database or the queue, and never logs. It is given what it needs (the account, its sign-in, an HTTP client) and answers in these shapes:

```ts
type Outcome =
  | { kind: 'posted'; externalId: string; url: string }
  | { kind: 'not_sent'; detail: string }                      // safe to send again
  | { kind: 'rejected'; problem: Problem; detail: string }    // will not work unchanged
  | { kind: 'auth'; expired: boolean; problem; detail }       // sign-in refused before any write
  | { kind: 'limited'; retryAt: Date; detail: string }        // refused before any write, with a time
  | { kind: 'unknown'; detail: string };                      // never send again without a check

interface Connector {
  readonly network: Network;
  readonly rules: NetworkRules;                                 // signIn: 'app-password' | 'network-page'; renewal: 'builtiz' | 'person'
  connect?(input, ctx): Promise<Connection>;                    // app password; throws ConnectRefused
  signInAddress?({ state, returnTo }): string;                  // the network's own sign-in page
  finishConnect?({ code, returnTo }, ctx): Promise<Connection>; // back from it; throws ConnectRefused
  // Connection = { account, secrets, signInEndsAt }: signInEndsAt is null where Builtiz renews the sign-in
  needsRefresh(secrets, now): boolean;
  refresh(account, secrets, ctx): Promise<Secrets>;            // throws SignInEnded when refused for good
  signOut(account, secrets, ctx): Promise<void>;
  newPostKey(): string;                                        // chosen before anything is sent
  prepare(ctx, content, signal?): Promise<{ prepared } | Outcome>;   // never creates a post
  publish(ctx, prepared, postKey, signal?): Promise<Outcome>;  // one create call, no retry
  findPost(ctx, postKey): Promise<Found | 'absent' | 'cannot_check'>;
}
```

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

**Not proven here for LinkedIn:** anything against LinkedIn's real servers. LinkedIn signs people in only on its own page, so `pnpm --filter @builtiz/api run linkedin-live-check -- --post` uses a LinkedIn account already connected in Builtiz (with `DATABASE_URL` and `TOKEN_KEYS`, the API's values): it checks the stored sign-in with LinkedIn, posts one short post that only the person's connections see, and deletes it (`--keep-seconds 60` waits first, so it can be seen). Without `--post` it only names the account. An unclear answer is never sent again: it says so and stops. Its result is recorded here when it has been run.

Bluesky's own tests (`apps/api/test/social-accounts.test.ts`, `packages/connectors/test/rules.test.ts`): each row of its error map, counting in six scripts, links, mentions and hashtags by byte, the link preview, a used key, and that no app password or pass is in a log line or stored unencrypted.

**Not proven here:** anything against Bluesky's real servers. `pnpm --filter @builtiz/api run bluesky-live-check` runs the same connector against a real account (post with a key, read it back, send the same key again, renew, delete) and prints pass or fail per step; its result is recorded here when it has been run. No automatic second send is switched on before it.

## Later, each its own brief

Images (they need object storage first), the link preview shown in the composer before posting (once, for every network that needs Builtiz to build it), Bluesky's own sign-in page, results, the clean-up 30 days after a disconnect, LinkedIn Pages (the vetted Community Management API), mentions of LinkedIn people (a self-serve app cannot look people up), a live check of the LinkedIn connector against a real profile.

## Sources

Opened 20 Nov 2026, and Bluesky's again on 22 Nov 2026.

- Bluesky: `bsky.network/docs` (rate limits, posts, rich text, video, timestamps, OAuth client, developer guidelines); `atproto.com/specs` (oauth, permission, xrpc, tid, blob, handle, did); the lexicons in `bluesky-social/atproto` and `bluesky-social/bsky`; the reference server source in `bluesky-social/atproto` (`packages/pds`, `packages/repo`, `packages/oauth`); live reads without sign-in.
- X: `docs.x.com` (authentication, pricing, rate limits, create post, media upload, counting characters, response codes, metrics, developer policy and agreement); staff answers on `devcommunity.x.com`.
- LinkedIn: `learn.microsoft.com/linkedin` (authorization code flow, refresh tokens, getting access, Posts API, Images API, rate limits, error handling, versioning, Share on LinkedIn, Sign In with OpenID Connect, token introspection, Community Management access tiers); `linkedin.com/legal/l/api-terms-of-use`; LinkedIn's help on developer apps and Pages. Read again 23 Nov 2026.

Not verified, and so not relied on: what Bluesky's hosted servers answer to a used key; how long an unused upload survives there; X's account limits page and duplicate window; LinkedIn's text limit and duplicate answer; whether `w_member_social` alone may delete a post; nothing has run against LinkedIn's real servers yet.
