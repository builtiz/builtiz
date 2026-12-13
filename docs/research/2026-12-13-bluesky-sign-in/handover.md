# Bluesky's own sign-in page: brief and hand-over

As of 13 Dec 2026. Research and brief for sign-up gate 5 (decided 22 Nov: an app password now, Bluesky's own sign-in page before sign-ups open to others; 13 Dec: research now, app passwords kept alongside unless research says otherwise). No product code yet: the build waits for the founder's answers to `questions.md`.

- `study.md`: facts only, with sources and the day read.
- `stress-cases.md`: what can go wrong, what the design does, the test that guards it.
- `questions.md`: the decisions only the founder can make, one batch.
- One independent review (13 Dec); section 9 says what was taken.

## 1. What a person can do when it is done

1. **Connect Bluesky without making an app password.** In Social accounts, press Bluesky, type the handle, press "Continue to Bluesky". Bluesky's own page asks them to sign in and shows what Builtiz may do; they press its allow button and land back in Builtiz, connected. Two fields and four steps in Bluesky's settings become one field and two presses.
2. **See on Bluesky's page that Builtiz may only create posts and upload their pictures and videos** (if question 2 is A), not read messages, not delete, not change the account.
3. **Still connect by app password,** from "Use an app password instead" under the handle field: for an account on a server without the page, and on a self-hosted copy without a public address (`study.md` 7).
4. **Keep every scheduled post when moving.** An account connected by app password keeps working untouched. Its "…" menu gains "Sign in on Bluesky's page instead"; after it, the same account, posts and Calendar, and Builtiz says the app password can now be deleted on Bluesky.
5. **End it from either side:** Disconnect in Builtiz ends the sign-in at Bluesky too; removing Builtiz in Bluesky's settings puts the account's posts on hold and emails the person, as any ended sign-in does.

States and failures, each with its words: `stress-cases.md` 9 to 20. Later slices add nothing to the connect dialog; images and video use the upload permission asked for now, so nobody signs in twice (`study.md` 3.7).

## 2. Data in plain words (names picked from the naming rules)

| Name | What it holds |
|---|---|
| `social_accounts.sign_in` (text, empty for a network with one way) | How this account signed in, where its network offers two ways: `app-password` or `network-page`, the words `rules.signIn` already uses. The API answers it as `signIn`. The screens read it to offer the move and to word Disconnect; the engine never reads it (the stored sign-in says which it is) |
| `connect_starts.kept` (text, encrypted like `code_verifier`, bound to the start's state hash) | What a connector asked to keep between the start and the return. Bluesky: the key made for this sign-in, the sign-in server's address, the account's permanent id, and the last nonce. Deleted with the start |
| The stored sign-in (`social_account_secrets.secrets`, no new column) | For a page sign-in: `accessToken`, `refreshToken`, `expiresAt`, `dpopKey` (the key made for it), `issuer`, `clientKeyId` (which of Builtiz's keys it renews with), `scope` (what was granted), `issuerNonce`, `serverNonce`. An app-password sign-in keeps `accessJwt` and `refreshJwt`. The connector tells them apart by `dpopKey` |
| `BLUESKY_CLIENT_KEYS` (environment, API and worker) | Builtiz's own ES256 keys for Bluesky, newest first, as `TOKEN_KEYS` is: the first signs new sign-ins, any listed key renews. Unset: the page is not offered. `pnpm --filter @builtiz/api run bluesky-keygen` prints one |
| `GET /oauth-client-metadata.json` (API, passed on by the web app, open without the proxy secret) | Builtiz's description for Bluesky: its address as `client_id`, name, the return address `…/api/social-accounts/bluesky/return`, what it asks for, and the public halves of the keys. 404 while no key is set |
| Rules: `signIn: 'network-page-by-address'` for Bluesky, plus `secondSignIn: 'app-password'` (new, optional) | The page first, the app password second |
| Contract: `startSignIn?(input, ctx)` (new, async) answers `{ address, serverUrl, kept }`; `finishConnect` also takes `kept` and `issuer`; the return reads `iss` | `signInAddress` cannot make Bluesky's pushed request, which is a call. Mastodon keeps `findServer`, `registerApp` and `signInAddress` |
| Connect problems: `sign_in_page_missing` (new) | The handle's server has no sign-in page: the dialog opens the app-password form with one line saying why |

No new table. One migration: the two columns and `social_accounts_sign_in_check`.

## 3. How it is built

1. **By hand, in the Bluesky connector's folder, against the spec** (if question 1 is A): `oauth.ts` (description, pushed request, token calls, the two proofs, nonce handling) on Node's own `crypto`, through `ctx.http`, about 400 lines with their tests. Why, and the other way: `questions.md` 1.
2. **Start:** resolve the handle both ways (today's `identity.ts`), read the server's and the sign-in server's descriptions, make a key for this sign-in, push the request (`login_hint` the handle, PKCE from the engine, the scope of question 2), keep the key, the issuer and the account id in `connect_starts.kept`, answer the page's address.
3. **Return:** check `iss`, exchange the code with both proofs, check `sub` is the account kept and the granted scope covers creating posts, read the name and picture from Bluesky's public address with no sign-in, save as a connect or reconnect of the row with that permanent id.
4. **Posting:** each call to the person's server carries the pass as `DPoP` with a fresh proof. A nonce refusal is answered by one resend with the nonce given (`stress-cases.md` 3). Everything after that is `classifyCreate` as today.
5. **Renewal:** `needsRefresh` reads `expiresAt` (5 minutes ahead, as now); `refresh` calls the token address with the sign-in's own key and Builtiz's key named by `clientKeyId`, under the lock `freshSecrets` already holds. The 30-day quiet renewal stays and keeps every sign-in well inside Bluesky's 3 months. `signInEndsAt` stays empty (`stress-cases.md` 20).
6. **Disconnect and a replaced sign-in:** `/oauth/revoke`.
7. **Existing app-password accounts are left alone.** Sign-ups are off, so they are the founder's and test accounts; no fill, no forced move. The migration leaves `sign_in` empty for them and the code reads empty on Bluesky as `app-password`.

## 4. Why app passwords stay (13 Dec: "unless research says otherwise"; it does not)

- A self-hosted copy without a public https address cannot have the page with a key of its own: Bluesky's localhost exception gives 2-week sign-ins (`study.md` 7).
- A person's own server may not offer the page or the narrow permissions (`study.md` 3.8, 7).
- No end date for app passwords is published (`study.md` 6).
- It is the way back if Bluesky's page is down or changes: its description format "is still a draft" (`study.md` 1).

## 5. Exactly once

The move changes the stored sign-in and nothing a post is found by: the account's permanent id, its row, each post's key and the read without a sign-in are untouched (`stress-cases.md` 1, 2). The one new call path to Bluesky is the resend after a nonce refusal (`stress-cases.md` 3), which gets its own tests before any code, as `CLAUDE.md` asks for a new path to a network. Renewal passes are single use, which the existing lock already covers (5, 6). A restore ends page sign-ins renewed since the backup; the posts wait on hold (7), and `docs/backup-and-restore.md` and the first hosted drill say so.

## 6. Tests to write first (real Postgres, the stand-in grown to answer the page)

In this order, each failing before its code:

1. The stand-in itself: descriptions, pushed request, the page (it "signs in" as a named account), token and revoke addresses, nonces that go stale, key-bound passes it checks on every call, single-use renewal passes that end the sign-in on a replay, the app's key proof checked against the description it fetches from the API under test.
2. `describeConnector('bluesky', …)` (the shared suite) run twice: with an app-password harness, as today, and with a page harness. The suite's count of Bluesky's own records by key is the proof of once.
3. Moving both ways with posts scheduled, mid-send and unconfirmed (`stress-cases.md` 1, 2).
4. The nonce resend: its four cases (3).
5. Renewal: two at once, a dropped answer, a refusal for good, two keys set (5, 6, 22).
6. The return: wrong or missing `iss`, another `sub`, less granted, Deny, an old or reused `state` (9 to 13).
7. Hostile and missing servers (14 to 16).
8. The description route through the web app's rules, the start-up check, the key never in a log or a table (21, 23 to 25).
9. With no key set: the form shows the app password only (26).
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
| Build | Section 6's tests, then sections 2 and 3, the screens, the live check's page mode | about 4 days |
| Reviews | The audits, an independent security review of `oauth.ts` against the spec, the copy pass | about 1.5 days |
| Wrap-up | The public page's previews, records, hand-over running | about 1 day |

Adds about 6.5 days before sign-ups open; nothing else moves if it starts by mid-January. It touches `packages/connectors/src/bluesky/connector.ts`, which the images slice also changes: one pull request at a time on that file, images first (`docs/parallel-sessions.md`).

**The founder's steps:**
1. Answer `questions.md`.
2. Say yes to one new secret: the coordinator makes the key with `bluesky-keygen`, saves it as a 1Password item and sets `BLUESKY_CLIENT_KEYS` on the API and the worker through the host's API; nothing is printed.
3. In the live check, on Bluesky's page, sign in as the brand account and press its allow button (his password, his press), once per scope tried.
4. Look at the network page's previews and the connect dialog once the reviews are quiet; yes to the merge.

## 9. The review (13 Dec) and what was taken

See the end of this file's history in the pull request: findings and what was done with each are listed in the pull request's description.

## 10. Left for the build session

- Everything under "Not checked" in `study.md`, settled by the live check's first step before the screens are built: if Bluesky's hosting does not grant the narrow scope, question 2's fallback applies.
- The words: drafts below, to go through `docs/ui-copy.md` and the copy pass.

| Where | Draft |
|---|---|
| Connect dialog, Bluesky | Your Bluesky handle · name.bsky.social · [Continue to Bluesky] · You sign in on Bluesky's own page. Builtiz never sees your password. · Use an app password instead |
| After the return | Bluesky is connected. |
| After a move | Bluesky is connected. You can delete the app password you made for Builtiz in Bluesky's settings. |
| No sign-in page on the handle's server | This account's server has no sign-in page for apps. Connect with an app password instead. |
| Account menu | Sign in on Bluesky's page instead |
| Less granted | Bluesky did not let Builtiz create posts, so nothing was connected. Try again and leave posting allowed. |
