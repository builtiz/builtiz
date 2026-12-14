# Slice 2, sessions A and B: what the facts sheet left open

As of 13 Dec 2026. Facts only, each with its source, the day it was read and a short quoted line. `2-images-per-network.md` holds the rest; this file fills the gaps the slice's build needed for Mastodon (session A), X and LinkedIn (session B).

## Mastodon (session A)

Read 13 Dec 2026 from Mastodon's server code on GitHub (`github.com/mastodon/mastodon`), tags `v5.0.1`, `v4.5.0`, `v4.3.0`, `v4.2.0`, `v4.0.0` and `v3.5.0`.

**The limits, by version** (`app/models/media_attachment.rb`, `app/models/status.rb`):

| Version | Images a post | Image size (`IMAGE_LIMIT`) | Description (`MAX_DESCRIPTION_LENGTH`) | Image types |
|---|---|---|---|---|
| 3.5.0, 4.0.0 | 4 | `10.megabytes` | `1_500` | (not read) |
| 4.2.0 | (not read) | `16.megabytes` | `1_500` | (not read) |
| 4.3.0, 4.5.0 | 4 | `16.megabytes` | `1_500` | JPEG, PNG, GIF, HEIC, HEIF, WebP, AVIF |
| 5.0.1 | 4 | `16.megabytes` | `10_000` | JPEG, PNG, GIF, WebP: "HEIC/HEIF/AVIF are temporarily disabled for security reasons" |

- So the limit every server from 3.5 on takes: 4 images, under 10 MB each (Rails' `10.megabytes` is 10,485,760 bytes, and the check is `less_than`), a description of 1,500 characters, and JPEG, PNG, GIF or WebP. Builtiz stores JPEG or PNG (slice 1), so HEIC being off on 5.0.1 never matters.
- A server can change these with its own settings in some versions; Builtiz uses the lowest common values and does not read each server's (`GET /api/v2/instance`, `configuration.media_attachments`). Not built: per-server limits.

**Uploading** (`app/controllers/api/v2/media_controller.rb`, `api/v1/media_controller.rb`, 5.0.1):

- Scope: `doorkeeper_authorize! :write, :'write:media'`. A token without it answers 403, which Mastodon words "This action is outside the authorized scopes" (confirmed: `Api::BaseController` at v4.2.0 answers 403 with these words).
- `POST /api/v2/media` "create": `media_attachments.create!(media_and_delay_params)`, answering `status_from_media_processing`: `@media_attachment.not_processed? ? 202 : 200`.
- Only "larger" formats wait: `delay_processing? = @delay_processing && larger_media_format?`, and `larger_media_format?` is `video_or_gifv? || audio?`. A GIF is turned into a `gifv` (the model converts when `file_content_type == 'image/gif'`), so **a GIF may answer 202 and be processed later**; from 4.0, JPEG, PNG and WebP answer 200 at once (3.5's `Api::V2::MediaController#create` answers 202 for every upload, so each image there waits a second before its first read). Whether a server turns the GIF inside the upload or after it was not proved from the code; the connector handles both (200, or 202 and a wait).
- While it waits, `GET /api/v1/media/:id` answers 206 ("`not_processed? ? 206 : 200`"), and 422 "Error processing thumbnail for uploaded media" when processing failed.
- A file Mastodon cannot read: 422 "File type of uploaded media could not be verified". A thumbnail it cannot make: 500 "Error processing thumbnail for uploaded media". A file over the size limit fails `validates_attachment_size`: a 422 "Validation failed" (the exact words not read).
- `GET /api/v1/media/:id` finds only uploads no post uses: `media_attachments.where(status_id: nil).find(params[:id])`. An upload already attached answers 404, the same as one that does not exist.

**Posting with images** (`app/services/post_status_service.rb`, `config/locales/en.yml`, 5.0.1):

- The `Idempotency-Key` is checked first, before the images: `with_idempotency do validate_media! …`, and a key seen within the hour answers the post it made (`raise IdempotencyError, idempotency_duplicate`, `setex(idempotency_key, 3_600, …)`). So a second create with the same key inside the hour answers the first post, whatever the images.
- `validate_media!`, in order:
  - more than 4: "Cannot attach more than 4 files" (`too_many`);
  - an id that is not one of the account's uploads with no post: "Media %{ids} not found or already attached to another post" (`not_found`);
  - an upload still processing: "Cannot attach files that have not finished processing. Try again in a moment!" (`not_ready`).
  Each is a `Mastodon::ValidationError`, which the API answers 422.
- `media_ids[]` makes `status` optional ("If provided, `status` becomes optional", `methods/statuses.md`), so a post of images with no words is taken.

**How long an upload is kept:** an upload no post uses is deleted after a day (`app/lib/vacuum/media_attachments_vacuum.rb`, `TTL = 1.day`, already in the facts sheet). Builtiz reuses a saved upload for 50 minutes only (`keptSeconds`), set by the key below, not by this day.

**Servers before 4.3 say nothing about a missing upload** (read 14 Dec 2026, after the review: `PostStatusService#validate_media!` at v3.5.0 and v4.2.0 is `where(status_id: nil).where(id: ...)` with no check of what is missing; the "not found" error arrives in v4.3.0). So on those servers a create naming an upload an earlier post of ours holds posts again, without the image, and answers 200. Both versions check the `Idempotency-Key` before `validate_media!` and keep it 3,600 s from the post's creation (`redis.setex(idempotency_key, 3_600, ...)`). Uploads are saved before the create, so a reuse inside 50 minutes of the save is inside the key's hour on every version: the key answers the first post. After 50 minutes the images are uploaded again, and the try is protected as a post of words is: by the read before it and, inside the hour, by the key. Left: a server that loses its keys inside the hour (a restart) before 4.3; the read before the retry is then the only guard.

**What "not found or already attached" means for a retry (4.3 and later).** The answer cannot tell a forgotten upload from one an earlier create of ours attached. The engine reads for an armed earlier try before a retry (`check: 'words'`), and a retry inside the hour carries the same key, which answers the first post before the images are looked at. That read can still miss our post: the person edited its words on Mastodon, or it is past the pages read. So the answer is split by what the create sent. Uploads made in this same try cannot belong to an earlier post: not sent, the saved uploads are forgotten, the next try uploads again. A create that used an upload saved by an earlier try answers "unknown": the earlier post may be up, so the post goes to Checking and then to the person, and nothing is uploaded again (test: `mastodon-images.test.ts`, "already attached").

**Rate limit:** "`POST /api/v1/media` can be called 30 times within 30 minutes" (`documentation/content/en/api/rate-limits.md`, in the facts sheet; whether v2 shares it is not stated). A post of 4 images uses 4.

**The worst case, measured 13 Dec 2026** (a laptop, the stand-in on the same machine, real Postgres and the storage stand-in, one run each): a post of 4 images of 9.7 MB each (39 MB, sent as they are) was claimed, read, compared, uploaded and created in 140 ms; 4 images of 22 MB each (90 MB stored, each made smaller to fit 10 MB, 22 MB sent) in 987 ms. So Builtiz's own part is about a second; the rest is the line to the server. The images' clock (`IMAGES_MS`, 150 seconds) holds 39 MB at about 2.1 Mbit/s or faster, and each upload's own 60 seconds holds 10 MB at about 1.4 Mbit/s or faster; the line from the worker to a Mastodon server was not measured.

## LinkedIn (session B)

Read 14 Dec 2026 from LinkedIn's Microsoft Learn pages at `?view=li-lms-2026-11` (Images API, MultiImage, Posts API, the Assets API's upload section), each claim checked against its page; the checked list is kept outside the repo.

**What the build relies on, confirmed:**
- An upload starts with `POST /rest/images?action=initializeUpload` and `{"initializeUploadRequest":{"owner":"urn:li:person:…"}}`; the answer's `value` holds `uploadUrl` (on `https://www.linkedin.com/dms-uploads/…` in every sample) and `image` (`urn:li:image:…`).
- The bytes go by `PUT` to `uploadUrl`, with the token: "The upload call requires a valid OAuth token in the 'Authorization' header." Builtiz sends the token only to an https address at linkedin.com (or the API's own address, a stand-in).
- "SYNCHRONOUS_UPLOAD is not supported in Images API": an image is processed after its bytes arrive. Its `status` is WAITING_UPLOAD, PROCESSING, AVAILABLE or PROCESSING_FAILED ("file size too large, unsupported file format, internal error").
- "If the post is created before confirming image upload success and the image upload fails to process, the post won't be visible to members" (said of the older Assets API). So Builtiz waits for AVAILABLE before the create.
- One image: `content.media` `{ id, altText }`; 2 to 20: `content.multiImage.images[]` ("Minimum of 2 images and maximum of 20 images"). `altText` is optional, up to 4,086 characters. JPG, GIF and PNG, under 36,152,320 pixels, a GIF up to 250 frames.

**Open, and how the build treats each:**
- **Reading an image's state may be refused.** "tokens with only w_member_social permissions would be unable to perform a GET call for rest/images", yet "w_member_social permissions are sufficient to make legacy GET calls"; what "legacy" means is not stated. Builtiz reads `GET /rest/images/{urn}` every second on the engine's wait (60 seconds at most, `publishWaitSeconds`); if LinkedIn refuses the read (403), it waits 15 seconds once and posts. Builtiz asks only for `w_member_social`, so this may be the usual path. The founder's first image post on LinkedIn settles which happens and how long processing takes.
- **No file size is stated by the API.** 5 MB is LinkedIn's limit for its own share box (its help page) and the limit Ayrshare documents; Builtiz uses 5,000,000 bytes and makes larger images smaller.
- **What `/rest/posts` answers for a missing image** is not documented. A 4xx naming one of this try's images, or `INVALID_URN_ID`, is taken as "not sent" (LinkedIn writes nothing on a 4xx) and the next try uploads again.
- **A GIF beside photos:** not stated either way; a GIF goes alone.
- **A post made while an image is PROCESSING:** not documented. Builtiz makes none while it can read the image's state; when the read is refused, the 15-second wait may end before processing does. Then LinkedIn may refuse the post (not sent, tried again) or, as its Assets page warns, take a post members never see. The first live image post shows which.
- **PROCESSING_FAILED** lists "internal error" among its causes, which a retry might pass; the answer does not say which, so the post fails.

**Nothing is kept for a retry.** LinkedIn states no lifetime for an uploaded image, and has no key for a post: every try uploads again. A lost reply cannot be read back on LinkedIn (`check: 'none'`), as before images: the person is asked.

**What a person can send:** a draft holds 10 images and 4,000-character descriptions (slice 1), inside LinkedIn's 20 and 4,086.

## X (session B)

Written with X's build, after LinkedIn's.
