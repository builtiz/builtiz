# Connectors: how Builtiz posts to a network

As of 22 Nov 2026. The framework and the Bluesky connector are built (the Connect Bluesky slice). X and LinkedIn are researched below and not built. What is true of the code is in `docs/architecture.md`, "Social accounts and networks"; this page holds the research, the contract and how to add a network.

## What it does

A person connects a social account once. A post scheduled to it is posted there once, by that network's connector, through the same publishing engine that posts to the test network. If the reply is lost, Builtiz checks and settles it without asking the person.

**Adding a network is four things, and no engine change:**

1. A folder in `packages/connectors/src/<network>/` with a connector that fills the contract (`contract.ts`).
2. Its rules as data in `packages/connectors/src/rules.ts` (length, how characters are counted, who builds the link preview, whether a lost reply can be checked). The composer and the poster read the same rules.
3. One line in the registry (`connectors()` in `packages/connectors/src/index.ts`) and the network's name in `SOCIAL_NETWORKS` (the database's check and the shared shapes).
4. It passes the shared suite (`describeConnector` in `apps/api/test/connector-suite.ts`) against a stand-in for the network, and gets a table of "what each answer means" with a test per row.

A network that signs people in on its own page (X, LinkedIn) also needs the sign-in round trip (a start route, a return route and a short-lived state row); that piece is not built, and comes with the first such network.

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

## What the 22 Nov research changed

Bluesky's documentation and published server code were read again on 22 Nov 2026 (the 20 Nov pass is the table above).

1. **App passwords have no end date,** and Bluesky still allows them for tools. Its own sign-in page is its stated path for apps with many users. Decided 22 Nov: an app password now, on the hosted copy too; Bluesky's sign-in page before sign-ups open to others.
2. **The app password is never stored.** Bluesky gives a pass that renews (2 hours, renewed with a second pass that lasts 90 days and is replaced at each renewal). Builtiz keeps only those, encrypted, and renews any pass not renewed for 30 days, so an account never needs reconnecting only because time passed.
3. **A used key answers a plain server error** (read from the published server code; the hosted servers are not open). So every server error goes to the check, and the check by key is the proof. No automatic second send is switched on.
4. **A link preview's image may be 1,000,000 bytes;** a post's own images 2,000,000 (was 1,000,000).
5. **A limit is answered before anything is written,** with the time to come back, so the post waits for that time instead of failing.

Two findings still need a decision before X and LinkedIn are built: X's policy bars asking a person for their own developer key (the 18 Nov X decision relies on it), and LinkedIn's API terms bar "automating posting". X now bills every post to the app ($0.015, or $0.20 with a link; read 22 Nov).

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
  readonly rules: NetworkRules;
  connect(input, ctx): Promise<{ account: NetworkAccount; secrets: Secrets }>;  // throws ConnectRefused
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
- **A sign-in that ended** (answered before any write) is renewed and the post sent once more (decided 19 Nov, case 1). A renewal the network refuses for good marks the account "needs reconnecting" and puts its scheduled posts on hold.

## The shared suite

`describeConnector(name, harness)` runs every case through the real publisher against real Postgres and ends by counting the network's own records. It runs for Bluesky (against a stand-in Bluesky server, `packages/connectors/src/testing/bluesky-stand-in.ts`), for a made-up network with an exact check, and for one that cannot check at all, as LinkedIn cannot.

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

Bluesky's own tests (`apps/api/test/social-accounts.test.ts`, `packages/connectors/test/rules.test.ts`): each row of its error map, counting in six scripts, links, mentions and hashtags by byte, the link preview, a used key, and that no app password or pass is in a log line or stored unencrypted.

**Not proven here:** anything against Bluesky's real servers. A live check on the hosted copy with a test account (create with a key, check, send the same key again, delete) is the next step, and no automatic second send is switched on before it.

## Later, each its own brief

Images (they need object storage first), Bluesky's own sign-in page, results, the "cannot check" path for a person to settle, the sign-in round trip for X and LinkedIn, the email and the clean-up 30 days after a disconnect.

## Sources

Opened 20 Nov 2026, and Bluesky's again on 22 Nov 2026.

- Bluesky: `bsky.network/docs` (rate limits, posts, rich text, video, timestamps, OAuth client, developer guidelines); `atproto.com/specs` (oauth, permission, xrpc, tid, blob, handle, did); the lexicons in `bluesky-social/atproto` and `bluesky-social/bsky`; the reference server source in `bluesky-social/atproto` (`packages/pds`, `packages/repo`, `packages/oauth`); live reads without sign-in.
- X: `docs.x.com` (authentication, pricing, rate limits, create post, media upload, counting characters, response codes, metrics, developer policy and agreement); staff answers on `devcommunity.x.com`.
- LinkedIn: `learn.microsoft.com/linkedin` (authorization code flow, refresh tokens, getting access, Posts API, Images API, rate limits, error handling, versioning, Share on LinkedIn); `linkedin.com/legal/l/api-terms-of-use`.

Not verified, and so not relied on: what Bluesky's hosted servers answer to a used key; how long an unused upload survives there; X's account limits page and duplicate window; LinkedIn's text limit and duplicate answer.
