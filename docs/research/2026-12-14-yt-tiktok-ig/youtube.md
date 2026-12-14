# YouTube (slice 5): the brief

As of 14 Dec 2026. Research and brief only; the build starts the day the video base (slice 3) merges. Facts and sources: `docs/research/2026-12-14-media-and-networks/6-youtube.md` (13 Dec) and its "Closed 14 Dec" section (Google's pages read 13 to 14 Dec 2026). What all three new networks share (the registry, the gate per account, the sign-in path, long uploads and the claim) is in `shared.md`. **Unverified** marks a fact no page states; **inference** marks a reading of pages that do not say it outright.

## 1. What a person can do when it is done

Connect their YouTube channel in Settings › Social accounts, add one video to a draft, fill YouTube's tab (video title, who can see it, made for kids), and schedule it with the other networks. At the time, Builtiz uploads the video to their channel once, or fails and says why. The post shows "YouTube is processing your video" until YouTube says it is ready, then links to it. An AI assistant can draft a YouTube post and schedule it after the person's yes, as on other networks, once the person has filled YouTube's fields in Builtiz.

A Short is not a separate kind: YouTube makes a video a Short by itself when it is square or vertical and up to three minutes long (YouTube Help, "Understand three-minute YouTube Shorts"). The YouTube tab says "Posts as a Short" when the video fits, so the person is not surprised.

## 2. The upload, and why at the post's time (a decision, with evidence)

**Chosen: upload at the post's time,** in the post's own job, as every network posts today. One resumable session: `POST https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status` with the details, then one `PUT` of the bytes to the session address (`Location`). Sending in chunks is "rarely necessary and is actually discouraged" (Resumable uploads guide); the bytes stream from R2 (plan.md, slice 1, "The clocks").

**Weighed and not chosen: upload early as private with `status.publishAt`,** so YouTube itself makes the video public at the time (Hootsuite's "Schedule to go Public" reads like this; a claim, not read on its own help pages). Evidence against, each from Google's pages (Closed 14 Dec, 6):
- `publishAt` "can be set only if the video's privacy status is private", and the scheduled change is "the same as of changing the video's privacyStatus from private to public": a scheduled video can only become **public**, never unlisted, so "Unlisted at 9:00" would be impossible.
- Unscheduling, moving the time or changing the words after the early upload needs `videos.update` or `videos.delete` (50 units each from the 10,000 daily) and the broader `youtube` or `youtube.force-ssl` permission; `youtube.upload` cannot do either. The person would see a private video on their channel days before the time, and a cancel would leave it there.
- "If your account has a Community Guidelines strike, your scheduled video won't publish during the penalty period" (YouTube Help): the post would read "posted" in Builtiz while YouTube holds it private.

What would change it: the video base measuring that a typical file cannot upload inside the job's clocks. Then the upload runs as its own job before the claim, as the video base decides (plan.md, slice 3), still uploading at the post's time.

## 3. Exactly once

The claim stays the only gate: no call to YouTube before the post's conditional claim (`CLAUDE.md`). YouTube has no key against a second upload (no idempotency key on `videos.insert`, the resumable guide or the errors page, re-read 14 Dec). So:

| Moment | What a lost answer means | What Builtiz does |
|---|---|---|
| The session `POST` | The start answers 200 with only a session address and no body; the video id first arrives with the final 201 (Resumable uploads guide, steps 2 and 3). **Inference** (Drive and Cloud Storage say so of their own uploads): no video exists before the bytes finish | `not_sent`: a new session on the next try. Test: a lost start, retried, uploads once |
| Between the two calls | — | The session address is saved, encrypted, in `posts.upload_session_url` **before** the `PUT`, as `posts.post_key` is saved before a create today |
| The bytes `PUT` | Unknown: the upload may have finished | `unknown`, then the check: an empty `PUT` to the saved address with `Content-Range: bytes */TOTAL`. "If the upload already completed, regardless of whether it succeeded or failed, the API will return the same response that it sent when the upload originally completed" (guide, step 4.1): 201 with the video means posted; `308` means the session is alive and the bytes are not all in: Builtiz **resumes the same saved session** from the byte its `Range` answer names, never opens a new one (an older `PUT` still streaming, or a finishing upload, could then make a second video; one session can only ever make one). A new session only after a 404 and a read that finds nothing (next row) |
| The session has expired | 404 ("you will need to start a new resumable upload"); lifetime not stated for YouTube (one week for Drive and Cloud Storage; inference only) | Read the channel's uploads by words (below); found means posted. Not found goes **to the person** (`cannot_check`) ("It's on YouTube" / "It's not there"), as LinkedIn's and TikTok's do, never absent: the session's lifetime and whether the owner's list shows a private upload at once are both unproven. Once the live check proves both, not found after the session's time may become absent |

**Resuming is a send, not a read:** it runs in the post's own publish job, under its claim, in the long-upload shape the video base sets (`shared.md`, 4). A session still answering 308 when Checking's 24 hours end goes to the person; never a new session while the old one has not answered 404.

**Read-back by words** (`check: 'words'`, as X and Mastodon): `channels.list?mine=true&part=contentDetails` gives the uploads playlist once at connect (stored in the account's secrets row, 1 unit); `playlistItems.list` (1 unit) lists the newest uploads with their title and description; the owner sees private and unlisted ones with their real titles (**inference** from "For private videos that aren't accessible to the caller" being the only masking rule). A match is the same title and description, uploaded at or after the post's time. `findPostByWords` takes `text, sentAfter, imageCount` (`packages/connectors/src/contract.ts`); `PostLookup` carries no title, so the build adds the post's network details to it (a small contract change, named here). A read that finds nothing answers `cannot_check`, which already sends the post to the person. Whether a video still processing is listed at once is **unverified**: the live check measures it, and until then a not-yet-listed video within 10 minutes is "check again", never "absent" (as Threads does). The same read is `findPostByWords` for a post restored from a backup (`docs/connectors.md`, "A post with no key, after a restore").

Tests (real Postgres, the shared suite's cases plus): a lost start retried uploads once; a lost `PUT` settled by the session check (201 → posted; 308 → the same session resumed, one video; 404 → read by words, not found → the person asked); a post found among uploads by its title after a restore; the session address never written to a log, an answer or the database in plain text.

## 4. After the upload: processing and its words

The 201 carries the video. YouTube then processes it: `status.uploadStatus` (`uploaded`, `processed`, `failed`, `rejected`, `deleted`) and `processingDetails.processingStatus` (`processing`, `succeeded`, `failed`, `terminated`), with `failureReason` and `rejectionReason` values listed in full (Closed 14 Dec, 7). The post is **posted** at the 201 (the video exists on the channel; YouTube may still reject it, as any network may take a post down). A follow-up job reads `videos.list?id=…&part=status,processingDetails` (1 unit) every minute for up to an hour; the post's row says "YouTube is processing your video" meanwhile, then links to the video. A rejection shows on the post in words, never YouTube's code: "YouTube rejected this video: it is too long for your channel." (`length`), "…: YouTube found it is a copy of one already uploaded." (`duplicate`), "…: a copyright claim." (`copyright`, `claim`), and a general line for the rest. A video too long for an unverified channel gets no error at upload; it shows as rejected with `length` afterwards (**inference**: no length error is listed for `videos.insert`). So the composer checks length first: Builtiz reads `status.longUploadsStatus` at connect (`channels.list?mine=true&part=status`, owner only) and a video over 15 minutes on a channel that is not `allowed` is a left-out reason: "YouTube lets this channel post videos up to 15 minutes. Verify the channel at youtube.com/verify to post longer ones."

**The cover (thumbnail):** from the editor design's cover choice (`draft_media_choices.cover_media_id` or `cover_at_ms`). `thumbnails.set` can be called "only after the video finishes processing" and costs 50 units; custom thumbnails need a phone-verified channel (YouTube Help, feature access, "Intermediate"), so it may answer 403. It runs in the same follow-up job after `succeeded`; a refusal leaves the video posted with a note on the post: "YouTube kept its own cover: custom covers need a verified channel." Never a failed post.

## 5. Quota and limits

- **100 uploads a day for the whole project**, 1 unit each, from their own bucket; reads come from the 10,000 units (Closed 14 Dec, 1). The 101st upload of a Pacific day is answered `quotaExceeded`: the post is `held_by_builtiz` until midnight Pacific (`held_networks`), and the owner is told once, as X's credit is today. A post never fails for Builtiz's quota.
- **The channel's own daily limit** (`uploadLimitExceeded`, size "may vary by country/region or channel history"): `limited` for 24 hours, then tried again; the person sees "YouTube's daily upload limit for this channel was reached. Builtiz tries again in 24 hours." Unverified channels have a lower one (feature access page).
- Each read is 1 unit; a post costs about 1 upload plus 2 to 62 reads (the processing reads). 100 posts a day stay far under 10,000 units.
- A new session almost surely counts as one more upload ("All API requests, including invalid requests, incur a quota cost of at least one point", quota page); with the 308 rule above a new session comes only after a 404, so this is rare. The live check counts the quota before and after.
- **Asking for more:** the YouTube audit form, once uploads near 100 a day; it needs the privacy and upload screenshots listed in `6-youtube.md`, 2. Not before Google's sign-in check passes.

## 6. Sign-in, the separate project, and tokens

**The separate posting project** (decided by Claude on 13 Dec, founder prompt sent): checked against YouTube's own rule on 14 Dec. Developer Policies III.D.1.c: "you must create exactly one (1) API Project for that API Client". The policies guide bans extra projects only "to artificially acquire more API quota (aka "sharding")" and allows "a separate API Project for each different use case". The sign-in project uses no YouTube API, so Builtiz still has exactly one YouTube project (**inference**; no page addresses the case). Three further facts now favour the split:
- "Revocation removes all OAuth 2.0 scopes previously granted to a project" (OAuth for web server apps): in one shared project, Disconnect YouTube (which must revoke at once, Developer Policies) would also drop the person's Google sign-in.
- Running out of the 100 new users before verification can "cause Google sign-in to be disabled" (OAuth verification FAQ).
- Google's demo video "must include all OAuth clients that you assigned to this project" (Manage App Data Access).

**The sign-in:** Google's page with `youtube.upload` and `youtube.readonly`, `access_type=offline` and `prompt=consent` (so a refresh token is always given), PKCE (Google's web-server flow documents `code_challenge`; **unverified** in this research, confirmed in the build). A person may tick one permission and not the other ("users may not grant your app access to all of them"): Builtiz reads the granted list and refuses a connect that lacks either, in words: "Builtiz needs both YouTube permissions: to upload your videos and to see your channel. Connect again and leave both ticked." `channels.list?mine=true` names the channel (`networkAccountId` its id, `handle` its custom URL, `name` its title, the picture its thumbnail). A brand channel is picked on Google's own account chooser; one channel per connect, and a second connect adds a second channel.

**Tokens:** access tokens last an hour; Builtiz renews quietly (`renewal: 'builtiz'`) from the refresh token. A refresh token stops when "not used for six months", when the person revokes, or past "100 refresh tokens per Google Account per OAuth 2.0 client ID". In **Testing** a refresh token expires in 7 days. For a project **In production but not verified** (the founder's prompt publishes it), no page states either way (**unverified**): the live check renews after 8 days to learn it. If it does expire, the account shows the week-ahead reminder as LinkedIn's does (`signInDays`), and the founder reconnects weekly until Google's check passes.

**Before Google's check passes:** the person sees Google's "unverified app" screen (Builtiz says so on the tile before Connect: "Google will warn that Builtiz is not verified yet. Press Advanced, then the link to go on to Builtiz." Google's exact link words are **unverified**: the build quotes them as Google shows them, `docs/ui-copy.md` rule 11); the project may take "100 new users in total", for its whole life ("cannot be reset or changed"). The gate per account (`shared.md`, 2) keeps everyone but the founder and named testers away from it. **Personal mode** ("not subject to the OAuth user cap or 7-day test user token expiration, and do not display the unverified app screen", only for "the single Google Account that created the application") is the best path for a self-hosted copy: the self-host guide says so.

**Disconnect:** revokes the token at `https://oauth2.googleapis.com/revoke` at once and deletes what Builtiz keeps about the channel within 7 days (Developer Policies); the Settings row also links Google's own page (https://myaccount.google.com/permissions) for removing Builtiz there.

## 7. Data, in plain words (names chosen by the naming rules)

| Table or column | Holds |
|---|---|
| `draft_network_details` (new, from the editor design) | `draft_id`, `network`, `details` JSON, `chosen_at`, `chosen_by_user_id`. YouTube's shape: `video_title` (up to 100 characters, no `<` or `>`), `visibility` (`public`, `unlisted`, `private`), `made_for_kids` (`true`, `false`; no default), `made_with_ai` (`false` by default; YouTube's "altered or synthetic content" label, `status.containsSyntheticMedia`) |
| `posts.network_details` (new, JSON) | The same details copied at approval, as `posts.text` is: a post goes out with what the person agreed to |
| `posts.upload_session_url` (new, encrypted with the token keys) | The resumable session address, saved before the bytes are sent; cleared once the post is settled. It is a capability (anyone holding it can send bytes into that session), so it is never logged or answered. Why not `post_media.network_media_id` (a network's upload handle saved before the create, `SavedUpload` in the contract): that one is a media id, kept and reused; this is a secret address, encrypted and cleared. The build checks the two stay one idea each |
| `social_account_secrets` | The tokens, the uploads playlist id and `longUploadsStatus`, as other networks keep their extras |

The description is the post's words (the draft's shared words or YouTube's own version, `draft_versions`). Its limit is counted in **UTF-8 bytes**, 5,000: two Google pages say characters, the Required Minimum Functionality page says "YouTube returns an error if the value exceeds 5000 bytes" (Closed 14 Dec, 12). Developer Policies forbid a shorter limit than YouTube's; counting bytes is YouTube's own error line, so it is not shorter. The live check sends 2,600 two-byte characters (5,200 bytes) to settle it. Tags, category, playlists and paid product placement are later (none is required; the editor design lists the three fields above).

Routes: no new route. The fields travel on the existing draft routes (`networkDetails` in the draft's body and answer); the API refuses a YouTube post whose `made_for_kids` or `visibility` is not chosen, in words.

## 8. What YouTube requires on Builtiz's screens (Developer Policies, ToS, RMF)

- Title, description and privacy settable by the person ("Required"); the person can "select and deselect the platforms": the composer's network chips.
- Beside the Schedule button while YouTube is chosen: "By scheduling, you confirm this video follows the YouTube Terms of Service and Community Guidelines. Do not upload anyone else's copyrighted or private content." with the link to https://www.youtube.com/t/terms (ToS 9.1 asks for "By clicking 'upload,' you certify…"; the words are fitted to Builtiz's button and must keep the meaning: **to check with Google's reviewer**, a line in the sensitive-scope submission).
- Express consent before each upload: pressing Schedule (or Post now) in Builtiz's own check, after the fields are chosen, is the consent for that one upload (**inference**: no Google page defines consent for an upload scheduled ahead; the rule is "the user's prior specific and express consent").
- Made for kids asked on every video, with no default (the channel owner's legal duty, YouTube Help on COPPA).
- The YouTube logo, where used, links to YouTube and is never the most prominent thing on a page; the app's name never contains "YouTube" (Branding Guidelines, old, 2025-08-20; audit form).

## 9. Stress cases

- A video over 15 minutes on a channel without long uploads: left out before Schedule, with the verify link.
- A 2 GB video: within YouTube's 256 GiB; the video base's own cap applies first.
- The person ticks only one permission: refused at connect, in words.
- The 101st upload of the day: held, owner told, never failed.
- The channel's own limit: limited 24 hours.
- The connection lost mid-bytes, the worker killed mid-upload: the session check settles it; never a second video.
- Description of 5,000 characters in a script that takes 2 bytes each: refused by the composer's byte count, with "Shorten".
- Rejected as duplicate or copyright after upload: posted, then the rejection on the post in words.
- Two channels connected: each its own account; YouTube's fields are per draft and the same for both (one account per post is not needed, unlike TikTok, because YouTube's fields are not per account).
- A brand channel managed by someone else: Buffer says it cannot connect a channel where the person is "only a Brand Account manager" (a claim); Google's chooser lists brand accounts the person manages: the live check tries it if a second channel exists.
- Disconnect while a post is uploading: the claim and the in-progress upload finish; Disconnect revokes after (as today, Disconnect refuses while a post is publishing).

## 10. Connected pieces (for the founder to approve before the build)

1. **Privacy page, a YouTube section** (Google's check reads it): what Builtiz keeps (channel id, title, picture, the tokens, the uploads it made), that it uses the YouTube API Services, links to YouTube's Terms (https://www.youtube.com/t/terms) and Google's Privacy Policy (https://policies.google.com/privacy), how to revoke at Google's security settings page (https://security.google.com/settings/security/permissions), deletion within 7 days of a disconnect and 30 days of a revoke at Google, data refreshed or deleted every 30 days. And the terms page: using Builtiz with YouTube means agreeing to YouTube's Terms (Developer Policies).
2. **The deletion page:** YouTube's line (in Builtiz first, then Google's permissions page).
3. **`apps/web/lib/site-networks.ts`:** YouTube's network page and `/networks` row, "built and opens soon" until Google's check passes; `site-claims.ts`, `README.md`, `apps/web/PRODUCT.md` once live.
4. **The MCP tools:** `preview_post` counts YouTube's description; `create_draft` and `update_draft` take a YouTube video title, visibility and made for kids? **No:** the editor design keeps a network's fields chosen by the person on Builtiz's own screen for TikTok only; for YouTube an assistant may fill the title and visibility, but **made for kids is asked of the person** (legal duty). Recommendation: the tools take `video_title` and `visibility` for YouTube, never `made_for_kids`; a YouTube post without it waits in Approvals with "Choose made for kids for YouTube". (A product stance: in the questions only if the founder wants it otherwise; recorded here as Claude's call, by the slice recipe's "small things now".)
5. **Self-host guide, `.env.example`, `render.yaml`:** `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_OFFERED`, `YOUTUBE_ACCOUNTS`; Personal mode for a one-person copy.
6. **Words with "channel":** `docs/ui-copy.md` and `scripts/check-copy.mjs` (`NETWORK_PLACE_WORDS`) allow "channel" only beside Discord and Telegram. The build adds YouTube to that list and to the glossary, or `pnpm check:copy` fails on this brief's words.
7. **Platform steps for the founder** (the prompts, in the session notes): add the two scopes to the posting project when the build starts; the sensitive-scope submission with a demo video of connect, fields and an upload (Claude writes the justification and the script); the YouTube audit form later.

## 11. Sandbox and live checks

YouTube has no sandbox. A stand-in (`packages/connectors/src/testing/youtube-stand-in.ts`) plays the session start, the bytes, the status check (201 again, 308, 404), the uploads playlist, the processing states and every error above. `youtube-live-check` on the founder's channel, with his Allow and a yes to each upload (each video is set unlisted and he deletes it by hand, since Builtiz asks for no delete permission):
1. Reads only: granted permissions, the channel, `longUploadsStatus`, the uploads playlist, the quota before.
2. `--post`: uploads a 10-second unlisted test video; reads the session status after the 201 (expects the same 201); lists uploads at once and every 10 seconds until the video shows (measures the delay); reads processing to `succeeded`; sets a cover; reads the quota after (does the status check cost an upload?).
3. `--description-bytes`: the 5,200-byte description, expecting `invalidDescription`.
4. `--renew` after 8 days: does an In production, unverified project's refresh token still renew?

## 12. Days

4 working days, as plan.md says, on top of the video base: connector and stand-in 1.5, the follow-up processing job and thumbnail 0.5, the fields in the composer and API 1, the gate per account (shared, done once by whichever slice is first) 0.5, live check and reviews 0.5. Google's sensitive-scope check runs after, on its own clock ("up to 10 days").
