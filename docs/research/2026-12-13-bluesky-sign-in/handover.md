# Bluesky's own sign-in page: brief and hand-over

As of 13 Dec 2026. Research and brief for Bluesky's own sign-in page, asked as one of the things to finish before sign-ups open (decided 22 Nov: an app password now, Bluesky's own sign-in page before sign-ups open to others; 13 Dec: research now, app passwords kept alongside unless research says otherwise). No product code yet.

**Parked, 13 Dec 2026.** The founder decided the same day: Bluesky keeps app passwords at launch, and its own sign-in page is built after launch. This changes the 22 Nov decision's "before sign-ups open": the page no longer blocks sign-ups. This file is the plan for that later build. His answers so far (`questions.md`): the permission is the broad one, everything an app password gives (question 2, B); by hand or the library (question 1) and the address (question 3) are open. Before building, read the facts again: Bluesky's docs call parts of this a draft, and `study.md` is dated.

- `study.md`: facts only, with sources and the day read.
- `stress-cases.md`: what can go wrong, what the design does, the test that guards it.
- `questions.md`: the decisions only the founder can make, one batch.
- One independent review (13 Dec); section 9 says what was taken.

## 1. What a person can do when it is done

1. **Connect Bluesky without making an app password.** In Social accounts, press Bluesky, type the handle, press "Continue to Bluesky". Bluesky's own page asks them to sign in and shows what Builtiz may do; they press its allow button and land back in Builtiz, connected. Two fields and four steps in Bluesky's settings become one field and two presses.
2. **See on Bluesky's page what Builtiz may do.** Decided 13 Dec: the broad permission, the same as an app password, so Bluesky's page shows wide access. Builtiz's own words beside "Continue to Bluesky" say what it does with it: it posts, and reads nothing else.
3. **Still connect by app password,** from "Use an app password instead" under the handle field: for an account on a server without the page, and on a self-hosted copy without a public address (`study.md` 7).
4. **Keep every scheduled post when moving.** An account connected by app password keeps working untouched. Its "…" menu gains "Sign in on Bluesky's page instead"; after it, the same account, posts and Calendar, and Builtiz says the app password can now be deleted on Bluesky.
5. **End it from either side:** Disconnect in Builtiz ends the sign-in at Bluesky too; removing Builtiz in Bluesky's settings puts the account's posts on hold and emails the person, as any ended sign-in does.

States and failures, each with its words: `stress-cases.md` 9 to 20. Later slices add nothing to the connect dialog. The broad permission covers images and video, so nobody signs in twice for them. If Builtiz narrows it later, or Bluesky removes it as its docs say it will "eventually", everyone connected by then signs in once more (`study.md` 3.7).

## 2. Data in plain words (names picked from the naming rules)

| Name | What it holds |
|---|---|
| `social_accounts.sign_in` (text, never empty) | How this account signed in, in the words `rules.signIn` already uses (`app-password`, `network-page`, `network-page-by-address`, `none`). The migration fills every row from its network's rule, so Bluesky's rows read `app-password`; a check keeps it to those words. The API answers it as `signIn`. `Connection` gains `signIn`, which `saveConnection` writes. Everything that words or routes by how an account signed in reads the account, not the network's rule (the list in section 3) |
| `connect_starts.return_secrets` (text, encrypted like `code_verifier`, bound to the start's state hash) | What a connector needs again at the return and must not show: for Bluesky the key made for this sign-in, the sign-in server's address, the person's server and the account's permanent id. Deleted with the start. `connect_starts.server_url` stays empty for Bluesky: it means "Builtiz's app on that server" (`server_apps`), which Bluesky has none of |
| The stored sign-in (`social_account_secrets.secrets`, no new column) | For a page sign-in: `accessToken` (LinkedIn's word for the same thing), `refreshToken`, `expiresAt`, `dpopKey` (the key made for it), `issuer`, `clientKeyId` (which of Builtiz's keys it renews with), `scope` (what was granted). An app-password sign-in keeps `accessJwt` and `refreshJwt`. The connector tells them apart by `dpopKey`. Nonces are not stored: a stored sign-in is written only at a connect and a renewal, so a nonce there would always be stale. Each process keeps the last nonce per server address in memory |
| `BLUESKY_CLIENT_KEYS` (environment, API and worker) | Builtiz's own ES256 keys for Bluesky, newest first, as `TOKEN_KEYS` is: the first signs new sign-ins, any listed key renews. Unset: the page is not offered. `pnpm --filter @builtiz/api run bluesky-keygen` prints one |
| `GET /oauth-client-metadata.json` (API, passed on by the web app, open without the proxy secret) | Builtiz's description for Bluesky: its address as `client_id`, name, the return address `…/api/social-accounts/bluesky/return`, what it asks for, and the public halves of the keys. 404 while no key is set |
| Rules: `signIn: 'network-page-by-address'` for Bluesky, plus `secondSignIn: 'app-password'` (new, optional) | The page first, the app password second |
| `signInWays` per network, in the API's social accounts answer (beside `offered`) | The ways this copy offers now: `['network-page-by-address', 'app-password']`, or the app password alone when no key is set. The rules are compiled into the web app and cannot know that |
| Contract: `startSignIn?(input, ctx)` (new, async) answers `{ address, returnSecrets }`; `finishConnect` also takes `returnSecrets` and `issuer`; the return reads `iss`; `publish`'s line "One create call. Never retries" gains its one exception (section 5) | `signInAddress` cannot make Bluesky's pushed request, which is a call. Mastodon keeps `findServer`, `registerApp` and `signInAddress` |
| Connect problems: `sign_in_page_missing` (new) | The handle's server has no sign-in page: the dialog opens the app-password form with one line saying why |

No new table. One migration: the two columns, the fill and `social_accounts_sign_in_check`.

## 3. How it is built

1. **By hand, in the Bluesky connector's folder, against the spec** (if question 1 is A or C): `oauth.ts` (description, pushed request, token calls, the two proofs, nonce handling) on Node's own `crypto`, through `ctx.http`. Why, and the other way: `questions.md` 1.
   - The app's proof: `iss` and `sub` the `client_id`, `aud` the sign-in server, `iat`, a new `jti` each time (`study.md` 1.3). The proof of the sign-in's key: `htm`, `htu` without the query, `iat`, a new `jti` on every send and resend, the nonce, and `ath` only towards the person's server (`study.md` 1.7).
   - The scope, written once: `atproto transition:generic` (question 2, B, decided 13 Dec). The narrow string, kept for the day Bluesky removes the broad one: `atproto include:app.bsky.authCreatePosts?aud=<the video service> blob:image/* blob:video/*`; its video service and whether Bluesky's hosting grants it are unproven (`study.md` "Not checked").
   - **One resend after a nonce refusal, on every call that carries a proof:** the pushed request, the code exchange, a renewal, ending a sign-in, an upload and the create. Each with its own test.
2. **Start:** resolve the handle both ways (today's `identity.ts`), read the server's and the sign-in server's descriptions, make a key for this sign-in, push the request (`login_hint` the handle, PKCE from the engine, the scope above), keep the key, the issuer, the server and the account id in `connect_starts.return_secrets`, answer the page's address. A Reconnect starts from the account's permanent id, never from the stored handle or server, since both can change.
3. **Return:** check `iss`, exchange the code with both proofs, check `sub` is the account kept and the granted scope covers creating posts, read the name and picture from Bluesky's public address with no sign-in, save as a connect or reconnect of the row with that permanent id. `saveConnection` ends the sign-in it replaces at Bluesky, of either kind (today it does so only for a network with `newSignInEachConnect`), and ends the new one when the return is refused as `other_account`.
4. **Posting:** each call to the person's server carries the pass as `DPoP` with a fresh proof. `prepare` learns the server's nonce (from its upload, or one cheap read when there is none), so the create is normally sent once (Bluesky keeps a nonce 3 minutes, `study.md` 1.7; the rate on real Bluesky is not measured). A nonce refusal is answered by one resend with the nonce given (`stress-cases.md` 3). For a page sign-in the answers are read in this order: `use_dpop_nonce`, then `invalid_token` as "the pass ended, renew and send again" (`expired: true`; Bluesky does not say `ExpiredToken` here, `study.md` 1.7), then `classifyCreate` as today.
5. **Renewal:** `needsRefresh` reads `expiresAt` (5 minutes ahead, as now); `refresh` calls the token address with the sign-in's own key and Builtiz's key named by `clientKeyId`, under the lock `freshSecrets` already holds. Only `invalid_grant` ends the sign-in (`SignInEnded`). A nonce refusal (a 400 here) is resent once inside `refresh`. Anything else, `invalid_client` above all (Builtiz's description unreachable during a deploy, a key missing, a clock off by a minute), is Builtiz's fault: it throws to be tried again and is reported, and marks nobody. The API and the worker refuse to start when a stored sign-in names a `clientKeyId` that `BLUESKY_CLIENT_KEYS` does not hold. The 30-day quiet renewal stays and keeps every sign-in well inside Bluesky's 3 months. `signInEndsAt` stays empty (`stress-cases.md` 20).
6. **Disconnect and a replaced sign-in:** `/oauth/revoke`, with the app's proof and the sign-in's proof, as a renewal.
7. **Existing app-password accounts are left alone.** Sign-ups are off, so they are the founder's and test accounts; no fill, no forced move. The migration writes `app-password` on them.
8. **The rule flip, site by site.** Bluesky's rule becomes `network-page-by-address`, which today means Mastodon. Each of these is changed to ask the account's `sign_in`, or `startSignIn`, and gets a test: `connect-starts.ts` (the start needs `signInAddress`, `findServer` and `registerApp`, and calls `serverAppFor`; the return refuses a start with a server and no server app, and overwrites the account's `serverUrl`; a reconnect reuses the stored server and handle); `server-apps.ts` (`contextFor` reads `server_apps` on every call for such a network); `apps/web/lib/proxy-rules.ts` (which networks may post an app password); `apps/web/lib/connect-form.ts` (every Reconnect of such a network goes to the page, which would move an app-password account without asking: Reconnect follows the account's own `sign_in`); `reconnect-email.ts` and `apps/web/lib/social-accounts.ts` (words chosen by the rule).

## 4. Why app passwords stay (13 Dec: "unless research says otherwise"; it does not)

- A self-hosted copy without a public https address cannot have the page with a key of its own: Bluesky's localhost exception gives 2-week sign-ins (`study.md` 7).
- A person's own server may not offer the page or the narrow permissions (`study.md` 3.8, 7).
- No end date for app passwords is published (`study.md` 6).
- It is the way back if Bluesky's page is down or changes: its description format "is still a draft" (`study.md` 1).

## 5. Exactly once

The move changes the stored sign-in and nothing a post is found by: the account's permanent id, its row, each post's key and the read without a sign-in are untouched (`stress-cases.md` 1, 2). The one new call path to Bluesky is the resend after a nonce refusal (`stress-cases.md` 3), which gets its own tests before any code, as `CLAUDE.md` asks for a new path to a network; it changes the contract's "One create call. Never retries" to name this one exception, and the build checks that two creates of 20 seconds each still end inside the time the sweeper gives a send before taking it back. No path to a second post was found by the review; the risk it found is the other way, accounts wrongly marked and posts wrongly on hold (sections 3.4 and 3.5). Renewal passes are single use, which the existing lock already covers; a renewal whose answer is lost, by a crash or a timeout, ends the sign-in (5, 6). A restore ends page sign-ins renewed since the backup; the posts wait on hold (7), and `docs/backup-and-restore.md` and the first hosted drill say so.

## 6. Tests to write first (real Postgres, the stand-in grown to answer the page)

In this order, each failing before its code:

1. The stand-in itself: descriptions, pushed request, the page (it "signs in" as a named account), token and revoke addresses, nonces that go stale, key-bound passes it checks on every call, single-use renewal passes that end the sign-in on a replay, the app's key proof checked against the description it fetches from the API under test.
2. `describeConnector('bluesky', …)` (the shared suite) run twice: with an app-password harness, as today, and with a page harness. The suite's count of Bluesky's own records by key is the proof of once.
3. Moving both ways with posts scheduled, mid-send and unconfirmed (`stress-cases.md` 1, 2).
4. The nonce resend: its four cases for the create (3), and one each for the pushed request, the code exchange, a renewal, ending a sign-in and an upload. A pass that ended (`invalid_token`) is renewed and sent again, and marks nobody.
5. Renewal: two at once, a dropped answer and a timed-out one, `invalid_grant` ends it, `invalid_client` and a nonce refusal do not, two keys set, start-up with a key missing (5, 6, 22).
6. The return: wrong or missing `iss`, another `sub`, less granted, Deny, an old or reused `state` (9 to 13).
7. Hostile and missing servers (14 to 16).
8. The description route through the web app's rules, the start-up check, the key never in a log or a table (21, 23 to 25).
9. With no key set: `signInWays` names the app password only, and the form shows it alone (26).
   - Each site of section 3.8 with a Bluesky account of each kind and a Mastodon account, so the flip changes nothing for Mastodon: Reconnect of an app-password account stays an app password; the reconnect email and the Disconnect tip are worded by the account.
10. The web app: the connect dialog's two ways, the menu's move, the words; `apps/web/lib` tests as for Mastodon's address form.

Then `bluesky-live-check` gains a page mode against real Bluesky. Its first step settles `study.md` "Not checked": what is granted for the scope asked, what the page shows, the pass's and renewal's real lifetimes, a create after a stale nonce, a renewal, a revoke.

## 7. Connected pieces (for the founder's approval, with question 3)

| Piece | What changes |
|---|---|
| Bluesky's network page on builtiz.com (`apps/web/lib/site-networks.ts`) | Steps, the capture, "What Builtiz can reach", "Not done" loses "Bluesky's own sign-in page is not offered", Disconnect, the questions "Why an app password" and "connect more than one". A public page: previews at 375 and 1280 px before the merge (`docs/site-guide.md`) |
| The privacy policy and Delete your Builtiz data | Bluesky's line: what is kept for a page sign-in (the sign-in Bluesky gives and the key made for it; no password of any kind) |
| The app: Social accounts, the connect dialog, Reconnect, the account's menu, Settings › AI assistants' "needs reconnecting" line | The second way to sign in; words in `docs/ui-copy.md` |
| The API and the assistants' tools (`packages/contracts`) | `signIn` on a social account; no tool connects accounts, so no tool changes |
| The README's self-host part and `.env.example` | `BLUESKY_CLIENT_KEYS`, the public https address it needs, "the address is the app's name at Bluesky: changing it ends every page sign-in" |
| `docs/architecture.md`, `docs/connectors.md`, `docs/connectors-research.md`, `docs/security.md`, `docs/backup-and-restore.md` | The sign-in, the key, the restore line |
| The home page, `/networks`, `site-claims.ts`, the assistant pages | Nothing: none says how Bluesky connects |

## 8. Order, size and the founder's steps

| Session | What | Size |
|---|---|---|
| Build | Section 6's tests (the stand-in is a small sign-in server that checks proofs), then sections 2 and 3 with the ten sites of 3.8, the screens, the live check's page mode | 6 to 8 days |
| Reviews | The audits, an independent security review of `oauth.ts` against the spec, the copy pass | about 1.5 days |
| Wrap-up | The public page's previews, records, hand-over running | about 1 day |

8.5 to 10.5 days, after launch (decided 13 Dec), so it no longer competes with the images slice for January. The description route is a new open path (no proxy secret), with its reason in the pull request, as `apps/api/CLAUDE.md` asks. It touches `packages/connectors/src/bluesky/connector.ts`, which the images slice also changes: one pull request at a time on that file (`docs/parallel-sessions.md`).

**The founder's steps:**
1. Answer `questions.md`.
2. Say yes to one new secret: the coordinator makes the key with `bluesky-keygen`, saves it as a 1Password item and sets `BLUESKY_CLIENT_KEYS` on the API and the worker through the host's API; nothing is printed.
3. In the live check, on Bluesky's page, sign in as the brand account and press its allow button (his password, his press), once per scope tried.
4. Look at the network page's previews and the connect dialog once the reviews are quiet; yes to the merge.

## 9. The review (13 Dec) and what was taken

One Fable review of the facts, the plan, the stress cases and the questions against the code and Bluesky's server source. Sixteen points; all five must-fix taken.

| Finding | Taken? |
|---|---|
| A pass that ended is answered `invalid_token`, which `classifyCreate` would read as "needs reconnecting" | Yes: 3.4, test 4 |
| A renewal refused for a stale nonce or for Builtiz's own fault (`invalid_client`) would end people's sign-ins | Yes: 3.5, test 5, the start-up check |
| Nonces kept in the stored sign-in would always be stale; uploads would lose their picture | Yes: in memory per server, learned in `prepare`, one resend on every call (section 2, 3.1) |
| The rule flip breaks ten sites written for Mastodon | Yes: 3.8, test 9 |
| The scope string was not written, and video's calls need a service named | Yes: 3.1; the video promise is now "proven by the live check or asked again" |
| `saveConnection` ends no replaced sign-in for Bluesky; `Connection` cannot say which way | Yes: section 2, 3.3 |
| The web app cannot know "no key on this copy" from compiled rules | Yes: `signInWays` |
| A timed-out renewal ends the sign-in, not only a crash | Yes: stress case 6 |
| Ending a sign-in needs the app's proof; the proofs' fields were not listed | Yes: `study.md` 1.3 and 1.7, 3.1, 3.6 |
| Names: `kept`, `sign_in`'s words, empty with two meanings, `accessToken` | `return_secrets`; the rule's own words; filled, never empty. `accessToken` kept: LinkedIn's stored sign-in already uses it |
| The build is 6 to 8 days, not 4 | Yes: section 8 |
| Question 1: the stand-in and the client share one reading of the spec, so C is stronger | Yes: C is now recommended |
| Question 2: say that falling back to broad means everyone signs in again to narrow | Yes |
| Question 3: `client_uri` must share the host | Yes |
| "When is it built" is scheduling, not the founder's alone | Yes: now a line under "For your approval", not a question |
| The name, logo and links on Bluesky's page are not asked | Under "For your approval": Builtiz, its icon, the terms and privacy pages |

## 10. Left for the build session

- Questions 1 and 3, still open (`questions.md`).
- What is still under "Not checked" in `study.md` and bears on the broad permission, settled by the live check's first step before the screens are built: what a refused nonce does to a renewal pass, and the shape of the granted scope.
- The words: drafts below, to go through `docs/ui-copy.md` and the copy pass.

| Where | Draft |
|---|---|
| Connect dialog, Bluesky | Your Bluesky handle · name.bsky.social · [Continue to Bluesky] · You sign in on Bluesky's own page. Builtiz never sees your password. · Use an app password instead |
| After the return | Bluesky is connected. |
| After a move | Bluesky is connected. You can delete the app password you made for Builtiz in Bluesky's settings. |
| No sign-in page on the handle's server | This account's server has no sign-in page for apps. Connect with an app password instead. |
| Account menu | Sign in on Bluesky's page instead |
| Less granted | Bluesky did not let Builtiz create posts, so nothing was connected. Try again and leave posting allowed. |
