# Bluesky's own sign-in page: questions for the founder (one batch)

As of 13 Dec 2026. Asked once. Decided before this batch: an app password now, Bluesky's own sign-in page before sign-ups open (22 Nov); research now, app passwords kept alongside unless research says otherwise (13 Dec). Research found no reason to drop them (`handover.md`, section 4), so that is not asked again. Facts and sources are in `study.md`.

## 1. Write Bluesky's sign-in by hand, or add Bluesky's own library?

**Why it needs you:** a new dependency needs your yes, and this one is about who is trusted with the code that guards people's sign-ins.

**Found** (`study.md` 4): Bluesky publishes `@atproto/oauth-client-node` (MIT, fits AGPL-3.0; version 0.6.0 published 11 Dec 2026, its 111th; 205,070 downloads a week). It brings 9 direct packages and their own. It keeps sign-ins in its own store keyed by the Bluesky account alone, renews and resends by itself, and makes its own network calls. Builtiz allows one Bluesky account under two Builtiz accounts, renews under a row lock, lets `publish` make "one create call", and sends every call through one guarded client that the tests replace with a stand-in. No network's SDK is a dependency today; all seven connectors are written by hand.

| Option | For | Against | Cost |
|---|---|---|---|
| A. By hand, in the connector, against the spec | Fits the engine as it is: same stores, same lock, same guarded client, same stand-in tests, so the once-only proof covers it. No new packages to watch before a public launch. The protocol's steps are fixed and small (on Node's own crypto) | Builtiz owns a security protocol: a mistake is ours to find. Bluesky's later changes (its description format "is still a draft") are ours to follow | 6 to 8 days build; an independent security review of that file against the spec in the reviews session; the live check on real Bluesky |
| B. Bluesky's library, with adapters | Bluesky's own code does the protocol and follows its changes. Less of the protocol to review | Adapters for its two stores, its lock, its network calls and its self-renewal, each written against a library still below 1.0 that shipped 111 versions; its resend inside `publish` goes around the engine's rule and needs the same tests anyway; its 9 packages and the ones they bring, in a copy people self-host | About the same: the protocol is saved, the adapters are added |
| **C. By hand, and the library as a dev-only reference in the tests (the stand-in checks our proofs with it)** | A's fit, with Bluesky's code as the second opinion on every test run | A dev dependency to keep current | A, plus half a day |

**Recommendation: C.** The library's design (its own stores, its own retries) pulls against the parts of Builtiz that prove a post goes out once, so the product code is ours. But our tests would then check our code against a stand-in we also wrote, from one reading of the spec; Bluesky's own code in the tests is the second reading, and it never ships to anyone. What would change it: you want no new package at all, then A, with the live check as the only outside proof; or you would rather not own this code, then B. **Confidence 65%.**

## 2. What Builtiz asks Bluesky for: only posting, or everything an app password gives?

**Why it needs you:** it is what every person reads on Bluesky's page before they allow Builtiz, and what the network page and privacy policy promise.

**Found** (`study.md` 3): the broad permission (`transition:generic`) equals an app password: write and delete anything, read and change preferences. Bluesky's docs call what people are shown for it "access to nearly everything", and say it is to be removed "eventually". The narrow way is Bluesky's own set "Create Bluesky Posts" ("Can not update or delete posts.") plus uploads for pictures and videos. The docs say the narrow way shipped; Bluesky's server does not list it, so the build's live check must prove it first. Changing what is asked later makes every person sign in again: so if Builtiz starts broad and narrows later, everyone connected by then signs in once more. Video's calls need a detail no page read gives (`study.md` 3.4): if the live check cannot prove it, the video slice asks people to sign in again.

| Option | For | Against | Cost |
|---|---|---|---|
| **A. Narrow: create posts, upload pictures (and videos, if the live check proves them). If the live check shows Bluesky's hosting does not grant it, B until it does** | The page says what Builtiz says of itself: it posts, it never reads messages or deletes. A stolen sign-in can only post. Covers images now, so nobody signs in twice for them | Not yet proven on Bluesky's hosting. The live check can no longer delete its own test post (deleted by hand, or with an app password). Results' "deleted on Bluesky" reads need no permission, but any later feature that edits or deletes would need a new sign-in from everyone | None beyond the live check's first step |
| B. Broad, as an app password | Known to work today. Nothing to ask again for later features | The page reads as far more than a scheduler needs, the opposite of why the page is being added. Bluesky means to remove it | None |

**Recommendation: A.** What would change it: the live check shows the narrow way fails or confuses on real Bluesky. **Confidence 75%.**

## 3. Which address names Builtiz at Bluesky: app.builtiz.com or builtiz.com?

**Why it needs you:** it cannot be changed later without every person signing in again, and it is what Bluesky's page may show people.

**Found** (`study.md` 1, 3.9): the app is known to Bluesky by the address of its description. Bluesky shows an app's name and logo only for apps its server trusts; for others it shows that address. A sign-in is tied to it for life.

| Option | For | Against | Cost |
|---|---|---|---|
| **A. `https://app.builtiz.com/oauth-client-metadata.json`** | The API serves it, as on a self-hosted copy, so one code path. It is where the person just was and returns to. The app's link shown beside it must be on the same host (`study.md` 1.2), so it is app.builtiz.com too | People see "app.builtiz.com", not the bare name | None |
| B. `https://builtiz.com/oauth-client-metadata.json` | The bare name on Bluesky's page | The public site's host must serve a file about the app, a second path only the hosted copy has; if the site and the app ever part ways, every sign-in ends | About half a day, and a rule to keep |

**Recommendation: A.** What would change it: you want the bare name on Bluesky's page enough to carry B's rule. **Confidence 70%.**

## For your approval (not questions)

- **Connected pieces** (`handover.md` 7): Bluesky's network page (previews before the merge), the privacy policy and deletion page, the app's connect dialog and account menu, the README's self-host part and `.env.example`, the docs. Nothing on the home page, `/networks` or the assistant pages changes.
- **The page first, the app password second:** the connect dialog opens on the handle and "Continue to Bluesky"; "Use an app password instead" sits under it. On a self-hosted copy without a key, the app password alone, as today.
- **Accounts connected by app password are left as they are,** with "Sign in on Bluesky's page instead" in their menu. Nobody is made to move.
- **What Bluesky's page may show for Builtiz:** the name "Builtiz", its icon, and links to the terms and the privacy policy on builtiz.com. Bluesky shows these only for apps it trusts; otherwise the address of question 3.
- **When:** 8.5 to 10.5 days over three sessions (`handover.md` 8). The coordinator places it: it changes the Bluesky connector's main file, as the images slice's Bluesky part does, so one merges first. It must start by the first week of January to end before 1 Feb, because Bluesky's unproven parts are found only by the live check. The images slice's Bluesky part is planned for the week of 25 Jan today, so either that part moves up or this sign-in merges first and images builds on it (`handover.md` 8).
- **One new secret,** `BLUESKY_CLIENT_KEYS`, made and set by the coordinator through the host's API after your yes; and your sign-in and allow press on Bluesky's page for the live check.
