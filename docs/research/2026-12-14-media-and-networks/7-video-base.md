# The video base: FFmpeg measured, and what slice 3 builds

As of 14 Dec 2026. The short research `plan.md` leaves to slice 3 (Register 13 Dec, 12: FFmpeg on the worker "after a real phone clip is measured"), the decisions it needs from the founder, and the slice's brief. Facts sheet for the networks: `3-video.md`.

## What was measured, and how

All runs on a MacBook (Apple M2) in Docker, `linux/arm64`, the image `node:22-slim` plus Debian's `ffmpeg` package (the image the API and the worker run, `Dockerfile`). Render runs `linux/amd64` on its own CPUs: **nothing here was run on Render**, so every time below is a stand-in for Render's, not Render's. Render's `starter` plan is 0.5 CPU and 512 MB (https://render.com/docs/compute-plans, read 14 Dec: "Starter … 512 MB … 0.5"), so runs were capped with `--cpus=0.5 --memory=512m`, and with `--cpus=1 --memory=2g` for the next plan (`1c-2g`, $25 a month).

**The clips.** One real phone clip: a 60-second cut (stream copy, nothing re-encoded) of a Pixel video, HEVC, 1920×1080 stored on its side (portrait, rotation −90), 30 frames a second on average (its time base says 120), AAC sound, 149 MB, about 19.7 Mb/s. A second, 30-fps HEVC clip at 10 Mb/s (77 MB) was made from it on the Mac (VideoToolbox): **not a phone's own file**. No iPhone clip was available; an iPhone HDR (HLG, 10-bit) `.mov` is **not tested**.

**The conversion** (what `apps/api/src/media/ffmpeg.ts` runs): H.264 High, `-preset veryfast -crf 23 -maxrate 8M -bufsize 16M`, at most 1,920 px on the longest side, at most 60 fps, AAC 128 kb/s, `+faststart`, every tag and data track removed, one thread for reading and one for writing.

| Run (60 s of video unless said) | Time | FFmpeg's own peak memory | Stored file |
|---|---|---|---|
| Pixel clip, 0.5 CPU, alone | 375 s | not read (cgroup peak 227 MB, page cache included) | 27.0 MB |
| Pixel clip, 0.5 CPU, beside another heavy build | 463 s | 228 MB | 27.0 MB |
| Pixel clip, 1 CPU | 215 s | not read | 27.0 MB |
| 30-fps HEVC (made on the Mac), 0.5 CPU | 331 s | 245 MB | 26.3 MB |
| An H.264 MP4 copied, not converted (tags removed) | 0.3 s | 55 MB | same size |
| Reading only, 2 s of the Pixel clip, 0.5 CPU: FFmpeg's own thread count | 9.0 s | 132 MB | — |
| The same with one thread | 3.4 s | 72 MB | — |

What this says:

- **Converting is 5.5 to 7.7 times slower than the video on 0.5 CPU, 3.6 times on 1 CPU.** A 60-second phone clip is ready in about 6 minutes on today's worker, about 3.5 minutes on 1 CPU. A 10-minute video would take about an hour on today's worker (past a one-hour run), about 36 minutes on 1 CPU.
- **One thread each way is required on a shared, capped CPU:** FFmpeg's own choice (8 threads on this machine) read 2.7 times slower under the 0.5 CPU cap. Render's machines show more cores than the plan gives; the same trap is likely there (not checked on Render).
- **Memory:** FFmpeg alone takes about 230 to 245 MB. Today's worker has 512 MB for Node, the publishing engine and the image conversion (which sharp holds to one image, up to about 200 MB for the largest upload, `convert.ts`). FFmpeg beside them on 512 MB risks the worker being killed for memory mid-post. **Node's own memory on the worker was not measured.**
- **A video already in H.264 and AAC is copied in well under a second** (iPhone's "Most Compatible" setting and many Android phones write H.264; whether a given phone does is not checked).
- **Stored size:** about 27 MB a minute at these settings; the account's 5 GB holds about 3 hours of video.

**Cheaper settings** (10 s of the Pixel clip, 0.5 CPU, one run each, in one container while an amd64 image built beside it under emulation: the times are inflated and only their **ratios** mean anything): 1080p `veryfast` 247 s, 7.2 MB; 1080p `ultrafast` 136 s (1.8 times faster) but 38.3 MB (5 times larger: past Telegram's and Discord's limits sooner); **720p `veryfast` 102 s (2.4 times faster), 3.6 MB (half)**. Storing at most 1,280 px would make a minute of video ready in about 2.5 minutes on today's worker, at a visible loss on YouTube and TikTok (both recommend 1080p, `3-video.md` §8). Kept at 1,920 px; the founder's call in question 2.

**Checked on Debian's FFmpeg 5.1.9** (the one the image would ship; the tests above ran on the Mac's 8.0): `ffmpeg.ts` run in the `node:22-slim` + `ffmpeg` container read the real portrait Pixel clip as 1080×1920 and stored it upright at 1080×1920; removed a location tag; refused a playlist dressed as an `.mp4`; refused a 4320×2432 picture; accepted `-max_pixels`.

## The FFmpeg package, its size and its licence

- **Debian's package** (`apt-get install --no-install-recommends ffmpeg` on `node:22-slim`, Debian 12.15): FFmpeg 5.1.9, built `--enable-gpl` with `libx264`, `libx265` and many other libraries. Installed size of the image: 136 MB → 533 MB (+397 MB; Docker's layer reads 406 MB), arm64. The amd64 figure is in "amd64" at the end.
- **Licence** (https://ffmpeg.org/legal.html, `3-video.md` §12): FFmpeg is LGPL 2.1 or later; built with GPL parts (libx264) the whole build is GPL 2 or later. Builtiz runs it as a separate program, its arguments as a list, its files on disk; it never links it. The GNU FAQ calls "pipes, sockets and command-line arguments … communication mechanisms normally used between two separate programs". Shipping it in the same Docker image is then shipping two programs side by side; Debian's image carries each package's copyright file and Debian publishes the sources. **The legal reading is the founder's.**
- **Smaller alternatives, not measured:** a minimal FFmpeg compiled in a build stage (only the readers, H.264 writer and containers needed: likely tens of MB, but Builtiz would then own its security updates and the build adds minutes to every image build); a static build from a third party (another supplier to trust).
- **Patents:** FFmpeg's page names possible fees for commercial use of some codecs (MPEG LA). Not read further; the founder's call with the licence.

## Security, built in from the start

A person's video is an untrusted file read by a large C program. What `ffmpeg.ts` and `video.ts` do, each with a test:

- FFmpeg gets **no environment but `PATH`**: the worker's `TOKEN_KEYS` and storage keys never reach it (a test puts a stand-in `ffprobe` on the `PATH` that writes down what it was given).
- **Local files only, known containers only** (`-protocol_whitelist file`, `-format_whitelist mov,mp4,…,matroska,webm`): a playlist dressed as an `.mp4` that points at another file is refused (tested).
- **Bounds:** a picture larger than 4096×2304 is refused before decoding; the output is cut at 10 minutes and 1.5 GB whatever the container claims; a run past 40 minutes is refused, not retried (a 10-minute phone video took about 36 minutes at 1 CPU, measured as 215 s a minute), so download, converting and storing fit the queue's hour; a stop ends FFmpeg at once.
- **Isolation, not built:** FFmpeg still runs in the same container as the worker that holds the keys. Running videos in a worker service of their own, without `TOKEN_KEYS`, is option B in the question below.

## Streaming from storage, and the upload

- **Upload:** the browser sends a video to storage in parts (16 MiB each; R2 asks for parts of one size, at least 5 MiB), each to its own address signed for its part number and exact size, valid 6 hours. Builtiz finishes the upload by asking storage which parts arrived (`ListParts`), so the browser never needs to read storage's `ETag` header: **the R2 CORS rule needs no change** beyond the `PUT` images already need. A part that failed is sent again to the same address.
- **Worker:** the upload is read from storage to a local file (never into memory), FFmpeg reads and writes local files, and the stored MP4 is written back from disk. The disk needed is the upload plus the stored file (up to about 1 GB + 0.6 GB). **Render's ephemeral disk size is not stated** on its pages (searched 14 Dec); not checked on Render.
- **Showing it:** `GET /api/media/:id/file` streams a video from storage and passes a player's `Range` through (206), as Safari needs to play anything.
  The web app's proxy passes the MP4 and its ranges back too, with its 15-second wait lifted once the file starts (a 10-minute video plays for longer). **Cost to weigh:** every second watched in the composer passes through the web app's server (Vercel's transfer) and the API (Render's); a 27 MB clip watched once is 27 MB each way. A signed storage address answered to the browser would skip both; not built, since storage stays private today.

## Sending a video inside the post's 300-second job (the plan's question for slice 3)

The publish job's ceiling is 300 seconds (`packages/queue`, `PUBLISH_SETTINGS`); the claim comes before any network call. What a send has to move, from the measurements above:

| Stored video | Size | At 10 MB/s | At 50 MB/s |
|---|---|---|---|
| A phone minute, converted (measured) | 27 MB | 3 s | under 1 s |
| 10 minutes converted, at the 8 Mb/s cap | about 610 MB | 61 s | 12 s |
| A file kept as it came (already H.264), at the 1.5 GB output cap: the most a stored file can be | 1.5 GB | 150 s | 30 s |

So moving the bytes fits the job down to about 5 MB/s even for the largest file (Render's speed out of Oregon to each network is **not measured**). What does not fit is waiting for a network that processes the video after the upload (Bluesky's video service, Mastodon's async media, X's chunked `STATUS`, Instagram's and Threads' containers): that can take minutes. **Decision for slice 4:** the bytes are sent inside the claimed job, read from storage as a stream (today `send-media.ts` reads an image whole into memory, which is fine at 25 MB and not at 600 MB); a network's processing is waited for by the job only up to a bound, and past it the post waits in its own state and a later job finishes it, never sending again. No separate upload job before the claim is needed by these numbers. Each network's slice measures one real upload from Render before it ships, and changes this if the numbers say so.
- **Each network's size and length before Schedule:** the rules shape takes `video: { maxBytes, maxDurationMs, minDurationMs }` per network (`rules-shape.ts`); none is filled in slice 3, so the one check today is that a video leaves out every network ("Builtiz can't post videos on {name} yet."). Slice 4 fills them, and the checks with them.

## Limits chosen (Claude's, to confirm with the founder in question 2)

| Limit | Value | Why |
|---|---|---|
| Upload | 1 GB | A 4K phone minute is about 400 MB (Apple's camera settings page, not re-read); every network takes more than the 300 MB Bluesky and Instagram allow, so the cap never refuses what a network would take |
| Length | 10 minutes | Bluesky's 10, Threads' 5, X's 20, Instagram's 15 (`3-video.md`); converting it fits a one-hour run on 1 CPU |
| Shortest | 1 second | Below every network's minimum that is stated (LinkedIn 3 s, Instagram 3 s are checked per network in slice 4) |
| Uploading at once | 3 videos per account | Each holds up to 1 GB in storage until the sweep |
| Kept per account | The existing 5 GB and 2,000 files, videos counted | About 3 hours of converted video; checked again when a file is stored, so uploads at once cannot pass it |

## Questions for the founder (through the coordinator)

1. **Add FFmpeg to the stack?** Recommendation: **yes, Debian's package**, run as a separate program as above. Cost: +about 400 MB of image (slower image pulls and deploys, no money), GPL parts in the image beside AGPL code (legal reading yours). Alternative: compile a minimal one (smaller, but its updates are ours). Confidence 85%.
2. **Where it runs.** (A) today's worker, 0.5 CPU and 512 MB: no cost, a minute of video in about 6 minutes, 10 minutes of video does not fit, memory risk beside posting; (B) **a video worker of its own** (same image, its own Render background worker, `1c-2g` at $25 a month, only the database and storage keys, no `TOKEN_KEYS`): a minute in about 3.5 minutes, posting never shares a CPU or memory with FFmpeg, untrusted files never near the sign-in keys; (C) today's worker raised to `1c-2g` (+$18 a month): as fast as B, but posting shares the CPU and the keys. Recommendation: **B, $25 a month more**; it would change to C if the founder wants one service less. Confidence 75%.
3. **The limits in the table above** (1 GB, 10 minutes, 3 at once, the 5 GB counting videos). Recommendation: as listed. Confidence 70%.

## Connected pieces (for the founder to approve before each is built; none is built in this pull request)

- **Privacy page:** "what Builtiz keeps" names videos, that the place a video was filmed and its other tags are removed, and that the original is not kept; the 30-day line covers videos. Today only test and the owner's accounts exist.
- **`Dockerfile`:** `ffmpeg` installed in the runtime image (after question 1).
- **`render.yaml`:** `VIDEO_OFFERED` on the API and the worker; with question 2's B, a new `builtiz-video-worker` service.
- **Self-host guide (`README.md`, `.env.example`):** `VIDEO_OFFERED`, that videos need FFmpeg with libx264 (the image has it), and the time a video takes on a small machine.
- **CI (`.github/workflows`):** FFmpeg installed for `apps/api/test/ffmpeg.test.ts`.
- **Pricing page, `site-claims.ts`, `README.md`, `PRODUCT.md`, `site-networks.ts`:** no video claim until slice 4 posts a video on a network; then one line each.
- **The MCP tools:** unchanged; a draft's video is shown by the same media list as images.

## The brief: what a person can do when slice 3 is done (behind `VIDEO_OFFERED`)

Add a video to a draft (Add, drop or paste, as images), watch it upload with a ring that fills, see "Getting it ready…" while the worker converts it, then a tile with its first frame and its length; play it in the image sheet; remove it or move it like an image. A video too large, too long, unreadable or that takes too long is refused on its tile in one sentence with "Try again" or "Remove". **No network posts a video in this slice**: a draft with a video leaves every network out with "Builtiz can't post videos on {name} yet." and "Post on {name} without the video" as the fix (it keeps the network's images) (slice 4 opens each network).

**Data:** `media.kind` `video`; `media.duration_ms`; `media.upload_id` (storage's id for an upload in parts, while open); index `media_open_parts_idx`. Migration `0034_video` (with `media.convert_started_at`). From the editor design's "Video base" rows, `draft_media_choices.kind` and the cover columns wait for slice 4 and YouTube, where a network first takes a video.

**Engine lane:** a new queue, `video-convert` (`packages/queue`): one video at a time, a one-hour ceiling with a heartbeat, two retries. The publishing engine itself is not changed.

**Not built here, with reasons:** posting a video (slice 4); covers (slice 4 and YouTube); a video in the previews beyond its first frame (slice 4, per network); HDR to SDR tone mapping (untested; needs an iPhone HDR clip).
