# TikTok (slice 6): the brief

As of 14 Dec 2026. Research and brief only; the build starts the day the video base (slice 3) merges. Facts and sources: `docs/research/2026-12-14-media-and-networks/5-tiktok.md` (13 Dec, mostly a fetch tool's summaries) and its "Closed 14 Dec" section, where every line is now TikTok's own wording, read raw from developers.tiktok.com (pages dated 25 Nov to 7 Dec 2026). The screen is designed in `docs/research/2026-12-14-editor/design.md` ("TikTok and scheduling"); this brief tests that design against the rules and adds what the build needs. What the three networks share is in `shared.md`. **Unverified** and **inference** as in the other briefs.

## 1. What a person can do when it is done

Connect their TikTok account, choose TikTok for a post with one video or a set of photos, fill TikTok's tab (who can see it, comments, Duet, Stitch, disclosure, made with AI; a title for photos), and schedule it. At the time, Builtiz reads the account's details from TikTok again; if anything the person chose is no longer allowed, nothing is sent and the post waits on hold for a new choice. Otherwise TikTok gets the post once, and Builtiz shows "TikTok is processing this. It can take a few minutes to show on your profile." until TikTok says it is up. An AI assistant can write a TikTok draft; the person makes TikTok's choices in Builtiz.

Until TikTok's audit passes, every post is "Only you", the account must be set to private, and at most 5 people can post through Builtiz in a day (TikTok's guidelines, re-read 14 Dec): the tab says so.

## 2. Does scheduling meet TikTok's screen rules? (the editor design, checked)

TikTok's Content Sharing Guidelines (updated 30 Nov 2026) hold 14 top-level rules, about 30 requirements (Closed 14 Dec, 1; plan.md's "16 screen rules" counted them another way, and the page groups them under 5 headings). **None mentions scheduling, posting later, automation, AI or a third party** (searched for "schedul", "later", "automat", "AI"), and **none says the person must be on the page when the post is sent**. Rule by rule, against the design:

| Rule (TikTok's words, shortened) | The design | Holds? |
|---|---|---|
| 1 "retrieve the latest creator info when rendering the Post to TikTok page" | Read when the TikTok tab opens and again when Schedule is pressed | Yes |
| 1a "display the creator's nickname" | The tab and the confirm dialog show it | Yes |
| 1b creator cannot post now → "stop the current publishing attempt and prompt users to try again later" | Read again at posting; nothing sent; on hold with "TikTok says this account can't post more right now. Choose Post as planned to try again." | Yes, at both moments |
| 1c video length vs `max_video_post_duration_sec` | A left-out reason before Schedule; checked again at posting | Yes |
| 2a title (photos) | Photo title field, 90 | Yes |
| 2b privacy from `privacy_level_options`, "manually select … no default value" | No default, never from a saved choice, an earlier post, a copy or an assistant | Yes |
| 2c interactions greyed when off, "none should be checked by default"; photos: comments only | As designed | Yes |
| Music Usage declaration "before the publish button" | Above Schedule while TikTok is chosen, and in the confirm dialog | Yes |
| 3 disclosure off by default; on with nothing ticked disables publish; labels; "Branded content visibility cannot be set to private" | As designed; Branded content greyed while "Only you" | Yes |
| 4 the two declaration texts, exact | Exactly: "By posting, you agree to TikTok's Music Usage Confirmation." / "By posting, you agree to TikTok's Branded Content Policy and Music Usage Confirmation." | Yes; the button says "Schedule", the sentence keeps TikTok's "By posting". Corrected 15 Dec: TikTok's text links each policy name (music-usage-confirmation and bc-policy under tiktok.com/legal/page/global/…/en, read raw from the guidelines page); the links were missing until the rough-edges fix |
| 5a preview | The 9:16 phone preview | Yes |
| 5b no watermark ("brand name, logo, watermark, other promotional branding, link or promotional text"), preset text editable | Builtiz adds nothing; all text editable | Yes |
| 5c "only start sending content materials to TikTok after the user has expressly consent to the upload" | Pressing Schedule (or Post now) in Builtiz's own confirm dialog, which names TikTok and what was chosen, is the consent; nothing is sent before the time | Yes by the words; **whether TikTok's reviewers accept consent given ahead of the send is not stated** (risk below) |
| 5d processing notice | "TikTok is processing this…" | Yes |
| 5e poll status or webhooks | Polls `status/fetch` | Yes |

**Evidence from schedulers already on TikTok** (their own help pages and code, claims): Postiz, Buffer, Later, Metricool and Hootsuite all publish to TikTok at a scheduled time. None documents reading the creator's details again at posting; Postiz lists all four privacy values from a fixed list and sends `PUBLIC_TO_EVERYONE` when none was chosen; Buffer says "videos publish publicly by default"; Later shows no who-can-see choice. So TikTok enforces its screen rules loosely in practice; that is **no evidence** its audit accepts it, and Builtiz keeps the stricter design. A new error makes the stricter design matter: `privacy_level_option_mismatch` at init, "Occurances of this error for product-use applications suggest violations to TikTok's product-use guidance". A choice that was valid at Schedule and no longer is would hit exactly this, so the read at posting is not optional.

**Risk, named:** a reviewer could read rule 5c as "the person presses the button at the moment of sending". If the audit says so, the fallback is TikTok's inbox (section 6), which needs no choice at Schedule. The demo video for the audit shows the confirm dialog and the read at posting.

## 3. AI assistants

As the editor design settles (13 Dec, 43): an assistant can create and edit TikTok words (`create_draft`, `update_draft`, `preview_post` counts 2,200 for a video, 4,000 for photos); it never fills who can see it, the interactions or disclosure, and `schedule_post` leaves TikTok out with "Choose who can see it on TikTok in Builtiz first." An assistant's draft with TikTok waits in Approvals with the same line. The API refuses any TikTok post whose details carry no `chosen_at` newer than their last change (design.md, "Rules that protect a person's work"). Nothing in TikTok's pages speaks of AI agents; Buffer warns its users against "High-volume posting or automations (Zapier, Make, n8n, AI agents, or the API)" (a claim, its own policy).

## 4. Sending the media: by address, as TikTok asks

TikTok's guidelines, Technical Considerations, 2d: "If video resources are already on API Clients' servers, do not use FILE_UPLOAD; use PULL_FROM_URL instead." Builtiz keeps media in R2, so **both video and photos go by `PULL_FROM_URL`** from Builtiz's own temporary address (Register 13 Dec, 33; built for Threads in slice 2, session C). This changes plan.md, which planned video as bytes (`FILE_UPLOAD`).

- The address must sit under a **URL prefix verified for the app**: "https:// + host + path + /", proved by a signature file TikTok gives, served at that prefix (`getting-started-create-an-app`; the file's name is not stated). Domain proof by DNS is the other way ("a signature string" in DNS records, record type not named). Since 14 Dec the files come from the media address, a host of its own that answers no other path (docs/architecture.md, "The media address"), so the proof is DNS on `media.builtiz.com`; it serves no signature file.
- "Redirections are not followed. URLs that return HTTP 3xx are considered invalid": the temporary address answers the bytes itself, no redirect to R2 (as 13 Dec, 33 designed). It stays open for the whole download, which "times out one hour after the download task is initiated".
- Whether a query string is allowed is not stated: the temporary address is a random path with no query.
- Postiz keeps its video `PULL_FROM_URL` code switched off "for when the TikTok PULL bug is fixed" (a claim; the bug is not described). The live check posts a video by address first; if it fails there, the build falls back to `FILE_UPLOAD` (chunks of 5 to 64 MB, the last up to 128 MB, in order, within an hour; Closed 14 Dec, 9) and says so in the audit's notes.
- `POST /v2/post/publish/cancel/` can stop a download "on a best-effort basis" (not after processing starts): used by the live check only.

## 5. Exactly once

The claim stays the only gate. TikTok takes no key against a second post, and a second init most likely makes a second post (**inference**: nothing documents it; each init answers a new `publish_id`).

| Step | What happens |
|---|---|
| Claim | As every network |
| `prepare` | Reads `creator_info` again (20 a minute per person). Compares with `posts.network_details`: the chosen visibility still in `privacy_level_options`; an interaction the person turned on not now disabled; the video not longer than `max_video_post_duration_sec`; the account can post. Any difference: nothing sent, the post goes on hold (`network_choice_changed`, below). TikTok's daily caps answered here (`spam_risk_too_many_posts`, `spam_risk_user_banned_from_posting`) also hold the post; `reached_active_user_cap` (the app's own cap) is `held_by_builtiz` until the next day and the owner is told |
| `publish` | One init call: `POST /v2/post/publish/video/init/` (or `content/init/` for photos) with `post_info` and `source_info.video_url`. Its answer carries `publish_id`. A refusal before writing (`privacy_level_option_mismatch`, `unaudited_client_can_only_post_to_private_accounts`, 4xx with an error code) is `rejected` or on hold; a lost answer is `unknown` |
| After init | The post is **not yet posted**: TikTok downloads, processes and moderates ("Moderation usually finishes within one minute. In some cases, moderation may take a few hours."). The post is Checking with the `publish_id` as its key, and the check reads `status/fetch` (30 a minute): `PUBLISH_COMPLETE` → posted; `FAILED` with a media reason (`file_format_check_failed`, `duration_check_failed`, …) → failed with words; `internal`, `video_pull_failed`, `photo_pull_failed` → failed as "TikTok could not take the video. Nothing was posted.", which the person can schedule again; still processing → check again |
| A lost init answer | No `publish_id`, so no status can be read, and a private post cannot be listed (`video.list` returns "public TikTok video posts" only). The post is Checking and goes to the person ("It's on TikTok" / "It's not there"), as LinkedIn's posts do. One fact helps them: whether TikTok fetched the file from Builtiz's temporary address after the init, which Builtiz's own API sees. The post says "TikTok fetched your video at 9:00:04" (or that it did not). **Inference** that a fetch means the init was accepted; it is shown to the person, never used to mark the post posted |
| After the audit | Public posts get `publicaly_available_post_id` once moderated; then the post links to the video itself, not only the profile |

This needs one change to the contract (`packages/connectors/src/contract.ts`): an outcome for "the network took the post and is finishing it", carrying the network's id as the post's key, so the engine saves it and starts the check. Name: `{ kind: 'processing'; postKey: string }`. Today `postKey` comes only from `prepare` (Threads' container), and TikTok's id comes from the create itself. Tests: the outcome saves the key in the same update as Checking; a check that reads `PUBLISH_COMPLETE` posts once; a lost init never re-sends; the worker killed between init and save leaves the post Checking with no key and goes to the person.

A post's status during Checking says TikTok's processing words, not "Checking" (rule 5d): the post row reads "TikTok is processing this. It can take a few minutes to show on your profile."

## 6. TikTok's inbox ("Upload"), and why not now

The inbox sends the video as a draft the person finishes in the TikTok app (`video.upload`, `/v2/post/publish/inbox/video/init/`). Read 14 Dec:
- It needs approval too: "Your app must be approved for the video.upload scope." So it does not escape app review.
- The video init takes no `post_info`: no caption, no privacy, no interactions (**inference** from the body table; Postiz says the same). Photos sent to the inbox do carry a title and description.
- "There may be at most 5 pending shares within any 24-hour period." How long a draft waits is not stated (Postiz claims 24 hours).
- Whether the unaudited limits apply to it is not stated (its error table lacks them; **inference** only).

So the inbox is Buffer's and Later's "notification publishing", a fallback for what Direct Post cannot do (videos longer than the account may post, music chosen in TikTok). **Later, with the reason:** it adds a second path through the engine and a second review scope, for a case the person can solve by posting in TikTok; it becomes the fallback if TikTok's audit refuses consent at Schedule time (section 2).

## 7. Sign-in, tokens, and the Settings step

- **Login Kit for web:** `https://www.tiktok.com/v2/auth/authorize/` with `client_key`, `scope=user.info.basic,video.publish`, `redirect_uri`, `state`, `response_type=code`. "PKCE applies to desktop, iOS, and Android but not web" (Login Kit overview; the reference pages agree: `code_verifier` "Required for mobile and desktop apps"). Redirect addresses "must be absolute and begin with https" and "must be static": no localhost for web, so local work uses the stand-in, and the live check runs on the hosted copy (as Threads').
- **Tokens:** TikTok's pages disagree (2 hours and 180 days in the text; 24 hours and 365 days in an example; "can be extended to a maximum of one year" in the FAQ). The page says to use `expires_in` and `refresh_expires_in` "rather than hard-coding the lifetimes": Builtiz stores both from each answer. Refresh tokens rotate: "If you keep using a refresh token that has been replaced, later refresh requests fail and the user must authorize your app again", so a renewal saves the new token in the same transaction that reads the old one, under the account's lock, and a test runs two renewals at once. `renewal: 'builtiz'`; the week-ahead reminder uses `refresh_expires_in`.
- **Disconnect:** `POST /v2/oauth/revoke/`; the `authorization.removed` webhook is not used in this slice (polling a refused token marks the account, as other networks).
- **The tile in Settings:** TikTok's mark, "Connect", and above it: "Until TikTok approves Builtiz, your TikTok account must be private and your posts are visible only to you. You make a post public in the TikTok app." After connect: the nickname and picture from `creator_info` (`creator_avatar_url` lives 2 hours, so the picture is copied, as others are, or read again). A connected account that is public is left out of posts with "Set your TikTok account to private to post from Builtiz for now." Public or private is read from `privacy_level_options` (a public account gets `PUBLIC_TO_EVERYONE`, a private one `FOLLOWER_OF_CREATOR`).
- **`TIKTOK_AUDITED`** (`on` once TikTok's audit passes): off, only "Only you" is offered and a public account is left out; on, the account's own options are offered. Separate from `TIKTOK_OFFERED` (`shared.md`, 2).

## 8. Data, in plain words

| Table or column | Holds |
|---|---|
| `draft_network_details`, TikTok's shape (from the editor design) | `visibility` (TikTok's own values: `PUBLIC_TO_EVERYONE`, `MUTUAL_FOLLOW_FRIENDS`, `FOLLOWER_OF_CREATOR`, `SELF_ONLY`; no default), `allow_comments`, `allow_duet`, `allow_stitch` (all `false` until turned on), `disclose_your_brand`, `disclose_branded`, `made_with_ai`, `photo_title` (90 UTF-16 units), `add_music` (photos: TikTok's suggested music, off), and `nickname_seen` (the nickname shown when the person chose). `chosen_at`, `chosen_by_user_id` written only by a signed-in person on Builtiz's screen |
| `posts.network_details` | The same, copied at approval; what `prepare` compares at posting |
| `posts.post_key` | The `publish_id`, saved with the new `processing` outcome |
| Problem `network_choice_changed` | "On hold: TikTok needs a new choice." with "Choose again", which opens the post's TikTok tab. A new row in `PROBLEMS` and the `docs/ui-copy.md` glossary |
| `social_account_secrets` | Access and refresh tokens, `open_id`, both expiry times, the granted scopes |

`is_aigc` sits in `post_info` for video and at the top of the request for photos (Closed 14 Dec, 12). One TikTok account per post (`onePerPost`, as X), because the fields belong to one account (design.md).

Routes: none new for the person; the fields travel on the draft routes. TikTok pulls from the media address (`MEDIA_HOST`, 14 Dec), proved to TikTok by DNS.

## 9. Stress cases

- The person made their TikTok account public after scheduling (before the audit): on hold at posting, "Set your TikTok account to private…" with Post as planned.
- They turned Duet off in TikTok after choosing "Allow Duet": on hold, "TikTok needs a new choice."
- TikTok cut the account's longest video after scheduling: on hold with the new length.
- Six people try to post in one day before the audit: the sixth answer `reached_active_user_cap` holds that post by Builtiz, owner told; the gate per account keeps it to the founder until the audit anyway.
- Around 15 posts a day per account across all apps ("typically around 15 posts per day/ creator account"): on hold, try again later.
- The temporary address expires before TikTok's download finishes: `video_pull_failed`; the address lives at least one hour after init.
- A 4 GB video: TikTok's cap; the video base's own cap applies first.
- A photo set of 35: TikTok's cap; the draft holds 10 now and 20 with carousels.
- Branded content ticked with "Only you": not possible (greyed with the reason).
- A copy of a posted TikTok draft: TikTok's choices empty again.
- Moderation takes hours: Checking says TikTok is processing; the check keeps reading for 24 hours, then asks the person.

## 10. Connected pieces (for the founder to approve)

1. **Privacy page:** a TikTok section (what Builtiz keeps: `open_id`, nickname, picture, tokens; posts it sent; how to remove at TikTok: Settings and privacy › Security › Manage app permissions, to confirm on TikTok's own help before writing) and the deletion page's TikTok line.
2. **`site-networks.ts` and `/networks`:** "built and opens soon", saying posts stay private until TikTok's audit; live when the audit passes. `site-claims.ts`, `README.md`, `PRODUCT.md` once live.
3. **MCP tools:** as section 3; the `preview_post` counts; the tools' description lists TikTok.
4. **Self-host guide, `.env.example`, `render.yaml`:** `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`, `TIKTOK_OFFERED`, `TIKTOK_ACCOUNTS`, `TIKTOK_AUDITED`; a self-hosted copy needs its own TikTok app, its own verified prefix and its own audit. "You must not … embed your client_secret in open source projects": the keys only ever live in the environment.
5. **Platform steps for the founder** (prompts in the session notes): verify `media.builtiz.com` (TikTok's portal, a DNS TXT record); add the hosted return address; the live check's Allow in the sandbox; app review, asked for the day the live check passes (Register 14 Dec, networks 3), with demo videos recorded in the sandbox ("If your app has not been approved before, you are required to use a sandbox environment … to demonstrate the integration"); then the audit form (it asks at least for "usage estimates"; the rest is behind sign-in).
6. **Commercial use:** TikTok's Developer Terms III.3(c) read again before the audit.

## 11. Sandbox and live checks

The sandbox lets an app "try out integrations without having to submit your app for review" and "does not offer access to Content Posting API for public videos": private posting there is likely (**inference**). `tiktok-live-check` on the hosted copy, the founder's sandbox target account (private), each post after his yes:
1. Reads only: granted scopes, `creator_info` (options, caps, longest video), token lifetimes as answered.
2. `--post`: a 5-second video by address, `SELF_ONLY`; reads the status to `PUBLISH_COMPLETE`; confirms the empty public id list. Then a 2-photo post by address. If the video pull fails, the same by `FILE_UPLOAD`.
3. `--second-init`: the same video sent twice, to learn whether TikTok makes two posts (each deleted by hand in TikTok).
4. `--renew`: a renewal, the new refresh token saved, the old one refused.
5. `--public-account`: with the account set public, expects `unaudited_client_can_only_post_to_private_accounts`.

## 12. Days

6 working days, as plan.md says: connector, stand-in and the `processing` outcome 2; the read at posting, holds and the new problem 1; the TikTok tab's fields and declarations 1.5 (the editor design is built; this fills its entry); temporary-address prefix and signature file 0.5; live check and reviews 1. App review ("several days to two weeks") and the audit (no time stated) follow on TikTok's clock; app review is asked for the day the live check passes (Register 14 Dec, networks 3).
