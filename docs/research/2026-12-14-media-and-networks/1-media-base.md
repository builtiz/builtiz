# Media base: facts sheet

As of 13 Dec 2026. Facts only, each with its source and the day it was read. No recommendations; the open points for the plan are at the end. Cloudflare's pages were read on 13 Dec 2026 from their raw Markdown (`<page>/index.md`), so the quoted lines are the page's own words. Other web pages were read through a fetch tool that summarises; a line from those is marked "(summary)" where it may not be word for word. A page dated before June 2026 is flagged **[older than 6 months]**. A page that would not load is named in section 9, never filled from memory.

**Re-checked in a browser, 13 Dec 2026:** the S3 compatibility page (https://developers.cloudflare.com/r2/api/s3/api/, updated 10 Nov 2026) marks `GetBucketVersioning` and `PutBucketVersioning` as not implemented. The pricing page (https://developers.cloudflare.com/r2/pricing/, updated 8 Dec 2026): "R2 Standard storage pricing is changing from $0.015 / GB-month to $0.0185 / GB-month"; a subscription started before 1 Jan 2027 keeps $0.015 "until March 15, 2027".

## 1. Uploading from the browser straight to R2

- **A presigned URL can do GET, HEAD, PUT and DELETE.** Upload from a browser is a presigned PUT. Source: https://developers.cloudflare.com/r2/api/s3/presigned-urls/ (modified 12 Nov 2026), read 13 Dec.
- **No presigned POST.** "`POST` (multipart form uploads via HTML forms) is not currently supported." (same page, line 278 of its Markdown). So S3's POST policy, with its `content-length-range` condition, is not available on R2.
- **Expiry:** "Timeout from 1 second to 7 days (604,800 seconds)" (same page).
- **The type can be locked; the size is not documented.** "The signature will include this header, so uploads will fail with a `403/SignatureDoesNotMatch` error if the client sends a different `Content-Type`" (same page). The page says nothing about signing `Content-Length`. Whether R2 refuses a body whose length differs from a signed `Content-Length` is **not documented** (see "Not confirmed").
- **One PUT holds up to about 5 GiB.** "Maximum upload size: 5 GiB (single-part) / 4.995 TiB (multi-part)"; key length "1,024 bytes"; "Maximum concurrent writes to the same object name (key): 1 per second" (https://developers.cloudflare.com/r2/platform/limits/, modified 8 Dec 2026, read 13 Dec).
- **Unfinished multipart uploads expire by themselves:** "Buckets have a default lifecycle rule to expire multipart uploads seven days after initiation." (https://developers.cloudflare.com/r2/buckets/object-lifecycles/, modified 8 Dec 2026, read 13 Dec).
- **Conditional writes exist.** The S3 compatibility page marks `If-Match` and `If-None-Match` on PutObject as implemented, and `Content-Type` and `Content-MD5` too (https://developers.cloudflare.com/r2/api/s3/api/, modified 10 Nov 2026, read 13 Dec).

## 2. What R2's S3 API does not do

From https://developers.cloudflare.com/r2/api/s3/api/ (modified 10 Nov 2026), read 13 Dec.

- **Versioning is not implemented.** The page marks both calls with ❌: "GetBucketVersioning" and "PutBucketVersioning". The release notes (https://developers.cloudflare.com/r2/platform/release-notes/, newest entry 27 Apr 2026 **[older than 6 months]**) list `GetBucketVersioning` among "dummy" calls that answer a default (entry of 20 Jul 2022). No page read says R2 keeps earlier versions of an object.
- **Also not implemented:** bucket ACLs, object lock configuration, bucket policy, replication, public access block, bucket and object tagging, notifications through the S3 API, website, logging, and the old `PutBucketLifecycle` (the newer `PutBucketLifecycleConfiguration` is implemented). PutObject has no server-side encryption headers and no tagging (summary).
- **Bucket CORS through the S3 API is implemented** (`GetBucketCors`, `PutBucketCors`, `DeleteBucketCors`).
- **Bucket locks** are a separate R2 feature: they prevent "the deletion and overwriting of objects in an R2 bucket for a specified period — or indefinitely" (https://developers.cloudflare.com/r2/buckets/bucket-locks/, modified 8 Dec 2026, read 13 Dec). The page does not call this versioning.

**Contradiction with our docs:** `docs/backup-and-restore.md:12` says of media files: "Database backups hold no files; storage keeps its own versions". R2's own S3 page lists versioning as not implemented, and no page read says otherwise. `docs/architecture.md:853` already says "media files have no backup until media uploads are built".

## 3. CORS on R2

From https://developers.cloudflare.com/r2/buckets/cors/ (modified 8 Dec 2026), read 13 Dec.

- Set in the dashboard (bucket, Settings, CORS Policy), with `wrangler r2 bucket cors set <BUCKET_NAME> --file cors.json`, or through the S3 `PutBucketCors` call (section 2).
- Fields: `AllowedOrigins`, `AllowedMethods`, `AllowedHeaders`, `ExposeHeaders`, `MaxAgeSeconds`. An origin is "`scheme://host[:port]`" with no path, matched exactly unless it has a wildcard.
- "Requests without an `Origin` header do not return CORS response headers."
- "CORS rule propagation can, in rare cases, take up to 30 seconds."
- "Expired presigned URLs return a `403` `ExpiredRequest` response. R2 does not include CORS response headers on expired presigned URL responses, so browser JavaScript cannot read the error body."
- The presigned URL page says: "If your presigned URLs will be used from a browser, set up CORS rules" (summary).

## 4. Where the data sits

From https://developers.cloudflare.com/r2/reference/data-location/ (modified 8 Dec 2026), read 13 Dec.

- **Location hints:** `wnam` "Western North America", `enam`, `weur`, `eeur`, `apac`, `oc`. "Location Hints are a best effort and not a guarantee". "Location Hints are only honored the first time a bucket with a given name is created."
- **Jurisdictions:** `eu` (European Union), `fedramp` (FedRAMP, Enterprise only), `us` (United States). "Once an R2 bucket is created, the jurisdiction cannot be changed." A bucket in a jurisdiction has its own endpoint (the page's example uses `<account_id>.eu.r2.cloudflarestorage.com`).
- **Our side:** the API and worker run at Render in "Oregon, United States (`render.yaml`)" and Postgres at Supabase in "United States (Oregon)" (`docs/architecture.md:768-769`). R2's row says "Media files, once media uploads are built | Unknown: the repo says nothing yet" (`docs/architecture.md:772`).

## 5. Price

From https://developers.cloudflare.com/r2/pricing/ (modified 8 Dec 2026), read 13 Dec.

- **Standard storage is $0.0185 per GB-month** (Infrequent Access $0.01, with a 30-day minimum). "R2 Standard storage pricing is changing from $0.015 / GB-month to $0.0185 / GB-month": a subscription made on or after 1 Jan 2027 pays the new rate from the start; one made before keeps $0.015 "until March 15, 2027".
- **Class A** (writes and lists: PutObject, CreateMultipartUpload, UploadPart, ListObjects, PutBucketCors and others): $4.50 per million. **Class B** (reads: GetObject, HeadObject and others): $0.36 per million. DeleteObject and AbortMultipartUpload are free.
- **Egress is free**: "There are no charges for egress for any storage class."
- **Free each month (Standard only):** 10 GB-month of storage, 1 million Class A, 10 million Class B.
- Billing rounds up: "If you have performed one million and one operations, you will be billed for two million operations."

## 6. Deleting by rule

From https://developers.cloudflare.com/r2/buckets/object-lifecycles/ (modified 8 Dec 2026), read 13 Dec.

- A rule can delete objects after a number of days, or move them to Infrequent Access, and can apply to one key prefix. The examples filter by prefix only; tags are not mentioned (and object tagging is not implemented, section 2).
- "Objects will typically be removed from a bucket within 24 hours of the `x-amz-expiration` value." Existing objects may take longer after a rule is added.
- "object lifecycles currently has a 1000 rule maximum."

## 7. Who can read a file: public bucket, presigned GET, custom domain

- **r2.dev:** "Public access through `r2.dev` subdomains is rate-limited and should only be used for development purposes." (https://developers.cloudflare.com/r2/buckets/public-buckets/, modified 6 Dec 2026, read 13 Dec).
- **Custom domain:** "The domain being used must have been added as a zone in the same account as the R2 bucket." Public buckets do not list their contents (same page).
- **Presigned URLs only on the S3 endpoint:** "Presigned URLs work with the S3 API domain (`<ACCOUNT_ID>.r2.cloudflarestorage.com`) and cannot be used with custom domains." For a custom domain the page points to WAF HMAC validation, which "requires Pro plan or above" (presigned URL page).
- **What networks that fetch a file by its address say:**
  - Instagram: "the media must be hosted on a publicly accessible server at the time of the attempt"; "We cURL media used in publishing attempts"; "JPEG is the only image format supported" (summary; https://developers.facebook.com/docs/instagram-platform/content-publishing/, no date on page, read 13 Dec).
  - Threads: "Threads will retrieve your image from the URL provided, so it must be on a public server." Images: "JPEG and PNG image types are the officially supported formats", "8 MB maximum" (summary; https://developers.facebook.com/docs/threads/posts, no date on page, read 13 Dec).
  - TikTok `PULL_FROM_URL`: the URL must belong to a domain or URL prefix the developer has verified; it "should not redirect to another URL"; it must be https; the download "times out one hour after the download task is initiated" (summary; https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide, "Last updated November 26, 2026", read 13 Dec).
  - None of these pages says whether an address carrying a signature in its query string is accepted (see "Not confirmed").
- **Postiz (claim):** its docs say TikTok "and a few others" fetch by URL, so its upload path "must therefore be reachable from the public internet over HTTPS", and that R2 "gives you public HTTPS URLs out of the box" (summary; https://docs.postiz.com/configuration/uploads, no date on page, read 13 Dec).

## 8. The repo today

### Tables a media feature would sit beside

- **`drafts`**: `account_id`, `title`, `revision` (the count of saves, "not a history"), `updated_at`, `deleted_at` (a delete keeps the row) (`packages/db/src/schema.ts:504-544`; `docs/architecture.md:66-90`).
- **`draft_texts`**: one row per draft and `network_family`. "`short` (X, Bluesky) is the only family today, so every draft has one row here" (`packages/db/src/schema.ts:545-570`; `NETWORK_FAMILIES = ['short']` at line 553).
- **`draft_versions`**: a draft's words for one network when they differ from the shared words; one row per draft and network (`schema.ts:578-593`; `docs/architecture.md:139`).
- **`draft_social_accounts`**: the accounts a draft is set to post to; "Not words, so not part of the revision" (`schema.ts:599-615`; `docs/architecture.md:140`).
- **`posts`**: one row per post on one social account. `posts.text` holds "The words as approved, copied from the draft. Later saves of the draft change the post only through Update post" (`docs/architecture.md:100`; `schema.ts:24-75`). `post_key` is "saved before anything is sent" (`schema.ts:41-44`).
- **Naming rules** (`packages/db/CLAUDE.md`): name a table or column "for what it holds"; "Every table that holds a person's data carries the account (`account_id`)", except rows reached only through a parent (`draft_texts`, `draft_versions`, `draft_social_accounts`); new tables turn on row-level security (`.enableRLS()`); times the API answers use `precision: 3`. Root `CLAUDE.md`: "'Version' means a network's wording as people see it, never an earlier save".
- **No plan has a storage limit today.** "Plans and limits" lists posts and accounts per network only: `free` "15 posts a month off X, 1 account per network", `builder`, `pro` (`docs/architecture.md:278-290`). `apps/web/lib/site-pricing.ts` has no line about images, files or storage (grep, 13 Dec).
- **Connectors take text only:** `export interface Content { text: string; }` (`packages/connectors/src/contract.ts:363-365`).

### How the claim works, and where a network upload happens today

- **The claim** (`apps/api/src/publisher.ts:61-104`, `claimPost`): one transaction; `UPDATE posts SET status = 'publishing'` only where the post is still `scheduled`, `publish_at <= now()` and past `not_before`; then an attempt row in phase `preparing`. "A second delivery, or a second worker, finds nothing" (line 57).
- **Prepare, then arm, then send** (`publisher.ts:133-176`, `sendClaimed`): prepare runs after the claim and "never creates a post, so whatever fails here, nothing was sent" (line 134). A failure there is recorded as `not_sent` (back to `scheduled` with a back-off), unless an earlier try may have posted (`unclear`). Then the attempt is armed (`preparing` to `sending`, lines 150-155) and the network is called once.
- **A network upload already happens inside prepare:** Bluesky's link preview image goes up with `com.atproto.repo.uploadBlob` inside `prepare` (`packages/connectors/src/bluesky/connector.ts:216-232`), capped at `PREVIEW_IMAGE_BYTES = 1_000_000` (line 28). A failed upload leaves a preview without an image.
- **Prepare's clocks:** extras get `PREPARE_MS = 30_000` (`apps/api/src/networks/network-router.ts:26`); a network that asks Builtiz to wait (Threads' container) gets up to `PUBLISH_WAIT_MAX_SECONDS = 120` (line 31), "after the extras and before anything is armed: a crash while waiting means nothing was published" (lines 295-297). One publish run has a hard ceiling of `expireInSeconds: 300` (`packages/queue/src/index.ts:92`). The sweeper returns "a claim that never armed within 10 minutes" to `scheduled` (`docs/architecture.md:50`).
- **The post's key is saved before the network is called,** and a network that names the post itself (Threads' container) has that name saved before the create (`network-router.ts:247-254`, `303-316`). An earlier armed try is read back before sending again (`network-router.ts:259-287`).
- **Download cap:** the guarded HTTP client used by connectors reads at most `DEFAULT_MAX_BYTES = 1_000_000` unless a call sets more (`apps/api/src/networks/guarded-http.ts:68`).

### What the public pages say today that media would change

- Privacy, what Builtiz keeps: "Your drafts, the words you give each network, your posts and their times." (`apps/web/app/(site)/site/privacy/page.tsx:67`). No line names images or files.
- Privacy, X block: "X's page also lists uploading media. Builtiz uploads none yet, and asks for this now so that adding images later needs no new sign-in." (`privacy/page.tsx:111-112`).
- Privacy, services table: Vercel, Render, Supabase ("Stores your account and your work", "United States (Oregon)"), Resend, Google Workspace, PostHog, Sentry. No Cloudflare row (`privacy/page.tsx:303-309`). "Your account and your work are stored in the United States." (line 319).
- Privacy, how long: "Your account and your work: until you delete your account."; "After you ask Builtiz to delete your account: it deletes what came from your networks within 24 hours. It deletes the rest within 7 days."; "Backups: Builtiz keeps daily backups for 7 days." (`privacy/page.tsx:331`, `340`, `342`).
- Privacy, changes: "Before a change that affects your data, Builtiz emails everyone with an account at least 30 days ahead." (`privacy/page.tsx:419`).
- Data deletion: "Within 7 days: the rest of your account. That is your drafts, posts, times, saved lists, signed-in devices, AI assistants, and your email address." (`apps/web/app/(site)/site/data-deletion/page.tsx:76`). "What stays" names posts already on a network and backups (lines 85-90). No line names files.
- Network pages: "It does not post images or videos." on several networks, and "…yet." on Telegram and Discord (`apps/web/lib/site-networks.ts:90, 140, 190, 238, 287, 341`). `apps/web/lib/site-claims.ts` has no line about media (grep, 13 Dec).
- Plans in `docs/PROGRESS.md:73-74`: "LinkedIn: … images"; "Bluesky: images (object storage first)".

### Deleting an account

- `apps/api/src/delete-account.ts` deletes in "One transaction" (docstring, line 12): it locks the account's posts, refuses while one is `publishing` (line 292), and the cascade takes drafts, posts and social accounts (`docs/architecture.md:754`). It touches only Postgres, PostHog and the payment provider; it has no step for files in object storage (grep for media, file, storage, R2: no hit, 13 Dec).
- `docs/account-deletion.md` (as of 8 Dec 2026) has no step for files (grep, 13 Dec).

### Backups

- `docs/backup-and-restore.md:12`: "Media files | Database backups hold no files; storage keeps its own versions | When media uploads are built". See the contradiction in section 2.
- `docs/architecture.md:853`: "media files have no backup until media uploads are built".

### Self-host guide

- The self-host guide is `README.md` ("self-hostable: one container plus Postgres", line 7). Its settings live in `.env.example`: `DATABASE_URL`, `PORT`, `APP_URL`, `BETTER_AUTH_SECRET`, `MAIL_POSTAL_ADDRESS`, `TOKEN_KEYS`, and optional ones for sign-up, email, sign-in networks, posting apps (LinkedIn, X, Threads, Discord), Telegram, billing, PostHog and Sentry. No storage setting exists (grep for R2, S3, STORAGE, BUCKET in `.env.example` and `render.yaml`: no hit, 13 Dec). No S3 library is in any `package.json` (grep, 13 Dec).
- An S3-compatible store is reached with an endpoint, a bucket name, an access key id and a secret, and R2 takes `region: "auto"` (data-location page example, section 4). A public read address (custom domain) would be one more value if one is used. These are the kinds of values; none exists in the repo.

## 9. Alt text, sizes and file types (short; per network in another file)

- **What a browser can check before upload:** `File.size` ("The size of the file in bytes") and `File.type` ("The file's MIME type") (https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/input/file, read 13 Dec). "The `accept` attribute doesn't validate the types of the selected files … you should make sure that the `accept` attribute is backed up by appropriate server-side validation." (same page, summary).
- **HEIC in browsers:** shown natively only by Safari 17 and later (desktop and iOS); Chrome, Firefox and Edge do not (https://caniuse.com/heif, read 13 Dec). So a page in Chrome cannot draw a HEIC preview without a decoder.
- **Image types, official pages read 13 Dec:**
  - X: JPG, PNG, GIF, WEBP; 5 MB for an image; HEIC not listed (https://docs.x.com/x-api/media/introduction, no date on page).
  - LinkedIn: "JPG, GIF, and PNG formats", under 36,152,320 pixels; `altText` up to 4,086 characters (https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api, updated 24 Jun 2026).
  - Mastodon: types come from each server's `configuration.media_attachments.supported_mime_types`; the example lists `image/heic`, `image/heif`, `image/webp`, `image/avif`; example `image_size_limit` 16777216 and `description_limit` 1500 (https://docs.joinmastodon.org/entities/Instance/, updated 17 Nov 2026). The media upload page does not list types (https://docs.joinmastodon.org/methods/media/, updated 1 May 2026 **[older than 6 months]**).
  - Threads: JPEG and PNG, 8 MB (section 7). Instagram: JPEG only (section 7).
  - Bluesky: the repo caps a preview image at 1,000,000 bytes (`bluesky/connector.ts:27-28`); Bluesky's own page and lexicon did not load (below).
- **Third-party claims that conflict with the official pages:** Typefully lists HEIC for LinkedIn and Threads, and WebP for LinkedIn (https://support.typefully.com/en/articles/8717768-supported-media-formats, dated 5 Aug 2026, read 13 Dec). LinkedIn's and Threads' own pages do not list them.

## 10. How others do it (claims, ideas only)

- **Postiz:** two stores, `STORAGE_PROVIDER` `local` (default, files on disk in `UPLOAD_DIRECTORY`) or `cloudflare` (R2), with `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_ACCESS_KEY`, `CLOUDFLARE_SECRET_ACCESS_KEY`, `CLOUDFLARE_BUCKETNAME`, `CLOUDFLARE_BUCKET_URL`, `CLOUDFLARE_REGION` (https://docs.postiz.com/configuration/uploads and https://docs.postiz.com/configuration/r2, no date on either, read 13 Dec). Its R2 guide connects a custom domain and sets it as `CLOUDFLARE_BUCKET_URL`; its example CORS policy allows GET, POST, HEAD, PUT and DELETE. Neither page says how long uploads are kept.
- **Postiz's media library (from its public repo, read 13 Dec, not copied):** a media table per organization holds a name, a path, a size, a type, an alt text, a thumbnail, a processing status and a soft-delete time (`libraries/nestjs-libraries/src/database/prisma/schema.prisma`, around line 227, in gitroomhq/postiz-app). A post keeps its media in a single text field (`image`, around line 496). No retention rule was found.
- **Typefully:** images up to 20 MB on paid plans, 5 MB free, resized per network; Bluesky images compressed to its 1 MB (support page above). Retention: not stated on the pages read.
- **Buffer:** no Buffer page loaded (below). Retention: not known.

## 11. Pages that would not load

- https://support.buffer.com/articles/attaching-images-videos-and-other-media-to-your-posts-eudySt0TnS: HTTP 429, 13 Dec. Nothing from Buffer is used here.
- https://docs.bsky.app/docs/advanced-guides/posts: answered with a 308 redirect to another domain; not followed, 13 Dec.
- The Bluesky image lexicon (`lexicons/app/bsky/embed/images.json` in bluesky-social/atproto): 404; the repo's `lexicons` folder no longer has `app/bsky`, 13 Dec.

## Open points for the plan

1. Which R2 location (a `wnam` hint, the `us` jurisdiction, or neither), given that a hint is best effort and a jurisdiction is fixed at creation.
2. How a file's size is bounded, given that R2 has no presigned POST and does not document a signed `Content-Length`: a check after upload, a signed length, or both.
3. How networks that fetch by address (Instagram, Threads, TikTok) get the file: a presigned GET on the S3 endpoint, a public custom domain, or a verified domain; and what TikTok's verified prefix needs.
4. Where the network upload sits in the engine: inside `prepare` (after the claim, before arm, as Bluesky's preview image is today) and within the 30-second, 120-second and 300-second clocks, or earlier.
5. What a post keeps: whether files are copied or frozen at approval like `posts.text`, so a later draft change cannot change a scheduled post.
6. How long a file stays: after posting, after a draft is deleted (drafts keep their row), and after an account is deleted, given that `delete-account` has no storage step and the public promise is "the rest within 7 days".
7. Backups for files, given that R2 has no versioning; and fixing `docs/backup-and-restore.md:12`.
8. Which public lines change: privacy (what is kept, the services table, the X line), data deletion, the network pages, and the 30-day notice before a change that affects data.
9. Which types the composer accepts, and what happens to HEIC from iPhones in Chrome and on networks that refuse it.
10. Whether plans get a storage or file-count limit (none today).
11. Which settings the self-host guide adds, and whether a copy without storage still runs with text only.

## Not confirmed

1. Whether R2 refuses a presigned PUT whose body length differs from a signed `Content-Length` (not on any page read; needs a live test).
2. Whether Instagram, Threads and TikTok accept an address with a signature in its query string, and whether TikTok can verify an R2 S3-endpoint host at all.
3. Whether iOS Safari turns HEIC into JPEG when the file input's `accept` leaves HEIC out (known in the wild; no source read).
4. Bluesky's own image limits and types (pages above did not load).
5. Buffer's and Typefully's retention of uploaded files.
6. Whether R2 has added versioning since the S3 page was modified on 10 Nov 2026.
