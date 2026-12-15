# Instagram: facts sheet

As of 13 Dec 2026. Facts only, no recommendations. Each fact names its source and quotes a short line. All read on 13 Dec 2026.

**How the pages were read.** Meta serves its developer pages as plain text at `developers.facebook.com/documentation/<path>.md`, listed in `https://developers.facebook.com/documentation/instagram-platform/llms.txt` and `https://developers.facebook.com/documentation/development/llms.txt`. Quotes below come from those `.md` copies unless marked "read in a browser"; the address given is the page's own address. Some `developers.facebook.com/docs/...` addresses also loaded through a web fetch, but two answered 404 (`/docs/instagram-platform/reference/ig-user/media` and `/docs/development/create-an-app/app-dashboard/use-cases`), so the `.md` copies were used throughout. Meta's Business Help Center pages and the use-case table on `create-an-app` were read in a browser (plain fetches gave only the title or an empty table). Meta's developer pages carry no "last updated" date; where a page itself names a date, it is given. Lines marked **(before June 2026)** come from a dated note older than June 2026.

**Re-checked in a browser, 13 Dec 2026:** the Instagram Platform overview (https://developers.facebook.com/documentation/instagram-platform/overview) shows "Updated: Oct 29, 2026", and reads: "This access level requires App Review and Business Verification." and "You must complete Business Verification if your app requires Advanced Access".

Short names used below:
- **Overview**: https://developers.facebook.com/documentation/instagram-platform/overview
- **Publishing guide**: https://developers.facebook.com/documentation/instagram-platform/content-publishing
- **Media reference**: https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media
- **IG App Review**: https://developers.facebook.com/documentation/instagram-platform/app-review
- **Changelog**: https://developers.facebook.com/documentation/instagram-platform/changelog

## 1. Ways to sign in: three setups, not two

- **Meta now documents three setups.** Overview: "There are three Instagram API setups". The third, **Unified Login**, "is recommended for new integrations. App users can connect their Instagram professional account by logging in with either Instagram or Facebook, without a Facebook Page." The Unified Login page adds: "New Instagram API features are released only for this setup." (https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login). It does not appear in the Changelog (searched for "Unified"), so when it arrived is not known.
- Overview table, "Recommended use": Unified Login "New integrations"; Instagram Login "Existing Instagram Login integrations"; Facebook Login "Existing Page-linked integrations".

| | Unified Login | Instagram Login | Facebook Login |
|---|---|---|---|
| Person logs in with | "Instagram or Facebook credentials" | "Instagram credentials" | "Facebook credentials" |
| Token | "Business Integration System User Access Token" | "Instagram User access token" | "Facebook User or Page access token" |
| API host | `graph.facebook.com` | `graph.instagram.com` | `graph.facebook.com` |
| Facebook Page | "Not required" | "Not required" | "Required" |
| Business portfolio | "Required" | "Not required by the login flow" | "Depends on the Facebook Login for Business configuration" |
| Content publishing | "Supported" | "Supported" | "Supported" |

(All from the Overview table.)

### Instagram Login (Business Login for Instagram)

Source: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login
- Scopes: `instagram_business_basic`, `instagram_business_content_publish` (plus comments and messages). The old `business_basic`… values "will be deprecated on **January 27, 2025**" **(before June 2026)**.
- Addresses: sign-in at `https://www.instagram.com/oauth/authorize`; code to short-lived token at `https://api.instagram.com/oauth/access_token`; long-lived at `https://graph.instagram.com/access_token` with `grant_type` `ig_exchange_token`.
- The code "is valid for **1 hour** and can only be used once." Short-lived token: "valid for **one hour**" (Overview). Long-lived: "valid for 60 days".
- Renewal: possible when "The existing long-lived access token is at least 24 hours old" and still valid; "Tokens that have not been refreshed in 60 days will expire and can no longer be refreshed." Refresh endpoint (https://developers.facebook.com/documentation/instagram-platform/reference/refresh_access_token): "Refreshed tokens are valid for 60 days from the date at which they are refreshed"; needs `instagram_business_basic`.
- The token answer carries "`user_id`" ("Your app user's Instagram-scoped user ID") and "`permissions`" as a comma-separated list.
- `enable_fb_login` (added 6 Feb 2026, Changelog **(before June 2026)**): "Controls whether the Facebook Login option is displayed on the Instagram login page". `force_reauth` "forces an app user to use their Instagram professional account credentials".
- Access level on this page: "Standard Access if your app serves Instagram professional accounts you own or manage and have added to your app in the App Dashboard"; "Advanced Access if your app serves Instagram professional accounts you don't own or manage".

### Facebook Login (Page-linked)

Source: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-facebook-login/business-login-for-instagram
- "Instagram users must first convert their account to a Professional account, create a Facebook Page that represents their business, then connect that Page to their account." The flow lets them do this "in a single window".
- Needs "a Meta Business type app" with "Instagram > API setup with Facebook login", "Facebook Login for Business" and "Webhooks".
- Sign-in at `https://www.facebook.com/dialog/oauth` with `extras={"setup":{"channel":"IG_API_ONBOARDING"}}` and `response_type=token`; the answer is a URL fragment with `access_token`, `data_access_expiration_time`, `expires_in`, `long_lived_token`.
- Permissions for publishing (Publishing guide table): `instagram_basic`, `instagram_content_publish`, `pages_read_engagement`. The Instagram use-case page lists for content management: "`business_management`", "`instagram_basic`", "`instagram_content_publishing`", "`pages_read_engagement`", "`pages_show_list`" (https://developers.facebook.com/documentation/development/create-an-app/instagram-use-case).
- After sign-in, `GET /me/accounts` with `instagram_business_account` gives each Page's id, its "Page access token" and "Instagram Business account ID connected to the Page". "some users may be able to perform tasks on more than one Page", so the person may have to pick one.
- Token lifetimes: Overview gives the same one hour and 60 days for both Instagram Login and Facebook Login. The page links Meta's general long-lived token guide; how a Facebook token is renewed was not read.
- Page rules: "An Instagram professional account connected to a Page that requires Page Publishing Authorization (PPA) cannot be published to until PPA has been completed." "Since there's no way for you to determine if an app user's Page requires PPA, we recommend that you advise app users to preemptively complete PPA." (Publishing guide). `media_publish` also fails "If the Page connected to the targeted Instagram Business account requires two-factor authentication" and the person has not done it (https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media_publish).

### Unified Login

Sources: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/authentication, `/permissions`, `/eligibility-and-troubleshooting` (all under `instagram-platform/instagram-api-with-unified-login`).
- The app needs: "A Meta app owned by a business portfolio". The client needs: "Access to the business portfolio that owns the Instagram assets".
- The token "belongs to your client's business portfolio, not to the person who logged in". "Whether the access token expires depends on your configuration."
- Uses the `instagram_*` permissions: "`instagram_content_publish` | Publish posts, reels, stories, and carousels".
- Resumable video upload is listed for Unified Login and Facebook Login, not for Instagram Login (Publishing guide table, "`rupload.facebook.com` (For resumable video uploads)").

### Permission name spellings differ between Meta's pages

- `instagram_business_content_publish` and `instagram_content_publish`: Overview, Publishing guide, Business Login page, Unified Login permissions.
- `instagram_business_content_publishing` and `instagram_content_publishing`: IG App Review page (both lists and the migration table) and the Instagram use-case page.
- Which spelling the dashboard shows was not checked.

### Account types

- "To use the APIs, your app users must have an Instagram professional account". "An Instagram professional account can represent a business or creator." (Overview)
- Personal accounts are excluded. The Unified Login troubleshooting table: "API calls return `(#10) Access is denied because the instagram account type is not business or creator.`" Cause: "The Instagram account is a personal account, or was switched to one after the client connected". It also says a client cannot see their account when "It's a personal account".
- Changelog: "The Instagram Basic Display API has been deprecated. All requests to the Instagram Basic Display API will return an error message." (Changelog, 4 Dec 2024 **(before June 2026)**)
- One setup per app: "You can only add one setup per app. If you want to implement both setups, create an app for each setup." (Instagram use-case page). IG App Review: "Your app can either use Facebook Login or Instagram Login but not both."

## 2. Access levels, App Review, Business Verification

### Access levels

- Overview: "Standard Access is the default access level for all apps … intended for apps that will only be used by people who have roles on them, during app development, or for testing your app. If your app only serves your Instagram professional account or an account you manage, Standard Access is all your app needs."
- Overview: Advanced Access "is the access level required if your app serves Instagram professional accounts that you don't own or manage … This access level requires App Review and Business Verification."
- IG App Review table: "I am a Tech Provider and my app serves multiple businesses" needs Advanced Access, App Review "**Required**", for both Instagram Login and Facebook Login. "My app is only for a business I own or manage" needs Standard Access, App Review "Not required".
- Permissions open to Advanced Access with Instagram Login (IG App Review): "Human Agent", "`instagram_business_basic`", "`instagram_business_content_publishing`", "`instagram_business_manage_comments`", "`instagram_business_manage_messages`".
- "To request Advanced Access to certain permissions, you need to make at least 1 successful API call" (IG App Review). The best-practices guide says the call must be "within 30 days of submitting for App Review" and that call data "will be logged within 2 days" (https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/app-review/submission-guide).
- Advanced Access brings a yearly check: "Apps that have Advanced Access for a permission or feature must complete Data Use Checkup, which is an annual process" (https://developers.facebook.com/documentation/development/graph-api/overview/access-levels).

### Is Business Verification required? Meta's pages differ in strength

- Overview (Instagram): Advanced Access "requires App Review and Business Verification". Also: "You must complete Business Verification if your app requires Advanced Access; if your app will be used by app users who do not have a Role on the app itself, or a Role in a Business that has claimed the app."
- Access levels page: "Business Verification is required to get Advanced Access." Its banner says apps "may have to be connected to a verified business", from "February 1, 2023" **(before June 2026)**.
- Business Verification page (https://developers.facebook.com/documentation/development/release/business-verification): "if your app requires advanced level access to permissions, you might need to complete Business Verification." Also: "Apps that request advanced access for permissions and apps that allow other Businesses to access their own data must be connected to a Business that has completed Business Verification."
- The same page: "If your app will only be used by app users who have a role on the app itself you do not need to complete verification; these users can grant your app any permissions at any time and all features are always active."
- The Instagram use-case page lists three steps to "Become a Tech Provider": "Verify your business", access verification, "Complete App Review". Access verification is now retired: "**Access Verification is no longer required.**" (https://developers.facebook.com/documentation/development/release/access-verification, linking a blog post dated 9 Oct 2026).

### What an App Review submission needs

From IG App Review unless marked otherwise:
- App settings: "App icon (1024x1024)", "Privacy Policy URL", "App Category", "Business Email".
- "Provide detailed instructions for Meta app reviwers to log in and test your app", and "If needed, provide any required test credentials". "Web or mobile Web is the only platform that currently supports Instagram API with Instagram Login."
- For each permission: describe its use, "Upload a screencast showing the end-to-end user experience", and agree to the allowed usage. The best-practices guide: "We will test your app using our own test accounts. **Do not include your _personal_ Meta Technologies app account's credentials.**"
- Data deletion: the Instagram Login setup steps say "add your Deauthorization callback URL and Data deletion request URL" (Instagram use-case page). To publish an app, the Threads use-case page asks for "A data deletion URL with instructions or a callback". The general rule: "all apps must inform users in their privacy policy how to request deletion of their data" (https://developers.facebook.com/documentation/development/create-an-app/app-dashboard/data-deletion-callback).
- Rejection rule: "If you request permissions or features that your app does not use or does not align with the allowed usage for that permission or feature, your submission will not be approved."
- **Review time:** "you should receive a decision within a week" (best-practices guide).
- Submission limits: at most "3" in progress at once and "15" (developer) or "30" (business portfolio) in any rolling 30 days (https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/app-review).

### Standard Access: who can publish without review

- App Review page: "If your app will only be used by app users who have a role on the app itself, App Review is not required." "unapproved permissions can only be requested from app users who have a role on the requesting app."
- Unified Login permissions page: "Standard Access lets you test with people who have a role on your app."
- Roles (https://developers.facebook.com/documentation/development/build-and-test/app-roles): "Apps can have up to 500 administrators." "An app that is linked to a Business Manager with Business Verification can have up to a combined total of 500 analytics users and testers." "Most apps, not linked, can have up to 50 testers."
- Testers must be close to the app: "You may only add a person as a Tester to your app if they are your employee or you have an agreement with them which establishes that they are acting on your behalf as a tester of your app."
- The Threads use case has its own "Threads Testers" role (Threads use-case page). No Instagram-specific tester role was found in the pages read.
- Business apps have no Development and Live modes: "Business apps do not have app modes and instead rely exclusively on access levels" (https://developers.facebook.com/documentation/development/create-an-app/app-dashboard/app-types).

## 3. One Meta app for Threads and Instagram?

Source: https://developers.facebook.com/documentation/development/create-an-app unless marked otherwise.
- "You can add multiple use cases to a single app, provided they are compatible with each other."
- Meta's only example names Threads with Pages: "you can add the **Access Threads API** use case to an app with the **Manage everything on your Page** use case, but you can't add the **Authenticate and request data from users with Facebook Login** use case since it is incompatible."
- "If you choose to add additional use cases later, ***only compatible use cases are displayed***."
- "**Use cases cannot be removed** after you create your app."
- "App types cannot be changed. If your app needs products, permissions, or features that are unavailable to its current type you must create a new app with a different type instead." (App Types page)
- Facebook Login for Instagram needs "a Meta Business type app" (Facebook Login page). The other setups' app type is not stated in what was read.
- The Threads use case has its own "Threads app ID" and "Threads app secret" (Threads use-case page); Instagram Login has its own "Instagram app ID" and "Instagram app secret" (Instagram use-case page).
- The use-case list on `create-an-app` (read in a browser) names "Manage messaging & content on Instagram" ("Publish posts, share stories, respond to comments, answer direct messages and more with the Instagram API") and "Access the Threads API". Its permission table lists, as optional for the Threads use case, "threads_share_to_instagram". For the Instagram use case it lists both `instagram_business_*` and `instagram_*` permissions, among them `instagram_business_content_publish` and `instagram_content_publish`.
- **Whether the Threads use case and the Instagram use case are compatible in one app is not stated on any page read.** The permission table does not cover compatibility, and no compatibility table was found. A web search found no Meta page on it.

## 4. Publishing

### The flow

From the Publishing guide unless marked otherwise.
- "`/<IG_ID>/media` — Create media container and upload the media"; "`/<IG_ID>/media_publish` — publish uploaded media using their media containers."; "`/<IG_CONTAINER_ID>?fields=status_code` — check media container publishing eligibility and status."
- Container: `image_url` or `video_url`; "`media_type` — If the container will be for a video, set to `VIDEO`, `REELS`, or `STORIES`." The answer is `{"id": "<IG_CONTAINER_ID>"}`.
- Publish: "`creation_id` set to the container ID". "On success, your app receives a JSON response with the Instagram Media ID."
- **Carousel:** "`children` — A comma separated list of up to 20 container IDs". "Carousels are limited to 20 images, videos, or a mix of the two." "Carousel images are all cropped based on the first image in the carousel, with the default being a 1:1 aspect ratio." Media reference: "Reels cannot appear in carousels".
- Reels: "include the `media_type=REELS` parameter along with the path to the video using the `video_url` parameter." A published reel reads back as `media_type` `VIDEO`; use `media_product_type` instead.
- Stories: `media_type` `STORIES`. "Stories expire after 24 hours." (Media reference)
- **No words-only post.** Every container type in the Media reference takes an image, a video (by `video_url` or a resumable upload) or `children`. No caption-only container was found.
- `media_publish` may answer a partial success: "`config_issue`", "`CAPTION_NOT_ATTACHED` — the media published without its caption", "`USER_TAGGING_FAILURE`". "The publish itself succeeded and the media ID is valid, so treat them as a signal to reconcile rather than as an error." (media_publish reference)
- AI label: `is_ai_generated` "to apply the AI info label" (Changelog, 22 Jun 2026).

### Container status

From the Publishing guide and https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-container:
- "`EXPIRED` — The container was not published within 24 hours and has expired."
- "`ERROR` — The container failed to complete the publishing process." With `ERROR`, the `status` field is "an error subcode".
- "`FINISHED` — The container and its media object are ready to be published."
- "`IN_PROGRESS` — The container is still in the publishing process."
- "`PUBLISHED` — The container's media object has been published."
- "We recommend querying a container's status once per minute, for no more than 5 minutes."
- "Video uploads are asynchronous, so receiving a container ID does not guarantee that the upload was successful." (Media reference)
- Container limit: "An Instagram account can only create 400 containers within a rolling 24 hour period" (Media reference).

### Publishing limit: Meta's pages give two numbers

- Publishing guide, "Rate Limit": "Instagram accounts are limited to 100 API-published posts within a 24-hour moving period. Carousels count as a single post." It is "enforced on the `POST /<IG_ID>/media_publish` endpoint". "We recommend that your app also enforce the publishing rate limit, especially if your app allows app users to schedule posts".
- Publishing guide, carousel section: "Accounts are limited to 50 published posts within a 24-hour period."
- media_publish reference: "An Instagram professional account can only publish 50 posts within a 24 hour moving period".
- content_publishing_limit reference (https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/content_publishing_limit): `quota_total` is "(currently `50`)"; the example answer shows `"quota_total": 50, "quota_duration": 86400`. `since` takes "A Unix timestamp no older than 24 hours."
- Separately, a general call limit: "`Calls within 24 hours = 4800 * Number of Impressions`" (Overview, "Rate Limiting").

### Media specs

From the Media reference.
- **Images:** "Format: JPEG"; "File size: 8 MB maximum."; "Aspect ratio: Must be within a 4:5 to 1.91:1 range"; "Minimum width: 320", "Maximum width: 1440" (scaled if needed). Publishing guide: "JPEG is the only image format supported. Extended JPEG formats such as MPO and JPS are not supported."
- **Reels:** "Container: MOV or MP4 (MPEG-4 Part 14), no edit lists, moov atom at the front of the file."; "Video codec: HEVC or H264, progressive scan, closed GOP, 4:2:0 chroma subsampling."; "Audio codec: AAC, 48khz sample rate maximum"; "Frame rate: 23-60 FPS."; "Video bitrate: VBR, 25Mbps maximum"; "Duration: 15 mins maximum, 3 seconds minimum"; "File size: 300MB maximum"; aspect ratio "between 0.01:1 and 10:1 but we recommend 9:16".
- **Reels cover:** "Format: JPEG", "File size: 8MB maximum".
- **Story images:** "Format: JPEG", "File size: 8 MB maximum." **Story video:** "Duration: 60 seconds maximum,  3 seconds minimum", "File size: 100MB maximum".
- **Caption:** "Maximum 2200 characters, 30 hashtags, and 20 @ tags." It is "**Not supported on images or videos in carousels**" (set it on the carousel container). "@Mentioned Instagram users receive a notification when the container is published." How the 2,200 is counted is not stated.
- **Alt text:** "`alt_text` … **For image posts only.** Alternative text, up to 1000 character, for an image. Only supported on a single image or image media in a carousel." "**Reels and stories are not supported.**" Added "March 24, 2025" **(before June 2026)**. It reads back on the media as "`alt_text` … Descriptive text for images, for accessibility." (https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media)
- Other fields: `collaborators` ("up to 3"), `user_tags`, `cover_url`, `thumb_offset`, `location_id`.
- No filters and no shopping tags: "Shopping tags are not supported." "Filters are not supported." (Publishing guide)

### Public addresses and uploads

- "We cURL media used in publishing attempts, so the media must be hosted on a publicly accessible server at the time of the attempt." (Publishing guide) Media reference, `image_url`: "We will cURL the image using the URL that you specify so the image must be on a public server."
- Address rule: "We strongly recommended the HTTP IETF standard character set for URLs, URLs that contain only US ASCII characters, or the request will fail" (Media reference). Nothing read mentions signed addresses or query strings.
- **Resumable upload is for video only and only with Facebook Login for Business.** "This is available only for apps that have implemented Facebook Login for Business." (https://developers.facebook.com/documentation/instagram-platform/content-publishing/resumable-uploads). Create with `upload_type=resumable` and `media_type` `REELS`, `STORIES` or `VIDEO`; the answer gives `"uri": "https://rupload.facebook.com/ig-api-upload/<API_VERSION>/<IG_MEDIA_CONTAINER_ID>"`. Then send the bytes with headers `offset` and `file_size`, or send `file_url` for a hosted file. Supported sources: "A file located on your computer" and "A file hosted on a public facing server, such as a CDN".
- No byte upload for images was found: images use `image_url` only.
- The Instagram Login "Upload media" page (`https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/upload-media`) **would not load**: its `.md` copy and a web fetch gave a script shell, and in a browser it showed only "Did you find this page helpful?". What it covers is not known.

## 5. Reading back, for exactly once

- `GET /<IG_USER_ID>/media`: "Get all IG Media on an IG User." "Returns a maximum of 10K of the most recently created media." "Story IG Media not supported" (use `/stories`). Supports "time-based pagination" with `since` and `until`. Its example answer lists only `id`s. (Media reference)
- Fields on a media item include "`caption`", "`permalink` … Permanent URL to the media.", "`shortcode`", "`timestamp` … ISO 8601-formatted creation date in UTC", "`media_product_type` … Can be `AD`, `FEED`, `STORY` or `REELS`. Available for Instagram API with Facebook Login only." (IG Media reference)
- Reading your own media is not hidden by the reel download setting: "Reading your own media through `GET /<IG_USER_ID>/media` or `GET /<IG_MEDIA_ID>` is not affected by this condition." `media_url` can be left out for copyrighted audio (Changelog, 30 Jul 2026).
- The container can be read: "`GET <HOST_URL>/<IG_CONTAINER_ID>`" with `status_code` `PUBLISHED` once published. The container's fields are `copyright_check_status`, `id`, `status`, `status_code`, and "There are no edges on this node." **No field that links a container to its published media id was found.** Only the `media_publish` answer gives the media id.
- Publishing guide, troubleshooting: "If you are able to create a container for a video but the `POST /<IG_ID>/media_publish` endpoint does not return the published media ID, you can get the container's publishing status by querying the `GET /<IG_CONTAINER_ID>?fields=status_code` endpoint."
- **No idempotency key** was found for `/media` or `/media_publish`. What a second `media_publish` of one container answers is not stated.
- Delete exists: `DELETE /{ig_media_id}` "with a new required permission `instagram_manage_contents`" (Changelog, 3 Dec 2025 **(before June 2026)**).

## 6. What the Threads wait shows about Meta's process

From the repo (`docs/connectors.md` "Threads", `docs/connectors-research.md`, `docs/PROGRESS.md`) and the Meta pages above:
- Builtiz's Meta app has run the Threads use case in tester mode since 29 Nov 2026. Only the app's Threads testers can connect, and posting works for them on real Threads. Builtiz decided on "Threads in tester mode until a verified business exists" (Register, 25 Nov).
- The order Meta sets: an app that serves people without a role on it needs Advanced Access for each permission. Advanced Access needs App Review, and Business Verification of the business portfolio the app is connected to (Overview; Business Verification page). Review is per permission: "Advanced Access, however, must be approved on an individual permission and feature basis through the App Review process." (access levels page)
- Meta's help page on Business Verification: "Ensure your business is a legal entity. Your business needs to be registered with local authorities and you'll need an official phone number or mailing address for your business." And: "You'll need to be able to receive a verification code sent to the phone number or email address of your business, or verify your business portfolio's domain." "Not all businesses need to or have the option to complete verification." (https://www.facebook.com/business/help/1095661473946872, read in a browser)
- Business Verification is done in Meta Business Suite, not in the app dashboard: "the verification process itself must be completed in the Facebook Business Manager" (Business Verification page). Meta asks for: "the legal business name, address, phone number and website. Check that the details you enter exactly match the details of your legal business entity." The website must load over HTTPS. Confirmation is by "email, phone, text message, WhatsApp message or domain verification". "A decision on your verification submission may take up to 14 business days." (https://www.facebook.com/business/help/2058515294227817, read in a browser)
- Documents, if no public record matches: "Certificate/Articles of Incorporation", "Business Registration or License Document", a government business tax document ("Self-filed tax documents are not accepted"), "Business Bank Statement", or a utility bill (only for address and phone; "A utility bill is not an acceptable document for Legal Business Name verification"). They "should validate the legal name of your business and your business's official mailing address or phone number". "You may also be asked to provide proof of website domain ownership if you choose to receive a verification code at your email address." (https://www.facebook.com/business/help/159334372093366, read in a browser)

## 7. Pages that would not load

- https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/upload-media: no text by `.md` copy, web fetch or browser.
- https://developers.facebook.com/documentation/development/create-an-app/use-cases-permission-mapping and `/development/app-customization`: 520-byte and 500-byte shells. The permission table was read on `create-an-app` in a browser instead.
- `/docs/instagram-platform/reference/ig-user/media` and `/docs/development/create-an-app/app-dashboard/use-cases`: 404.
- Meta Business Help Center pages (`2058515294227817`, `159334372093366`, `1095661473946872`): a plain fetch gave the title only; all three read in a browser.

## 8. Not confirmed

1. **The real publishing limit:** 100 (Publishing guide) or 50 (carousel section, `media_publish`, `content_publishing_limit`). `GET /<IG_ID>/content_publishing_limit?fields=config` on a real account answers it.
2. Whether the Threads use case and the Instagram use case can live in one Meta app. The dashboard shows only compatible use cases, and a use case cannot be removed once added, so adding one to the existing app cannot be undone.
3. The permission's exact name: `instagram_business_content_publish` or `…_publishing` (Meta's pages use both).
4. Whether Business Verification is strictly required or only "might" be for these Instagram permissions. The Instagram Overview says "requires"; the general pages say "may" or "might".
5. What Business Verification accepts beyond Meta's words: the business "needs to be registered with local authorities"; nothing more was read.
6. Whether a container id can be traced to its media id other than through the `media_publish` answer; what a second `media_publish` of one container answers.
7. Whether signed addresses with query strings (for example from object storage) work as `image_url` or `video_url`.
8. Whether Instagram Login has any way to send image or video bytes without a public address (the "Upload media" page did not load).
9. How the 2,200-character caption limit counts emoji and other characters.
10. When the Unified Login setup was added, and whether an existing Threads app can add it, since it needs an app owned by a business portfolio.
11. Whether a tester's own Instagram professional account can publish under Standard Access with Instagram Login. The Business Login page says Standard Access is for accounts "you own or manage and have added to your app in the App Dashboard"; how a tester's account is added was not read.
12. Whether an Instagram account linked to a Facebook Page with PPA or two-factor rules also blocks Instagram Login publishing (the pages tie those rules to the Page-linked setup).

## Closed 14 Dec

Read 13 to 14 Dec 2026 from Meta's `.md` pages (no dates on them). The brief built on these is `docs/research/2026-12-14-yt-tiktok-ig/instagram.md`. **Re-read by this session itself, 14 Dec, raw:** item 0 (both quotes), and the Unified Login pages in item 2 (get started, permissions, eligibility, business onboarding, authentication).

0. **A new app and Instagram Login: Meta's pages disagree.** Migration guide: "Newly created apps can't set up the Instagram API with Instagram Login." Create an Instagram app, step 6: "API setup with Instagram login is automatically added to your app." Only a new app's dashboard settles it.
1. **Adding the founder's account under Standard Access** (Not confirmed 11, closed): Instagram Login: "Add an Instagram account. This account must be public." (Create an Instagram app, step 7). Unified Login: "invite your Instagram professional account as an Instagram Tester", accepted at "Settings > Website permissions > Apps and websites > Tester Invites"; up to 50.
2. **Unified Login:** "The app must be owned by a business portfolio"; built on Facebook Login for Business; "Standard Access lets you test with people who have a role on your app"; the person picks a business portfolio; "Many clients think of their business as just their Instagram account"; the token "belongs to your client's business portfolio" and its expiry "depends on your configuration". The app flow offers "An unverified business portfolio" (inference: enough for Standard Access). Not supported yet: switching a personal account during login.
3. **Byte upload** (Not confirmed 8): the Instagram Login "Upload media" page still does not load; its index line speaks of resumable **video** upload, against the publishing guide ("Only for apps that have implemented Facebook Login for Business"). No image byte upload anywhere.
4. **Exactly once** (Not confirmed 6): no field links a container to its media id; a second `media_publish` is undocumented; nearest error `24 / 2207008` ("Try again 1–2 times in the next 30 seconds to 2 minutes"). **New:** the media reference marks `caption` "Available for Instagram API with Facebook Login only", and the API delete "only supports Instagram API with Facebook login".
5. **Container clock:** "once per minute, for no more than 5 minutes" (stated for video); image timing not stated; "Containers expire after 24 hours".
6. **Publishing limit** (Not confirmed 1): still 100 and 50; `content_publishing_limit` takes `instagram_business_basic` and `instagram_business_content_publish`; over the limit, `9 / 2207042`.
7. **Addresses** (Not confirmed 7): query strings, redirects and `Content-Type` not mentioned; errors `2207003` (too slow), `2207052` (could not fetch), `2207004` (over 8 MiB).
8. **Permission name** (Not confirmed 3, closed): the sign-in `scope` example uses `instagram_business_content_publish`; `_publishing` only on the App Review page.
9. **Tokens:** refresh unchanged; the short-lived answer may come in a `data` array; no revoke endpoint found; a deauthorize and a data deletion URL are asked for in the dashboard ("either a data deletion callback instruction URL or a callback URL").
10. **Threads and Instagram in one app** (Not confirmed 2): still not stated.
11. **Account type:** `/me` `account_type` is `Business` or `Media_Creator`.
12. **Caption** (Not confirmed 9): counting still not stated. **Carousel size disagrees:** 20 (publishing guide) against error `2207028` "no more than 10 photos/videos". **Collaborators disagree:** "up to 3" (media reference), "Up to 5" (collaborators edge), "Facebook Login for Business only" (Overview).
13. **Business Verification** (Not confirmed 4, closed enough): "You're required to connect your app to a business that has completed Business Verification before you can publish your app." (Create an Instagram app, step 2).
14. **App modes:** **correction to section 2:** Unified Login's pages say "while your app is in Development mode" and "it must be in Live mode"; "All newly created apps start out in Development mode" (App modes page). Whether Development-mode posts are visible to others is **not confirmed**.

Still open, for the live check: a new app's setups, the real daily limit, a second publish, caption read-back, image container timing, signed addresses, caption counting, 10 or 20, PPA and two-factor on Instagram Login (Not confirmed 12). Except the re-read lines named above, these come from a research agent's raw reads (notes in the session folder).
