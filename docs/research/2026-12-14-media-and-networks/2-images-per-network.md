# Images on each live network: facts sheet

As of 13 Dec 2026. Facts only, with no recommendations. Each fact gives its source, the day it was read (13 Dec 2026 unless noted) and a short quoted line. Where a page would not load, this sheet names it and does not fill the gap from memory. **Old** marks a source last changed before June 2026. **Undated** marks a page that shows no date.

How each connector posts today (from `docs/connectors.md` and `docs/connectors-research.md`; none of them sends images yet, and "Later" lists "Images (they need object storage first)"):

- **Bluesky:** app password, AT Protocol, the person's own PDS.
- **LinkedIn:** the person's own profile. The scopes are `openid profile w_member_social`, and every call sends `LinkedIn-Version: 202611`.
- **Mastodon:** any server. The scopes are `read:accounts read:statuses write:statuses`, with no `write:media`. Scopes are fixed per server once registered, so adding one later means registering again (`connectors.md`, Mastodon).
- **X:** Builtiz's own app, on pay-per-use. Its scopes already include `media.write`.
- **Threads:** Meta Graph, with `threads_basic` and `threads_content_publish`. A post is a container, then a publish.
- **Telegram:** each person's own bot, called through `sendMessage`.
- **Discord:** a channel webhook, called through Execute Webhook with `wait=true`.

How the sources were read:

- **Bluesky:** its docs site now redirects (308) from `docs.bsky.app` to `bsky.network`, and those pages came back blank to an automated read. They were read from the docs' own repo instead: `github.com/bluesky-social/bsky-docs` at `fd3d7f8bae`.
- **Lexicons:** read from `github.com/bluesky-social/atproto` at `fec4a5d4f6`.
- **Mastodon:** read from `github.com/mastodon/documentation` at `1fc0e56ce0`, and from the server code at `github.com/mastodon/mastodon`, tag `v5.0.1` (10 Dec 2026).
- **Discord:** read from `github.com/discord/discord-api-docs` at `38e22fab` (11 Dec 2026).
- **X:** read from the `.md` copies of `docs.x.com` pages.
- **Telegram:** read from the Bot API reference, version 10.5 of 22 Nov 2026.
- **LinkedIn:** read from Microsoft Learn, version `li-lms-2026-11`.
- **Threads:** read from `developers.facebook.com` through a fetch tool that summarises. Its quotes are as that tool returned them; the overview's specification lines were fetched a second time, asking for the exact words.

## 1. Bluesky

**How an image is posted.** Two steps:

1. Upload the raw bytes with `com.atproto.repo.uploadBlob`, which answers a `blob`.
2. Put that blob in the post record's `embed` as `app.bsky.embed.images`.

Bluesky takes the bytes. It never fetches an image from a URL.

- The Posts guide shows the upload as a POST to `/xrpc/com.atproto.repo.uploadBlob`, with the image's `Content-Type` and the session's bearer token (`bsky-docs/docs/advanced-guides/posts.md`, "Images embeds"; **Old**: last changed 8 May 2026).
- The guide's own words: "The blob is then included in a `app.bsky.embed.images` array, along with an alt-text string and an aspect ratio."
- The answer looks like `{"$type":"blob","ref":{"$link":"bafkrei…"},"mimeType":"image/png","size":760898}`. The `ref` is a content hash (CID).

**Limits.** From the `app.bsky.embed.images` lexicon (`atproto/packages/bsky/lexicons/app/bsky/embed/images.json`, last commit 15 Oct 2026):

- At most 4 images: `"images": … "maxLength": 4`.
- The size limit per image is 2,000,000 bytes. That is 2 MB, not 2 MiB: `"maxSize": 2000000`, "May be up to 2 MB, formerly limited to 1 MB."
- Formats: `"accept": ["image/*"]`. The lexicon names no single format.
- The Posts guide's sample checks the same number: "this size limit is specified in the app.bsky.embed.images lexicon … 2000000 bytes maximum".
- **Aspect ratio:** `aspectRatio` is optional. The guide says: "If you don't know the image aspect ratio … it is best to leave the `aspectRatio` field undefined instead of guessing."
- **EXIF:** the guide's sample code has `# TODO: strip EXIF metadata here, if needed`. It does not say whether the server strips EXIF.
- **Animated GIF:** nothing in the lexicon or the guide covers it.
- **Size of the upload itself** (separate from the 2,000,000 limit on a post's image):
  - Bluesky's hosted PDS caps it at 50 MB: "The current limit is 52,428,800 bytes (50 MByte)" (`rate-limits.md`; **Old**: last changed 21 Apr 2026).
  - The self-hosted PDS code defaults to 5 MB: `blobUploadLimit: env.blobUploadLimit ?? 5 * 1024 * 1024, // 5mb` (`atproto/packages/pds/src/config/config.ts`).

**Alt text.**

- `alt` is required on every image: `"required": ["image", "alt"]`.
- The lexicon sets no maximum length; `alt` has no `maxLength`.
- An empty string is allowed by the schema (it is a plain string).

**When it fails.**

- The `uploadBlob` lexicon (**Old**: last changed 12 Feb 2024) says: "Blob restrictions (mimetype, size, etc) are enforced when the reference is created."
- So an image that is too large or the wrong type is refused when the post is created, not when it is uploaded.
- The exact error words are not documented on the pages read.

**Lifetime and repeats.**

- An upload that no post uses is deleted. The same lexicon says: "The blob will be deleted if it is not referenced within a time window (eg, minutes)."
- No exact time is given.
- Because `ref` is a content hash, the same bytes give the same `ref`. This is inferred from the CID format; no page read says it in words.

**Cost and limits.**

- Bluesky charges nothing.
- Record writes: "5,000 points per hour and 35,000 points per day", where a CREATE is 3 points (`rate-limits.md`).
- All API requests: "Rate limited by IP – 3000 per 5 minutes".
- No limit specific to `uploadBlob` is listed.

## 2. Mastodon

**How an image is posted.** Two steps:

1. Upload with `POST /api/v2/media` (multipart `file`; scope `write:media`). The answer is a MediaAttachment.
2. Pass its `id` in `media_ids[]` on `POST /api/v1/statuses`.

Mastodon takes the bytes, never a URL. Sources: `documentation/content/en/methods/media.md` (**Old**: last changed 1 May 2026) and `methods/statuses.md` (last changed 29 Jul 2026).

- On the scope: "**OAuth:** User token + `write:media`". Builtiz's Mastodon scopes do not include it today.
- **Sync or async:**
  - "4.0.0 - Smaller media formats (image) will be processed synchronously and return 200 instead of 202. Larger media formats (video, gifv, audio) will continue to be processed asynchronously and return 202."
  - A 202 means "the full-size file is still processing … the MediaAttachment's `url` will still be null". The client then polls `GET /api/v1/media/:id`.
  - That poll answers "206: Partial content – The media attachment is still being processed", and 200 once done.
- **Alt text:** `description`, "A plain-text description of the media, for accessibility purposes." It can be sent with the upload or changed later with `PUT /api/v1/media/:id` "before it is attached to a status and posted".
- **Focal point:** `focus`, "Two floating points (x,y), comma-delimited, ranging from -1.0 to 1.0."
- **On the status:** `media_ids[]` is "Array of String. Include Attachment IDs to be attached as media. If provided, `status` becomes optional, and `poll` cannot be used."

**Limits are per server.** Each server publishes its own in `GET /api/v2/instance` under `configuration` (`entities/Instance.md`, last changed 17 Nov 2026):

- `statuses.max_media_attachments`: "The maximum number of media attachments that can be added to a status." The docs' example is `4`.
- `media_attachments.image_size_limit`: "The maximum size of any uploaded image, in bytes." The example is `16777216` (16 MiB).
- `media_attachments.image_matrix_limit`: "The maximum number of pixels (width times height) for image uploads." The example is `33177600`.
- `media_attachments.description_limit`: "The maximum size of a description, in characters." The example is `1500`.
- `media_attachments.supported_mime_types`: the example lists `image/jpeg`, `image/png`, `image/gif`, `image/heic`, `image/heif`, `image/webp`, `image/avif`, and video and audio types.

**The v5.0.1 code differs from the docs' example** (`app/models/media_attachment.rb` at tag `v5.0.1`):

- **Alt text length:** the code has `MAX_DESCRIPTION_LENGTH = 10_000`, against the example's 1,500.
- **Formats:** the code has `IMAGE_MIME_TYPES = %w(image/jpeg image/png image/gif image/webp) … # NOTE: HEIC/HEIF/AVIF are temporarily disabled for security reasons.`
- **Size:** the code has `IMAGE_LIMIT = 16.megabytes`.
- What a given server answers depends on its version. Older servers differ again.
- **Animated GIF:** `image/gif` is accepted. The docs list "gifv" among the larger formats that answer 202. This sheet did not confirm whether an animated GIF is turned into a video.

**When it fails** (`media.md`):

- A wrong or unsupported file: "422: Unprocessable entity – File or file type is unsupported or invalid", with body `"Validation failed: File content type is invalid, File is invalid"`.
- A thumbnail that cannot be made: "500 … Error processing thumbnail for uploaded media".
- While polling, "422 … There was an error processing the media attachment".
- An attachment that is not the caller's, or does not exist: "404 … Record not found".
- A file over the size limit fails validation (the code's `validates_attachment_size`). The exact answer for "too large" is not shown in the docs.

**Lifetime and repeats.**

- An unattached upload is removed after a day. In `app/lib/vacuum/media_attachments_vacuum.rb` (v5.0.1, code, not docs): `TTL = 1.day.freeze` … `.unattached.created_before(TTL.ago)`.
- Each upload makes a new attachment. The upload call takes no idempotency key.
- `DELETE /api/v1/media/:id` deletes "a media attachment that is not currently attached to a status".

**Cost and limits.**

- Mastodon charges nothing.
- `documentation/content/en/api/rate-limits.md`: "`POST /api/v1/media` can be called 30 times within 30 minutes."
- That line names v1 only. Whether v2 shares the same limit is not stated.
- Overall: "All endpoints and methods can be called 300 times within 5 minutes."
- These are Mastodon's defaults. A server can change them.

## 3. X

**How an image is posted.** Two steps:

1. Upload with `POST https://api.x.com/2/media/upload`, one request: base64 `media` in JSON, or raw bytes in multipart, with `media_category=tweet_image`.
2. Pass the answered `id` in `media.media_ids` on `POST /2/tweets`.

X takes the bytes, never a URL.

- The Upload Media page (`docs.x.com/x-api/media/upload-media`; OpenAPI `version: '2.175'`; **Undated**): "Uploads a media file in one request and returns its id … For a Post, set media_category to tweet_image (JPG, PNG, GIF or WEBP, up to 5 MB) or tweet_gif".
- **Chunked upload**, for video and large files (`x-api/media/quickstart/media-upload-chunked`; **Undated**), in four steps:
  1. `POST /2/media/upload/initialize`
  2. `POST /2/media/upload/{id}/append`
  3. `POST /2/media/upload/{id}/finalize`
  4. `GET /2/media/upload?command=STATUS&media_id=…`, "when `processing_info` is returned"
- The same page warns: "Do not send `command=INIT`, `command=APPEND`, or `command=FINALIZE` to `POST /2/media/upload`. Those command-style parameters were the previous upload protocol."
- **Processing states:** `pending`, `in_progress`, `succeeded`, `failed`. The answer includes `check_after_secs`.
- **Scope:** the OpenAPI security block for upload lists `OAuth2UserToken: - media`.
  - The OAuth 2.0 scopes page (`docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code#scopes`) says: "`media` | Upload and access media (replaces deprecated alias `media.write`; existing `media.write` tokens continue to work)."
  - Builtiz asks for `media.write` today.
- **v1.1 `media/upload`:** the changelog (`docs.x.com/changelog`) has "Launch of media upload endpoints" (Jan 2025) and "Improvements to media upload endpoint", which links "Media upload endpoints update and extended migration deadline" (Apr 2025). Both entries are **Old**.
  - The forum post (`devcommunity.x.com/t/…/241818`) **would not load** (403).
  - So the date v1.1 upload stopped, or stops, is **not confirmed** here.

**Limits.** From `x-api/media/quickstart/best-practices` and `x-api/media/introduction` (**Undated**):

- **Count:** "You may attach up to 20 photos, 1 animated GIF or 1 video in a Post."
  - The Create Post schema agrees: `media_ids` … `minItems: 1`, `maxItems: 20`.
  - X used to allow 4. The 20 is as read on 13 Dec; how the X app shows 20 is not checked.
- **Formats and size:** "Supported image media types: `JPG`, `PNG`, `GIF`, `WEBP`". "Image size: `<= 5 MB`".
- **Animated GIF:** "`<= 15 MB` with chunked upload (`<= 5 MB` with simple `POST /2/media/upload` for `tweet_gif`)". The page also says: "A GIF may fail during Post creation even if it is within the file size limit." It advises "Number of frames: `<= 350`" and "Number of pixels: `<= 300 million` (`width` * `height` * `num_frames`)".
- **Upload and post are checked separately:** "Upload limits and Post-create limits are separately enforced. A `media_id` that finalized successfully can still be rejected by `POST /2/tweets`."
- **Limits follow the account:** "Limits follow the authenticated user (X Premium / verified status), not your developer API plan."
- No limit on image dimensions or aspect ratio is stated for images.

**Alt text.**

- Alt text is a separate call after the upload: `POST /2/media/metadata` with `metadata.alt_text.text`.
- Schema: `CreateMediaMetadataMetadataAltText` … `text` … `maxLength: 1000` (`x-api/media/create-media-metadata`).

**Lifetime.**

- The upload answer has `expires_after_secs`, shown as `86400` (24 hours) in the chunked page's sample.
- The schema describes it as "Seconds until the upload session expires."
- The docs do not say in those words whether an unused `media_id` can still be attached after that.

**Repeats.** Each upload answers a new id. The pages read name no idempotency key for upload.

**Cost** (`docs.x.com/x-api/getting-started/pricing`; **Undated**; it says "Prices are subject to change"):

| Row as written on the page | Unit cost |
|---|---|
| Post: Create | $0.015 per request |
| Post: Create (with URL) | $0.200 per request |
| Media Metadata | $0.005 per request |
| Posts: Read | $0.005 per resource |

- The page has **no row for media upload** and no row for "post with media". It also says "Different endpoints have different costs. View current rates in the Developer Console."
- So whether `POST /2/media/upload` is charged, and whether a post with images counts as "Post: Create" or as "with URL" (X adds a media link to the post's text), is **not confirmed**.
- Adding alt text is "Media Metadata": $0.005 per image, if that row covers `POST /2/media/metadata`. The page does not map rows to endpoints.

**Rate limits** (`x-api/fundamentals/rate-limits`, "Media", Per App | Per User):

- `POST /2/media/upload`: 50,000/24hrs | 500/15min
- `GET /2/media/upload`: 100,000/24hrs | 1,000/15min
- `initialize`, `append` and `finalize`: 180,000/24hrs | 1,875/15min each
- `POST /2/media/metadata`: 50,000/24hrs | 500/15min

**When it fails.**

- `processing_info.state: failed` during processing.
- Otherwise X's usual problem answers (for example `https://api.x.com/2/problems/too-many-requests`).
- The pages read list no image-specific error words for "too large" or "wrong type".

## 4. LinkedIn

**How an image is posted.** Three steps:

1. `POST https://api.linkedin.com/rest/images?action=initializeUpload` with `{"initializeUploadRequest":{"owner":"urn:li:person:…"}}`. The answer has `uploadUrl`, `uploadUrlExpiresAt` and `image` (`urn:li:image:…`).
2. PUT the bytes to `uploadUrl`.
3. `POST /rest/posts` with `content.media.id` set to the image URN, and `altText`.

LinkedIn takes the bytes, never a URL.

- All calls need "`Linkedin-Version: {Version in YYYYMM format}` and `X-Restli-Protocol-Version: 2.0.0`".
- Source: "Image API" (`learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api`, `updated_at` 24 Jun 2026).
- **Upload step:** the Images page links to the Assets page for it: "Use the `uploadUrl` from the previous step to upload the image. Use a PUT method to upload the image." "The upload call requires a valid OAuth token in the 'Authorization' header." The sample answer is `HTTP/2 201` (`…/shares/vector-asset-api`, `updated_at` 28 Jan 2026, **Old**).
- **No synchronous mode:** "`SYNCHRONOUS_UPLOAD` is not supported in Images API."
- **Post created:** "A successful response returns a `201 Created` HTTP status code and the ID in the `x-restli-id` response header" (Images page, "Create Image content").
- **Several images:** `content.multiImage.images[]`, "minimum of 2 images and maximum of 20 images", each with its own `altText` (`…/shares/multiimage-post-api`, `updated_at` 30 Apr 2026, **Old**). It is organic only: "API partners can only create non-sponsored multiImage posts."

**Permissions: is `w_member_social` enough?**

- To upload and to post, yes.
- The Images page says: "The permissions required for rest/images access are: `rw_ads`, `w_member_social`, `w_organization_social`, and `w_power_creators`."
- On a member's own image: "For images with member URN owners, the caller must match the image owner."
- The Posts page (`updated_at` 13 May 2026, **Old**): "w_member_social | Post, comment, and like posts on behalf of an authenticated member."
- **But it cannot read an image's status.** The Images page: "`w_member_social` permission are write-only and tokens with only `w_member_social` permissions would be unable to perform a GET call for rest/images." It adds: "This only applies to versioned gateway calls. `w_member_social` permissions are sufficient to make legacy GET calls to rest/images."
- So with Builtiz's scopes, `GET /rest/images/{urn}` (WAITING_UPLOAD, PROCESSING, AVAILABLE) is refused on the versioned API.

**Limits** (Images page; the MultiImage page says the same):

- "Images with less than 36,152,320 pixels."
- "JPG, GIF, and PNG formats"
- "GIF format supports up to 250 frames"
- A maximum file size in bytes is **not stated** on the Images, MultiImage or Posts pages.

**Alt text.** "Maximum length is 4,086 characters, recommended length is less than 120 characters" (Images and MultiImage schema).

**Processing states.**

- `status` is one of `WAITING_UPLOAD`, `PROCESSING`, `AVAILABLE` or `PROCESSING_FAILED`.
- The page defines the failure: "PROCESSING_FAILED - Processing failed due to client error such as file size too large, unsupported file format, internal error … or other issue."
- The Assets page warns, about its own older flow: "If the post is created before confirming image upload success and the image upload fails to process, the post won't be visible to members."

**When it fails.**

- Images page errors: "400 | INVALID_IMAGE_ID", "400 | NOT_FOUND | Could not find entity".
- A 403 body: "Accessing this image resource is forbidden. Please check your permissions for this resource".
- Assets page errors (they may also apply to the upload URL; not stated): "413 | REQUEST_ENTITY_TOO_LARGE" and "415 | UNSUPPORTED_MEDIA_TYPE".
- Posts page errors: "400 | INVALID_URN_TYPE … Verify the URN type used for fields such as `author` or `content.media.id`."

**Lifetime and repeats.**

- `uploadUrlExpiresAt` is given in milliseconds; the sample shows one value. No length is stated.
- How long an image URN lives if no post uses it is **not stated**.
- On reuse: "Images uploaded with the Images API can now be reused across different image and image ad formats." Said of ads; posts are not named.
- Each `initializeUpload` makes a new URN.

**Cost.** LinkedIn charges nothing for these calls. Rate limits for images are not given on these pages.

**Versions.** Every page carries: "The Marketing Version 202601 … will be sunset on January 15, 2027." Builtiz sends `202611`.

## 5. Threads

Threads is built but not yet run against real Threads (Task Board 44.891).

**How an image is posted.** Threads fetches the image from a public URL. It does not take bytes.

1. `POST /{threads-user-id}/threads` with `media_type=IMAGE` and `image_url`. The answer is a container id.
2. Wait.
3. `POST /{threads-user-id}/threads_publish` with that container.

Sources: `developers.facebook.com/docs/threads/posts` (**Undated**; its newest dated note is from 22 Dec 2025) and `/docs/threads/reference/publishing` (**Undated**).

- On the URL: `image_url` is "The public URL of the image. Required if `media_type=IMAGE`." The posts page says Threads fetches it and "it must be on a public server."
- On the wait: "Wait about 30 seconds before publishing a Threads media container". Builtiz already does this for text.
- **Carousel**, in three steps:
  1. One container per image with `is_carousel_item=true`.
  2. A container with `media_type=CAROUSEL` and `children` ("A comma-separated list of the media container IDs of the carousel items").
  3. Publish that container.

  The rule: "Carousels must have at least 2 and no more than 20 total images, videos, or a mix of the two."

**Limits** (`/docs/threads/overview`, "Image specifications", exact words; **Undated**):

- "JPEG and PNG image types are the officially supported formats for image posts."
- "8 MB maximum."
- Aspect ratio limit "10:1".
- Minimum width "320 (will be scaled up to the minimum if necessary)".
- "Images larger than 4096 x 4096 pixels are scaled down to fit."
- Colour space: "sRGB. Images using other color spaces will have their color spaces converted to sRGB."
- GIF is not among the formats.

**Alt text.** `alt_text`: "The maximum length of `alt_text` is 1,000 characters" (reference page).

**Container lifetime and states** (`/docs/threads/troubleshooting`; **Undated**):

- "EXPIRED — The container was not published within 24 hours and has expired."
- Other states: `ERROR`, `FINISHED`, `IN_PROGRESS`, `PUBLISHED`.
- The listed `error_message` values are all for video (for example `FAILED_DOWNLOADING_VIDEO`, `INVALID_ASPEC_RATIO`, sic). **No image-specific error values are documented** on that page.
- Builtiz's own record (`connectors.md`, Threads): a publish 114 ms after `FINISHED` once answered "The media with id … cannot be found".

**Cost and limits.**

- Threads charges nothing.
- "Threads profiles are limited to 250 API-published posts within a rolling 24-hour period." The overview also says carousels "count as a single post."

**Repeats.** Each container call makes a new container. No idempotency key is named.

## 6. Telegram

**How an image is posted.**

- `sendPhoto(chat_id, photo, caption)` for one image.
- `sendMediaGroup(chat_id, media)` for an album.

Source: `core.telegram.org/bots/api`, Bot API 10.5.

The "Sending files" section names three ways to send:

1. By `file_id`: "If the file is already stored somewhere on the Telegram servers, you don't need to reupload it … There are no limits for files sent this way."
2. By URL: "Provide Telegram with an HTTP URL for the file to be sent. Telegram will download and send the file. 5 MB max size for photos and 20 MB max for other types of content."
3. By upload: "Post the file using multipart/form-data in the usual way … 10 MB max size for photos, 50 MB for other files."

**Limits** (`#sendphoto`):

- "The photo must be at most 10 MB in size. The photo's width and height must not exceed 10000 in total. Width and height ratio must be at most 20."
- **Caption:** "Photo caption … 0-1024 characters after entities parsing". A text message allows 4,096, so a post with an image has a quarter of the room.
- `show_caption_above_media`: "Pass True if the caption must be shown above the message media."
- **Album:** `sendMediaGroup` "must include 2-10 items". The answer: "On success, an Array of Message objects that were sent is returned." So an album is several messages, each with its own `message_id`.
- **Animated GIF:** `sendAnimation`, for "GIF or H.264/MPEG-4 AVC video without sound". It falls under the general file limits above, since `sendAnimation` gives no size of its own.
- **Sending by URL:** "the target file must have the correct MIME type."

**Alt text.** None was found in what was read. `InputMediaPhoto` and `sendPhoto` have no alt or description field, and the reference has no "alt text" or "accessib…" wording for media.

**Reusing a file.**

- `file_id`: "Identifier for this file, which can be used to download or reuse the file." It "is unique for each individual bot and can't be transferred from one bot to another."
- And: "a file can have different valid file_ids even for the same bot."
- No expiry is stated for a `file_id`.

**When it fails.** Error words are not documented, as on the text path. The facts sheet of 8 Dec 2026 covers this.

**Cost and limits.**

- Telegram charges nothing.
- The FAQ's per-chat limits (one message a second in a chat; 20 a minute in a group) apply.
- Whether an album counts as one message or as several against those limits is not documented in what was read.

**Repeats.** `sendPhoto` and `sendMediaGroup` take no idempotency key.

## 7. Discord

**How an image is posted.**

- Execute Webhook (`POST /webhooks/{id}/{token}?wait=true`) with a `multipart/form-data` body.
- Each file goes in `files[n]`, and its metadata in `attachments`, inside `payload_json`.
- Discord takes the bytes. An embed's `image.url` can point at a URL instead, and Discord shows it from there. That is an embed, not an attachment.
- Sources: `discord-api-docs/developers/resources/webhook.mdx` ("Execute Webhook") and `developers/reference.mdx` ("Uploading Files", last changed 7 Dec 2026).
- From the reference: "Each file parameter must be uniquely named in the format `files[n]` such as `files[0]`, `files[1]`, or `files[42]`. The suffixed index `n` is the snowflake placeholder that can be used in the `attachments` field".
- **Embeds:** "Images can also be referenced in embeds using the `attachment://filename` URL." Execute Webhook allows "array of up to 10 embed objects".

**Limits.**

- **Size:** "The file upload size limit applies to each file in a request. The default limit is `20 MiB` for all users, but may be higher for users depending on their Nitro status or by the server's Boost Tier."
- **Count:** the error table (`developers/topics/opcodes-and-status-codes.mdx`) has "30015 | Maximum number of attachments in a message reached (10)".
- **Formats:** no allowed image types are listed. Any file can be attached; which ones show as images is not documented in what was read.

**Alt text.** The attachment request structure has "description? | string | description (alt text) for the file (max 1024 characters)" (`developers/resources/message.mdx`).

**When it fails** (opcodes table):

- "40005 | Request entity too large. Try sending something smaller in size"
- "50045 | File uploaded exceeds the maximum size"
- "50046 | Invalid file uploaded"
- "50123 | The provided file type is invalid."

**Lifetime and repeats.**

- Nothing is uploaded ahead, so nothing expires. The file travels with the message.
- Execute Webhook takes no idempotency key (`connectors.md`, Discord: `check: 'none'`).

**Cost and limits.**

- Discord charges nothing.
- Builtiz's live check read a bucket of 5 sends per webhook in about 1.3 seconds (`connectors.md`, Discord).

## 8. Comparison

| Network | Max images a post | Max size an image | Formats | Alt text max | By URL or bytes | Upload id lifetime | Cost |
|---|---|---|---|---|---|---|---|
| Bluesky | 4 | 2,000,000 bytes | `image/*` (none named) | none set (required field) | bytes (`uploadBlob`) | deleted if unused "within a time window (eg, minutes)" | free |
| Mastodon | per server (docs example 4) | per server (example and v5.0.1 code: 16 MiB) | per server (v5.0.1: JPEG, PNG, GIF, WebP; HEIC/HEIF/AVIF off) | per server (example 1,500; v5.0.1 code 10,000) | bytes (`/api/v2/media`) | unattached removed after 1 day (code) | free; 30 uploads / 30 min (v1 line) |
| X | 20 photos, or 1 GIF, or 1 video | 5 MB (GIF 15 MB chunked) | JPG, PNG, GIF, WEBP | 1,000 (separate call) | bytes (`/2/media/upload`) | `expires_after_secs` 86400 ("upload session") | upload: no price row; alt text $0.005; post $0.015 or $0.200 "with URL" (not confirmed which applies) |
| LinkedIn | 20 (multiImage, at least 2) | not stated (< 36,152,320 pixels) | JPG, GIF (250 frames), PNG | 4,086 | bytes (PUT to `uploadUrl`) | not stated | free |
| Threads | 20 (carousel, at least 2) | 8 MB | JPEG, PNG | 1,000 | public URL (Meta fetches) | container expires after 24 h unpublished | free; 250 posts / 24 h |
| Telegram | 10 (album, at least 2) | 10 MB upload, 5 MB by URL | photo (types not listed) | none found | either (URL, multipart, or `file_id`) | `file_id` no expiry stated | free |
| Discord | 10 | 20 MiB default | not listed | 1,024 | bytes (multipart with the message) | none (no separate upload) | free |

## 9. Not confirmed (only a live check would show)

1. **X:** whether `POST /2/media/upload` costs anything, and whether a post with images is billed as "Post: Create" ($0.015) or "Post: Create (with URL)" ($0.200).
2. **X:** whether a `media_id` older than 24 hours can still be attached.
3. **X:** whether the `media.write` scope Builtiz holds is accepted by `/2/media/upload` and `/2/media/metadata`. The docs say yes ("existing `media.write` tokens continue to work").
4. **X:** whether 20 photos really post through the API for an account without Premium.
5. **X:** the date v1.1 `media/upload` stopped. The forum post would not load.
6. **Bluesky:** how many minutes an unreferenced blob survives on Bluesky's hosted PDS.
7. **Bluesky:** the exact error when a 2,000,001-byte image or a non-image is referenced in a post.
8. **Bluesky:** whether Bluesky's app shows animated GIFs from `embed.images`.
9. **Mastodon:** on the servers people use, the real values of `max_media_attachments`, `image_size_limit` and `description_limit`.
10. **Mastodon:** whether `POST /api/v2/media` shares the 30-in-30-minutes limit.
11. **Mastodon:** the answer for a file over the size limit.
12. **LinkedIn:** the maximum file size.
13. **LinkedIn:** how long an unused image URN and its `uploadUrl` live.
14. **LinkedIn:** whether a post made while the image is still `PROCESSING` is refused, posted without the image, or posted invisible. With only `w_member_social`, the image's status cannot be read on the versioned API.
15. **LinkedIn:** the error words for a too-large or wrong-type upload to `uploadUrl`.
16. **Threads:** what the container status shows when Meta cannot fetch `image_url` (404, not public, wrong type, over 8 MB). No image error values are documented.
17. **Threads:** whether a URL that needs a signed query string (an object-storage link that expires) is fetched.
18. **Telegram:** whether an album counts as one message or as several against the per-chat limits.
19. **Telegram:** the error words for an image over 10 MB, or a URL Telegram cannot fetch.
20. **Discord:** which file types show as images.
21. **Discord:** whether a channel's webhook gets a size limit above 20 MiB in a boosted server.
22. **Every network:** whether metadata (EXIF, location) is stripped on upload.
