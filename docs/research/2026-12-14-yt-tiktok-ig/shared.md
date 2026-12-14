# YouTube, TikTok and Instagram: what the three slices share

As of 14 Dec 2026. Research for slices 5, 6 and 7 of `docs/research/2026-12-14-media-and-networks/plan.md`. The per-network briefs are `youtube.md`, `tiktok.md` and `instagram.md` beside this file; the founder's questions are in `questions.md`. Facts closed on 14 Dec are added to the facts sheets in `docs/research/2026-12-14-media-and-networks/` (`4-instagram.md`, `5-tiktok.md`, `6-youtube.md`, each under "Closed 14 Dec"), with their sources. Code paths were read on `dev` at `4812d90`.

## 1. What every slice adds to the shared base (one network at a time)

Each slice adds its network to the registry and the database the same way Telegram and Discord were added:

- `NETWORKS` in `packages/connectors/src/rules.ts` and `SOCIAL_NETWORKS` in `packages/db/src/schema.ts` gain `youtube`, `tiktok`, `instagram` (the network's own lower-case name, as the others). The check constraints on `social_accounts.network` and `held_networks.network` change in a migration; each slice regenerates its migration on top of the last merged one (`packages/db/CLAUDE.md`). Until a slice's connector is built, `notBuiltConnector` keeps the network out of `offered`.
- A connector folder `packages/connectors/src/<network>/` with `rules.ts`, `connector.ts` and a stand-in in `packages/connectors/src/testing/`, run by the shared suite (`docs/connectors.md`, "The shared suite").
- A `<NETWORK>_DEV_URL` in `DEV_NAMES` (`apps/api/src/networks/networks.ts`), refused in production as the others are.
- A `<network>-live-check.ts` command for the real network, as `threads-live-check` and `linkedin-live-check`.
- The network's fields in `draft_network_details`, the table the editor design names (`docs/research/2026-12-14-editor/design.md`, "Data, in plain words"): YouTube's slice creates it, and the next slice adds its own shape. The table does not exist yet on `dev` (read 14 Dec); whichever of the three builds first creates it.

## 2. A gate per account, for a network still in review

**Decided 14 Dec** by the founder (Register 14 Dec, networks 2): built as below, for YouTube, TikTok, Instagram and Threads.

**The problem** (plan.md, "Switches"): each network's switch today is global. `createNetworks` builds one `offered` list for the whole copy (`apps/api/src/networks/networks.ts:101`). Once sign-ups open on 1 Feb, turning YouTube on for the founder turns it on for everyone. Then:

- YouTube lets anyone in, behind Google's "unverified app" screen, and each new person uses one of the 100 new users Google allows before verification (`6-youtube.md`, 3).
- TikTok and Instagram refuse anyone who is not a target account or a tester at their own page, after the person has pressed Connect: a Connect that fails is exactly what the plan says others must never see.

**The precedent:** `BILLING_ACCOUNTS` (`apps/api/src/billing/plans.ts:12`) already limits a switch to listed account ids on the hosted copy.

**The design (names are ours):**

| Value | Means |
|---|---|
| `YOUTUBE_OFFERED`, `TIKTOK_OFFERED`, `INSTAGRAM_OFFERED` | `on`: offered to every account. `accounts`: offered only to the accounts listed in the next value. Unset or anything else: not offered (the default in code, as `DISCORD_OFFERED`). Its app values must also be set |
| `YOUTUBE_ACCOUNTS`, `TIKTOK_ACCOUNTS`, `INSTAGRAM_ACCOUNTS` | Comma-separated Builtiz account ids (`accounts.id`), read with `<NETWORK>_OFFERED=accounts` only. An id that is not a UUID stops the start with a sentence, as `BILLING_ACCOUNTS` does |

- `Networks` gains `offeredTo(accountId): Network[]`: the global list plus each `accounts` network whose list holds the account. Every place that reads `offered` today reads `offeredTo` instead: the social accounts list for Settings (`social-accounts.controller.ts:130-132`), Connect's start and its return (`connect-starts.ts:85`, `:106`), and Telegram's chat finder (`social-accounts.controller.ts:144-184`; read 14 Dec, no other reader outside the live-check commands). One function, one test per place.
- **Only connecting is gated.** An account already connected keeps posting and can reconnect, as Discord's `reconnectable` does today: taking an id off the list never strands a person's scheduled posts.
- Threads moves to the same switch in the Threads image session or after it (`THREADS_OFFERED`), since Threads is in the same state today (tester mode, offered to anyone with the app values set): **a connected piece for the founder to approve**, not built in these slices unless he says so.
- When a platform's review passes, the value becomes `on`, and the site's network page and `/networks` row move from "built and opens soon" to live in the same pull request (`apps/web/lib/site-claims.ts`, `HOSTED_NETWORKS`).
- Tests: an account on the list sees Connect and can connect; one off the list sees neither, and Connect's start refuses it with a sentence; an account taken off the list keeps posting and can reconnect; `on` offers all; a bad id stops the start.

## 3. The sign-in and the Settings step, the same for all three

All three sign in on the network's own page (`signIn: 'network-page'`), as LinkedIn, X and Threads do: Settings › Social accounts › the network's tile › Connect › the network's page › Allow › back to `/api/social-accounts/{network}/return` (`apps/api/src/social-accounts.controller.ts:116`, `:254`). The return address the founder's Google prompt registers, `https://app.builtiz.com/api/social-accounts/youtube/return`, matches the code (read 14 Dec). TikTok and Instagram follow the same path.

What differs per network, said on the tile before Connect (each brief has the words):
- **YouTube:** one channel per connect (the one the person picks on Google's page, a brand channel included); Google shows "unverified app" until its check passes, and Builtiz says so before the press.
- **TikTok:** until TikTok's audit, the TikTok account must be set to private, and posts stay "Only you".
- **Instagram:** a professional account (Business or Creator) only; a personal account is refused with how to switch, in words, before and after the press.

## 4. Long uploads and the claim (all three, video)

The claim stays the only gate: a post is claimed with a conditional status update before any call to a network (`CLAUDE.md`, "Exactly once"). Video makes the network's create long:

- **YouTube:** the upload is the create. The video exists once its bytes are in.
- **TikTok:** `init` is the create. `FILE_UPLOAD` sends the bytes after `init`; `PULL_FROM_URL` lets TikTok fetch them.
- **Instagram:** the container is made before the publish, as Threads; the bytes are fetched by Meta from an address.

The video base (slice 3, in build in another session; no commits on its branch when read, 14 Dec 23:15 PT) decides whether a long upload runs as its own job before the claim, with the post's claim waiting for it, against the 300-second job ceiling (plan.md, slice 3). Each brief below says what its network needs from that decision; **the build sessions read the merged video base first and follow it**.
