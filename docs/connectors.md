# Network connectors (parked design)

As of 19 Nov 2026. **Not built and not final.** This is a first sketch of how Builtiz will publish to X, LinkedIn and Bluesky. Each network's API needs a thorough read of its own documentation before its connector is built: the open questions are at the end. When a connector is built, `docs/architecture.md` takes over what is true of the code and this file shrinks to what is still planned.

## Two kinds of keys

| | App key | User token |
|---|---|---|
| What it is | Builtiz's registration with the network | One user's permission for Builtiz to post as them |
| How many | One per network | One per user per network |
| How it is made | Once, in the network's developer site | The user clicks "Connect" and approves Builtiz on the network's own page |
| Where it lives | Host environment variables | Our database, encrypted |
| Alone it can | Nothing: it cannot post as anyone | Nothing: it only works with our app key |

Every post is sent with the token of the user who wrote it, so it appears on that user's account. With 10 users there are 3 app keys and up to 30 user tokens; with 1,000 users, the same 3 app keys.

Exceptions, from the 18 Nov X decision: a hosted user can switch to their own X app key, and self-hosters register their own app on each network.

## How a post goes out

1. The user writes one post and picks the accounts it goes to. We store one `post` and one `post_target` per account.
2. When it is due, the worker runs one job per target, so a failure on one network never blocks another.
3. Each job claims its target (the exactly-once claim moves from `posts` to `post_targets`), loads that user's token, refreshes it if needed, uploads media, then calls the network once.
4. The target records `posted` with the network's post ID and link, or `failed`, or `unconfirmed` when the outcome is unknown.

## What we build

**Our API** (for our web app and the MCP server; not a public API):

| Endpoint | Does |
|---|---|
| `GET /api/connections/:network/start` | Sends the user to the network's sign-in page |
| `GET /api/connections/:network/callback` | Exchanges the code for the user's token and saves it |
| `GET /api/connections` | The user's connected accounts and their health |
| `DELETE /api/connections/:id` | Disconnects: deletes the token, revokes it where the network allows |
| `POST /api/media/upload-url` | An address for the browser to upload media straight to object storage |
| `POST /api/posts` | Text, time, target accounts, optional text per network |
| `GET /api/posts/:id` | Status per network, with links to the live posts |

**One connector per network**, behind one interface (it extends today's `NetworkAdapter`):

```ts
interface Connector {
  authorizeUrl(state, pkce): URL;                  // start Connect
  exchangeCode(code, verifier): Connection;        // finish Connect
  refresh(conn): Tokens;                           // keep the token alive
  publish(conn, content): { id, url };             // post, media first
  findPost(conn, content, since): string | null;   // resolve `unconfirmed`
  stats(conn, ids): Metrics[];                     // results
  limits: { maxChars, maxImages, threads: boolean };
}
```

**Tables:** `connections` (user, network, account ID, handle, encrypted tokens, expiry, scopes, status, own app key or null), `post_targets` (post, connection, text for that network, status, network post ID, link, error).

**Jobs:** publish (one per target), token refresh before expiry, a reconnect warning before a token that cannot refresh expires, stats pulls, and a counter for the X link-post allowance.

## Each network's API, first pass

| Job | X | LinkedIn (personal profile) | Bluesky (calls go to the user's own server) |
|---|---|---|---|
| Connect | OAuth 2.0 with PKCE: `x.com/i/oauth2/authorize`, `POST /2/oauth2/token` | `linkedin.com/oauth/v2/authorization`, `POST /oauth/v2/accessToken`; products "Sign In with LinkedIn" and "Share on LinkedIn" | AT Protocol OAuth, or an app password with `com.atproto.server.createSession` |
| Who am I | `GET /2/users/me` | `GET /v2/userinfo` | `app.bsky.actor.getProfile` |
| Refresh | `POST /2/oauth2/token` | Probably none for self-serve apps: 60-day tokens, then the user reconnects | OAuth refresh, or `refreshSession` |
| Post | `POST /2/tweets` | `POST /rest/posts` | `com.atproto.repo.createRecord`, collection `app.bsky.feed.post` |
| Thread | Same call, `reply.in_reply_to_tweet_id` | No threads | Same call, `reply.root` and `reply.parent` |
| Media | `POST /2/media/upload`; chunked for video | `POST /rest/images?action=initializeUpload`; videos alike | `com.atproto.repo.uploadBlob`; video through Bluesky's video service |
| Delete | `DELETE /2/tweets/:id` | `DELETE /rest/posts/{id}` | `com.atproto.repo.deleteRecord` |
| Did it post? | `GET /2/users/:id/tweets` (a paid read) | Possibly no way on self-serve access; the user confirms | We choose the record key before posting, so `getRecord` answers exactly |
| Stats | `GET /2/tweets?ids=…` (paid reads) | Member post analytics appear to need the vetted Community Management API | `app.bsky.feed.getPosts`: likes, reposts, replies, quotes |
| Cost to post | Per post, more for a post with a link (X's pricing page, read 18 Nov) | Free | Free |
| Quirks | 280 characters, more for Premium accounts | 3,000 characters; link previews are built by us | 300 characters; links need byte-offset facets; link cards are built by us |

## Open questions for the research pass

1. X: current per-post and per-read prices, media upload billing, rate limits for one app across many users.
2. LinkedIn: whether a self-serve app can ever get refresh tokens; whether a member's own posts can be read back (for `unconfirmed`); what member post analytics require; per-member and per-app daily limits.
3. Bluesky: OAuth for hosted and app passwords for self-hosters, or one method for both; current write limits; image and video size limits.
4. Encryption of stored tokens: where the key lives and how it rotates.
5. Libraries: X and LinkedIn need only HTTPS calls. Bluesky OAuth (PAR, DPoP) likely needs Bluesky's own client library, which is a new dependency and needs approval under the stack decision.
6. Self-hosting: what each self-hoster must register per network, for the self-host guide.
