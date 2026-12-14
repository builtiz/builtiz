# TikTok: facts sheet

As of 13 Dec 2026. This sheet holds facts only, each with its source and the day it was read. It makes no recommendations.

**Re-checked in a browser, 13 Dec 2026:** the Direct Post guide (updated 26 Nov 2026): "All content posted by unaudited clients will be restricted to private viewing mode." The Content Sharing Guidelines (updated 30 Nov 2026): "Unaudited API Clients can allow up to 5 users to post in a 24 hour window. All user accounts using the API client to post must be set to private at the time of posting."

All pages were read on 13 Dec 2026 through a fetch tool that turns a page into text and answers questions about it. That tool quotes only short lines.

- **Quoted:** text in quotation marks below is what the tool returned as a quote from the page.
- **Summarised:** a fact marked *(summarised)* is the tool's summary of the page, not the page's own words.
- **Where the pages are:** most pages are under https://developers.tiktok.com/doc/. Unless a line says otherwise, the TikTok developer pages carry "Last updated" dates between 25 and 30 Nov 2026.
- **Pages that would not load** are listed in section 9 and are not filled in from memory.
- **Old sources:** a source dated before June 2026 is flagged **[old]**.

## 1. Two ways to post: Direct Post and Upload

**Direct Post** publishes straight to the person's profile. It is documented at `content-posting-api-reference-direct-post` (updated 25 Nov 2026).
- The call is `POST /v2/post/publish/video/init/` with scope `video.publish`.
- The get-started page (`content-posting-api-get-started`, updated 26 Nov 2026) says: "Your app must be approved for the `video.publish` scope" and "The target TikTok user must have authorized your app for the `video.publish` scope."

**Upload** sends the video to the person's TikTok inbox as a draft, and the person finishes the post in the TikTok app. It is documented at `content-posting-api-reference-upload-video` (updated 26 Nov 2026).
- The call is `POST /v2/post/publish/inbox/video/init/` with scope `video.upload`.
- Users must "click on inbox notifications to continue the editing flow in TikTok."
- The page does not say whether a caption or privacy level can be set in this flow.
- **Cap:** "There may be at most 5 pending shares within any 24-hour period." Going over returns 403 `spam_risk_too_many_pending_share`.

**Photos use one call for both modes:** `POST /v2/post/publish/content/init/` with `post_mode` set to `DIRECT_POST` or `MEDIA_UPLOAD`. `MEDIA_UPLOAD` goes to the inbox (`content-posting-api-reference-photo-post`, updated 25 Nov 2026). Error `app_version_check_failed` is returned when `MEDIA_UPLOAD` is used and the person's TikTok app is older than 31.8 *(summarised)*.

**Scopes**, from the scopes reference (`tiktok-api-scopes`, **undated**, footer only "© 2026 TikTok"), each *(summarised)*:
- `user.info.basic` reads the open ID, avatar and display name. The prompt shown to users is "Read your profile info (avatar, display name)".
- `video.publish` posts directly to the profile.
- `video.upload` shares content as a draft.
- `video.list` reads the user's public videos.
- `user.info.profile` reads the bio, links and verification status.
- The reference does not say which scopes need approval.
- `scopes-overview` (updated 30 Nov 2026) says `user.info.basic` is added by default for all Login Kit apps, and "After you are approved for certain scopes" users are asked to authorize.

**Status:** whichever mode is used, the result is tracked with `/v2/post/publish/status/fetch/` (section 5).

## 2. Signing in (Login Kit, OAuth v2) and token lifetimes

- **Authorize address:** `https://www.tiktok.com/v2/auth/authorize/` (`login-kit-web`, updated 26 Nov 2026).
  - **Parameters:** `client_key`, `response_type=code`, `scope` (comma-separated), `redirect_uri`, `state`.
  - **Not mentioned:** PKCE is not mentioned on this page.
- **Redirect addresses:** at most 10 per app, each under 512 characters. They must be absolute and begin with `https`, and must not carry query parameters or a fragment *(summarised)*. The page does not say whether localhost is allowed.
- **Token address:** `POST https://open.tiktokapis.com/v2/oauth/token/` (`oauth-get-a-user-access-token`, updated 30 Nov 2026).
- **Lifetimes: the docs differ from the 24 hours and 365 days in the brief.**
  - "The access token is valid for 2 hours after initial issuance."
  - "The refresh token is valid for 180 days after the initial issuance." (`oauth-get-a-user-access-token`)
  - `oauth-user-access-token-management` (updated 30 Nov 2026) gives the same 2 hours and 180 days in a table, and says "Both fields return the remaining lifetime in seconds."
- **Refresh tokens rotate:** "A refresh request will return a different `refresh_token` from the one you sent." and "Replace your stored refresh token with the returned value every time you refresh." (`oauth-user-access-token-management`)
- **Per person:** store `access_token`, `refresh_token`, `open_id`, `scope` and the expiry times *(summarised, same page)*.

## 3. Photos and videos

### Photos (`content-posting-api-reference-photo-post`, `content-posting-api-media-transfer-guide`)
- `media_type`: `PHOTO` is the only value allowed *(summarised)*.
- **Source:** only `PULL_FROM_URL` is accepted *(summarised)*. The get-started page: "You must provide a URL of a photo from your verified domain or URL prefix."
- `photo_images`: up to 35 image URLs, which must be public and verified. `photo_cover_index` picks the cover (zero-based) *(summarised)*.
- **Text:** title up to 90 UTF-16 runes, description up to 4,000 *(summarised)*.
- `auto_add_music`: TikTok adds recommended music. Direct Post only *(summarised)*.
- **Format:** WebP and JPEG, up to 1080p, at most 20 MB per image (media transfer guide, updated 26 Nov 2026, *(summarised)*).
- **Interactions:** Duet and Stitch do not apply to photos; only "Allow Comment" is shown *(summarised, content sharing guidelines)*.

### Videos (`content-posting-api-reference-direct-post`, media transfer guide)
- **Two sources:** `source` is `FILE_UPLOAD` or `PULL_FROM_URL`.
  - `FILE_UPLOAD` needs `video_size`, `chunk_size` and `total_chunk_count`, then a `PUT` to the returned `upload_url`.
  - The `PUT` carries `Content-Type` (video/mp4, video/quicktime or video/webm), `Content-Length` and `Content-Range`.
  - The `upload_url` lasts one hour: "The upload must be completed in this time range."
- **Chunks** *(summarised, media transfer guide)*:
  - each chunk is 5 MB to 64 MB, and the last may be up to 128 MB;
  - a file under 5 MB goes in one request, and a file over 64 MB must be chunked;
  - a file takes 1 to 1,000 chunks, sent in order;
  - `total_chunk_count` is the size divided by the chunk size, rounded down.
- **Limits** *(summarised)*:
  - **Size:** at most 4 GB.
  - **Format:** MP4 (recommended), WebM or MOV.
  - **Codec:** H.264 (recommended), H.265, VP8 or VP9.
  - **Frame rate:** 23 to 60 FPS.
  - **Picture size:** 360 to 4,096 px on each side.
  - **Length:** all creators can post 3 minutes, and some 5 or 10. The real maximum per person is `max_video_post_duration_sec` from creator info.
- **Video post fields:**
  - `title` takes up to 2,200 UTF-16 runes; hashtags and mentions are read from it.
  - Other fields: `privacy_level` (required), `disable_comment`, `disable_duet`, `disable_stitch`, `video_cover_timestamp_ms`, `brand_content_toggle`, `brand_organic_toggle`, and `is_aigc` (labels the video as made by AI) *(summarised)*.

### PULL_FROM_URL and proving you own the address
- **Ownership:** you must prove you own the address. You add a Domain or URL Prefix property "in the URL properties widget" on the developer site (media transfer guide). If you have not, the call returns 403 `url_ownership_unverified`.
- **URL prefix:** "enter your complete URL, then click **Verify**. Download the provided signature file, then upload it to your URL." (`set-up-development-configuration`, updated 30 Nov 2026)
  - A prefix is `https://` plus host and path, ending in `/`; the host must be a domain, not an IP address.
  - "Once a URL prefix's ownership is verified, all URLs with the exact prefix are considered owned by the developer application." A different path does not match *(summarised)*.
- **Domain: two official pages say different things.**
  - Media transfer guide: "To verify domain ownership, it is recommended that you add a signature string to the domain's DNS records." It does not name the record type.
  - `set-up-development-configuration`: "For verification by Domain, enter your domain and subdomain name, then click **Verify**."
  - **What a domain covers:** a verified domain covers its paths and subdomains, and a verified subdomain does not cover its parent *(summarised, media transfer guide)*.
- **Rules for the media address** *(summarised, media transfer guide)*:
  - HTTPS only.
  - "Redirections are not followed. URLs that return HTTP 3xx are considered invalid."
  - The address must stay reachable for the whole download, which times out one hour after it starts.
  - TikTok downloads at up to 100 Mbps.
- **Custom domains:** neither page mentions object storage, a CDN, or a custom domain on a storage bucket.

## 4. Rules for the posting screen (Content Sharing Guidelines)

Source: `content-sharing-guidelines`, updated 30 Nov 2026. A rule given in quotation marks is the page's own words. The others are *(summarised)*.

1. **Fresh creator info:** fetch the latest creator info (`creator_info/query`) when showing the "Post to TikTok" page *(summarised)*.
2. **Whose account:** "The upload page must display the creator's nickname".
3. **When the person cannot post:** if creator info says they cannot post now, "API Clients must stop the current publishing attempt and prompt users to try again later."
4. **Video length:** check it against `max_video_post_duration_sec` *(summarised)*.
5. **Title:** let the person enter or choose a title *(summarised)*.
6. **Privacy:** the options must come from `privacy_level_options`. "Users must manually select the privacy status from a dropdown and there should be no default value."
7. **Interactions** (Allow Comment, Duet, Stitch):
   - grey out any that the creator's TikTok settings turn off *(summarised)*;
   - "Users must manually turn on these interaction settings and none should be checked by default."
   - Photos show only Allow Comment.
8. **Content disclosure toggle:** a toggle "with this feature `turned off` by default". When it is on, it shows two checkboxes, "Your brand" and "Branded content", and either or both may be ticked.
   - With the toggle on and nothing ticked, publishing is disabled *(summarised)*.
   - **Labels:** "Your brand" means the post is labelled "Promotional content"; "Branded content", or both, means "Paid partnership" *(summarised)*.
9. **Branded content cannot be private:** "Branded content visibility cannot be set to private."
   - Either disable "only me" when Branded content is ticked, or disable Branded content when "only me" is chosen and explain why. The other choice is to switch the post to public and tell the person *(summarised)*.
10. **Declaration above the post button:** "By posting, you agree to TikTok's Music Usage Confirmation".
    - When Branded content is ticked, the line also names the Branded Content Policy: "By posting, you agree to TikTok's Branded Content Policy" together with the Music Usage Confirmation *(the combined wording is summarised)*.
11. **Preview:** "API Clients should display a preview of the to-be-posted content."
12. **Editable text:** "Preset text, including any text in the title field or hashtags, should be allowed to be edited".
13. **No branding added:** "API Clients should not add promotional watermarks/logos to creators' content."
    - The Developer Terms say the same, III.3(t) (section 8).
14. **Consent before sending:** "API Clients must only start sending content materials to TikTok after the user has expressly consent to the upload."
15. **Processing notice:** tell the person "it may take a few minutes for the content to process and be visible on their profile."
16. **Show the result:** poll the status endpoint or handle status webhooks so the person sees the post's status *(summarised)*.
17. **Scheduling:** the page does not mention scheduling or posting at a later time *(as answered by the fetch tool)*.

**What creator info returns** (`content-posting-api-reference-query-creator-info`, updated 26 Nov 2026; `POST https://open.tiktokapis.com/v2/post/publish/creator_info/query/`):
- `creator_avatar_url` (valid for 2 hours), `creator_username`, `creator_nickname`.
- `privacy_level_options`:
  - a public account gets `PUBLIC_TO_EVERYONE`, `MUTUAL_FOLLOW_FRIENDS` and `SELF_ONLY`;
  - a private account gets `FOLLOWER_OF_CREATOR`, `MUTUAL_FOLLOW_FRIENDS` and `SELF_ONLY`.
- `comment_disabled`, `duet_disabled`, `stitch_disabled` and `max_video_post_duration_sec` *(summarised)*.
- It can also answer HTTP 200 with error `spam_risk_too_many_posts` (daily cap reached), `spam_risk_user_banned_from_posting`, or `reached_active_user_cap` (the app's daily cap of creators who publish).

## 5. Status, published post id, and exactly once

Source: `content-posting-api-reference-get-video-status`, updated 26 Nov 2026. The call is `POST /v2/post/publish/status/fetch/` with scope `video.upload` or `video.publish`, using the `publish_id` from init.

- **What init returns** (Direct Post reference):
  - `publish_id`: "An identifier to track the posting action, which you can use to check the status." At most 64 characters.
  - A `log_id`: "A unique identifier for the execution of this request." This is set by TikTok, not a key the client sends.
- **Statuses** *(summarised)*:
  - `PROCESSING_UPLOAD`: file uploads only.
  - `PROCESSING_DOWNLOAD`: URL pulls only.
  - `SEND_TO_USER_INBOX`: Upload flow only; the person has been told to finish the draft.
  - `PUBLISH_COMPLETE`: posted. For Direct Post it is live; for Upload, the person finished it.
  - `FAILED`.
- **`fail_reason` values** (names exact):
  - **About the media:** `file_format_check_failed`, `duration_check_failed`, `frame_rate_check_failed`, `picture_size_check_failed`.
  - **Worth retrying:** `internal` ("Retryable"); `video_pull_failed` and `photo_pull_failed` (the download failed or ran past one hour; check the address, then retry).
  - **Stopped by you or the person:** `publish_cancelled`; `auth_removed` (do not retry).
  - **Spam or ban:** `spam_risk_too_many_posts` (too many API posts in 24 hours); `spam_risk_user_banned_from_posting` (do not retry); `spam_risk_text` (do not retry); `spam_risk` (do not retry).
  - Each reason's meaning is *(summarised)*.
- **`publicaly_available_post_id`** (a list of int64, spelled this way in the docs):
  - It is returned only when the post is public and has passed TikTok's moderation *(summarised)*.
  - One uploaded draft can become more than one post, which is why it is a list.
  - **Gap:** a post set to `SELF_ONLY`, which is every post from an unaudited app, gets no public post id.
- **Webhooks**, as an alternative to polling: `post.publish.failed`, `post.publish.complete`, `post.publish.inbox_delivered`, `post.publish.publicly_available`, and `post.publish.no_longer_publicaly_available`.
- **No key against double posts:** the client sends no idempotency key, and the page does not describe TikTok removing duplicates. What a repeated init does is not stated, and cancelling is not described (Direct Post reference, as answered by the fetch tool).
- **Reading posts back:** `POST https://open.tiktokapis.com/v2/video/list/` with scope `video.list` (`tiktok-api-v2-video-list`, updated 26 Nov 2026).
  - It returns the user's "**public** TikTok video posts", newest first, at most 20 per page, paged by `cursor`.
  - **Gap:** private (`SELF_ONLY`) posts would not show there.
  - **Photos:** whether photo posts are listed is not stated.

## 6. Request limits

| Endpoint | Limit per user access token | Source |
|---|---|---|
| `video/init` (Direct Post) | "6 requests per minute" *(summarised)* | Direct Post reference |
| `inbox/video/init` (Upload) | 6 per minute | Upload reference |
| `content/init` (photos) | 6 per minute | Photo post reference |
| `creator_info/query` | "Each user access_token is limited to 20 requests per minute." | Creator info reference |
| `status/fetch` | 30 per minute | Status reference |

- Going over a limit returns HTTP 429 `rate_limit_exceeded`.
- The `video/list` page states no limit.
- **Posting caps:** see section 7.

## 7. The audit, app review, and who can apply

### Before the audit
- **Private viewing only:** "All content posted by unaudited clients will be restricted to private viewing mode." (get-started) The Direct Post reference says the same.
- **Content Sharing Guidelines** (updated 30 Nov 2026):
  - "Unaudited API Clients can allow up to 5 users to post in a 24 hour window."
  - "All user accounts using the API client to post must be set to private at the time of posting."
  - Posts are limited to `SELF_ONLY`. To make one public, the owner first makes the account public, then sets each post to "Everyone" *(summarised)*.
- **Error:** 403 `unaudited_client_can_only_post_to_private_accounts` (Direct Post reference).

### Caps for every app, audited or not (Content Sharing Guidelines)
- "There will be a 24-hour active creator cap for each API client". It is based on the estimates in the audit application *(summarised)*. Reaching it returns `reached_active_user_cap`.
- Each creator account has a Direct Post cap, "typically around 15 posts per day/ creator account". The cap is shared across every app that posts for that creator *(summarised)*. Reaching it returns `spam_risk_too_many_posts`.

### What the audit is
- **Purpose:** "to lift the restrictions on content visibility, your API client must" "undergo an audit to verify compliance with our Terms of Service" (get-started, guidelines).
- **When:** the audit comes after integration testing *(summarised, get-started)*.
- **What to send:** the FAQ (`getting-started-faq`, updated 30 Nov 2026) says apps face an audit and must provide supporting material such as their reasoning and UX mockups. TikTok may approve or reject at its discretion *(summarised)*.
- **Missing pages:** the audit page itself and the application form did not load (section 9). So the full list of what the audit asks for, and how long it takes, are **not stated in anything read**.

### App review (separate from the audit; needed for the app and its scopes)
Source: `app-review-guidelines`, updated 30 Nov 2026, and `getting-started-create-an-app`, updated 30 Nov 2026.
- **Website:** "A valid official website that houses information about your web and services". It cannot be only a landing or login page.
- **Policies:** the privacy policy and terms must be visible on that website *(summarised)*. For apps created after 9 Sep 2024, the Terms, Privacy and website addresses must be verified before submitting *(summarised)*.
- **Description:** describe the app; users see this text *(summarised)*.
- **Demo video:** at least one video of the full flow, at most 5, each up to 50 MB, using the real screens and showing every product and scope selected *(summarised)*.
- **Not approved:**
  - "Apps must not be for private or personal use."
  - "Apps that are still in development or testing will not be approved."
  - Products or scopes that are selected but unused, or missing from the video, delay review *(summarised)*.
- **Time:** approval "can take a few days to two weeks" after submission (FAQ, *(summarised)*). This is app review, not the audit.
- **Sandbox** (`add-a-sandbox`, updated 30 Nov 2026):
  - it lets you "try out integrations without having to submit your app for review";
  - up to 5 sandboxes and up to 10 target accounts, each a TikTok account you own;
  - it does not give Content Posting access for public videos *(summarised)*.

### Business or individual
- **Signing up:** "Create a TikTok developer account from our signup page using your email." (`getting-started-create-an-app`)
- **Organisations:** joining or creating an organisation is "highly recommended but not required". An app may be registered under an individual account, but this is "not recommended for real app integrations" (same page).
- **What an organisation is:** it can represent a "company, department, or group" (`working-with-organizations`, updated 30 Nov 2026). No page read says it must be a registered business.
- **No business requirement found:** no page read requires a registered business for the developer account, app review, or the audit. No page says that an individual cannot apply.

## 8. Developer terms and scheduling tools

**TikTok Developer Terms of Service**, https://www.tiktok.com/legal/page/global/tik-tok-developer-terms-of-service/en, "Last modified Dec 26, 2025" **[old]**:
- **II.1:** automated means are allowed only as the documentation describes: "use automated means in your Application to collect information from or otherwise interact with".
- **III.3(t):** no adding "a brand name, logo, watermark or other promotional branding" to End User Developer Content, unless TikTok agrees in writing.
- **III.3(c):** commercial use without written consent is barred, including "communicating or facilitating any commercial advertisement or solicitation or spamming".
- **III.3(g):** no use that "exceeds reasonable request volume, constitutes excessive or abusive usage".
- **III.1:** TikTok "may require you to submit the Application for review and approval by TikTok prior to distribution to End Users."
- **II.4:** TikTok "may audit your Applications and monitor your use of the TikTok Developer Services."
- **VI:** TikTok "may suspend or terminate some or all TikTok Developer Services at any time with or without notice".
- **V:** no fees today, but TikTok may charge in future *(summarised)*.
- **Scheduling:** the terms, as read through the fetch tool, name no ban on scheduling tools.

**Claims from other schedulers** (not TikTok's word):
- **Postiz**, https://docs.postiz.com/providers/tiktok (**undated**):
  - it asks for scopes `user.info.basic`, `video.create`, `video.publish`, `video.upload` and `user.info.profile` (`video.create` is not in TikTok's scopes reference);
  - "Upload without posting" goes to the inbox, where the owner "has 24 hours" to finish or it is discarded *(summarised)*;
  - it forces `SELF_ONLY` before the audit, and repeats the limit of 5 users in 24 hours with private accounts.
- **Buffer**, https://support.buffer.com/article/559-using-tiktok-with-buffer: the page returned HTTP 429. These come **from a search snippet, page not opened**:
  - Buffer offers automatic publishing and "notification publishing";
  - trending sounds are not available through the API;
  - one Buffer article states a limit of 25 posts per 24 hours.
- **TikTok newsroom**, https://newsroom.tiktok.com/en-us/direct-post, dated 10 Oct 2023 **[old]**: it announced the Direct Post API (seen in a search result, page not opened).

## 9. Pages that would not load

| Address | Result |
|---|---|
| https://developers.tiktok.com/doc/content-posting-api-overview | HTTP 404 |
| https://developers.tiktok.com/doc/content-posting-api-audit-guidelines | HTTP 404 |
| https://developers.tiktok.com/application/content-posting-api (audit application) | HTTP 401 (needs sign-in) |
| https://support.buffer.com/article/559-using-tiktok-with-buffer | HTTP 429 (search snippet only) |

## 10. Not confirmed

1. **The audit:** how long it takes, and the full list of what it asks for. The audit page and the form did not load; the only official line is the FAQ's "supporting material … UX mockups" *(summarised)*.
2. **Unaudited Upload:** whether the unaudited limits (private accounts, 5 users in 24 hours) also apply to the Upload (inbox) flow. The Upload pages do not say.
3. **Inbox draft life:** how long a draft stays in the inbox. TikTok's pages do not say; Postiz claims 24 hours.
4. **Domain proof:** which DNS record proves a domain. The pages say a "signature string" in "DNS records", and one page does not mention DNS at all.
5. **R2 custom domain:** whether a Cloudflare R2 custom domain (or any bucket's custom domain) can be verified. No page mentions object storage; the stated rules are HTTPS, no 3xx, a domain name rather than an IP, and a signature file at the prefix.
6. **Repeated init:** what happens when init is called twice for the same content. Not stated, and there is no idempotency key.
7. **Private posts in the list:** whether `video.list` can ever list private posts or photo posts. The page says public videos only.
8. **Edits:** whether caption or privacy can be set in the Upload (inbox) video flow.
9. **PKCE:** whether Login Kit for web needs it or supports it. It is not mentioned.
10. **Scope approval:** which scopes need approval beyond `user.info.basic`. The scopes pages do not say.
11. **The audit and business status:** whether the audit needs a registered business. Nothing read says so either way.
12. **The sheet's numbers:** chunk sizes, 4 GB, 35 images and JPEG/WebP came through the fetch tool as summaries, not quotes. Their reading should be checked once in a browser.

## Closed 14 Dec

Read 13 to 14 Dec 2026, every TikTok page fetched raw (server-rendered HTML), so the lines below are TikTok's own words, replacing section 4's and section 3's summaries where they differ. Page dates 25 Nov to 7 Dec 2026. The brief built on these is `docs/research/2026-12-14-yt-tiktok-ig/tiktok.md`. **Re-read by this session itself, 14 Dec:** the Intended Use lines and Technical Considerations 2a and 2d below, on `content-sharing-guidelines` ("Last updated November 30, 2026"; no "schedul" on the page).

1. **The guidelines in full** (`content-sharing-guidelines`): 14 top-level rules, about 30 requirements. Nothing on scheduling, automation, AI or third parties; no rule that the person is present at sending. **New, missed on 13 Dec:** "Intended Use": "API Clients must not be limited to test applications and should be intended for a wide audience, not limited to internal groups/private use. Not acceptable: A utility tool to help upload contents to the account(s) you or your team manages." Watermark rule names also "link or promotional text". Technical: "PULL_FROM_URL should be used when API Clients already have the to-be-posted contents on server-side file storage services" and "If video resources are already on API Clients' servers, do not use FILE_UPLOAD; use PULL_FROM_URL instead"; "You must not … embed your client_secret in open source projects".
2. **The audit** (Not confirmed 1, 11): the form needs sign-in (401); it includes "usage estimates". No time given. **Correction to section 7:** the FAQ line on "reasoning and your UX mockups" is about launching a new, unpublished app ("integration assessment"), not the Content Posting audit. App review: "several days to two weeks". No Content Posting page requires a registered business.
3. **Inbox** (Not confirmed 2, 3, 8): "Your app must be approved for the video.upload scope." The video inbox init has no `post_info` (inference: no caption or privacy); photo inbox posts carry title and description. Its error table lacks the unaudited errors (inference only). Draft lifetime: not stated (Postiz claims 24 hours).
4. **Sandbox:** "does not offer access to Content Posting API for public videos" (inference: private posting works). "If your app has not been approved before, you are required to use a sandbox environment … to demonstrate the integration." "For Sandbox environments, URL verification is only required for Content Posting API."
5. **Repeated init, cancel, webhooks** (Not confirmed 6): no idempotency; repeated init not described. **Correction to section 5:** a cancel exists, `POST /v2/post/publish/cancel/`, "on a best-effort basis", for URL downloads. `PUBLISH_COMPLETE` "indicates that the content has been posted" with no public/private split; the public id list is empty for a private post. Webhooks: "subscribed to all events when a callback URL is configured"; `TikTok-Signature` HMAC-SHA256 of "timestamp.body" with the client secret; at least once, retried "for up to 72 hours".
6. **`video.list`** (Not confirmed 7): public videos only; photos not mentioned. A `video.manage` scope exists ("edit published posts … delete published posts"), not read further.
7. **Login Kit** (Not confirmed 9): "PKCE applies to desktop, iOS, and Android but not web." Redirects "must be absolute and begin with https", "must be static"; localhost for desktop only. **Lifetimes disagree:** 2 hours and 180 days in the text, `86400` and `31536000` in the refresh example, "a maximum of one year" in the FAQ; the page says to use `expires_in` and `refresh_expires_in`. Revoke: `POST https://open.tiktokapis.com/v2/oauth/revoke/`.
8. **Address proof** (Not confirmed 4, 5): a prefix is "https:// + host + path + /", proved by a signature file at the prefix; domain by "a signature string" in DNS (record type not named). "Redirections are not followed." Query strings and storage custom domains: not mentioned.
9. **Video bytes, raw** (Not confirmed 12): "Each chunk must be at least 5 MB but no greater than 64 MB, except for the final chunk, which can be greater than chunk_size (up to 128 MB)"; total chunks "rounded down"; 1 to 1,000 in order; "The upload_url is valid for one hour after issuance"; "Maximum of 4GB"; "The longest video a developer can send via the initialize Upload Video endpoint is 10 minutes."
10. **Creator info:** fields as section 4; `unaudited_client_can_only_post_to_private_accounts` comes from init, not creator info. **New init error** `privacy_level_option_mismatch`: "Occurances of this error for product-use applications suggest violations to TikTok's product-use guidance."
11. **Photos, raw:** title "90 in UTF-16 runes", description "4000", "up to 35 photo content URLs", "Only PULL_FROM_URL is allowed", WebP or JPEG, "Maximum 1080p", "Maximum of 20MB for each image".
12. **`is_aigc`:** in `post_info` for video; at the top of the request body for photos ("the photo will be labeled with an AI-generated tag").
13. **App review:** "Apps must not be for private or personal use."; "Apps that are still in development or testing will not be approved."; "You must have an externally facing fully developed website"; example description "Manage all your social media content in one place."; 1 to 5 demo videos, 50 MB each. Developer Terms "Last modified: Dec 26, 2025", III.3(c) unchanged.
14. **Other schedulers** (claims): Postiz lists all four privacy values from a fixed list and sends `PUBLIC_TO_EVERYONE` when none is chosen, and reads creator info only for the length; Buffer: "videos publish publicly by default"; Later shows no who-can-see choice; Metricool has a privacy dropdown; all publish automatically, four also by notification.

Still not confirmed: the audit's questions and time; inbox limits and draft life; the DNS record type; query strings on pull addresses; a repeated init; whether reviewers accept consent given at Schedule time for a later send. Except the re-read lines named above, these come from a research agent's raw reads (notes in the session folder).
