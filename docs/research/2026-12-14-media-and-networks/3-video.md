# Video: facts sheet

As of 13 Dec 2026. Facts only, no recommendations. Each fact names its source and the day it was read (all read 13 Dec 2026 unless said otherwise). Pages read raw (their text seen as served): the Bluesky docs and lexicons on GitHub, mastodon.social's live API, Mastodon's source, X's `.md` pages, LinkedIn's Videos API page, the Telegram and Discord references, YouTube's `videos.insert` and revision history, Cloudflare Media Transformations (`.md`), GNU's licence list and GPL FAQ. On the other pages, quoted text is as the fetch tool returned it and was not checked character by character. Text without quotation marks is a close summary. Pages with no date given (Meta, Render, Mux, AWS, ffmpeg) showed none. **Old** marks a source dated before June 2026. A page that would not load is named, and its gap is not filled from memory.

Context from the repo (read 13 Dec 2026): the API and the worker run from one Docker image (`Dockerfile`, base `node:22-slim`) on Render in Oregon (`render.yaml`, both services `plan: starter`); Postgres is on Supabase (Oregon); the web app is on Vercel; media is to go to Cloudflare R2, whose region the repo does not yet state (`docs/architecture.md`, "Hosting"). Any new service needs the founder's approval (`CLAUDE.md`, "Stack").

## 1. Bluesky

- **Source note:** https://docs.bsky.app/docs/tutorials/video redirects (308) to https://bsky.network/docs/tutorials/video, which came back empty (the page draws itself with script). Read instead from its source on GitHub, `bluesky-social/bsky-docs`, `docs/tutorials/video.mdx`, last changed 12 Aug 2025 (**Old**).
- **Account rules:** "Bluesky-hosted accounts need to have verified their account email before uploading video, and there are limits on the number of video posts which can be posted per day." (video.mdx)
- **Two ways to upload** (video.mdx): (a) `uploadBlob` to the person's PDS, then post; "the video only starts processing after the post is submitted", so people may see "a missing video for several seconds". (b) Upload to the video service: make a service token with `aud` = the PDS's `did:web`, `lxm: "com.atproto.repo.uploadBlob"`, expiry "30 minutes is recommended"; POST to `https://video.bsky.app/xrpc/app.bsky.video.uploadVideo`; poll `app.bsky.video.getJobStatus` until it returns a blob; use that blob in the post.
- **Asynchronous:** job states are `JOB_STATE_CREATED`, `ENCODING`, `ENCODED`, `SCANNING`, `SCANNED`, `UPLOADING`, `UPLOADED`, `COMPLETED`, `FAILED`; "All values not listed as a known value indicate that the job is in process." Failure codes include `validation_failure`, `encoding_failure`, `pds_upload_unsupported_blob_size` (lexicon `app.bsky.video.defs`, `bluesky-social/atproto`, `packages/api/lexicons/`). A video already processed returns `already_exists` with the earlier blob (video.mdx).
- **Multipart upload (newer than the tutorial):** the lexicons now also have `startUpload`, `uploadPart`, `finishUpload`, `getUploadStatus`, `abortUpload`. `startUpload` takes the exact `sizeBytes` and `mimeType` (plus advisory `durationMs`, `width`, `height`) and answers `jobId`, `partSizeBytes`, `partCount`, `expiresAt`: the part size comes from the server, not a fixed number. "Parts are idempotent and may be retried"; `finishUpload` "is idempotent and safe to retry". Errors named: `VideoTooLarge` ("exceeds the per-file cap or remaining daily byte allowance"), `VideoTooLong`, `BadAspectRatio`, `DailyLimitExceeded`, `TooManyOpenUploads`, `UploadForbidden`. When this arrived is not known: the files' last commit (15 Oct 2026) is a tooling change.
- **Daily limits:** `app.bsky.video.getUploadLimits` answers `canUpload`, `remainingDailyVideos`, `remainingDailyBytes`, `message`, `error`. The numbers are not in the lexicon. The only published numbers: "you can upload 25 videos / 10 GB of video per day" and "We may tweak this limit" (https://bsky.social/about/blog/09-11-2024-video, 11 Sep 2024, **Old**).
- **Size:** "The mp4 video file. May be up to 300mb, formerly limited to 100mb.", `accept: ["video/mp4"]`, `maxSize: 300000000` (lexicon `app.bsky.embed.video`).
- **Length:** the official app's source sets `VIDEO_MAX_DURATION_MS = 10 * 60 * 1000 // 10 minutes` and `VIDEO_MAX_SIZE_MB = 300` (`bluesky-social/social-app`, `src/lib/constants.ts`). This is app code, not an API document. The 2024 blog said "Videos can be up to 60 seconds long" (**Old**, superseded).
- **Input formats, two sides:** the `app.bsky.video.uploadVideo` lexicon declares its input `"encoding":"video/mp4"`; the official app's list accepts `video/mp4`, `video/mpeg`, `video/webm`, `video/quicktime`. `startUpload` takes any declared `mimeType` and can answer `UnsupportedContentType`. Codecs (HEVC or not) are not named in any Bluesky source read.
- **Aspect ratio:** the post should carry an `aspectRatio`; the tutorial suggests reading it in the browser or with ffprobe (video.mdx).

## 2. Mastodon (and mastodon.social)

- **Default limits in Mastodon's code:** `VIDEO_LIMIT = 99.megabytes`, `MAX_VIDEO_MATRIX_LIMIT = 8_294_400 # 3840x2160px`, `MAX_VIDEO_FRAME_RATE   = 120` (`mastodon/mastodon`, `app/models/media_attachment.rb`, main branch). No length constant was seen.
- **Limits are per server**, read from `GET /api/v2/instance`, `configuration.media_attachments` (https://docs.joinmastodon.org/methods/instance/, "Last updated May 1, 2026", **Old**).
- **mastodon.social, live** (`curl https://mastodon.social/api/v2/instance`, version 5.0.1): `video_size_limit: 103809024` (99 MiB), `video_frame_rate_limit: 120`, `video_matrix_limit: 8294400` (3840×2160 pixels), `supported_mime_types` includes `video/mp4`, `video/quicktime`, `video/webm`, `video/ogg`. No length limit is given.
- **User guide:** "Videos (MP4, M4V, MOV, WebM) up to 99MB." "Video will be transcoded to H.264 MP4 with a maximum bitrate of 1300kbps and framerate of 120fps." "Only one video can be attached, per post." No length or resolution limit stated (https://docs.joinmastodon.org/user/posting/, "Last updated July 8, 2026").
- **Asynchronous:** `POST /api/v2/media`: "Larger media formats (video, gifv, audio) will continue to be processed asynchronously and return 202." The `url` is null until processing ends; poll `GET /api/v1/media/:id` (206 while processing) (https://docs.joinmastodon.org/methods/media/, "Last updated May 1, 2026", **Old**).
- **Upload style:** one multipart POST; no chunked or resumable upload is documented on that page.

## 3. X

Sources: https://docs.x.com/x-api/media/quickstart/media-upload-chunked, https://docs.x.com/x-api/media/quickstart/best-practices (read as `.md`), https://docs.x.com/x-api/media/initialize-media-upload (`.md`). No page date shown.

- **Size and length (default accounts):** "Video on a Post | `tweet_video`, `amplify_video` | 0.5 seconds–20 minutes | 512 MB". **Premium / verified:** "0.5 seconds–6 hours | 16 GB". "Limits follow the **authenticated user** (X Premium / verified status), not your developer API plan."
- **Formats:** `media_type` enum lists `video/mp4`, `video/webm`, `video/mp2t`, `video/quicktime` (initialize-media-upload).
- **Recommended:** "Video Codec: `H264 High Profile`", "Frame Rates: `30 FPS`, `60 FPS`", "Minimum Video Bitrate: `5,000 kbps`", "Audio Codec: `AAC LC`", "Aspect Ratio: `16:9` (landscape or portrait), `1:1` (square)".
- **Advanced (rules):** "Frame rate: must be `60 FPS` or less"; "Dimensions: must be between `32x32` and `1280x1024`"; "Aspect ratio: must be between `1:3` and `3:1`"; "Pixel format: Only YUV 4:2:0 is supported"; "Audio must be `AAC` with Low Complexity profile. (High-Efficiency `AAC` is not supported)"; "Must not have `open GOP`"; "Must use `progressive scan`".
- **Conflict on the same page:** next to the 1280×1024 rule it says "Subscribed users can upload a 1080p video and get 1080p playback. Unsubscribed users can upload a 720p video and get a 720p playback."
- **HEVC:** not named as accepted or rejected.
- **Chunked upload:** `POST /2/media/upload/initialize`, `/{id}/append`, `/{id}/finalize`, then `GET /2/media/upload` for status. "up to 10,000 segments", "up to 8 MB per segment"; with a JSON body keep segments to 4 MB or less (base64).
- **Asynchronous:** if FINALIZE returns `processing_info`, poll STATUS; states `pending`, `in_progress`, `succeeded`, `failed`, with `check_after_secs`.
- "Upload limits and Post-create limits are **separately enforced**. A `media_id` that finalized successfully can still be rejected by `POST /2/tweets`."

## 4. LinkedIn

Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api (version shown li-lms-2026-11; `updated_at` 2 Mar 2026, **Old**).

- "Length: Three seconds to 30 minutes." "File size: Between 75kb and 500MB." "File format: MP4." No codec, frame rate or bitrate named. HEVC not named.
- **Conflict on the same page:** `initializeUploadRequest.fileSizeBytes`: "Maximum allowed Videos size is 5GB."
- **Multipart upload:** `POST /rest/videos?action=initializeUpload` with `owner` and `fileSizeBytes`; the answer lists one upload URL per part, "The first entry is byte range: 0 - 4194303, the next one with 4194304 - 8388607 and so on" (4 MiB parts). PUT each part, keep each ETag, then `action=finalizeUpload` with `uploadedPartIds` in order. "Typically URLs expire 30 days from the time an upload is initialized."
- **Asynchronous:** `status` is `WAITING_UPLOAD`, `PROCESSING`, `PROCESSING_FAILED` or `AVAILABLE`, read with `GET /rest/videos/{urn}`; `processingFailureReason` when failed.
- Upload style: push only (no URL pull on this page).

## 5. Threads

Sources: https://developers.facebook.com/docs/threads/overview, `/docs/threads/posts`, `/docs/threads/troubleshooting` (no page dates read).

- "Container: MOV or MP4 (MPEG-4 Part 14), no edit lists, moov atom at the front of the file."
- "Audio codec: AAC, 48khz sample rate maximum, 1 or 2 channels (mono or stereo)."
- "Video codec: HEVC or H264, progressive scan, closed GOP, 4:2:0 chroma subsampling."
- "Frame rate: 23-60 FPS"; "Picture size: Maximum Columns (horizontal pixels): 1920"; aspect ratio "between 0.01:1 and 10:1 but we recommend 9:16"; "Video bitrate: VBR, 100 Mbps maximum."; "Duration: 300 seconds (5 minutes) maximum, minimum longer than 0 seconds."; "File size: 1 GB maximum."
- **URL pull; no upload method found on the pages read:** "Threads will retrieve your video from the URL provided, so it must be on a public server." (`video_url`, posts).
- **Asynchronous:** "Wait about 30 seconds before publishing a Threads media container". Status: `GET /{container-id}?fields=status,error_message`; values `EXPIRED`, `ERROR`, `FINISHED`, `IN_PROGRESS`, `PUBLISHED`; a container expires after 24 hours unpublished. "We recommend querying a container's status once per minute, for no more than 5 minutes." (troubleshooting).

## 6. Instagram (Reels, Graph API)

Sources: https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media, `/reference/ig-container`, `/docs/instagram-platform/content-publishing`.

- Reels: same container, audio and video codec lines as Threads ("HEVC or H264, progressive scan, closed GOP, 4:2:0 chroma subsampling"); "23-60 FPS"; max 1920 columns; "VBR, 25Mbps maximum"; "15 mins maximum, 3 seconds minimum"; "300MB maximum".
- **URL pull:** `video_url`: "We cURL the video using the passed-in URL, so it must be on a public server." "the media must be hosted on a publicly accessible server at the time of the attempt."
- **Resumable upload:** `upload_type=resumable`, then POST to `https://rupload.facebook.com/ig-api-upload/v27.0/<IG_CONTAINER_ID>` with `offset` and `file_size` headers (or a `file_url` header). "Only for apps that have implemented Facebook Login for Business."
- **Asynchronous:** "Video uploads are asynchronous, so receiving a container ID does not guarantee that the upload was successful." `status_code`: `EXPIRED` ("not published within 24 hours"), `ERROR`, `FINISHED`, `IN_PROGRESS`, `PUBLISHED`. "We recommend querying a container's status once per minute, for no more than 5 minutes."
- "Instagram accounts are limited to 100 API-published posts within a 24-hour moving period."

## 7. TikTok (Content Posting API)

Sources: https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide ("Last updated November 26, 2026"), `/doc/content-posting-api-reference-direct-post` ("Last updated November 25, 2026"), `/doc/content-posting-api-reference-get-video-status` ("Last updated November 26, 2026").

- Formats: "MP4 (recommended)", "WebM", "MOV". Codecs: "H.264 (recommended)", "H.265", "VP8", "VP9".
- Frame rate 23 to 60 FPS; resolution 360 to 4096 pixels each side; "Maximum of 4GB."; "The longest video a developer can send via the initialize Upload Video endpoint is 10 minutes." The per-creator maximum comes from `creator_info/query` (not read).
- **Chunks:** "Each chunk must be at least 5 MB but no greater than 64 MB"; final chunk "up to 128 MB"; 1 to 1000 chunks; files under 5 MB go whole. The `upload_url` is valid for one hour (direct-post reference; the media transfer guide gives no duration, only a 403 for an expired one).
- **PULL_FROM_URL:** needs a verified domain or URL prefix; "Redirections are not followed. URLs that return HTTP 3xx are considered invalid."; the download "times out one hour after the download task is initiated."
- **Asynchronous:** `POST /v2/post/publish/status/fetch/`; `PROCESSING_UPLOAD`, `PROCESSING_DOWNLOAD`, `SEND_TO_USER_INBOX`, `PUBLISH_COMPLETE`, `FAILED`; 30 requests per minute per token.
- "All content posted by unaudited clients will be restricted to private viewing mode." Direct post init: 6 requests per minute per token.

## 8. YouTube (Data API v3, Shorts)

- `videos.insert`: "Maximum file size: 256 GiB (about 275 GB)"; "Accepted media MIME types: video/* , application/octet-stream"; "Quota impact: A call to this method uses the dedicated Video Uploads quota bucket ( 1 unit per call, with default limits of 100 uploads per day and 100 per minute per project)." (https://developers.google.com/youtube/v3/docs/videos/insert, "Last updated 2026-12-03 UTC").
- Revision history: 2 Nov 2026, "Videos uploaded through the videos.insert method from unverified API projects are no longer restricted to private viewing mode. This change reverses the policy announced on July 28, 2020". Earlier: "API calls to the videos.insert and search.list methods will be charged to their own respective quota buckets" (dated 1 Jun 2026 per the page summary); 4 Dec 2025 cost "from approximately 1600 units to approximately 100 units" (**Old**, superseded by the bucket line above) (https://developers.google.com/youtube/v3/revision_history; read by search in the page text, not in full).
- **Resumable upload only (push):** POST `…/upload/youtube/v3/videos?uploadType=resumable`, session URI in `Location`; PUT the bytes; after a break, PUT with `Content-Range: bytes */SIZE`, `308` means incomplete; "The chunk size must be a multiple of 256 KB" (not the last chunk); an expired session gives `404` (https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol; no date read). No URL pull is documented.
- Length: "By default, you can upload videos that are up to 15 minutes long." "Verified accounts can upload videos longer than 15 minutes." "The maximum file size you can upload is 256 GB or 12 hours, whichever is less." (https://support.google.com/youtube/answer/71673).
- Shorts: "up to three minutes in length", with a "square or vertical aspect ratio" (https://support.google.com/youtube/answer/15424877).
- Recommended encoding: MP4 with "moov atom at the front of the file (Fast Start)"; "Video codec: H.264"; audio "AAC-LC or Opus or Eclipsa Audio"; 1080p SDR 8 Mbps at 24 to 30 fps, 12 Mbps at 48 to 60 fps (https://support.google.com/youtube/answer/1722171).
- **Asynchronous:** YouTube processes after upload; the status fields were not read for this sheet.

## 9. Telegram (Bot API)

Source: https://core.telegram.org/bots/api, Bot API 10.5 of 22 Nov 2026, read by search in the page text.

- By URL: "5 MB max size for photos and 20 MB max for other types of content."
- By upload: "10 MB max size for photos, 50 MB for other files."
- `sendVideo`: "Telegram clients support MPEG4 videos (other formats may be sent as Document)." "Bots can currently send video files of up to 50 MB in size; this limit may be changed in the future." Optional `width`, `height`, `duration`, `supports_streaming`.
- A local Bot API server can "Upload files up to 2000 MB" (that is a server Builtiz would run).
- HEVC not named. Synchronous: the message comes back in the answer.

## 10. Discord (webhooks)

- "The file upload size limit applies to each file in a request. The default limit is `20 MiB` for all users, but may be higher for users depending on their Nitro status or by the server's Boost Tier." (https://docs.discord.com/developers/reference#uploading-files, line read from the source, `discord/discord-api-docs`, `developers/reference.mdx`).
- Change log: "The default file upload limit has been increased from 10 MiB to 20 MiB for users, bots, webhooks, and interaction responses!" (labelled 3 Sep 2026, `developers/change-log.mdx`). Whether a server's Boost Tier raises the limit for a webhook is not stated.
- No codec rules or processing; the file is attached as sent.

## 11. Transcoding: which networks name HEVC or .mov

Only pages that name the codec count.

| Network | HEVC (H.265) | .mov / QuickTime | Source |
|---|---|---|---|
| Threads | Says accepted | Says accepted | §5 |
| Instagram | Says accepted | Says accepted | §6 |
| TikTok | Says accepted ("H.265") | Says accepted | §7 |
| Mastodon | Silent; server transcodes to H.264 | Accepted (`video/quicktime`) | §2 |
| Bluesky | Silent; video service re-encodes | Two sides: `uploadVideo` lexicon says `video/mp4`; app accepts `video/quicktime` | §1 |
| X | Silent ("H264 High Profile" recommended) | Accepted (`video/quicktime`) | §3 |
| LinkedIn | Silent | Silent ("File format: MP4") | §4 |
| YouTube | Silent (H.264 recommended; any `video/*` accepted) | Accepted as `video/*` | §8 |
| Telegram | Silent ("MPEG4 videos"; others "may be sent as Document") | Silent | §9 |
| Discord | No processing | No processing | §10 |

No page read says it rejects HEVC by name. iPhone capture: "High Efficiency" uses "HEVC (High Efficiency Video Coding), also known as H.265"; "Most Compatible" uses H.264 (https://support.apple.com/en-us/116944, published 5 Dec 2025, **Old**). The page names no container and no file sizes.

## 12. Transcoding options

### (a) ffmpeg in our own worker on Render

- Render compute for services and workers (https://render.com/pricing): `0.5c-512mb` under 1 CPU, 512 MB, $7/month; `1c-2g` 1 CPU, 2 GB, $25; `2c-4g` $85; `2c-8g` $135; `4c-8g` $175; `8c-16g` $300 (more tiers up to 12 CPU). Persistent disk $0.25/GB/month. Ephemeral disk size not stated.
- Blueprint `plan` ids are these CPU/RAM ids; "Compute plans were previously known as *instance types*." The page does not list `starter`, the value in our `render.yaml` (https://render.com/docs/blueprint-spec). Which compute `starter` maps to is not confirmed.
- Licence (https://ffmpeg.org/legal.html): FFmpeg is "licensed under the GNU Lesser General Public License (LGPL) version 2.1 or later"; optional parts are GPL v2 or later, and using them puts all of FFmpeg under GPL. LGPL checklist: build without `--enable-gpl` and `--enable-nonfree`, and "Make sure your program is not using any GPL libraries (notably libx264)." On patents, commercial use may owe fees; MPEG LA is named.
- GNU licence list (https://www.gnu.org/licenses/license-list.html): LGPLv2.1 "is compatible with GPLv2 and GPLv3"; "the GNU AGPL is not compatible with GPLv2"; AGPLv3 and GPLv3 are "technically not compatible" in a strict sense, "However, you are allowed to combine separate modules or source files released under both of those licenses in a single project" (section 13 of both); most GPLv2 software allows "later versions", and then "you can use the code under GPLv3". GPL FAQ (https://www.gnu.org/licenses/gpl-faq.html): "pipes, sockets and command-line arguments are communication mechanisms normally used between two separate programs." No conclusion drawn here; legal reading is the founder's.
- Which build a Debian `ffmpeg` package (the `node:22-slim` base) uses is not checked.

### (b) Cloudflare Stream

- "$5 per month for each 1,000 minutes of video storage capacity"; "$1 per 1,000 minutes delivered"; "Ingress (sending your content to us) and encoding are always free." (https://developers.cloudflare.com/stream/pricing/, modified 27 Oct 2026).
- MP4 downloads: POST `/downloads` makes an MP4; poll until `status` is `ready`; "MP4 downloads are billed in the same way as streaming of the video"; "You will not incur any additional cost for storage when you enable MP4s." Resolution of the MP4 is not stated (https://developers.cloudflare.com/stream/viewing-videos/download-videos/, modified 8 Dec 2026).
- Inputs: "Files must be less than 30 GB"; formats include MP4, MOV, WebM, "Quicktime"; upload by file, by link, or direct creator upload (https://developers.cloudflare.com/stream/uploading-videos/, modified 10 Dec 2026). HEVC input not named; HDR is "re-encoded and delivered in SDR format" (https://developers.cloudflare.com/stream/faq/, modified 8 Sep 2026).

### (c) Cloudflare Media Transformations (video)

Source: https://developers.cloudflare.com/stream/transform-videos/ (read as `index.md`, modified 1 Sep 2026).

- "Maximum input file size is 100 MB. Maximum duration of input video is 10 minutes."
- "Input video should be an MP4 with H.264 encoded video and AAC or MP3 encoded audio, or animated GIF. Other formats may work but are untested." So an iPhone HEVC .mov is outside what is tested.
- `mode=video` "Outputs an H.264/AAC optimized MP4 file." `width` and `height`: "Acceptable range: 10-2000 pixels". `duration` default: "input duration or 60 seconds, whichever is shorter".
- Must be turned on per zone; by default only sources from the same zone; the page's example reads from an R2 bucket. Origin must answer HEAD and range requests.
- Price: video output counts one transformation per second of output; $0.50 per 1,000 unique transformations, 5,000 free a month; each unique transformation billed once per calendar month.

### (d) Mux and AWS MediaConvert (brief)

- Mux (https://www.mux.com/pricing): 1080p basic input free; storage $0.00300/min/month; delivery $0.00100/min after 100,000 free minutes a month; $20 monthly credit. MP4s are a separately priced add-on with no rate shown.
- AWS MediaConvert (https://aws.amazon.com/mediaconvert/pricing/): Professional tier, US West (Oregon), $0.0120 per normalized minute for the first 50,000; HD counts 2×, so one HD minute is $0.024. Basic tier rates are shown only for US East (Ohio), $0.0075 first tier. No free tier stated.

### (e) In the browser

- **Mediabunny:** "a JavaScript library for reading, writing, and converting media files", pure TypeScript, uses WebCodecs for "Hardware-accelerated decoding & encoding"; reads and writes MP4, MOV, WebM; claims "arbitrary file size support" (https://mediabunny.dev/guide/introduction). Codec support "depends on the browser and thus cannot be guaranteed by this library"; check with `canDecode`, `canEncode`; AAC encoding missing in some browsers, polyfill `@mediabunny/aac-encoder` (https://mediabunny.dev/guide/supported-formats-and-codecs). GitHub `Vanilagy/mediabunny`: licence MPL-2.0, latest release v1.66.7 on 10 Dec 2026, last push 11 Dec 2026.
- **ffmpeg.wasm:** file limit "2 GB, which is a hard limit in WebAssembly"; "WebAssembly is still a lot slower than native"; multithread build "around 2x speed" with more memory (https://ffmpegwasm.netlify.app/docs/faq, no date). Core follows "the same licenses as FFmpeg and its external libraries". GitHub `ffmpegwasm/ffmpeg.wasm`: wrapper licence MIT, latest release v12.15 on 7 Jan 2025 (**Old**), last push 29 Sep 2026.
- Whether a given browser decodes HEVC through WebCodecs was not tested.

## 13. A 60-second 1080p phone video

No measured source was found for what a phone writes. The figures below are arithmetic from YouTube's recommended 1080p bitrates (§8): MB = Mbps × 60 ÷ 8, video only.

| Bitrate | 60 s file |
|---|---|
| 8 Mbps (YouTube 1080p, 24 to 30 fps) | about 60 MB |
| 12 Mbps (YouTube 1080p, 48 to 60 fps) | about 90 MB |

Against each limit: fits under Bluesky 300 MB, Mastodon (mastodon.social) 99 MiB (90 MB is close), X 512 MB, LinkedIn 500 MB, Threads 1 GB, Instagram 300 MB, TikTok 4 GB, YouTube 256 GB, Media Transformations input 100 MB (close). **Over** Telegram's 50 MB upload (and its 20 MB by URL) and Discord's 20 MiB. X's 1280×1024 rule would not take 1920×1080 as written (§3 conflict).

## 14. Comparison

| Network | Max size | Max length | Formats named | Upload style | Async processing |
|---|---|---|---|---|---|
| Bluesky | 300 MB (lexicon) | 10 min (app code) | mp4, mpeg, webm, mov (app) | Single POST or multipart (server sets part size) to video.bsky.app | Yes: getJobStatus |
| Mastodon (m.social) | 99 MiB | Not stated | mp4, mov, webm, ogg | One multipart POST | Yes: 202, poll media |
| X | 512 MB (Premium 16 GB) | 0.5 s to 20 min (Premium 6 h) | mp4, webm, mp2t, mov; H.264 recommended | Chunked, 8 MB segments | Yes: STATUS |
| LinkedIn | 75 KB to 500 MB (5 GB in schema) | 3 s to 30 min | MP4 | Multipart, 4 MiB parts, URLs 30 days | Yes: status field |
| Threads | 1 GB | 5 min | MOV, MP4; H.264 or HEVC | URL pull (no upload method found) | Yes: container status |
| Instagram Reels | 300 MB | 3 s to 15 min | MOV, MP4; H.264 or HEVC | URL pull, or resumable (FB Login for Business) | Yes: container status |
| TikTok | 4 GB | 10 min (per creator less) | MP4, WebM, MOV; H.264, H.265, VP8, VP9 | Chunked 5 to 64 MB, or pull from verified URL | Yes: status/fetch |
| YouTube | 256 GiB | 15 min unverified, 12 h; Shorts 3 min | any video/*; H.264 recommended | Resumable push, 256 KB multiples | Yes (fields not read) |
| Telegram | 50 MB upload, 20 MB by URL | Not stated | MPEG4 | One multipart POST, or URL | No |
| Discord webhook | 20 MiB per file | Not stated | Any file | One multipart POST | No |

## 15. Not confirmed

1. Bluesky's current daily video and byte limits (only the 2024 numbers are published; `getUploadLimits` gives them per account).
2. Bluesky's length limit in an API document (10 minutes is from the app's code).
3. Whether X accepts 1920×1080 for every account, given its "1280x1024" rule and its 1080p line; whether X accepts HEVC.
4. Whether LinkedIn accepts HEVC or .mov, and whether the limit is 500 MB or 5 GB.
5. Whether Telegram plays an HEVC video sent with `sendVideo`, or shows it as a file.
6. Whether a Discord server's Boost Tier raises the limit for webhooks.
7. Which Render compute `plan: starter` in `render.yaml` is now (the pages list only CPU/RAM ids).
8. Whether Cloudflare Media Transformations reads an HEVC .mov ("may work but are untested"); whether Stream reads HEVC input; the resolution of Stream's MP4 download.
9. Whether the Debian ffmpeg package in the base image is a GPL build.
10. What bitrate an iPhone writes at 1080p (sizes in §13 are arithmetic, not measured).
11. YouTube video processing status fields; TikTok's per-creator maximum length (`creator_info`).
12. Which browsers decode HEVC through WebCodecs.
13. Cloudflare R2's region for Builtiz.

Pages that would not load: https://bsky.network/docs/tutorials/video (empty; read from its GitHub source instead). Pages read only in part: the Telegram Bot API reference and the YouTube revision history (searched for the lines above).
