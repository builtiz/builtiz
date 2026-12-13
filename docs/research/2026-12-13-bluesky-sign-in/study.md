# Bluesky's own sign-in page: facts

As of 13 Dec 2026. Facts only, each with its source and the day it was read; no recommendations (those are in `handover.md`). "Read live" means a request made on 13 Dec 2026 and its answer. A page that would not load is named under "Not checked", never filled from memory.

**Parked, 13 Dec 2026.** Decided the same day, after this was written: Bluesky keeps app passwords at launch, its own sign-in page is built after launch, and that build asks for the broad permission, the same as an app password (`handover.md`, top). Read these facts again before building: they are dated.

The job, as asked (13 Dec): research so a person connects Bluesky on Bluesky's own sign-in page (OAuth) instead of pasting an app password. It was asked as one of the things to finish before sign-ups open the week of 1 Feb 2027; the decision above took it off that list. Covered: the protocol as it is now (app description, pushed requests, key-bound passes, the app's own key, lifetimes, what to ask for), maintained libraries and their licence, competitors, self-hosting, and what the move does to posts already scheduled.

## 1. How the sign-in works

Source for this section unless said: `atproto.com/specs/oauth`, read 13 Dec 2026. The page dates itself "As of October 2026, client metadata is still a draft."

1. **The app is named by an address, not registered.** "the `client_id` must be a fully-qualified web URL from which the client-metadata JSON document can be fetched." It must be https with no port, answer 200 without a redirect as `application/json`, and its `client_id` field must match its own address exactly. The usual path is `/oauth-client-metadata.json`.
2. **What the description holds:** `client_id`, `grant_types` (`authorization_code`, and `refresh_token` to renew), `scope` (must include `atproto`), `response_types` (`code`), `redirect_uris`, `dpop_bound_access_tokens: true`. Recommended: `client_name`, `client_uri` (same host as `client_id`), `logo_uri`, `tos_uri`, `policy_uri`.
3. **A server-side app proves itself with a key ("confidential client"):** `token_endpoint_auth_method: private_key_jwt`, ES256 must be supported, and the public half is published in the description (`jwks`) or at a `jwks_uri`, never both. Each proof is a short signed note with `iat`, a unique `jti`, the sign-in server as `aud`, and the app's own `client_id` as both `iss` and `sub` (`packages/oauth/oauth-provider/src/client/client.ts`, read 13 Dec). Bluesky's server takes a proof at most 1 minute old (`CLIENT_ASSERTION_MAX_AGE`). Renewing and ending a sign-in both need it (`oauth-provider.ts`, `revoke` calls `authenticateClient`).
4. **A sign-in is tied to that key for its whole life.** "The server must revoke the session and reject further token refreshes if the client authentication key becomes absent from the client metadata." Keys are rotated by adding a new one for new sign-ins and removing an old one only when no sign-in uses it. Renewals must use the same key as the first sign-in.
5. **Every request is pushed first (PAR):** "clients of all types must use PAR". The app posts the request to the sign-in server and sends the browser on with the short `request_uri` it answers. Read live at `bsky.social/.well-known/oauth-authorization-server`: `require_pushed_authorization_requests: true`, a request lasts 299 seconds.
6. **PKCE with S256 and `state` are mandatory.**
7. **Every pass is bound to a key made for that one sign-in (DPoP),** towards the sign-in server and the person's own server alike. Each call carries a fresh signed proof with its own `jti`, the method and the address without its query (`htm`, `htu`); on calls to the person's server it also carries a hash of the pass (`ath`), which the token address refuses (`dpop-manager.ts`, read 13 Dec). The server sends a `DPoP-Nonce` header on every answer, set before the sign-in is checked (`packages/pds/src/auth-verifier.ts`). "Server-provided DPoP nonces are mandatory": the server hands out a nonce, a call with a stale one is refused with `use_dpop_nonce` and sent again with the new one; the app tracks a nonce "per account session and per server". The refusal is a 401 from the person's server and a 400 from the token address (`use-dpop-nonce-error.ts`). A pass that has ended is answered 401 `invalid_token` by the person's server (`errors/invalid-token-error.ts`), not `ExpiredToken` as an app-password pass is. Bluesky's server code keeps a nonce 3 minutes (`DPOP_NONCE_MAX_AGE`, `bluesky-social/atproto` `packages/oauth/oauth-provider/src/oauth-constants.ts`, read 13 Dec).
8. **Finding the sign-in server:** handle → permanent id (DID) → the person's server → `/.well-known/oauth-protected-resource` there (one `authorization_servers` entry) → that server's `/.well-known/oauth-authorization-server`. Read live: an account server on `host.bsky.network` names `https://bsky.social`. The handle must be checked both ways, as Builtiz does today (`packages/connectors/src/bluesky/identity.ts`).
9. **The return carries `state`, `code` and `iss`.** The app must check `iss` is the server it sent the person to, and that the `sub` in the token answer is the account it asked for: "verify that this DID matches the expected DID bound to the session earlier." The answer must list `atproto` in its scopes and always lists what was granted.
10. **`login_hint`:** sent with the handle the person typed; "the Authorization Server should only allow the user to authenticate with that account."
11. **Ending a sign-in:** read live, `bsky.social` names a `revocation_endpoint` (`/oauth/revoke`). The person can end it too, in their server's list of apps (`atproto.com/guides/account-management`, read 13 Dec; the label is in a picture, not text). On Bluesky's own hosting an ended sign-in's renewal stops at once but its current pass works up to 15 minutes more (`atproto.com/blog/oauth-improvements`, 12 Jun 2025).

## 2. How long a sign-in lasts

| | Spec (`atproto.com/specs/oauth`) | Bluesky's server code (`oauth-constants.ts`, read 13 Dec) |
|---|---|---|
| A pass | under 30 minutes; 5 recommended where a pass cannot be ended early | at most 60 minutes (`TOKEN_MAX_AGE`) |
| Renewal pass, app with a key | 180 days | 3 months (`REFRESH_LIFETIME_EXTENDED`) |
| Whole sign-in, app with a key | "may be unlimited" | 2 years (`SESSION_LIFETIME_EXTENDED`) |
| App without a key | 2 weeks for both | 2 weeks for both |

- The spec and the code disagree; the code is what `bsky.social` runs from, but which values it runs with was not read from the server itself. `atproto.com/blog/oauth-improvements` (12 Jun 2025) announced the code's numbers as planned.
- **A renewal pass is used once.** Used twice, the server answers `Refresh token replayed` (`token-manager.ts`, same repo). The spec: apps "may need locking primitives to prevent concurrent token refresh requests."
- Today's app-password sign-in, for comparison: a pass of 2 hours, a renewal pass of 90 days replaced at each renewal (`docs/connectors-research.md`, read 22 Nov).

## 3. What an app can ask for

Sources: `atproto.com/specs/oauth` and `atproto.com/specs/permission`, read 13 Dec; Bluesky's published sets in `bluesky-social/atproto`, `packages/api/lexicons/app/bsky/`, read 13 Dec.

1. **`atproto`** is required and by itself only proves who the person is.
2. **`transition:generic`:** "broad PDS account permissions, equivalent to the previous 'App Password' authorization level": write and delete any record, upload files, read and write preferences, call most endpoints. Not direct messages, not account changes. "The goal is to deprecate and eventually remove these transitional scopes"; no date is given. `atproto.com/guides/permission-sets` calls what the person is shown for it "the ominous 'access to nearly everything'".
3. **Narrow permissions:** `repo:<collection>?action=create` (records), `blob:<type>` (uploads; "must be requested directly by client apps", never inside a set), `rpc:<method>?aud=<service>` (calls passed on to a service), and `include:<set>` for a published set. A set whose calls inherit their service (`inheritAud`) needs `?aud=<service>` on the `include:`; without it "the `rpc` permission is invalid (and should be ignored)".
4. **Bluesky's own set for posting, `app.bsky.authCreatePosts`** (title "Create Bluesky Posts", detail "Can not update or delete posts."): create `app.bsky.feed.post`, `postgate` and `threadgate`, and the eight video upload calls, which inherit their service: they are granted only when the `include:` names it. Which service address Bluesky's video calls need was not found on any page read. `app.bsky.authDeleteContent` deletes posts, reposts and likes. `app.bsky.authFullApp` is for a full Bluesky client.
5. **Reading a profile needs no permission:** "profile metadata in atproto is generally public". Read live without a sign-in: `public.api.bsky.app/xrpc/app.bsky.actor.getProfile` answers the name and picture. Builtiz reads a post back without a sign-in already (`connector.ts`, `findPost`).
6. **The person may narrow what they grant,** so the app reads the granted list in the answer (`atproto.com/guides/permission-requests`, read 13 Dec).
7. **A different list of permissions is a new consent.** A person who signed in under one list must sign in again to grant another.
8. **Live on Bluesky's hosting?** `atproto.com/blog/2026-spring-roadmap` (24 Mar 2026): "permissions and permission sets shipped". `atproto.com/guides/scope-builder`: sets are "the recommended way" "since their introduction in late 2025". But read live, `bsky.social`'s `scopes_supported` lists only `atproto` and the three `transition:` names, and its pushed-request address answered 201 to every list tried, a made-up one included, so that probe proves nothing. See "Not checked".
9. **What the person sees:** the sign-in page "should identify the client app and describe the scope". The app's own name and logo are shown only for apps the server trusts; for any other the full `client_id` address is shown.

## 4. Libraries

| | `@atproto/oauth-client-node` | Written by hand in the connector |
|---|---|---|
| Who | Bluesky's own, in `bluesky-social/atproto` | Builtiz, as every connector is today (no network's SDK is a dependency) |
| Version, read from the npm registry 13 Dec | 0.6.0, published 11 Dec 2026; 111 versions; 205,070 downloads in the week to 12 Dec; needs Node 22 | – |
| Licence | MIT (the repo: MIT or Apache-2.0). Both fit AGPL-3.0 | – |
| Brings | 9 direct packages (`@atproto/oauth-client`, `jwk`, `jwk-jose`, `jwk-webcrypto`, `did`, `oauth-types`, `@atproto-labs/did-resolver`, `handle-resolver-node`, `simple-store`), which bring `zod`, `multiformats`, `@atproto/xrpc` and more | Node's own `crypto` signs ES256 and makes the keys |
| Does | Pushed request, PKCE, key-bound proofs with nonce retry, the app's key proof, renewal, handle and server lookup, the checks in section 1.9 | The same steps, written against the spec |
| Keeps its own | A state store and a session store keyed by the account's DID, and a lock for renewals across processes (its README shows Redis) | Nothing new: `connect_starts` already keeps state and the PKCE verifier, `social_account_secrets` the sign-in, a row lock the renewal |

Facts that bear on the choice:
- Builtiz allows the same Bluesky account under two Builtiz accounts (`social_accounts_account_network_idx` is unique per Builtiz account). A store keyed by DID alone holds one sign-in per Bluesky account; adapters would have to bind a store to one row per call.
- The library sends a refused call again and renews by itself inside a call. The engine's contract says "One create call. Never retries" (`contract.ts`, `publish`), and renews under a row lock held across the call (`apps/api/src/networks/social-accounts.ts`, `freshSecrets`).
- Every connector call goes through `ctx.http`, which the tests replace with a stand-in server. The library makes its own calls unless given a `fetch`.
- `apps/api` already depends on Better Auth's OAuth packages, for the other direction (assistants signing in to Builtiz). They do not make Builtiz a client of Bluesky.

## 5. Competitors

| Product | How Bluesky connects | Source, read 13 Dec |
|---|---|---|
| Publer | App password; "only Bluesky accounts hosted directly on Bluesky" | its help page, updated 23 Feb 2026 |
| Postiz | Three fields: service (default `bsky.social`), identifier, password. Its form says two-factor sign-in must be turned off | its provider source and docs (behaviour only) |
| OpenTweet | Says of itself: "atproto OAuth. No App Password. Self-hosted servers work." | its own page, 16 Sep 2026 (a vendor's claim) |
| Buffer, Fedica, Postpone, SocialBee, Vista Social | App password | OpenTweet's comparison (a vendor's claim about others); Buffer's own guide says the same in a search summary |
| Buffer's, Hootsuite's and SocialBee's help pages | – | would not load (429, 403, 401) |
| Typefully | – | no Bluesky article found in its help centre |

No scheduler's own page that loaded describes Bluesky's sign-in page; app passwords are still the norm.

## 6. App passwords

- No end date is published. The spec says only that the `transition:` permissions are to go "eventually". A search summary quoted Bluesky's guidance as "no plans to deprecate either the transition scopes or the use of App Passwords"; the page it came from answered 404 on 13 Dec, so this is a claim, not a read.
- Bluesky's guidelines ask apps with user sign-in to use its sign-in page, and allow app passwords for bots and tools (`docs/connectors-research.md`, read 22 Nov).
- Builtiz refuses a main password by its shape (`packages/connectors/src/bluesky/connector.ts`). Whether an app password skips email two-factor sign-in was not read on any page: see "Not checked".

## 7. Self-hosting

- Every copy of Builtiz needs its own public https address for its app description, and its own key.
- `http://localhost` is allowed as a `client_id` for development only, and "this works as a public client, not a confidential client": sign-ins of 2 weeks. Servers need not offer it.
- An app password needs none of this: it works from any machine.
- A person's own server (not Bluesky's hosting) is its own sign-in server; whether it offers the narrow permissions depends on its version.

## 8. What Builtiz has today (read from `dev` at 94dd3cd)

- `connect` takes a handle and an app password, calls `createSession`, keeps `accessJwt` and `refreshJwt`; `getProfile` goes to the person's server with the pass (`packages/connectors/src/bluesky/connector.ts`).
- A post's key is a TID chosen before the send (`newPostKey`), used as the record's key. A second create with the same key writes nothing (live check, 29 Nov, `docs/connectors.md`). `findPost` reads the record by account id and key with no sign-in.
- The sign-in round trip for LinkedIn, X, Mastodon, Threads and Discord: `apps/api/src/networks/connect-starts.ts`. `signInAddress` is not async; the return reads `state`, `code` and `error` only; a start is good for 10 minutes.
- One renewal at a time per account: the account's row and its sign-in are locked (`for update`), read again, renewed and saved in one transaction (`social-accounts.ts`, `freshSecrets`); a sign-in not renewed for 30 days is renewed quietly (`renewQuietSignIns`). `needsRefresh` reads the end from inside the pass.
- A network's rules name one way to sign in (`rules-shape.ts`, `signIn`).
- Connecting an account already here is a reconnect of the same row, by its permanent id (`saveConnection`).
- Sign-ups are off: the Bluesky accounts connected today are the founder's and test accounts.

## Not checked

- **Whether `bsky.social` grants `include:app.bsky.authCreatePosts` and `blob:` permissions,** and what its page then shows the person. The docs say shipped; the server's own list does not name them; only a real sign-in proves it.
- The lifetimes `bsky.social` runs with (section 2), and what it answers to a renewal after 2 years.
- **Which service address the video calls of `app.bsky.authCreatePosts` need** as `aud` on the `include:` (section 3): no page read gives it. It matters only for the narrow permission.
- **What a nonce refusal at the token address does to the renewal pass:** whether the pass stays unused and the resend succeeds. The server code checks the proof before the grant (`packages/oauth/oauth-provider`, read 13 Dec); not tested.
- **The shape of the granted scope in the token answer:** whether `include:` comes back as asked or expanded, which the return's check of "covers creating posts" must read.
- How often a create is refused for a stale nonce once `prepare` has learned one: Bluesky's code keeps a nonce 3 minutes (`DPOP_NONCE_MAX_AGE`); the rate on real Bluesky was not measured.
- That a call refused for a stale nonce is refused before anything is written: read from the server code's shape (the sign-in check runs before the method), not from a test.
- What the sign-in page shows for Builtiz: its name and logo, or only its address.
- Whether an account with email two-factor sign-in, or on its own server, signs in on the page without trouble; and whether an app password skips email two-factor sign-in today.
- What happens to a sign-in when the person changes their password or moves their account to another server: no page read says.
- The Decision Register itself was not opened in this session; its rows (22 Nov: an app password now, Bluesky's own page before sign-ups open; 13 Dec: research now, app passwords kept alongside unless research says otherwise) were read from the hand-over and `docs/connectors-research.md`.
- `atproto.com/guides/oauth`, `atproto.com/guides/scopes` (404) and `bsky.network/docs/advanced-guides/oauth-client` (empty) on 13 Dec.
