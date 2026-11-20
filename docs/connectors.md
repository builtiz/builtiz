# Connectors: the brief

As of 20 Nov 2026. **Draft: the research is done, the design waits for approval, nothing is built.** It replaces the parked connector sketch. The design it starts from is the v1 architecture's connector contract and publishing pipeline (approved 19 Nov); this page corrects it where today's research proved it wrong.

## What it does

A connector framework where a new network is one adapter folder plus its rules, passes one shared test suite, and needs no engine change. Bluesky is the first adapter. The framework is designed against Bluesky, X and LinkedIn personal profiles; only Bluesky is built now.

**For users:** a scheduled post appears on their Bluesky account once. If the reply is lost, Builtiz checks and settles it without asking them.

## What the three networks do

Read on 20 Nov 2026 from each network's own documentation, published source and staff answers. "Not documented" means the official pages do not say; nothing in the design may rest on it until a live test proves it.

| | Bluesky | X | LinkedIn (personal profile, self-serve app) |
|---|---|---|---|
| **Sign-in** | An app password (`createSession`) or OAuth with a signed, key-bound client. Bluesky asks apps with user sign-in to use OAuth and allows app passwords for bots and tools. No end date for app passwords is documented | OAuth 2.0 with PKCE. OAuth 1.0a stops on 31 Jan 2027 | OAuth 2.0 authorization code. PKCE is documented for native apps only |
| **Token life and refresh** | App password: access 2 hours, refresh 90 days; a refresh gives a new refresh token and the old one works 2 more hours. OAuth: access about 1 hour, refresh single use, session up to 2 years | Access 2 hours. Refresh about 6 months, single use; X keeps one live grant per user per app, so two refreshes at once lose the account | Access 60 days. No refresh for self-serve apps: the person signs in again in a browser |
| **Posting limits** | Per account: 5,000 points an hour and 35,000 a day; a create costs 3 (about 1,666 posts an hour). 3,000 requests per 5 minutes per IP address. 30 sign-ins per 5 minutes and 300 a day per account | 100 creates per 15 minutes per user, 10,000 a day per app. Every create is billed: $0.015, or $0.20 when the text holds a link. A depleted balance answers 402 | 150 creates a day per person, 100,000 a day per app, reset at 00:00 UTC |
| **Limit headers** | `RateLimit-Limit`, `-Remaining`, `-Reset`, and `Retry-After` on a 429 | `x-rate-limit-*`, plus `x-user-limit-24hour-*` and `x-app-limit-24hour-*` | None documented |
| **Text length** | 300 characters as people see them (grapheme clusters) and 3,000 bytes. A link counts in full unless we shorten what is shown | 280 weighted: most scripts 1, emoji and Chinese, Japanese, Korean 2, any link 23. Up to 25,000 with X Premium | Not documented (3,000 is the common figure). Fifteen characters must be escaped with a backslash |
| **Links** | We mark each link, mention and tag by byte position | X wraps links itself | Plain text |
| **Link previews** | We read the page, upload a thumbnail (up to 1 MB) and attach the card | X builds it | We supply title, description and thumbnail |
| **Images** | Upload the bytes, then name them in the post. 4 per post, 2 MB each; an image description is required by the schema; we strip location data. An upload not used within about an hour is removed | Start, append, finish, then wait for processing. 4 per post, 5 MB each. An upload lasts 24 hours | Ask for an upload address, then PUT the bytes. A self-serve app cannot read whether processing finished |
| **Find a post by our own ID** | **Yes, exactly.** We choose the record key before sending. A read on the person's own server needs no sign-in and answers at once: found, or `400 RecordNotFound` | No. A paid read of the person's recent posts, matched on text and time | No. A self-serve app cannot read a person's posts at all |
| **Sending twice** | Same key twice: not documented. The published server code refuses it with a plain 500, and nothing is overwritten. Identical text with a new key posts again | Refused: 403 with the words "duplicate content" and no code. People report false alarms | Not documented |
| **Delete** | `deleteRecord`; deleting twice is fine | `DELETE /2/tweets/:id`, billed | `DELETE /rest/posts/{id}`; deleting twice is fine |
| **Results** | Likes, reposts, replies, quotes, bookmarks: free, 25 posts a call, no sign-in. Views only to the author, and only from 100 | Likes, reposts, replies, quotes, bookmarks, views: $0.005 per post per day, so five reads cost $0.020 to $0.025 | None for a self-serve app |
| **Terms that bind us** | No automated replies, mentions, likes or follows. Delete on request. A public contact address. "Builtiz for Bluesky", never "Bluesky Builtiz" | Never the same text across accounts. Show exactly what will be posted. Remove stored X content within 24 hours of a deletion. **Asking a person for their own developer key is barred** | **"Automate posting" with the API is barred**, with no stated exception for scheduling |

### What each answer means for a post

Every adapter maps every answer to one of six outcomes. The map is data with a test per row.

| Outcome | Bluesky | X | LinkedIn |
|---|---|---|---|
| **Posted** | 200 | 201 | 201 with the ID in `x-restli-id` |
| **Not sent** (safe to send again) | The connection never opened; `ExpiredToken` and `InvalidToken` (both 400, answered before any write); `InvalidSwap` | The connection never opened; 402 | The connection never opened; 426 |
| **Refused** (will not work unchanged) | `InvalidRequest`, `InvalidMimeType`, 413, 501 | 400; 403 naming a reply rule or a video rule | 400, 422 |
| **Sign-in refused** | `AuthMissing`, `AuthenticationRequired`; a refused refresh (`ExpiredToken`, `invalid_grant`) means reconnect. `AccountTakedown`, `AccountDeactivated`: the person must fix the account on Bluesky | 401; a refused refresh (400 `invalid_request`) means reconnect. 403 "not permitted": the account is locked or limited | 401 expired, revoked or invalid: reconnect. 403 `ACCESS_DENIED` |
| **Limited** (wait until a known time) | 429 `RateLimitExceeded`, with the reset time | 429, with the reset time from the 15-minute or the 24-hour headers | 429, until 00:00 UTC |
| **Unclear** (never send again without a check) | 500 (also what a used key answers), 502, 503, 504, a timeout or a reset after sending | 403 "duplicate content", every 5xx, a timeout or a reset after sending | 409, 408, every 5xx, a timeout or a reset after sending |

## What the research changes in the design

1. **A 429 on a create is "limited" where the network refuses before it writes.** The design called every 429 unclear. Bluesky and X both answer with a reset time before doing any work, so the post waits for that time instead of failing. The rule stays a per-network flag and defaults to unclear.
2. **Bluesky has no named "key already used" answer.** The design hoped for one. A used key answers 500 in the published server code, so every 500 goes to the check, and the check by key is the proof. A live test on a test account confirms what the hosted servers answer before any automatic second send is switched on (the 19 Nov exception, case 2).
3. **A missing Bluesky post answers 400, not 404,** and so do expired sign-ins. The adapter reads the error name, never the status alone.
4. **Results are read five times** (1 hour, 6 hours, 24 hours, 3 days, 7 days; decided 19 Nov), not three. Bluesky now has views, with limits.
5. **X: the duplicate refusal is not proof of a post** (false alarms are reported), so it is unclear and goes to the paid check. Media uploads are billed too.
6. **LinkedIn cannot check at all** on self-serve access. The contract has a "cannot check" answer, and such a post waits for the person, as designed.
7. **Two findings need a decision before X and LinkedIn are built,** not now: X's policy bars asking a person for their own developer key (the 18 Nov X decision relies on it), and LinkedIn's API terms bar "automating posting". Each gets its own question with its network's research pass.

## The contract

Today's `NetworkAdapter` (`publish`, `findPost`) and the shared HTTP client's split stay; the claim is not touched. What is added:

```ts
type Outcome =
  | { kind: 'posted'; externalId: string; url: string }
  | { kind: 'not_sent'; code: string }
  | { kind: 'rejected'; code: string; messageKey: string; fix: 'post' | 'account' | 'app' }
  | { kind: 'auth'; reconnect: boolean }          // false: a refresh may help
  | { kind: 'limited'; retryAt: Date }
  | { kind: 'unknown'; code: string };

interface Connector {
  readonly network: string;
  readonly rules: NetworkRules;                    // capabilities, as data
  connect(input: ConnectInput, ctx: BaseContext): Promise<NewConnection>;
  refresh(secrets: Secrets, ctx: BaseContext): Promise<Secrets>;      // worker only, under a lock
  newPostKey?(): string;                           // Bluesky: the record key
  prepare(ctx: CallContext, content: Content): Promise<Prepared>;     // uploads, previews; never creates a post
  publish(ctx: CallContext, prepared: Prepared, postKey?: string): Promise<Outcome>;  // one create call
  findPost(ctx: CallContext, probe: Probe): Promise<Found | 'absent' | 'cannot_check'>;
  stats?(ctx: CallContext, externalIds: string[]): Promise<PostStats[]>;
  delete?(ctx: CallContext, externalId: string): Promise<Outcome>;
  classify(error: unknown, phase: 'connect' | 'refresh' | 'prepare' | 'create' | 'read'): Outcome;
}

interface NetworkRules {
  text: { max: number; maxBytes?: number; count: 'graphemes' | 'x-weighted' | 'utf16' };
  images: { max: number; maxBytes: number; types: string[]; descriptionRequired: boolean; processing: boolean };
  linkPreview: 'network' | 'build' | 'none';
  check: 'exact' | 'search' | 'none';
  postKey: boolean;
  createLimitIsDefinite: boolean;                  // a 429 on a create means nothing was written
  token: { accessMinutes: number; refresh: 'rotating' | 'none'; reconnectDays?: number };
  limits: { perDay?: number; costsMoney: boolean };
  stats: Array<'likes' | 'reposts' | 'replies' | 'quotes' | 'bookmarks' | 'views'>;
  plainRules: string[];                            // one sentence each, for the composer and the rules page
}
```

- **Text:** each network exports `count(text)` and `validate(content)`, pure functions with no server code, so the composer counts exactly as the worker does. Bluesky counts with the built-in `Intl.Segmenter` and checks bytes too.
- **Media step:** `prepare` runs before the attempt is armed. It can be repeated and can never create a post. A failure there is "not sent" or a definite refusal, never unclear.
- **Check:** `findPost` answers found, absent, or cannot check. Only an exact check may turn absent into failed.
- **Limits:** every answer's limit headers are read into one shape (`remaining`, `resetAt`); a "limited" outcome sets the post's not-before time to the reset. Static daily caps live in `rules.limits`.
- **Refresh:** the engine takes a lock on the connection, reads the secrets again, calls `refresh`, and saves the new secrets before using them, so a rotated refresh token is never lost to a race. A sign-in refusal on the create itself refreshes and sends once more (the 19 Nov exception, case 1): Bluesky and X answer it before any write.
- **Words:** adapters return a message key, never English. The sentences live in one catalogue checked by `pnpm check:copy`; the network's own text stays on the attempt row for support.
- **Adapters never touch the database or the queue,** and get the shared HTTP client injected, so "not sent or unclear" is decided in one place. For this reason the Bluesky adapter calls Bluesky's HTTP API through that client and adds no library; Bluesky's OAuth library (approved 19 Nov) comes with the OAuth piece.

One engine change is made now so later adapters need none: the publisher takes a registry of adapters by network name, loads the post's connection and secrets, runs `prepare`, and handles all six outcomes.

## The shared test suite

`describeConnector(name, harness)` grows from the fake network kit. Every adapter passes it, the fake one included, in its three check modes (exact, search, none). Each case ends by counting the network's own records against real Postgres 17.

| Case | Must hold |
|---|---|
| Ten racing deliveries | 1 create call, 1 record |
| Fails before sending; an upload fails | No create call; back to Scheduled with a wait |
| Reply lost, post stored / not stored | Checking, then Posted with 1 record / Failed with 0 (exact check); stays Checking where the network cannot check |
| The create lands after our time limit | 1 record; the check finds it |
| Same key sent twice | Still 1 record |
| Sign-in expired | 10 posts, 1 refresh; a rotated refresh token is saved before use |
| Refresh refused | The account needs reconnecting; no create call |
| Limited on the create | Waits until the reset time; no second create before it |
| Every row of the adapter's error map | The outcome and the message key the table names |
| Text at the limit, one over, emoji, Hindi, Arabic, Japanese | `count` and `validate` agree with the network's rule |
| Permissions asked | Exactly the list in the rules |
| A secret in a failing call | In no log line |

Bluesky's adapter runs against a small in-process stand-in for a Bluesky server that answers with replies recorded from the real one (handles, IDs and tokens removed). A separate live check runs the same steps against a real test account on the hosted copy: create with a key, check, send the same key again, delete, check.

## Connected accounts

- **Tables** (one migration): `connections` (account, network, the network's account ID, handle, server address, status, token expiry, limited until) and `connection_secrets` (one row per connection, encrypted). `posts` gains `connection_id`, `post_key` and `url`. A post with no connection still goes to the fake network, so the load test is unchanged.
- **Encryption:** AES-256-GCM from Node's own `crypto`. Each value is stored as `keyId.iv.ciphertext` and bound to its table, row and field. Keys come from `TOKEN_KEYS` (newest first) on the API and the worker only; the app refuses to start a connector without a valid key, and a `keygen` command prints one.
- **Sign-in for Bluesky, first piece:** an app password. `POST /api/connections/bluesky {handle, appPassword}` resolves the handle to its permanent ID and server, signs in, and stores the session and the app password encrypted. The worker refreshes under the lock and signs in again only when a refresh is refused. OAuth is the next sign-in method on the same adapter, before anyone but the founder connects an account.
- **Until user sign-in exists:** every row carries the same single account the `posts` table uses today (`local`). The connect route sits behind the proxy secret like the rest of the API. When sign-in is built, the route takes the account from the session and one migration moves `local` rows to the first account. Nothing else changes, because every query already names the account.
- **The claim stays on `posts`.** It moves to one row per social account with the composer, as designed; moving it now would collide with the load test running on the same table.

## States and failures people see

No screen exists yet. The API answers and the future screens use these, each with its outcome sentence from `docs/ui-copy.md`:

| Case | Words |
|---|---|
| Posted | Posted on Bluesky. |
| Checking | We don't know yet. We are checking with Bluesky. |
| Text too long | This post is {over} characters too long for Bluesky. Nothing was posted. |
| Sign-in refused for good | Bluesky needs you to sign in again. Nothing was posted. |
| Account closed or paused on Bluesky | Bluesky says this account can't post right now. Nothing was posted. |
| Limited | Bluesky asked us to wait. Your post is scheduled for {time}. |
| Wrong app password (connect form) | Bluesky did not accept that app password. Make a new one under "App passwords" in Bluesky's settings. |
| Main password entered (connect form) | That looks like your main Bluesky password. Use an app password instead. |

## Build order

One piece at a time, tests first, each its own pull request.

1. The contract, the rules, six outcomes, the fake adapter in three check modes, the shared suite; the publisher takes a registry.
2. Connections tables and encryption.
3. The Bluesky adapter: text, links, tags, the record key, the check, refresh, delete, results; its stand-in server and error map.
4. The connect route, refresh under the lock, a post on the hosted copy.
5. The live check on the hosted copy, including the same-key test.

After that, each as its own brief: link previews (we fetch the page, so the fetch needs its own safety rules), images (they need object storage first), OAuth, the results job.

## Connected pieces

- `render.yaml`: `TOKEN_KEYS` on the API and the worker.
- `docs/architecture.md`, `docs/security.md`, `docs/publishing-core.md`: updated in the same pull requests.
- `docs/ui-copy.md`: the sentences above, and the catalogue the copy check reads.
- Self-host guide (not written yet): `TOKEN_KEYS`, the `keygen` command, connecting Bluesky with an app password.
- The nightly live check and its test account.
- Before launch, from Bluesky's developer guidelines: a public contact address and delete on request, in the terms and privacy pages.
- No landing page, public docs, MCP server or listing changes.

## Sources

Opened 20 Nov 2026.

- Bluesky: `bsky.network/docs` (rate limits, posts, rich text, video, timestamps, OAuth client, developer guidelines); `atproto.com/specs` (oauth, permission, xrpc, tid, blob, handle, did); the lexicons in `bluesky-social/atproto` and `bluesky-social/bsky`; the reference server source in `bluesky-social/atproto` (`packages/pds`, `packages/repo`, `packages/oauth`); live reads without sign-in.
- X: `docs.x.com` (authentication, pricing, rate limits, create post, media upload, counting characters, response codes, metrics, developer policy and agreement); staff answers on `devcommunity.x.com`.
- LinkedIn: `learn.microsoft.com/linkedin` (authorization code flow, refresh tokens, getting access, Posts API, Images API, rate limits, error handling, versioning, Share on LinkedIn); `linkedin.com/legal/l/api-terms-of-use`.

Not verified, and so not relied on: what Bluesky's hosted servers answer to a used key; how long an unused upload survives there; X's account limits page and duplicate window; LinkedIn's text limit and duplicate answer.
