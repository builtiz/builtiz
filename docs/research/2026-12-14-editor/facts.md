# The editor with media: facts sheet

As of 13 Dec 2026. Facts only, with their sources; the design built from them is `design.md`, the questions for the founder are `questions.md`. Network limits come from the media research in `docs/research/2026-12-14-media-and-networks/` (pull request #144, not merged into `dev` when this was written); they are repeated here only where the editor needs them.

## 1. The composer today (read in the repo, 13 Dec)

- **Layout.** Words in one column of at most 680 px (`max-w-column`), the title above them at `text-display`; a rail beside them (`NetworkRail`, 320 to 560 px, default 360) with two sides, "Posting to" and "Preview"; the schedule bar pinned at the foot (`docs/design-system.md`, rows `NetworkRail`, `Words per network`, `ScheduleBar`).
- **Network tabs.** With two networks or more connected, a tab line: "Shared words", one tab per network that has its own words, and "+ Own words for a network". A network's tab holds its version; "Use the shared words again" removes it with Undo. A version is stored per network in `draft_versions` (`packages/db/src/schema.ts`), not per social account.
- **Left out.** A network or account that cannot take the post is "left out": the rail says "1 left out" in rose, a list gives each reason with a one-press fix, and the schedule check names it (`lib/network-rail.ts`, `components/network-rail-panels.tsx`).
- **The count line.** One quiet line under the words: "33 left · Bluesky is the shortest", or "12 over on Bluesky · See the fixes" (`lib/network-words.ts`, `limitLine`).
- **Phone layout.** Under 832 px of pane, the rail folds to one 60 px line over the words and opens as a sheet; "Preview" is a second sheet (`design-system.md`, "Phone layout of the composer").
- **The editor.** Lexical 0.53.0 in plain-text mode (`components/post-editor.tsx`): no bold or italic because X, LinkedIn and Bluesky take none; links and hashtags are marked as a network shows them; text past the limit is marked. Lexical was chosen on 20 Nov 2026 (`design-system.md`, opening).
- **"Title"** is a draft's name, seen only by the person (`docs/ui-copy.md`, glossary). Nothing posts it.
- **"Image description"** is the glossary word for alt text; "alt text" is never shown (`ui-copy.md`, glossary). "HEIC, JPEG, GIF, MB" may appear only in image errors that need them (`ui-copy.md`, "Where a technical word may appear").

## 2. Image slice 1 as already decided (Register 13 Dec, 30 to 33 and 40; `plan.md` slice 1)

- Tables `media`, `draft_media` (`position`, `alt_text`), `draft_media_networks` (rows only when a person narrows a network; none means the first images up to the network's count), `post_media` (copied at approval). The per-network choice of images is already an expected piece of slice 1 (`plan.md`).
- `NetworkRules.images` with `max`, `maxBytes`, `altMax`, `textMaxWithImages`, `gif`; `DRAFT_IMAGES_MAX` 10; `ALT_TEXT_MAX` 4,000 (branch `claude/images-slice-1-7b3498`, `packages/connectors/src/rules-shape.ts`).
- Expected pieces in slice 1: reorder by drag and keyboard, the per-network choice, a link preview dropped when images are attached, Telegram's 1,024-character caption with images, X's one GIF. Cropping waits for Instagram. Bluesky posts images inside slice 1 (Register 13 Dec, 40).

## 3. What each network asks of the editor

| Network | Media in one post | Text limit with media | Image description | Shape shown in the feed | Fields beyond the words |
|---|---|---|---|---|---|
| Bluesky | 4 images, or 1 video | 300 | allowed, no limit stated | whole image, grid | none |
| Mastodon | per server (often 4) | per server | per server (1,500 example) | whole image, grid | none in v1 (content warning later) |
| X | 20 photos (not confirmed for an account without Premium), or 1 GIF, or 1 video | 280 | 1,000 | grid crop, whole on open | none in v1 |
| LinkedIn | 20 images (at least 2 for many), or 1 video | 3,000 | 4,086 | grid | none |
| Threads | 20 in a carousel ("at least 2 and no more than 20 total images, videos, or a mix of the two"), or 1 image or 1 video | 500 | 1,000 | carousel | none |
| Telegram | 10 (album, at least 2) | 1,024 with media, 4,096 without | none found | album | none |
| Discord | 10 files | 2,000 | 1,024 | attachments | none |
| Instagram | 1 image, carousel of up to 20, or a Reel | 2,200 | 1,000, images only | 4:5 to 1.91:1, carousel cut to the first image's shape | post or Reel; Business or Creator account only |
| TikTok | 1 video, or up to 35 photos (the 35 came as a summary, not a quote: to check once on TikTok's page) | video: 2,200; photos: title 90, description 4,000 | none | 9:16 | privacy, Comment, Duet, Stitch, disclosure (below) |
| YouTube | 1 video | description 5,000 (Google's two pages disagree on characters or bytes) | none | 16:9; Shorts square or vertical up to 3 min | title 100, description, privacy, made for kids |

Sources: `2-images-per-network.md` section 8, `3-video.md` section 14, `4-instagram.md` "Media specs", `5-tiktok.md` section 3, `6-youtube.md` section 6. Instagram needs a picture or a video: a caption alone cannot be posted (`4-instagram.md`, section 4).

**TikTok's posting screen** (`5-tiktok.md`, section 4, from the Content Sharing Guidelines updated 30 Nov 2026):
- The creator's nickname shown; creator info read fresh when the page shows; stop and ask to try later if it says the creator cannot post.
- Privacy "manually" picked "from a dropdown and there should be no default value", from the options creator info returns (a public account: everyone, friends, only me; a private account: followers, friends, only me).
- Comment, Duet and Stitch: "none should be checked by default"; greyed out when the creator turned one off; photos show only Comment.
- A content disclosure toggle, off by default; on, it needs "Your brand" or "Branded content" or both, and publishing is off until one is ticked; "Branded content visibility cannot be set to private."
- A video's length is checked against the longest that account may post (`max_video_post_duration_sec`, from creator info).
- Before the audit: every post is private, "All user accounts using the API client to post must be set to private at the time of posting", and "up to 5 users" can post in 24 hours.
- A line above the post button: "By posting, you agree to TikTok's Music Usage Confirmation" (and the Branded Content Policy when ticked).
- A preview; preset text editable; no watermark added; send only after the person's express consent; say processing takes a few minutes; show the post's status.
- The page says nothing about scheduling (also checked by the competitor read below).

**YouTube's required functions** (`6-youtube.md`, section 6): title, description and privacy are each "Required" for the person to set; "Users must be able to choose whether the uploaded video will be public, private, or unlisted"; with several platforms, people "should be able to select and deselect the platforms"; a client "must not set a shorter maximum length" than YouTube's. Made for kids is not required by the API, but the channel owner is legally responsible for marking it.

## 4. How other tools compose a post with media

From help centres and changelogs, read 13 Dec 2026 (most pages carry no date; a dated line says so). Not seen in the apps unless marked "seen".

- **Postiz** (seen in the app on 13 Dec, read-only; and docs.postiz.com): channel avatars at the top; a "global" editor, and one small tab per chosen channel. A channel's tab is locked behind "Edit content" until the person leaves global editing; "Back to global" returns. A red "!" with the lowest limit sits beside the count ("0/2200" with Instagram chosen); opening it says "Your post should have at least one character or one image." Settings per channel sit in a collapsible "Settings" band under the editor, stacked by channel (Instagram: Post / Reel or Story, collaborators, audio, Trial Reel, Made with AI; X: Post or Article, who can reply, community, Made with AI, Paid partnership). "Insert Media" opens a media library dialog with Upload. Docs: drag to reorder, click a thumbnail for alt text, saving is blocked and jumps to the channel at fault. Not seen live: media attached, its preview, alt text, crop; TikTok's and YouTube's settings. The saved hands-on teardown (16 Nov) records the same global editor and tabs, a hidden "Your Assistant" side chat, and media-first AI (images, video).
- **Buffer:** upload, drag, paste, link import, Canva; reorder by drag; basic crop. Alt text per network, after "Customize for each network". A network that takes fewer images keeps the first ones automatically. The preview shows "the true aspect ratio"; an Instagram carousel is cut to the first image's shape. Schedule stays off until uploads finish. A bad Instagram shape quietly switches to phone-notification publishing. AI in a "Tools" side panel.
- **Typefully:** up to 20 media items (changelog, 18 Nov); "+ALT" on each image (Oct 2021); AI image descriptions (5 Nov 2025); realistic previews in the sidebar by default (28 May); one primary platform syncs to the others, switch sync off to customise one (30 Jul 2025); AI as ✨ on selected text and as a sidebar assistant.
- **Publer:** "Customize Post" per account for text and media; one "Privacy & Interaction Settings" window for every chosen network; TikTok privacy required on every post, citing TikTok's rules, but hidden until scheduling fails with "Please select the TikTok video privacy".
- **Hootsuite:** per-network media and per-network image edits; auto-crop to a network's ratio (2022); YouTube is its own mode (title, description, tags, category, thumbnail from frames, scheduled as Unlisted then "Schedule to go Public"); TikTok has its own tab with notification publishing (22 Jul 2026).
- **Later:** alt text per image up to 1,000 characters; crop ratios for Instagram, Pinterest and X; TikTok toggles for Auto Publish only.
- **Metricool:** "Template" tab, then "Edit by network" tabs; "Edit content" detaches a network, "use template again" restores; the fullest field lists (YouTube: title, privacy, made for kids, category, thumbnail, playlist, tags; TikTok: privacy, Comment, Duet, Stitch, commercial content, cover).

**Mobbin, read 13 Dec** (web and iOS): Buffer's "Create Post" (Instagram Post / Reel / Story radio above the words, thumbnails and a dashed "Drag & drop or select a file" tile under the words, the count at the right, preview on the right); Later (Post Type, image carousel with "Edit Image", "Edit Alt Text", "Change Media", "Media may get cropped or resized by Instagram"); HubSpot ("Add media" with image and video buttons, a per-network "X first reply"); Hootsuite (per-network preview, an OwlyGPT side panel); Semrush (thumbnails under the words, a GIF picker, "AI Assistant" chip); Mailchimp (one card per network side by side, a switch on each); Eventbrite (AI caption with a disclosure line, "Design with Canva" tile); Adobe Express; Cofounder (a draft card with "Needs account before posting"); Instagram iOS (audience row, AI label switch); Ladder and stoic iOS (thumbnails above the words, + tile first); YouTube iOS create post; alt text dialogs in Superhuman Docs, Microsoft Loop (a "decorative" box); crop tools in Air (ratio chips 1:1, 4:3, 16:9), Klook (preview beside the crop), Expensify. No Mobbin screen showed a TikTok or YouTube upload details form; those come from docs only.

**Our saved boards:** the Postiz hands-on teardown (16 Nov), read for the composer; the OpenTweet and Okara boards cover public pages and permission screens, not composing with media, and were not read again.

## 5. Editor libraries (npm registry, read 13 Dec)

| Library | Version | Licence | Last published | Unpacked size | What it would add |
|---|---|---|---|---|---|
| `lexical`, `@lexical/react` | 0.54.0 (0.53.0 installed) | MIT | 11 Dec 2026 | 4.2 MB, 0.9 MB | Already the editor. `@lexical/react` ships `LexicalTypeaheadMenuPlugin` (checked in `node_modules`), the base for @mentions, with no new package |
| `frimousse` (Liveblocks) | 0.4.0 | MIT | 21 Sep 2026 | 296 KB | An emoji picker without styles of its own |
| `emoji-picker-react` | 5.1.5 | MIT | 11 Dec 2026 | 24 MB | A full emoji picker with its own look |
| `emoji-mart` | 5.6.0 | MIT | 25 Apr 2024 | 1.6 MB | An emoji picker; not published since April 2024 |
| `react-easy-crop` | 6.2.5 | MIT | 9 Nov 2026 | 282 KB | A crop box with a fixed ratio and zoom, for Instagram's shapes |
| `react-image-crop` | 11.1.2 | ISC | 21 Jun 2026 | 115 KB | A crop box drawn by hand |

MIT and ISC fit AGPL-3.0 (every current dependency is MIT, ISC or Apache, `design-system.md`). The operating system already offers emoji: Control+Command+Space on a Mac, Windows+. on Windows, and every phone keyboard.

**TikTok's `is_aigc`:** the media research lists it among the fields of TikTok's post call, "labels the video as made by AI", as a summary of TikTok's page and not a quote (`docs/research/2026-12-14-media-and-networks/5-tiktok.md`, the Direct Post fields); TikTok's slice reads the page again before building the "Made with AI" switch.

**Read 13 Dec for the rich parts:** Telegram's `sendMessage` takes `entities`, "which can be specified instead of parse_mode", with offsets and lengths in UTF-16 code units and the types `bold` and `italic` (core.telegram.org/bots/api); the same wording is on caption fields, though the photo rows were not read one by one. Bluesky's `app.bsky.actor.searchActorsTypeahead` answered a signed-out call on public.api.bsky.app (its doc page now redirects, so the parameters `q` and `limit` are from the call, not the page). Mastodon's `GET /api/v1/accounts/search` takes `q`, `limit` (40, at most 80) and `resolve`, and needs a user token with `read:accounts` (docs.joinmastodon.org/methods/accounts). X documents `GET /2/users/search`; its pay-per-use price list names "User: Read $0.010 per resource" and does not name search, so the cost is not confirmed (docs.x.com). LinkedIn's little text format can mention a person by URN, and no people search for a normal app was found (learn.microsoft.com, little-text-format). Discord's help page on its marks could not be reached; its developer pages say only that it renders "a subset of markdown" and that content holds up to 2000 characters.

**Mentions by network** (`docs/connectors.md`, read 13 Dec): Bluesky's connector already turns an @handle in the plain text into a mention, looking it up when the post is sent (up to 10 a post, within the post's 30-second deadline for extras; `bluesky/connector.ts`); Mastodon counts `@name@server` as `@name`; Discord posts with `allowed_mentions: { parse: [] }`, so a post pings no one; whether X refuses an @mention in a new post is "still to confirm against real X"; mentions of LinkedIn people are a later piece (`docs/PROGRESS.md`). So mentions already travel as plain text where they work; a picker that suggests names is a per-network feature, not a change of editor.

## 6. Pages and sources that could not be reached

- Buffer's "Editing your images" help page answered 429 (rate limited); one Later help link answered 404 (its other address loaded).
- No official page on Later's per-network editing or previews, or on Hootsuite's TikTok privacy fields.
- The saved OpenTweet and Okara boards were not re-read (they are not about composing with media).
