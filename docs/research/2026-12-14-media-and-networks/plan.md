# Images, video, Instagram, TikTok and YouTube: the build plan

As of 13 Dec 2026. Written from the six facts sheets in this folder (`1-media-base.md` to `6-youtube.md`); the questions for the founder are in `questions.md`. Register 13 Dec, 9 holds the decision: images, then video, then Instagram, TikTok and YouTube, each where its platform allows it, with the launch first. A Fable review of this plan ran on 13 Dec; its findings are applied (one rejected: Meta's overview page does show "Updated: Oct 29, 2026", read in the browser on 13 Dec).

## What the research changes

- **YouTube is the easiest of the three.** On 2 Nov 2026 Google stopped locking uploads from unaudited projects to private, and since 1 Jun 2026 an upload costs 1 unit from its own allowance of 100 a day (`6-youtube.md`, 1 and 2; revision history re-read 13 Dec). What is left is Google's sign-in check for the upload permission. Whether `youtube.upload` counts as "sensitive" is not stated; it is not on the restricted list (`6-youtube.md`, Not confirmed 1).
- **TikTok:** no page read requires a registered business (not confirmed either way, `5-tiktok.md`, Not confirmed 11). Before its audit every post is private, at most 5 people post a day, and their accounts must be set to private (`5-tiktok.md`, 7). Its 16 screen rules (`5-tiktok.md`, 4) include fetching the creator's details fresh before each post, privacy picked by hand with no default, and a clear yes before sending: these meet scheduling and the AI assistants head on, and the TikTok slice's research must settle how (for example, everything chosen and agreed at Schedule time, with creator details read again at posting and the post held if they changed). App review needs 1 to 5 demo videos of the full flow; the audit's own requirements did not load.
- **Instagram waits on the same thing as Threads: a verified business** (question 1). Threads has waited since 29 Nov for this reason, not for a slow review.
- **R2 keeps no versions.** `docs/backup-and-restore.md` said it did; this pull request fixes that line (`1-media-base.md`, 2).
- **Most phone photos are too big or the wrong type for some networks:** Bluesky takes 2,000,000 bytes, X 5 MB, Instagram JPEG only, and an iPhone saves HEIC (question 2).
- **Networks that fetch a file by address (Threads, Instagram, TikTok) need a public read path:** presigned addresses cannot be used on a custom domain, r2.dev is for development, and TikTok needs a domain or folder Builtiz proves it owns (`1-media-base.md`, 7).
- **Scopes:** Mastodon's `MASTODON_SCOPES` lacks `write:media`, and each server's app is registered with fixed scopes; YouTube's `youtube.upload` cannot read, so checking an upload needs `youtube.readonly` too. X already asks for `media.write`, now an alias of `media` that X says still works.
- **Reading a post back by its words is not enough with images:** an image-only post, or the same words with other images, cannot be told apart, and X adds an image link to the text (`network-router.ts:468`; X and Mastodon connectors).

## The order of work, with days

The current order (PROGRESS "Next"; Launch Task Board): checkout, the assistant tests, Show HN the week of 11 Jan 2027, then Launch 12 "Images on posts" (weeks of 18 and 25 Jan, 11 to 14 days), sign-ups and the paid launch the week of 1 Feb, then Results and in-app AI drafting.

| # | Slice | When | Days (build + reviews) | Gate |
|---|---|---|---|---|
| 0 | Platform paperwork (founder's hands) and two small changes | Now | His time: Google's step and TikTok's sign-up | Question 1 for Meta |
| 1 | Image base | After Show HN (Launch 12) | 5 to 7 (converting, the public read path and the per-network choice all land here) | Connected pieces approved (questions 2 and 5 answered 13 Dec) |
| 2 | Images on each live network, 3 sessions in parallel | After slice 1 merges | 5 calendar days (7 network days) | Slice 1 |
| 3 | Video base | After launch, after Results (13 Dec, 11) | 5 | FFmpeg measured on a real phone clip (13 Dec, 12) |
| 4 | Video on each live network | After slice 3 | 4 calendar days | Slice 3 |
| 5 | YouTube | After slice 3 | 4 | Google's sign-in check |
| 6 | TikTok | After slice 3 | 6 | TikTok app review, then the audit to go public |
| 7 | Instagram | After TikTok, before AI drafting, for the founder's own accounts (13 Dec, 11) | 4 | Business Verification, then App Review, to open to others |

Images (slices 1 and 2, about 10 to 14 days with live checks) fit Launch 12's 11 to 14 days only just, and change nothing before launch. **Risk:** if slice 1 runs to 7 days or more, the window is full; then session C (Telegram, Discord, Threads) moves after the paid launch rather than the launch moving, and the founder is told the day it is known. Video and the three networks add about 23 days after launch; they sit after Results and before AI drafting, and each works for the founder's own accounts as soon as it is built (Register 13 Dec, 11). Threads for his own account comes with session C, after the exactly-once audit's Threads fix.

## Slice 0: now

- **Founder's hands** (steps, smallest first, in the session's notes, since they name accounts): Google brand verification of the sign-in screen (Google's table: 2 to 3 business days) with the YouTube return address already listed, so verification is not forced again later; a TikTok developer account and its app in sandbox. Meta waits on question 1.
- **`write:media` on Mastodon now,** while only test accounts are connected: one line in `MASTODON_SCOPES` plus the `scopes` column the Mastodon base card (Task Board 44.883) already plans, so servers register again before real people connect. Later it would force every person to reconnect.
- **X's image price** (Register 13 Dec, 13): one test post, after the founder's yes to it.

## Slice 1: the image base (one pull request)

**Changed 13 Dec, after the plan (Register 13 Dec, 30 to 33 and 40):** Bluesky's images are built in this slice, so it ends with one live network posting images, and session A of slice 2 is Mastodon only. A HEIC over 12 megapixels is always refused, with words on how to export it smaller. A network that fetches by address gets the file from Builtiz's own API at a random temporary address while the post sends, built with Threads in slice 2; there is no public bucket. Libraries: sharp with heic-decode, and aws4fetch.

What a person can do: add images to a draft, with alt text on each, choose which images go to a network that takes fewer than the draft has, see them in every network's preview, and schedule; the post goes out once with its images, or fails and says which image and why.

**Data, in plain words (names from `packages/db/CLAUDE.md`):**

| Table or column | Holds |
|---|---|
| `media` | One file a person uploaded: `account_id`, `kind` (`image`, later `video`), `content_type` (from the file's first bytes, not the browser's header), `bytes`, `width`, `height`, `etag` (R2's, stored when the upload is checked), `storage_key`, `uploaded_at` (set once checked; empty while an upload is open), `created_at`, `deleted_at`. Row-level security on |
| `draft_media` | The files a draft carries, in order: `draft_id`, `media_id`, `position`, `alt_text`. Reached through its draft |
| `draft_media_networks` | Only when a person narrows a network's images: `draft_id`, `network`, `media_id`. Empty means the first images up to the network's count |
| `post_media` | The files a post goes out with, copied at approval as `posts.text` is: `post_id`, `media_id`, `position`, `alt_text` |
| `post_media.network_media_id`, `post_media.network_media_saved_at` | What the network called the upload (X's `media_id`, LinkedIn's image URN; Bluesky's blob reference kept as JSON) and when, saved before the create, as `posts.post_key` is |

API: `POST /api/media` (a presigned PUT valid 15 minutes, for one `content_type`), `POST /api/media/:id/done` (the API reads the object from R2, checks its first bytes, size and shape, stores its `etag`, and deletes it if refused), `DELETE /api/media/:id`; drafts and posts answer `media: [{id, url, altText, width, height}]`. An upload never finished is removed by the sweep after a day.

**Converting** (Register 13 Dec, 12): on the worker at `/done`, an image larger than the largest chosen network takes is resized, HEIC turned into JPEG, and place data removed; the original is not kept. Which library, with its licence and size, is named in the brief under the dependency rule, with an S3 client.

**Rules, each with a test against real Postgres:**

- **What runs before arm, per network.** The R2 read, the first-byte and `etag` check and every upload that is separate from the create run inside `prepare` (after the claim, before arm), as Bluesky's preview image does today (`apps/api/src/publisher.ts:133-176`): Bluesky, Mastodon, X, LinkedIn. For Telegram and Discord the bytes travel in the create itself, after arm; their checks stay what they are today (Telegram's and Discord's settle-by-the-person path). For Threads and Instagram the network fetches by address inside its container step, before arm. For YouTube the upload is the create: the session address is saved before the bytes and its status is asked after a lost reply (`6-youtube.md`, 7).
- **A saved upload is reused only while fresh.** A retry reuses `network_media_id` within the network's stated lifetime (X 24 hours, Mastodon 1 day, Threads' container 24 hours); where none is stated (Bluesky, LinkedIn) it uploads again. A create refused for a stale or unknown media id is classed as not sent, never refused: the ids are cleared and the next try uploads again. Test: a lost create after the uploads, retried, sends one post with its images; a stale id answer leads to one new upload and one post.
- **The file the post sends is the file that was checked.** The worker compares the object's `etag` and size with `media` before upload; a mismatch or a missing object fails the post in words before any network call ("An image in this post changed or is gone. Nothing was posted.").
- **Read-back with images matches the images too.** A post is found by its words and its image count (and, where the network answers it, each image's alt text); an image-only post on a network checked by words is checked by the person. Test per network.
- **Deletes never race a post.** `DELETE /api/media` and the sweep delete only with a conditional update that finds no draft, scheduled, on-hold, publishing, checking or failed post using the file; a test races Delete against Schedule and the claim. `delete-account` writes the account's storage keys to a deletion list in the same transaction, and a job deletes those objects after it commits.
- **The clocks.** Builtiz sets its own caps below the networks' (for example, at most 10 images and 25 MB each in slice 1), streams from R2 instead of reading into memory (the guarded client reads 1 MB by default), and measures the worst case: 10 images of the cap on X, LinkedIn and Discord, and a Threads carousel inside its 120-second wait, against `prepare`'s clocks and the 300-second ceiling.
- **"Schedule again" with images** (from the 13 Dec exactly-once audit, which found that Schedule again writes a new row with a fresh `post_key` and `attempts` 0, so no read runs before the send): a post failed as not found after a check, or one stored but answered "limited", must be read once before its images go out again, or the new row can post twice. The brief carries the audit's lower item 5 and its Threads finding as tests for image posts.
- **Alt text** is offered on every image and refused with a count when over the shortest chosen network's limit, never cut; an empty one is allowed where the network allows it.
- **Files stay only while needed** (Register 13 Dec, 14): a sweep deletes files no draft or waiting post uses after the chosen time; R2's own lifecycle rules (deletion "typically within 24 hours", by key prefix only) only clean unfinished uploads.
- **Where files sit:** a private R2 bucket in the `us` jurisdiction (fixed at creation). The public read path for fetching networks is built here, not in slice 2: a second bucket for files a waiting post sends by address, on a public custom domain, each file under a long random name and deleted after its post goes out. That makes a waiting image reachable by anyone holding its address for that time; the privacy policy says so, and the path is tried with Threads in tester mode first.

**Expected pieces, in this slice:** reorder by dragging and by keyboard, per-network image choice, a link preview dropped when images are attached (networks show one or the other), Telegram's 1,024-character caption limit with images (against 4,096 for text) counted in the composer, X's one GIF that cannot sit with photos. **Later, with reasons:** cropping to a network's shape (Instagram's 4:5 to 1.91:1) waits for Instagram; an assistant attaching files through the MCP tools waits for a file upload tool and its own Register row.

**Connected pieces for the founder to approve before the build** (CLAUDE.md, "Connected pieces"):

- The privacy policy: "what Builtiz keeps" names images and alt text; a Cloudflare row in the services table with its region; the X block's "uploads none yet" line; the public read path; how long files stay. Today only test and the owner's accounts exist; once real accounts exist (slices 3 to 7), each change that affects data gets its 30-day email.
- The deletion page: files go within 7 days.
- `docs/backup-and-restore.md`: what protects files: the nightly copy kept 7 days (13 Dec, 14).
- The self-host guide (`README.md`, `.env.example`): the storage values (endpoint, two buckets, access key id, secret, the public address), and a copy without them runs text only.
- `apps/web/lib/site-networks.ts`: "It does not post images or videos." changes per network in its slice-2 pull request.
- `apps/web/lib/site-claims.ts`, `README.md`, `apps/web/PRODUCT.md`: images listed once live.
- The MCP tools: unchanged in this slice; an assistant's draft shows the person's images only after the person adds them.
- Pricing: no line; 13 Dec, 14 set no storage limit per plan.

## Slice 2: images on each live network (three sessions in parallel)

Slice 1 lands everything shared: the contract (`Content` gains `media`), the shared suite's image cases and the stand-ins' image endpoints (`packages/connectors/src/testing/index.ts`), the root `rules.ts` and `rules-shape.ts` fields for images, the preview, the privacy page and the public read path. Each session then touches its own connector folder, its own `rules.ts` row and tests, its own section of `docs/connectors.md` and its own row in `site-networks.ts`. The founder accepts conflicts that can be resolved; those two shared docs are the only expected ones.

| Session | Networks | Notes from the facts |
|---|---|---|
| A | Bluesky, Mastodon | Bluesky: 4 images, 2,000,000 bytes, a blob dropped if unused within minutes. Mastodon: `write:media` from slice 0; HEIC refused since 5.0.1; processed at once since 4.0 |
| B | X, LinkedIn | X: 20 photos or 1 GIF, 5 MB, alt text by a separate call at $0.005 (the 13 Dec, 13 test post settles the post price). LinkedIn: `w_member_social` suffices, but it cannot read an image's processing state, so the create waits a fixed, measured time |
| C | Telegram, Discord, Threads | Telegram: an album comes back as several messages, each with its own id. Discord: 10 files, 20 MiB. Threads fetches from the public read path; its live check stays in tester mode |

Each ends with its live check on the real network, as every network did. Session C's Threads images wait for the audit's Threads fix (re-read the container when Threads answers "limited"), which is gated before Threads opens anyway.

## Slice 3: the video base

The same tables (`media.kind = 'video'`, with `duration_ms`), multipart upload to R2 from the browser, each chosen network's size and length checked before Schedule (Telegram's 50 MB and Discord's 20 MiB rule out a 60-second phone clip by size), processing states the person sees ("X is processing your video"), and video uploads measured against the 300-second job ceiling: a long upload runs as its own job before the post's claim, with the post's claim waiting for it, if the measurement says so. Converting (13 Dec, 12): FFmpeg in its own queue, after a real phone clip is measured.

## Slice 4: video on each live network

Bluesky (its video service and daily per-account limits), Mastodon (async, 99 MiB on mastodon.social), X (chunked, 512 MB), LinkedIn (4 MiB parts), Threads (fetched by address). The same three sessions as slice 2.

## Slices 5 to 7: the new networks

Each is a connector on the shared base with its own stand-in, live check, network page, `/networks` row, privacy and deletion lines, and its own Register row; each opens on the site only once its platform lets the public use it.

- **YouTube (slice 5):** resumable upload with the session address saved first; the uploads playlist read back (1 unit) to check a lost reply; `youtube.upload` plus `youtube.readonly`; title (100 characters), description, privacy (public, unlisted, private), "made for kids" asked of the person (not required by the API, but the channel owner is legally responsible for it), the YouTube terms and Google privacy links beside the connect and upload buttons, a revoke link, and YouTube's data rules (data refreshed or deleted within 30 days, deleted when access is revoked). Until Google's check passes: an "unverified app" screen and at most 100 new users. 100 uploads a day for all of Builtiz until the quota audit; a held-network message covers the 101st. The sensitive-scope check starts the day the demo exists.
- **TikTok (slice 6):** Direct Post with the 16 screen rules, settled against scheduling and assistants first (above); photos (up to 35, fetched from a verified folder on the public read path) and video; the status read by `publish_id` until done (it works for private posts; only a lost reply to the first call cannot be checked, and goes to the person); private-only, 5 posters a day and private accounts until the audit, said on the screen; TikTok's terms III.3(c) on commercial use read again with the slice.
- **Instagram (slice 7):** Business or Creator accounts only (a personal account answers "not business or creator", said before connect); Unified Login (Meta's recommended setup for new apps, needs the app owned by a business portfolio) weighed against Instagram Login in the brief; the Threads two-step container code reused; JPEG only, converted at upload; 4:5 to 1.91:1 with a crop; carousels up to 20; Reels; posts a day per account at the lower of Meta's two numbers (50 and 100) until its pages agree. Whether the Threads app can also carry Instagram is not stated, and a use case cannot be removed once added: tried on a new app first.

**Connected pieces for slices 3 to 7** (each listed again in its slice's brief and approved before that build):

- **Video (slices 3 and 4):** FFmpeg in the self-host image and the self-host guide; the per-file video cap and any storage limit on the pricing page and in `site-claims.ts`; the privacy page's file lines, with the 30-day email once real accounts exist; `site-networks.ts` per network.
- **YouTube (slice 5):** its network page and `/networks` row; a YouTube section in the privacy page (YouTube's terms, Google's privacy policy, the revoke link at Google's security settings, the 30-day data rule), which Google's check reads; the deletion page; `.env.example` and the self-host guide for the Google keys.
- **TikTok (slice 6):** its network page and `/networks` row, saying posts stay private until TikTok's audit; the privacy page's TikTok lines and the deletion page; the self-host guide for its keys.
- **Instagram (slice 7):** its network page and `/networks` row, saying only Business and Creator accounts connect; the privacy page's Meta lines (shared with Threads) and the deletion page; the self-host guide.
- **Every one:** `README.md`, `apps/web/PRODUCT.md` and `site-claims.ts` say the same thing once it is live; the MCP tools' network list.

## Tests the plan asks for

- Uploads separate from the create run inside `prepare`, never after arm; a lost create retried sends one post (slice 1, per network in slice 2).
- A saved network media id reused within its lifetime; a stale-id answer classed as not sent and uploaded again (per network).
- A file changed or deleted in R2 while its post waits: the post fails in words before any call.
- Read-back finds the right post when the words repeat with other images.
- Delete and the sweep racing Schedule and the claim; `delete-account` deleting the account's files after its transaction, and refusing while a post is publishing, as today.
- The composer and the API refuse the same files by the same rules (one function, as the character count is).
- The worst-case uploads measured against the clocks.

## Not decided here (for each slice's brief)

The composer's picker design (study first, `docs/slice-recipe.md` step 4), GIFs beyond X's rule, and which converting library, each with its own research.
