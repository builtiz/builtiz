# The editor, designed once for the end state

As of 13 Dec 2026. Decided by the founder on 13 Dec: design the editor now for the final product and build it inside image slice 1, so each later network adds only its own settings. Facts and sources: `facts.md`. Questions: `questions.md`. Wireframes: desktop and phone, in a private artifact linked from the session's report (not in this repo).

## In one paragraph

The composer keeps its shape: the words in one column, the rail beside them (Posting to, Preview), the bar at the foot. Images and videos sit in one strip right under the words, in the order they post. Each network's tab becomes that network's own place: its words (shared or its own), the images it takes, and the few fields only it needs (YouTube's video title, who can see a TikTok). What a network cannot post uses the left-out list that already exists ("Instagram needs a image or video", with Add one). The preview shows each network's shape and crop. A quiet tools line under the strip holds Add image or video now, and keeps a place for Write with AI after launch. The words stay plain text.

## What a person can do (end state)

1. **Add images and videos** by the Add button, by dropping files anywhere on the words, or by pasting into the words. Up to 10 in slice 1 (`DRAFT_IMAGES_MAX`), 20 when Instagram's carousels come.
2. **Order them** by dragging a tile, or with the keyboard (focus a tile, then Alt with an arrow moves it one place). The order is the order every network posts.
3. **Describe each image** for people who can't see it. Tap a tile: a sheet opens on that image with its description field and the cursor in it. Enter moves to the next image, so all of them are described in one go.
4. **Choose which images go to a network** that takes fewer. By default it gets the first ones it can take (Bluesky: the first 4 of 6), and the count line says so with "Choose". In that network's tab each tile has a tick: "Goes to Bluesky".
5. **See each network's shape:** the preview draws the post as that network does, with its grid, carousel, crop or phone frame. On Instagram, TikTok and YouTube, the preview shows where the image is cut; "Adjust" opens the crop for that network.
6. **Fill what a network needs beyond the words** in its tab: YouTube's video title and who can see it; TikTok's who can see it, comments, Duet, Stitch and disclosure; Instagram's post or Reel.
7. **Know what stops a network before pressing Schedule:** a network that cannot post this is left out with its reason and a one-press fix, exactly as today. Schedule still posts everywhere else; the check names what is left out.
8. **Later, ask AI to draft or reshape the words** from the same screen, without a new layout.

Clicks, today's design against the end state, for the most common jobs:

| Job | Clicks and keys |
|---|---|
| Add 3 images and schedule on Bluesky and X | Add (1), pick files in the system dialog, Schedule (1), confirm (1). Description is offered, not forced |
| Describe 3 images | Tap first tile (1), type, Enter, type, Enter, type, Enter. No extra press per image |
| Post 6 images where Bluesky takes 4 | Nothing: Bluesky posts the first 4. To pick others: Choose (1), untick and tick (2 to 4) |
| Schedule a YouTube video | Add the video (1), YouTube tab opens its fields with the video title filled from the draft's title; pick who can see it (2), made for kids (1), Schedule (1), confirm (1) |
| Fix "Instagram needs a image or video" | Press Add one in the left-out list (1), pick a file |

## The screen, piece by piece

### The media strip

- **Place:** in the words column, right under the words and above the count line, so the count stays the last thing under what is posted ("Feedback sits where the eyes are"). It is part of the words' panel, so it changes with the open tab.
- **Tiles:** 88 px squares with 8 px gaps (six to a row at 680 px; two rows hold 10, three hold 20). A image is shown whole inside its square (no crop on the tile). The last tile is the dashed "Add" tile, hidden when the strip is full.
- **On each tile:** a small "Description" mark at the bottom left (ink when written, a dashed outline reading "+ Description" when empty), a × at the top right (removes it at once, with Undo in a message), and its place number shown while it has the keyboard or is being dragged.
- **States of a tile:** uploading (a ring that fills, and the image dimmed); converting (a pulsing dot: "Getting it ready…"); refused (a rose tile, its file name, one short reason, "Try again" or "Remove", for example "photo.heic is over 12 megapixels. Export it smaller and add it again."); a video (its length at the bottom right, "Processing…" until its network size checks are done).
- **Before storage is set up** (a self-hosted copy without the storage values): no strip, no Add, and nothing else changes (text only, as the slice 1 plan says).
- **Drop:** dropping files on the words column outlines the column ("Drop to add 3 images"). Pasting a image into the words adds it to the strip, never into the text.

### The tools line

One quiet line under the strip, on the words' left edge, at most three buttons: "Add image or video" (an icon and its words; the icon alone on a phone), and, reserved for after launch, "Write with AI". Nothing else is added for now (see question 4 on emoji). The line exists from slice 1 with one button, so AI later adds a button, not a layout.

### The count line, with media

The existing line (`limitLine`) takes media into account:
- **Telegram's caption** with media is 1,024 characters against 4,096 without, so adding a image can make the words too long for Telegram: "40 over on Telegram with images · See the fixes". The fix list offers "Write a Telegram version" and "Post on Telegram without images".
- **A network that takes fewer images** adds one quiet clause: "Bluesky posts the first 4 images · Choose". Choose opens Bluesky's tab with its ticks.
- **YouTube's and TikTok's text** is the description: YouTube counts to 5,000 and never less (YouTube's rule); TikTok's photo title has 90.

### Network tabs: a network's own place

Today a tab exists only for a network with its own words. From slice 1, the tab line also shows a tab for each chosen network that needs something from the person: images to choose (only once it takes fewer than the strip holds), fields to fill (YouTube, TikTok, Instagram). Such a tab starts on the shared words, saying "Uses the shared words · Write a YouTube version". A tab with something missing carries a small rose dot and says it in words to screen readers ("TikTok, 1 thing to pick").

Inside a network's tab, top to bottom: the words (shared or its own), the strip as this network will post it (ticks show what goes; the ones that do not are dimmed with "Not on Bluesky"), then the network's fields, each with a visible label, as `Input` and `Select` already are in the rail. Fields stay in the words column: no second window, no band of settings for every network at once.

The design question about where these fields go is question 1.

### Fields per network (the end state; each network's slice builds its own)

| Network | Fields | Rules that shape them |
|---|---|---|
| YouTube | Video title (filled from the draft's title until edited, 100 characters), Who can see it (Public, Unlisted, Private), Made for kids (Yes, No, no default) | Title, description and privacy are required for the person to set; never a limit shorter than YouTube's; made for kids is the channel's legal duty, so it is asked |
| TikTok | The creator's nickname shown; Who can see it (from TikTok's own options for that account, no default); Allow comments, Duet, Stitch (all off, greyed when the creator turned one off; photos show only comments); Disclose this post (off; on needs Your brand or Branded content) | TikTok's 16 screen rules (`facts.md`, section 3). The line "By posting, you agree to TikTok's Music Usage Confirmation" sits above the Schedule button while TikTok is chosen |
| Instagram | Post or Reel (Reel only with one video) | A image or a video is required; images cut to 4:5 to 1.91:1 |
| X, Bluesky, LinkedIn, Mastodon, Threads, Telegram, Discord | None in this design | Later small fields (who can reply on X, a content warning on Mastodon) go in the same place |

**TikTok and scheduling.** TikTok's page says nothing about posting later. The design keeps every TikTok rule at the moment the person schedules, and checks again at posting:
- The TikTok tab reads the account's creator info when it opens and again when Schedule is pressed; the options, the nickname and what is greyed come from it.
- Who can see it and the interactions are never filled by a saved choice, by "Last post", or by an AI assistant: the person picks them in Builtiz. An assistant's TikTok draft arrives in Approvals with "Pick who can see it on TikTok" before it can be approved.
- The schedule check (the one dialog before a post leaves) names TikTok with what was picked ("TikTok: Only you can see it") and carries the Music Usage line: pressing Schedule there is the express consent.
- At posting time Builtiz reads creator info again. If the account can no longer post, or the picked option is gone, nothing is sent: the post goes On hold with "TikTok needs you", and the person picks again.
- Until TikTok's audit passes every post is private ("Only you"); the tab says so and offers only that.

### Video

The same strip and tiles. Most networks take one video and no images beside it (X, Bluesky, LinkedIn, Threads, Instagram Reels, TikTok, YouTube); Discord and Telegram take a video among files. A draft may still hold both: each network takes what it can, starting from the first tile's kind, and its tab offers the choice ("X takes images or one video. It will post the video. · Post the images instead"). Size and length are checked per network before Schedule, as left-out reasons ("Telegram takes videos up to 50 MB. This one is 180 MB."). The cover is picked in the image sheet from a strip of frames, for the networks that use one (Instagram Reels, TikTok, YouTube's thumbnail, which can also be an uploaded image).

### The image sheet

A tile opens one sheet ("Image 2 of 4", ‹ › to move, Esc to close), from the right on a wide window and from the foot on a phone, as `Sheet` already does:
- the image, large;
- "Description", a text field with the count of the shortest chosen network's limit ("2 of 1,000"); over the limit is refused with the count, never cut;
- for a video: the cover frames;
- from the Instagram slice: "Crop for Instagram" with 1:1 and 4:5 (and 1.91:1), and later 9:16 for TikTok photos and Reels, each starting from a centred crop.

Why a sheet and not small fields under each tile: describing four images is one flow with Enter; the image is large enough to describe; the same sheet later holds crop and cover without another place.

### Previews

The rail's Preview side (one network at a time, Phone or Computer) draws media as each network does: X's and Bluesky's grids of up to 4, LinkedIn's grid, Mastodon's, Threads' and Instagram's carousel with dots (cut to the first image's shape on Instagram, as Instagram does), Telegram's album, Discord's attachments, TikTok in a 9:16 phone frame, YouTube's 16:9 player with the video title under it. A image a network does not take is not drawn there. "A close likeness of {network}, not its own screen." stays at the foot.

### Warnings and what stops a post

Everything uses the existing left-out list, its rose "1 left out", and its fixes. New reasons, each with its fix:

| Reason (shown words) | Fix |
|---|---|
| Instagram needs a image or video. | Add one |
| TikTok needs a video or images. | Add one |
| YouTube needs a video. | Add one |
| Pick who can see it on TikTok. | Pick (opens the TikTok tab on that field) |
| Pick whether this video is made for kids. | Pick |
| X takes 1 GIF on its own. | Choose for X |
| Telegram takes videos up to 50 MB. This one is 180 MB. | Post on Telegram without it |
| 2 images are still uploading. | (waits; Schedule says "Uploading…" and waits rather than refusing) |

A image with no description is not a reason to leave a network out (question 3).

### Reserved: AI drafting after launch

Two places are kept and drawn now, used later:
1. **"Write with AI"** in the tools line (hidden until it is built, so no dead control ships).
2. **A third side of the rail, "AI"**, beside Posting to and Preview, where drafts appear with "Use these words" and "Use for X only" (writes a version). On a phone it is a third sheet.

AI writes only plain text into the shared words or a network's version, the same `draft_texts` and `draft_versions` rows a person writes. AI-suggested image descriptions later fill the description field and are marked "Written by AI · check it". Nothing in this design needs to move for it. Where it goes is question 5.

### The words stay plain text

No network in scope needs formatting in the words: X, Bluesky, LinkedIn and Threads take none; Mastodon, Telegram and Discord render their own marks from plain text; YouTube and TikTok descriptions are plain. Mentions already travel as plain text where a network supports them (Bluesky's connector looks them up; `facts.md`, section 5). So Lexical stays in plain-text mode and no new editor library is needed. A name picker for mentions later uses Lexical's own typeahead plugin, already installed.

## Phone (under 832 px of pane)

- The words fill the width; the strip scrolls sideways under them (tiles 72 px), with the Add tile first so it is always reachable without scrolling.
- The tools line sits under the strip: icon buttons with names for screen readers.
- Network tabs scroll sideways as today; a network's fields stack under its words.
- The image sheet opens from the foot at full height, the description field above the keyboard, ‹ › at the top.
- The rail stays folded to its 60 px line with the Preview button; the AI side later becomes a third sheet.
- The bar stays pinned at the foot; TikTok's Music Usage line sits right above it while TikTok is chosen.

## Stress (rule 3 in `apps/web/CLAUDE.md`)

| Case | What happens |
|---|---|
| No media (first visit) | Only "Add image or video" in the tools line; the strip takes no space |
| 1 image | One tile and the Add tile |
| 10 images (20 later) | Two rows (three) at 680 px; one scrolling row on a phone; the Add tile hides at the cap and the count says "10 of 10 images" |
| A failed upload | The rose tile with Try again and Remove; the draft saves without it; Schedule waits for uploads and refuses a refused file with a sentence |
| A very long description | Refused past the shortest chosen network's limit, with the count; never cut |
| Keyboard only | Tab reaches the strip once; arrows move between tiles; Enter opens the sheet; Alt with an arrow moves a tile; Delete removes with Undo; the Add tile is a button |
| Narrow Calendar panel | Same as the phone layout (it is chosen by the pane's width) |
| Offline | Picking files queues them with "Offline · waiting to upload"; nothing is lost while the page stays open |
| A network added later | Its slice adds a `rules.ts` row (media counts, shapes) and, if needed, a fields entry; the screen does not change |

## Data, in plain words

Slice 1's tables stay as decided (`facts.md`, section 2). The end state adds, each in the slice that first needs it:

| Table or column | Holds | Slice |
|---|---|---|
| `media.kind` `video`, `media.duration_ms` | A video and its length | Video base |
| `draft_media.cover_at_ms` | The video frame chosen as cover | Video base |
| `draft_media.cover_media_id` | An uploaded image used as cover (YouTube's thumbnail) | YouTube |
| `draft_media_crops`: `draft_id`, `media_id`, `network`, `aspect` (`1:1`, `4:5`, `1.91:1`, `9:16`, `16:9`), `crop_left`, `crop_top`, `crop_width`, `crop_height` (fractions of the image, 0 to 1) | A person's crop of one image for one network. No row: a centred crop. Kept apart from `draft_media_networks`, so "no row means the first images" stays true | Instagram |
| `post_media.aspect`, `post_media.crop_left` … `crop_height` | The crop, copied at approval as the words are | Instagram |
| `draft_network_details`: `draft_id`, `network`, `details` (JSON, checked against the network's own shape in `packages/connectors`) | A network's fields for this draft: YouTube `video_title`, `visibility`, `made_for_kids`; TikTok `visibility`, `allow_comments`, `allow_duet`, `allow_stitch`, `disclose_your_brand`, `disclose_branded`; Instagram `post_kind`. Keyed by network, as `draft_versions` is | First of YouTube, TikTok, Instagram |
| `posts.network_details` | The same fields, copied at approval onto each post | Same |

Names, chosen by the naming rules: "title" stays the draft's name, so YouTube's is `video_title` ("Video title" on screen, a new glossary row). One word for who can see a post: `visibility` in both networks ("Who can see it" on screen), with each network's own values. Fields are keyed by network, not by social account: two TikTok accounts on one post share the choice; an account whose options do not hold the picked value is left out with "Pick who can see it on {account}".

**Rules that protect a person's work** (plain code with tests, `apps/web/CLAUDE.md` rule 5): the media checks per network (`imageProblems`, extended to video and fields) run in one function used by the composer, the API and the MCP tools, as the character count is; a TikTok post without a hand-picked visibility is refused by the API, whatever sent it.

## What slice 1 builds of this

Slice 1 (images, with Bluesky) builds the parts every later network sits on, and nothing a network of its own brings:

- The media strip, Add tile, drop and paste, upload states, reorder by pointer and keyboard, remove with Undo.
- The tools line with one button.
- The image sheet with description, ‹ › and Enter to the next.
- Network tabs that appear when a network needs something; the ticks for a network that takes fewer; `draft_media_networks`.
- The count line with media (Telegram's 1,024, "posts the first 4").
- The left-out reasons for images (too many is never a reason: the first ones post; a refused file is).
- Previews with media for every live network (grids, album, attachments).
- The phone layout of all of the above.

Each later slice adds only its own: video tiles and cover frames (video base), crop (Instagram), a fields entry (YouTube, TikTok, Instagram), and the AI side (after launch).

## Connected pieces

From this design, listed for the founder's approval before the build (`CLAUDE.md`, "Connected pieces"):

1. **The MCP and assistant tools** (`create_draft`, `update_draft`, `preview_post`, `schedule_post`): in slice 1 an assistant's draft carries no images (the person adds them; plan.md). Later a tool that attaches a file needs its own Register row. From TikTok's slice, `schedule_post` refuses a TikTok post whose visibility the person has not picked in Builtiz, and says so in plain words.
2. **The public pages:** `apps/web/lib/site-networks.ts` ("It does not post images or videos.") changes per network in its slice; `site-claims.ts`, `README.md` and `apps/web/PRODUCT.md` list images once Bluesky posts them; the landing page's demo stays text-only (no change asked).
3. **The public docs and the self-host guide:** the storage values, and that a copy without them runs text only (already in slice 1's approved list, Register 13 Dec, 30).
4. **`docs/ui-copy.md`:** new glossary rows ("Video title", "Who can see it", "Image" and "Video" as the words for media, never "media" or "file" on screen; "Image description" stays), and the new left-out sentences.
5. **`docs/design-system.md`:** the media strip, tools line and image sheet as rows; the tab rule widened (a tab for a network that needs something).
6. **Approvals:** an assistant's draft shows its images once the person adds them, and, from TikTok's slice, "Pick who can see it on TikTok" before Approve.

## Later, with reasons

- Different images uploaded for one network only: the tick per network covers it (add it to the post, untick it elsewhere). A separate upload per network would double the rules for little gain.
- Image editing beyond crop (filters, text): no network rule needs it; people edit in their own tools.
- A media library across drafts: files are kept only while a post needs them (Register 13 Dec, 14).
- A mention picker per network, threads (several posts in a row), a first comment: each its own slice; each fits the network's tab or the tools line.

## Not checked

- No screen here is built; the wireframes are drawn, not tried with a real pointer or keyboard.
- TikTok's audit requirements did not load (`5-tiktok.md`, section 9); whether its reviewers accept privacy picked at Schedule time is not confirmed.
- How Instagram and Threads cut a carousel whose images differ in shape was read in Buffer's help, not tried on the networks.
