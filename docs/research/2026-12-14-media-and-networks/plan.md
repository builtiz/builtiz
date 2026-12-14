# Images, video, Instagram, TikTok and YouTube: the build plan

As of 13 Dec 2026. Written from the six facts sheets in this folder (`1-media-base.md` to `6-youtube.md`); the questions for the founder are in `questions.md`. Register 13 Dec, 9 holds the decision to add images, video, Instagram, TikTok and YouTube; **13 Dec, 44 brings all of it before launch**, each network working for the founder's own accounts and opening to others when its platform's review passes, with Results after video. Rows 13 Dec, 30 to 33, 40 and 43, from the image base build and the editor design, are folded in below. A Fable review of the first version of this plan ran on 13 Dec and its findings are applied (one rejected: Meta's overview page does show "Updated: Oct 29, 2026", read in the browser on 13 Dec); the 13 Dec, 44 rewrite had its own Fable review; its findings are judged and applied (list in pull request #144).

## What the research changes

- **YouTube is the easiest of the three.** On 2 Nov 2026 Google stopped locking uploads from unaudited projects to private, and since 1 Jun 2026 an upload costs 1 unit from its own allowance of 100 a day (the `videos.insert` page, https://developers.google.com/youtube/v3/docs/videos/insert; `6-youtube.md`, 1 and 2; revision history re-read 13 Dec). What is left is Google's sign-in check for the upload permission. Whether `youtube.upload` counts as "sensitive" is not stated; it is not on the restricted list (`6-youtube.md`, Not confirmed 1).
- **TikTok:** no page read requires a registered business (not confirmed either way, `5-tiktok.md`, Not confirmed 11). Before its audit every post is private, at most 5 people post a day, and their accounts must be set to private (`5-tiktok.md`, 7). Its 16 screen rules (`5-tiktok.md`, 4) include fetching the creator's details fresh before each post, privacy picked by hand with no default, and a clear yes before sending: these meet scheduling and the AI assistants head on, and the TikTok slice's research must settle how (for example, everything chosen and agreed at Schedule time, with creator details read again at posting and the post held if they changed). App review needs 1 to 5 demo videos of the full flow; the audit's own requirements did not load.
- **Instagram, like Threads, needs a verified business only to open to others** (question 1, open). For the founder's own Business or Creator account, Meta's overview says "Standard Access is all your app needs" (`4-instagram.md`); for an account the app's owner has (`4-instagram.md`, access levels); how that account is added under Standard Access was not read, so it is confirmed only at the first live try (`4-instagram.md`, Not confirmed 11 is the same question for a tester).
- **R2 keeps no versions.** `docs/backup-and-restore.md` said it did; this pull request fixes that line (`1-media-base.md`, 2).
- **Most phone photos are too big or the wrong type for some networks:** Bluesky takes 2,000,000 bytes, X 5 MB, Instagram JPEG only, and an iPhone saves HEIC (question 2).
- **Networks that fetch a file by address (Threads, Instagram, TikTok photos) need an address they can read:** presigned addresses cannot be used on a custom domain and r2.dev is for development (`1-media-base.md`, 7). Register 13 Dec, 33 settles it: Builtiz's own API serves the file at a random temporary address only while the post sends; no public bucket, no DNS move. TikTok photos also need that address's prefix proved to TikTok (a signature file under the prefix, `5-tiktok.md`, 3); TikTok video can be sent as bytes (`FILE_UPLOAD`) instead.
- **Scopes:** Mastodon's `MASTODON_SCOPES` lacks `write:media`, and each server's app is registered with fixed scopes; YouTube's `youtube.upload` cannot read, so checking an upload needs `youtube.readonly` too. X already asks for `media.write`, now an alias of `media` that X says still works.
- **Reading a post back by its words is not enough with images:** an image-only post, or the same words with other images, cannot be told apart, and X adds an image link to the text (`network-router.ts:468`; X and Mastodon connectors).

## The order of work, with days

Register 13 Dec, 44: everything below is built before launch. Launch dates do not move: Show HN the week of 11 Jan 2027; sign-ups, the paid launch and Product Hunt the week of 1 Feb. Whatever is not solid by launch ships right after it behind a switch (the founder's words). **Claude's reading, for the founder to confirm:** solid means by Fri 29 Jan, aiming to have it built by Show HN week; the cut order below; a slice that spills comes before Results.

Working days counted Monday to Friday, without 25 Dec and 1 Jan, from Mon 14 Dec: day 8 is Wed 23 Dec, day 13 Thu 31 Dec, day 18 Fri 8 Jan, day 19 Mon 11 Jan, day 33 Fri 29 Jan.

| # | Slice | Runs (working days) | Days (build + reviews) | For the founder's own accounts | To open to others |
|---|---|---|---|---|---|
| 0 | Platform paperwork (founder's hands) and two small changes | Now, this week | His time: about an hour of clicks | (the paperwork itself) | Question 1 for Meta |
| 1 | Image base, with Bluesky's images (13 Dec, 40) and the editor built for the end state (13 Dec, 43) | In build since 13 Dec (#152 and #159); days 1 to 8, to about 23 Dec | 7 to 9 (5 to 7, a network day for Bluesky, 1 to 1.5 for the whole editor design with its emoji button, 13 Dec, 46 and 48; tight at 9) | R2 turned on (founder) | (Bluesky is open) |
| 2 | Images on the other live networks: A Mastodon; B X and LinkedIn; C Telegram, Discord and Threads | After slice 1; days 9 to 13, to about 31 Dec | 5 working days (about 6 network days) | Threads: its keys on the hosted copy | Threads: Business Verification, then App Review |
| 3 | Video base | After slice 1, beside slice 2; days 9 to 13 | 5 | FFmpeg measured on a real phone clip (13 Dec, 12) | (none) |
| 4 | Video on each live network | After slice 3; days 14 to 17, to about 7 Jan | 4 working days (4 to 12 network days) | Slice 3 | (as each network) |
| 5 | YouTube | After slice 3; days 14 to 17 | 4 | Google's project published with the upload scope: an "unverified app" screen, 100 new users | Google's sensitive-scope check |
| 6 | TikTok | After slice 3; days 14 to 19, to about 11 Jan | 6 | A sandbox app; whether it can post even privately is not confirmed (below) | App review, then the Direct Post audit |
| 7 | Instagram (photos and carousels after slice 1, Reels after slice 3) | After slice 3; days 14 to 17 | 4 | Instagram on a new Meta app, Standard Access; a Business or Creator account | Business Verification, then App Review |

About 37 to 45 session-days in all (8 + 6 + 5 + 4 to 12 + 4 + 6 + 4, not counting each slice's research, connected-pieces approval and wrap-up); with slice 1 alone first, then slices 2 and 3 together, then slices 4 to 7 together, about **19 working days: built around Mon 11 Jan**, leaving 14 working days to 29 Jan for live checks, fixes and the platforms' answers. Results comes after video, then AI drafting (13 Dec, 44). A slice that spills past launch comes before Results (Claude's reading, to confirm).

**What "your own accounts first" costs, per platform** (from the facts sheets):

- **TikTok:** before the audit every post is private (`SELF_ONLY`), the account must be set to private when posting, and the sandbox gives no public posting (`5-tiktok.md`, 7); whether a sandbox app can post at all, even privately, is not stated (the sheet says an app must be approved for `video.publish`), so the founder's sandbox app tries it first. The account must be private again before each next post, or TikTok answers 403. The founder makes each post public by hand in TikTok (account public, then the post set to "Everyone"). A private post has no public post id, so a post is followed by its `publish_id` status; a lost reply to the first call cannot be checked and goes to the person (`5-tiktok.md`, 5). Whether the inbox (`MEDIA_UPLOAD`) mode escapes these limits is not confirmed (Not confirmed 2); the TikTok slice's research tries it.
- **YouTube:** while Google's project is in Testing a refresh token lasts 7 days, so the founder reconnects weekly; published with the scopes but unverified, he sees an "unverified app" screen and the project is capped at 100 new users (`6-youtube.md`, 3). Uploads may be public (2 Nov 2026). Adding the YouTube scopes to the same project as Sign in with Google: whether the sign-in screen then shows the unverified warning to everyone signing in is not confirmed, so, Claude's call: YouTube gets its own Google Cloud project for posting (as X and LinkedIn have their own posting apps), brand-verified now, with the scopes added only when the YouTube slice starts. It is the only project that enables the YouTube API, so YouTube's "exactly one API Project for each API Client" holds (`6-youtube.md`, 165; the section itself not read).
- **Instagram:** Standard Access, the founder's account added in the App Dashboard; not confirmed until the first live try, and a use case cannot be removed once added, so it is tried on a new app first (`4-instagram.md`).
- **Threads:** tester mode, as since 29 Nov; the audit's Threads fix merged in #150.

**Switches:** each new network is behind its own `*_OFFERED` switch, as Telegram and Discord were, and video behind one switch for all networks; names in each slice's brief. Those switches are global (`apps/api/src/networks/networks.ts`), so once sign-ups open they cannot keep a network in review to the founder alone. Decided 14 Dec (Register 14 Dec, networks 2): every network still in review gets a gate per account, so others never see a Connect that fails. Without it, Meta and TikTok refuse anyone not a tester or target account at their own page, and YouTube lets anyone in (up to 100 new users, behind an "unverified app" screen).

**Risks, and what gives first:**

- **The same weeks hold other launch work:** checkout and go-live, the assistant tests, the repo cutover (week of 21 Dec), the soak and restore drill, and Show HN itself. Four to six media sessions at once also means more reviews and more merges for the founder.
- **Shared files merge one at a time:** each slice's migration (`packages/db`) is regenerated on top of the last one merged; `rules.ts`, `docs/connectors.md`, `site-networks.ts` and the privacy page take one pull request at a time.
- **Founder time:** about 15 live checks (his Allow and a yes to each delete, roughly 20 minutes each), the paperwork in slice 0, and later the platforms' demo videos. Over 24 Dec to 1 Jan live checks may wait for him.
- **Platforms:** the TikTok, YouTube and Instagram limits above; any platform step that takes longer than its page says.
- **A spilled slice and the 30-day notice:** once real accounts exist (from 1 Feb), a change that affects data needs the privacy page's 30-day email. So each network's privacy and deletion lines land before 1 Feb, even if its slice spills, as Threads' did before Threads opened.
- **Holidays and slack:** slices 2 and 3 run exactly 24 to 31 Dec; slices 4 to 7 wait for slice 3, so if the founder is away then, "built around 11 Jan" moves to about 15 Jan. Day 19 is the Monday of Show HN week (day 20 if slice 1 takes 9 days): no slack before Show HN, 14 working days before 29 Jan.
- **Hosting cost:** FFmpeg runs on the worker, a Render `starter` service today (`3-video.md`); if a measured phone clip needs a larger plan, its cost comes to the founder in the video base's brief.
- **Cut order** (Claude's reading, to confirm), if the 29 Jan line is at risk, the first to move after launch behind its switch: Instagram, then TikTok, then video on the live networks, then YouTube. Images do not slip. The founder is told the day a slice is known to miss.

## Slice 0: now

- **Founder's hands** (smallest steps first, in the session's notes, since they name accounts), all needed sooner since 13 Dec, 44: a Google Cloud project for YouTube posting, brand-verified (Google's table: 2 to 3 business days), with its return address listed; a TikTok developer account with its app in sandbox and his account as a target account; Instagram on a new Meta app for his own account, which needs his Instagram account switched to Business or Creator. Meta's Business Verification waits on question 1, needed only to open to others.
- **`write:media` on Mastodon now,** while only test accounts are connected: one line in `MASTODON_SCOPES` plus the `scopes` column the Mastodon base card (Task Board 44.883) already plans, so servers register again before real people connect. Later it would force every person to reconnect.
- **X's image price** (Register 13 Dec, 13): one test post, after the founder's yes to it (the script is in #152).

## Slice 1: the image base (one pull request)

What a person can do: add images to a draft, with a description on each, choose which images go to a network that takes fewer than the draft has (or none), see them in every network's preview, and schedule; the post goes out once with its images on Bluesky (13 Dec, 40), or fails and says which image and why. A network whose images are not built yet is left out of a post with images, with "Post on {network} without images" as the fix. The composer is built to the editor design for the end state (13 Dec, 43; `docs/research/2026-12-14-editor/`, "What slice 1 builds").

**Data, in plain words (names from `packages/db/CLAUDE.md`):**

| Table or column | Holds |
|---|---|
| `media` | One file a person uploaded: `account_id`, `kind` (`image`, later `video`), `content_type` (from the file's first bytes, not the browser's header), `bytes`, `width`, `height`, `etag` (R2's, stored when the upload is checked), `storage_key`, `uploaded_at` (set once checked; empty while an upload is open), `created_at`, `deleted_at`. Row-level security on |
| `draft_media` | The files a draft carries, in order: `draft_id`, `media_id`, `position`, `alt_text`. Reached through its draft |
| `draft_media_choices` | Per network, from the editor design: `draft_id`, `network`, `mode` (`first`, `chosen` or `none`, as in the editor design, #156, and #159). No row means `first`: the first images up to the network's count. Reached through its draft |
| `draft_media_networks` | The ticked images, read only when the mode is `chosen`: `draft_id`, `network`, `media_id` |
| `post_media` | The files a post goes out with, copied at approval as `posts.text` is: `post_id`, `media_id`, `position`, `alt_text` |
| `post_media.network_media_id`, `post_media.network_media_saved_at` | What the network called the upload (X's `media_id`, LinkedIn's image URN; Bluesky's blob reference kept as JSON) and when, saved before the create, as `posts.post_key` is |

API: `POST /api/media` (a presigned PUT valid 15 minutes, for one `content_type`), `POST /api/media/:id/done` (the API reads the object from R2, checks its first bytes, size and shape, stores its `etag`, and deletes it if refused), `DELETE /api/media/:id`; drafts and posts answer `media: [{id, url, altText, width, height}]`. An upload never finished is removed by the sweep after a day.

**Converting** (Register 13 Dec, 12 and 30 to 32): on the worker at `/done`, with sharp and heic-decode: one stored file per image (JPEG, PNG when see-through), upright, longest side 4,096 px, place data and every tag removed; the original is not kept. A HEIC over 12 megapixels is refused with words on how to export it smaller. Each network's own size cap is applied in `prepare`. Storage is reached with aws4fetch, through one module.

**Rules, each with a test against real Postgres:**

- **What runs before arm, per network.** The R2 read, the first-byte and `etag` check and every upload that is separate from the create run inside `prepare` (after the claim, before arm), as Bluesky's preview image does today (`apps/api/src/publisher.ts:133-176`): Bluesky, Mastodon, X, LinkedIn. For Telegram and Discord the bytes travel in the create itself, after arm; their checks stay what they are today (Telegram's and Discord's settle-by-the-person path). For Threads and Instagram the network fetches by address inside its container step, before arm. For YouTube the upload is the create: the session address is saved before the bytes and its status is asked after a lost reply (`6-youtube.md`, 7).
- **A saved upload is reused only while fresh.** A retry reuses `network_media_id` within the network's stated lifetime (X 24 hours, Mastodon 1 day, Threads' container 24 hours); where none is stated (Bluesky, LinkedIn) it uploads again. A create refused for a stale or unknown media id is classed as not sent, never refused: the ids are cleared and the next try uploads again. Test: a lost create after the uploads, retried, sends one post with its images; a stale id answer leads to one new upload and one post.
- **The file the post sends is the file that was checked.** The worker compares the object's `etag` and size with `media` before upload; a mismatch or a missing object fails the post in words before any network call ("An image in this post changed or is gone. Nothing was posted.").
- **Read-back with images matches the images too.** A post is found by its words and its image count (and, where the network answers it, each image's alt text); an image-only post on a network checked by words is checked by the person. Test per network.
- **Deletes never race a post.** `DELETE /api/media` and the sweep delete only with a conditional update that finds no draft, scheduled, on-hold, publishing, checking or failed post using the file; a test races Delete against Schedule and the claim. `delete-account` writes the account's storage keys to a deletion list in the same transaction, and a job deletes those objects after it commits.
- **The clocks.** Builtiz sets its own caps below the networks' (for example, at most 10 images and 25 MB each in slice 1), streams from R2 instead of reading into memory (the guarded client reads 1 MB by default), and measures the worst case: 10 images of the cap on X, LinkedIn and Discord, and a Threads carousel inside its 120-second wait, against `prepare`'s clocks and the 300-second ceiling.
- **"Schedule again" with images** (from the 13 Dec exactly-once audit, which found that Schedule again writes a new row with a fresh `post_key` and `attempts` 0, so no read runs before the send): a post failed as not found after a check, or one stored but answered "limited", must be read once before its images go out again, or the new row can post twice. The brief carries the audit's lower item 5 and its Threads finding as tests for image posts.
- **Image descriptions** (alt text) are offered on every image and never cut. One too long for a network leaves that network out, with "Shorten" as the fix, and the others still post; the API refuses only a description longer than the longest limit of any network. An empty one is allowed where the network allows it (editor design, #156, `docs/research/2026-12-14-editor/design.md`, "The image sheet"; Register 13 Dec, 47). Previews draw the images for every live network.
- **Files stay only while needed** (Register 13 Dec, 14): a sweep deletes files no draft or waiting post uses after the chosen time; R2's own lifecycle rules (deletion "typically within 24 hours", by key prefix only) only clean unfinished uploads.
- **Where files sit:** a private R2 bucket in the `us` jurisdiction (fixed at creation), and a second for the nightly copy (13 Dec, 14). A network that fetches by address gets the file from Builtiz's own API at a random temporary address, only while the post sends (13 Dec, 33); that is built with the Threads image work in slice 2, session C, not here.

**Expected pieces, in this slice:** reorder by dragging and by keyboard, per-network image choice, a link preview dropped when images are attached (networks show one or the other), Telegram's 1,024-character caption limit with images (against 4,096 for text) counted in the composer, X's one GIF that cannot sit with photos. **Later, with reasons:** cropping to a network's shape (Instagram's 4:5 to 1.91:1) waits for Instagram; an assistant attaching files through the MCP tools waits for a file upload tool and its own Register row.

**Connected pieces for the founder to approve before the build** (CLAUDE.md, "Connected pieces"):

- The privacy policy: "what Builtiz keeps" names images and their descriptions; a Cloudflare R2 row in the services table, in the United States; the X block's "uploads none yet" line; how long files stay. Approved 13 Dec (Register 13 Dec, 30). Today only test and the owner's accounts exist; once real accounts exist, each change that affects data gets its 30-day email.
- The deletion page: files go within 7 days.
- `docs/backup-and-restore.md`: what protects files: the nightly copy kept 7 days (13 Dec, 14).
- The self-host guide (`README.md`, `.env.example`) and `render.yaml`: the storage values (`STORAGE_ENDPOINT`, `STORAGE_BUCKET`, `STORAGE_BACKUP_BUCKET`, `STORAGE_REGION`, the access key id and secret), and a copy without them runs text only.
- `apps/web/lib/site-networks.ts`: "It does not post images or videos." changes for Bluesky in this slice and for each other network in its slice-2 pull request.
- `apps/web/lib/site-claims.ts`, `README.md`, `apps/web/PRODUCT.md`: images listed once live.
- The MCP tools: unchanged in this slice; an assistant's draft shows the person's images only after the person adds them.
- Pricing: no line; 13 Dec, 14 set no storage limit per plan.

## Slice 2: images on each live network (three sessions in parallel)

Slice 1 lands everything shared: the contract (`Content` gains `media`), the shared suite's image cases and the stand-ins' image endpoints (`packages/connectors/src/testing/index.ts`), the root `rules.ts` and `rules-shape.ts` fields for images, the preview and the privacy page, plus Bluesky end to end. Each session then touches its own connector folder, its own `rules.ts` row and tests, its own section of `docs/connectors.md` and its own row in `site-networks.ts`. The founder accepts conflicts that can be resolved; those two shared docs are the only expected ones.

| Session | Networks | Notes from the facts |
|---|---|---|
| A | Mastodon (Bluesky is in slice 1, 13 Dec, 40) | `write:media` from slice 0; HEIC refused since 5.0.1; processed at once since 4.0 |
| B | X, LinkedIn | X: 20 photos or 1 GIF, 5 MB, alt text by a separate call at $0.005 (the 13 Dec, 13 test post settles the post price). LinkedIn: `w_member_social` suffices, but it cannot read an image's processing state, so the create waits a fixed, measured time |
| C | Telegram, Discord, Threads | Telegram: an album comes back as several messages, each with its own id. Discord: 10 files, 20 MiB. Threads fetches from Builtiz's API at a temporary address (13 Dec, 33), built here; its live check stays in tester mode |

Each ends with its live check on the real network, as every network did. The audit's Threads fix (re-read the container when Threads answers "limited") merged in #150, and 13 Dec, 36 settles what such a post shows.

## Slice 3: the video base

The same tables (`media.kind = 'video'`, with `duration_ms`), multipart upload to R2 from the browser, each chosen network's size and length checked before Schedule (Telegram's 50 MB and Discord's 20 MiB rule out a 60-second phone clip by size), processing states the person sees ("X is processing your video"), and video uploads measured against the 300-second job ceiling: a long upload runs as its own job before the post's claim, with the post's claim waiting for it, if the measurement says so. Converting (13 Dec, 12): FFmpeg in its own queue, after a real phone clip is measured.

## Slice 4: video on each live network

Bluesky (its video service and daily per-account limits), Mastodon (async, 99 MiB on mastodon.social), X (chunked, 512 MB), LinkedIn (4 MiB parts), Threads (fetched by address). The same three sessions as slice 2.

## Slices 5 to 7: the new networks

**Researched 14 Dec:** the briefs are in `docs/research/2026-12-14-yt-tiktok-ig/` (`youtube.md`, `tiktok.md`, `instagram.md`, `shared.md`, and three founder questions in `questions.md`). Where they differ from this plan, the briefs win: TikTok sends video by address too, not as bytes (TikTok's guidelines: "If video resources are already on API Clients' servers, do not use FILE_UPLOAD"; this also changes "TikTok video can be sent as bytes" under the plan's risks); TikTok's screen rules are counted as 14 top-level rules, not 16; a new Meta app may not be able to use Instagram's own sign-in, and the founder chose Unified Login on a new app owned by a business portfolio (Register 14 Dec, networks 1); Instagram carousels stay at 10 until 20 is proven live, and the JPEG is made when the post sends, not at upload; YouTube uploads at the post's time, not early with YouTube's own scheduling; TikTok's app review is asked for the day its live check passes, no fixed date (Register 14 Dec, networks 3). The gate per account in "Switches" above is decided: yes, for YouTube, TikTok, Instagram and Threads (Register 14 Dec, networks 2).

Each is a connector on the shared base with its own stand-in, live check, network page, `/networks` row, privacy and deletion lines, and its own Register row; each opens on the site only once its platform lets the public use it.

- **YouTube (slice 5):** resumable upload with the session address saved first; the uploads playlist read back (1 unit) to check a lost reply; `youtube.upload` plus `youtube.readonly`; title (100 characters), description, privacy (public, unlisted, private), "made for kids" asked of the person (not required by the API, but the channel owner is legally responsible for it), the YouTube terms and Google privacy links beside the connect and upload buttons, a revoke link, and YouTube's data rules (data refreshed or deleted within 30 days, deleted when access is revoked). Until Google's check passes: an "unverified app" screen and at most 100 new users. 100 uploads a day for all of Builtiz until the quota audit; a held-network message covers the 101st. The sensitive-scope check starts the day the demo exists.
- **TikTok (slice 6):** Direct Post with the 16 screen rules, settled against scheduling and assistants first (above); photos (up to 35, fetched from Builtiz's API at a temporary address whose prefix is proved to TikTok) and video; the status read by `publish_id` until done (it works for private posts; only a lost reply to the first call cannot be checked, and goes to the person); private-only, 5 posters a day and private accounts until the audit, said on the screen; TikTok's terms III.3(c) on commercial use read again with the slice.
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

GIFs beyond X's rule, with its own research. The composer is designed (13 Dec, 43) and the converting libraries are chosen (13 Dec, 30).
