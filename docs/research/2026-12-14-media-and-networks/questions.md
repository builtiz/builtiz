# Images, video and the new networks: questions for the founder (one batch)

As of 13 Dec 2026. Five questions, asked once. Already decided and not asked again: images, then video, then Instagram, TikTok and YouTube, each where its platform allows it, with the launch first (Register 13 Dec, 9; amended by 13 Dec, 44: all of it before launch, images starting now). Table and column names are Claude's (`plan.md`). The account steps that need the founder's hands are part of the plan (slice 0), not a question. Facts and sources are in the six facts sheets beside this file; a Fable review of the plan and these questions ran on 13 Dec and its findings are applied.

## 1. A verified business for Meta

**Open:** not needed until Instagram and Threads open to others (13 Dec).

**Why it needs you:** only you can decide on a business and verify it with Meta.

**Found:** Meta's Instagram overview (updated 29 Oct 2026, re-read 13 Dec): Advanced Access, needed to serve accounts the app's owner does not manage, "requires App Review and Business Verification"; Meta's general pages say "may" or "might" (`4-instagram.md`, 2). Business Verification asks for a business "registered with local authorities", its legal name, address, phone and an HTTPS website, and can take up to 14 business days (`4-instagram.md`, 6, Not confirmed 4 and 5). Without it, an app serves up to 50 testers, and a tester must be "your employee" or act on your behalf by agreement. Threads waits on the same step. TikTok and YouTube need no business on the pages read.

The options, their costs and a recommendation are in the ops records, since they concern the founder's own business choices (`docs/public-repo.md`).

## 2. Resize and convert images (and later video) on Builtiz's own worker?

**Answered 13 Dec: A** (Register 13 Dec, 12).

**Why it needs you:** it adds an image library, an S3 client and later FFmpeg to the stack, each a dependency the stack rule asks you to approve, and a bigger worker costs money.

**Found:** most phone photos are larger than Bluesky's 2,000,000 bytes and X's 5 MB; an iPhone saves photos as HEIC and records video as HEVC in a .mov by default, and no network's page lists HEIC (Mastodon 5.0.1 turned it off; `2-images-per-network.md`; `1-media-base.md`, open point 9). Instagram takes JPEG only (`4-instagram.md`, 4). Photos can carry the place they were taken; whether each network strips it is not confirmed (`2-images-per-network.md`, Not confirmed 22). For video, Threads, Instagram and TikTok say they take HEVC, LinkedIn names only MP4, and Telegram's 50 MB and Discord's 20 MiB rule out a 60-second phone clip by size, whatever its format (`3-video.md`). Render's worker sizes as read: $7 a month for 0.5 CPU and 512 MB, $25 for 1 CPU and 2 GB; which size Builtiz runs today is not confirmed. FFmpeg is LGPL unless built with GPL parts such as libx264. The image library's licence is checked in slice 1 under the dependency rule (not read here).

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. On Builtiz's worker:** images resized to each network's cap, HEIC turned into JPEG and place data removed in slice 1; FFmpeg in its own queue in the video slice, after a real phone clip is measured | A person adds any photo and it posts everywhere; no new vendor; one region | A dependency per format; a bigger worker for video; the FFmpeg build's licence to choose with AGPL-3.0 in mind | Images: likely no bigger worker (to measure). Video: about $18 a month more if the worker is on the $7 size today |
| **B. In the browser:** the composer shrinks a photo before upload; refuses HEIC in browsers that cannot open it; video as it is | Nothing on the server | Chrome cannot open HEIC; video limits stay; the same check twice | None |
| **C. Refuse what a network cannot take,** in words, with how to export ("Most Compatible" on iPhone) | Nothing to build or run | Most phone photos fail on Bluesky and X; many posts go to fewer networks | None |
| **D. A video service** (Cloudflare Stream or Mux) for video only | Fast, nothing to run | A new service and another place for people's files; billed per minute | A few dollars a month at first, growing with use |

**Recommendation: A.** What would change it: the image library's licence or size not fitting; then B for images. **Confidence: 65%.**

## 3. Learn what an X post with images costs, before checkout goes live?

**Answered 13 Dec: A** (Register 13 Dec, 13). The post still waits on the founder's yes when it is published.

**Why it needs you:** it is a public post on X from Builtiz's account, and the answer may change the pricing page.

**Found:** X's pricing page (re-read 13 Dec) has no line for uploading media; "Media Metadata" (alt text) is $0.005 a request; "Post: Create" is $0.015 and "Post: Create (with URL)" $0.200. X adds a link to the image to a post's text, and its docs do not say which price a post with images pays (`2-images-per-network.md`, X). Plans count X posts with links on their own (`docs/architecture.md`, "Plans and limits"). At $0.200 plus $0.005 an image for alt text, a post with 4 images costs $0.22 against $0.015.

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. One test post now:** Claude posts one image with alt text from Builtiz's X account through X's API (a short script outside the product), you approve that post, it is deleted at once, and the console's usage shows the price | The pricing page and the plan's X allowance can change before anyone pays | A public post for a few minutes; your yes and a minute of your time | At most $0.21 |
| **B. Learn it in the X image session's live check,** after launch | No step now | If images cost $0.200, plans already sold need changing; X image posts may need their own allowance after launch | Possibly a price change after launch |

**Recommendation: A.** What would change it: X's docs naming the price before then. **Confidence: 70%.**

## 4. After launch: where do video and the new networks go?

**Answered 13 Dec: D** (Register 13 Dec, 11).

**Amended 13 Dec by the founder** (Register 13 Dec, 44): video, YouTube, TikTok and Instagram are built before launch too, not after, each for his own accounts first; Results comes after video, then AI drafting. The launch dates stay; a slice not solid by launch ships right after it behind its switch (Claude's reading: solid by 29 Jan, to confirm). The options below are kept as they were asked; the new order, days and risks are in `plan.md`.

**Why it needs you:** it moves Results and AI drafting, which you placed right after launch (Register 2 Dec).

**Found:** images fit Launch 12 as planned. Own accounts need no review: Meta's overview says "If your app only serves your Instagram professional account or an account you manage, Standard Access is all your app needs" (no App Review, no Business Verification; the account must be Business or Creator); YouTube uploads from an unverified project can be public since 2 Nov 2026; TikTok allows 5 posters a day, private accounts and private posts until its audit (whether its inbox "Upload" mode is also kept private is not confirmed). Video and the three networks add about 23 days of building (`plan.md`). The gates differ: YouTube needs Google's sign-in check for the upload permission (uploads are no longer kept private, since 2 Nov 2026; Google gives "up to 10 days" to "several months"); TikTok needs its app review ("a few days to two weeks") and then its audit (no time stated; posts private until then); Instagram needs a verified business, then App Review. The waits can run while other work is built. Video before launch is not offered: you kept the launch first, and video's 9 days would push it past the window images already fill (Register 10 Dec, 14).

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. Results, AI drafting, then video and the networks** | Keeps the 2 Dec order | The platform reviews start later | Video and the networks start about 1 week later than in B: AI drafting's 4 to 6 days (its Task Board card) come first. Results comes first in A and B alike |
| **B. Results, then video with YouTube and TikTok, then AI drafting; Instagram once its business is verified** | The reviews run while AI drafting is built | AI drafting starts later | AI drafting starts about 4 weeks later than in A (19 working days: video 9, YouTube 4, TikTok 6) |
| **C. Video and the networks right after launch** | New networks soonest | Results and AI drafting both wait; the first paying users get no numbers | Results and AI drafting each start about 5 weeks later (23 working days: video 9, YouTube 4, TikTok 6, Instagram 4) |
| **D. As B, but each network works for your own accounts as soon as it is built, before its review passes** (added 13 Dec, at your request) | You post from Builtiz to Threads, Instagram, YouTube and TikTok months before the reviews end; the live checks double as real use; nothing new to pay | Only you and up to 50 testers (Meta: each must be "your employee" or act for you by agreement); TikTok posts stay private to you until its audit; YouTube asks you to reconnect every 7 days while Google's project is in Testing; the public pages keep saying "not yet" until each review passes | Threads: about a day with slice 2's session C (its code exists, the exactly-once audit's Threads fix comes first, and its keys go on the hosted copy). Instagram: 4 days after TikTok, before AI drafting, so AI drafting starts about 5 weeks later (23 working days) |

Order inside the networks: YouTube, then TikTok, then Instagram, by how soon each can go public.

**Recommendation: D.** It is B with no waiting on reviews for your own use, and only Instagram's 4 days move AI drafting further. What would change it: early users asking for AI drafting first; then A, still with Threads for your own accounts. **Confidence: 60%.**

## 5. How long Builtiz keeps images and videos, and their backups

**Answered 13 Dec: A** (Register 13 Dec, 14).

**Why it needs you:** it goes on the privacy policy, and a change to data comes with a 30-day email notice (privacy page, "Before a change that affects your data").

**Found (`1-media-base.md`):** R2 costs $0.0185 per GB a month from 1 Jan 2027 (a subscription started before then keeps $0.015 until 15 Mar 2027), with no cost to read files out; it keeps no versions, so a deleted or overwritten file is gone. The privacy policy promises the rest of an account is deleted within 7 days of a request. No plan has a storage limit today. A network keeps its own copy once posted, but a draft's or a waiting post's files exist only in R2.

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. Keep a file while a draft or waiting post uses it, and 30 days after its last post went out or its draft was deleted; a nightly copy of files to a second R2 bucket, kept 7 days like the database backups; a per-file cap of 25 MB for images, none per plan** | "Schedule again" works for a month; a lost bucket does not lose waiting posts' images | A post older than 30 days needs its files added again; a second bucket to run | Images: cents a month per person. Video is larger: 20 videos of 300 MB kept 30 days is 6 GB, about $0.11 a month, $0.22 with the copy (at $0.0185 per GB); the video cap is set in the video base slice |
| **B. As A, with no file backup** | Less to run | A lost or emptied bucket fails every waiting post with images | Half of A's storage |
| **C. Keep files until the account is deleted,** with a storage limit per plan | Everything can be posted again | More stored and more to lose; a limit to design and show on pricing | Grows with use |

**Recommendation: A.** What would change it: people asking to reuse old images; then C. **Confidence: 65%.**
