# The editor, designed once for the end state

As of 13 Dec 2026. Decided by the founder on 13 Dec: design the editor now for the final product and build it inside image slice 1, so each later network adds only its own settings. Facts and sources: `facts.md`. Questions: `questions.md`. Wireframes: desktop and phone, in a private artifact linked from the session's report (not in this repo).

## In one paragraph

The composer keeps its shape: the words in one column, the rail beside them (Posting to, Preview), the bar at the foot. Images and videos sit in one strip right under the words, in the order they post. Each network's tab becomes that network's own place: its words (shared or its own), the images it takes, and the few fields only it needs (YouTube's video title, who can see a TikTok). What a network cannot post uses the left-out list that already exists ("Instagram needs an image or video", with Add one). The preview shows each network's shape and crop. A quiet tools line under the strip holds Add image or video now, and keeps a place for Write with AI after launch. The words stay plain text.

## What a person can do (end state)

1. **Add images and videos** by the Add button, by dropping files anywhere on the words, or by pasting into the words. Up to 10 in slice 1 (`DRAFT_IMAGES_MAX`), 20 when Instagram's carousels come.
2. **Order them** by dragging a tile, or with the keyboard (Space picks a tile up, the arrows move it, Space puts it down; the image sheet also has "Move earlier" and "Move later"). The order is the order every network posts.
3. **Describe each image** for people who can't see it. Press a tile: a sheet opens on that image with its description field and the cursor in it. Enter moves to the next image (Shift with Enter makes a new line), so all of them are described in one go.
4. **Choose which images go to a network** that takes fewer. By default it gets the first ones it can take (Bluesky: the first 4 of 6), and the count line says so with "Choose". In that network's tab each tile has a tick: "Goes to Bluesky".
5. **See each network's shape:** the preview draws the post as that network does, with its grid, carousel, crop or phone frame. On Instagram, TikTok and YouTube, the preview shows where the image is cut; "Adjust" opens the crop for that network.
6. **Fill what a network needs beyond the words** in its tab: YouTube's video title and who can see it; TikTok's who can see it, comments, Duet, Stitch and disclosure; Instagram's post or Reel.
7. **Know what stops a network before pressing Schedule:** a network that cannot post this is left out with its reason and a one-press fix, exactly as today. Schedule still posts everywhere else; the check names what is left out.
8. **Later, ask AI to draft or reshape the words** from the same screen, without a new layout.

Clicks in this design for the most common jobs:

| Job | Clicks and keys |
|---|---|
| Add 3 images and schedule on Bluesky | Add (1), pick files in the system dialog, Schedule (1), confirm (1). Description is offered, not forced |
| Describe 3 images | Press the first tile (1), type, Enter, type, Enter, type, Enter. No extra press per image |
| Post 6 images where Bluesky takes 4 | Nothing: Bluesky posts the first 4. To pick others: Choose (1), untick and tick (2 to 4) |
| Schedule a YouTube video | Add the video (1), the YouTube tab shows its fields; type the video title, choose who can see it (2) and made for kids (1), Schedule (1), confirm (1) |
| Fix "Instagram needs an image or video" | Press Add one in the left-out list (1), pick a file |

## The screen, piece by piece

### The media strip

- **Place:** in the words column, right under the words and above the count line, so the count stays the last thing under what is posted ("Feedback sits where the eyes are"). It is part of the words' panel, so it changes with the open tab.
- **Tiles:** 88 px squares with 8 px gaps (seven to a row at 680 px; two rows hold 10, three hold 20). An image is shown whole inside its square (no crop on the tile). The last tile is the dashed "Add" tile, hidden when the strip is full.
- **On each tile:** a small "Description" mark at the bottom left (ink when written, a dashed outline reading "+ Description" when empty), a × at the top right (removes it at once, with Undo in a message), and its place number shown while it has the keyboard or is being dragged.
- **States of a tile:** uploading (a ring that fills, and the image dimmed); converting (a pulsing dot: "Getting it ready…"); refused (a rose tile, its file name, one short reason, "Try again" or "Remove", for example "photo.heic is too large to convert. Export it as a JPEG and add it again."); a video (its length at the bottom right, "Processing…" until its network size checks are done).
- **Before storage is set up** (a self-hosted copy without the storage values): no strip, no Add, and nothing else changes (text only, as the slice 1 plan says).
- **Drop:** dropping files on the words column outlines the column ("Drop to add 3 images"). Pasting an image into the words adds it to the strip, never into the text. More files than the post holds: the first ones are added up to the cap, with one message ("Added 4. A post holds 10 images.").

### The tools line

One quiet line under the strip, on the words' left edge, at most three buttons in the shared words (a Telegram or Discord tab adds "Bold" and "Italic", below): "Add image or video" (an icon and its words; the icon alone on a phone), "Emoji" (an icon, named for screen readers), and, reserved for after launch, "Write with AI". The line exists from slice 1 with two buttons, so AI later adds a button, not a layout.

"Emoji" opens a small picker by the button (Register 13 Dec, 48): search by name, the skin tone remembered, arrow keys to move, Enter to choose, Escape to close. The emoji goes in at the cursor of the words on screen, and the cursor stays in the words. An emoji counts toward each network's limit as that network counts it, so the count line moves at once. The picker is built with `frimousse` (MIT, no styles of its own, so it takes Builtiz's tokens), and its code loads on the first press, not with the composer. The button is not shown where the main pointer is a finger (`pointer: coarse`), because that keyboard has emoji. It follows the kind of input, never the pane's width: a narrow Calendar panel on a computer uses the phone layout and keeps the button.

### The count line, with media

The existing line (`limitLine`) takes media into account:
- **Telegram's caption** with media is 1,024 characters against 4,096 without, so adding an image can make the words too long for Telegram: "40 over on Telegram with images · See the fixes". The fix list offers "Write a Telegram version" and "Post on Telegram without images" (stored as that network's choice, see "Data").
- **A network that takes fewer images** adds one quiet clause: "Bluesky posts the first 4 images · Choose". Choose opens Bluesky's tab with its ticks.
- **YouTube's and TikTok's text** is the description: YouTube counts to 5,000 and never less (YouTube's rule; whether that is characters or bytes is not confirmed, `facts.md`); a TikTok video's words count to 2,200, a photo post's to 4,000, and its photo title (90) is a field in TikTok's tab.
- **A link preview** is not shown by a network once images are attached: the preview drops the card, and the line under the strip says so once ("With images, networks show no link preview.").
- **Images and no words** is a post where the network allows it; the count line then says nothing.

### Network tabs: a network's own place

Today a tab is a network's version: a tab exists only for a network with its own words, typing in it writes that version, and the tab line shows only with two networks or more. This design widens the tab without changing what typing means:

- **When a tab shows.** The tab line also shows a tab for each chosen network that needs something from the person: images to choose (only once it takes fewer than the strip holds), a choice between its images and its video, or fields to fill (YouTube, TikTok, Instagram). With one chosen network the tab line shows as soon as that network needs something ("Shared words" and its tab); with nothing needed there are no tabs, as today.
- **The words in such a tab.** A network without its own words shows the shared words there, not editable, with one line above them: "Uses the shared words · Write a YouTube version". Pressing it makes the version (today's "+ Own words for a network") and the field becomes editable. So typing in a network's tab only ever writes that network's version, as today, and the shared words are edited in one place.
- **What is missing.** A tab with something missing carries a small rose dot and says it in words to screen readers ("TikTok, 1 thing to choose").

Inside a network's tab, top to bottom: the words (shared or its own), the strip as this network will post it (ticks show what goes; the ones that do not are dimmed with "Not on Bluesky"), then the network's fields, each with a visible label, as `Input` and `Select` already are in the rail. Fields stay in the words column: no second window, no band of settings for every network at once. Ticks, the choice and the fields belong to the network whether or not it has its own words.

The design question about where these fields go is question 1.

### Fields per network (the end state; each network's slice builds its own)

| Network | Fields | Rules that shape them |
|---|---|---|
| YouTube | Video title (100 characters; empty until typed, with "Use the draft's title" as one press, because a draft's title is promised as seen only by the person), Who can see it (Public, Unlisted, Private), Made for kids (Yes, No, no default, asked on every video) | Title, description and privacy are required for the person to set; never a limit shorter than YouTube's; made for kids is the channel's legal duty, so it is asked |
| TikTok | The account's nickname shown; for photos, a Title (90 characters); Who can see it (from TikTok's own options for that account, no default); Allow comments, Duet, Stitch (all off, greyed when the account turned one off; photos show only comments); "Made with AI" (off; labels the video on TikTok, `is_aigc`); Disclose this post (off; on needs Your brand or Branded content, and Schedule waits until one is ticked; Branded content is greyed while "Only you" is chosen, with the reason in words) | TikTok's screen rules (`facts.md`, section 3). The line "By posting, you agree to TikTok's Music Usage Confirmation" sits above the Schedule button while TikTok is chosen, and names the Branded Content Policy too when Branded content is ticked. A video longer than this account may post is a left-out reason |
| Instagram | Post or Reel (Reel only with one video) | An image or a video is required; images cut to 4:5 to 1.91:1, one shape for the whole carousel |
| X, Bluesky, LinkedIn, Mastodon, Threads, Telegram, Discord | None in this design | Later small fields (who can reply on X, a content warning on Mastodon) go in the same place |

**TikTok and scheduling.** TikTok's page says nothing about posting later. The design keeps every TikTok rule at the moment the person schedules, and checks again at posting:
- **One TikTok account per post**, as X already is (`onePerPost` in its rules): the nickname, the options and what is greyed belong to an account, so a network's fields are one account's fields.
- The TikTok tab reads the account's details from TikTok when it opens and again when Schedule is pressed; the options, the nickname, what is greyed and the longest video come from that read.
- Who can see it and the interactions are never filled by a saved choice, by "Last post", by a copied draft or by an AI assistant: the person chooses them in Builtiz, and Builtiz records when and by whom (see "Data"). A copy of a draft starts with TikTok's choices empty.
- **Only one door schedules a TikTok post:** Builtiz's own check (the one dialog before a post leaves). It names TikTok with what was chosen ("TikTok: Only you can see it") and carries TikTok's line; pressing Schedule there is the express consent. Every other way to schedule (dropping a draft on the Calendar, "Approve all", an assistant's `schedule_post`, Update post after a change) leaves TikTok out with "Choose who can see it on TikTok" and its fix opens the tab; an assistant's TikTok draft waits in Approvals with the same line.
- At posting time Builtiz reads the account's details again. If the account can no longer post, or the chosen option is gone, nothing is sent: the post waits On hold, saying TikTok needs a new choice, and the person chooses again.
- After a TikTok post is sent, its row says "TikTok is processing this. It can take a few minutes to show on your profile." until TikTok's status says it is up.
- **Until TikTok's audit passes:** every post is "Only you", the TikTok account itself must be set to private, and only 5 people can post in a day through Builtiz. The tab says so, offers only "Only you", greys Branded content (TikTok does not allow it on a private post), and an account that is public is left out with "Set your TikTok account to private to post from Builtiz for now."

### Video

The same strip and tiles. What a network takes from a draft with both images and videos comes from its rules, never from one rule for all: Instagram's and Threads' carousels (Threads: "at least 2 and no more than 20 total images, videos, or a mix of the two"), Telegram's album and Discord take a mix; X takes photos, or one GIF, or one video; TikTok and YouTube take one video (TikTok also a set of photos). For Bluesky, LinkedIn and Mastodon the media research states the image limit and "one video" but not, in quoted words, whether a post may hold both: the design treats them as one or the other, and each network's video slice confirms it before building (`rules.ts` holds the answer, so the screen does not change either way). A network that must choose starts from the first tile's kind, and its tab offers the other ("X takes images or one video. It will post the video. · Post the images instead"), stored as that network's choice. Size and length are checked per network before Schedule, as left-out reasons ("Telegram takes videos up to 50 MB. This one is 180 MB."). The cover is chosen per network in that network's tab, from a strip of frames (Instagram Reels, TikTok, YouTube's thumbnail, which can also be an uploaded image).

**GIFs** follow each network's own rule in `rules.ts` (`images.gif`): X takes one on its own; a network that does not take a GIF is left out with its reason and "Post on {network} without it". Which networks play an animated GIF is read in each network's slice (`facts.md`); slice 1 settles Bluesky.

### The image sheet

A tile opens one sheet ("Image 2 of 4", ‹ › to move, Esc to close), from the right on a wide window and from the foot at full height on a phone (`Sheet` with `side="bottom"` there). Over the Calendar's own panel it opens above it: Esc closes only the image sheet and the keyboard returns to the tile.
- the image, large;
- "Description", a text field with the count against the shortest limit among the networks that get this image ("2 of 1,000"); it is never cut. One that is too long for a network (also a network added later, or a Mastodon server with a shorter limit) becomes that network's left-out reason, with "Shorten" opening this sheet. The slice 1 plan says an over-long description is "refused with a count"; here the design wins, and the plan's line should follow it: the words themselves already work this way (too long for one network leaves that network out and the others still post), a refusal would stop every network for one network's limit, and a limit can shrink after the description was saved. The API refuses only a description longer than the longest limit of any network;
- "Move earlier" and "Move later", so order never needs a drag;
- "Next image", the same as Enter;
- from the Instagram slice: "Crop for Instagram": the shape (1:1, 4:5, 1.91:1) is chosen once for the whole post, as Instagram cuts every image of a carousel to the first one's shape, and each image is moved inside it; later 9:16 for TikTok photos and Reels. Each starts from a centred crop.

Why a sheet and not small fields under each tile: describing four images is one flow with Enter; the image is large enough to describe; the same sheet later holds the crop without another place.

### Previews

The rail's Preview side (one network or "All", Phone or Computer, as today) draws media as each network does: X's and Bluesky's grids of up to 4, LinkedIn's grid, Mastodon's, Threads' and Instagram's carousel with dots (cut to the first image's shape on Instagram, as Instagram does), Telegram's album, Discord's attachments, TikTok in a 9:16 phone frame, YouTube's 16:9 player with the video title under it. An image a network does not take is not drawn there. The line at the foot stays as it is today ("This looks close to Bluesky. It is not Bluesky's own screen."). A network with two accounts on servers with different limits (Mastodon) uses the smallest limit among the chosen accounts.

### Warnings and what stops a post

Everything uses the existing left-out list, its rose "1 left out", and its fixes. New reasons, each with its fix:

| Reason (shown words) | Fix |
|---|---|
| Instagram needs an image or video. | Add one |
| TikTok needs a video or images. | Add one |
| YouTube needs a video. | Add one |
| Choose who can see it on TikTok. | Choose (opens the TikTok tab on that field) |
| Choose whether this video is made for kids. | Choose |
| X doesn't post images from Builtiz yet. | Post on X without images |
| Image 2's description is 40 over for X. | Shorten |
| X takes 1 GIF on its own. | Choose for X |
| Telegram takes videos up to 50 MB. This one is 180 MB. | Post on Telegram without it |
| 2 images are still uploading. | (waits; Schedule says "Uploading…" and waits rather than refusing) |

A network whose image posting is not built yet (every network but Bluesky when slice 1 merges) is left out when the draft has images, never posted with the images quietly dropped; its fix posts the words alone there. The row goes away in the slice that builds that network's images.

An image with no description is not a reason to leave a network out. The check before Schedule carries one line, "2 images have no description · Add" (question 3).

### After a post is scheduled or posted

Images, their order, descriptions, each network's choice and each network's fields are part of what posts, so they follow the words' rules, not the accounts':
- **They count in the draft's `revision`.** Approvals and an assistant's yes in the chat cover exactly what was seen; a changed image or field asks again.
- **A scheduled post:** a change shows "Edited · post not updated" with Update post, as a change of words does; Update post copies media and fields onto the posts with the words. Unschedule keeps everything on the draft.
- **A posted, failed or checking post:** its strip and fields are shown, not editable. "Schedule again" on a failed post starts from the same images, and TikTok's choices are asked again.
- **Files in use:** an image stays stored while a draft or a post that has not gone out points at it (Register 13 Dec, 14); a cover image counts as in use.

### Reserved: AI drafting after launch

Two places are kept and drawn now, used later:
1. **"Write with AI"** in the tools line (hidden until it is built, so no dead control ships).
2. **A third side of the rail, "AI"**, beside Posting to and Preview, where drafts appear with "Use these words" and "Use for X only" (writes a version). On a phone it is a third sheet.

AI writes only plain text into the shared words or a network's version, the same `draft_texts` and `draft_versions` rows a person writes. AI-suggested image descriptions later fill the description field and are marked "Written by AI · check it". Nothing in this design needs to move for it. Where it goes is question 5.

### The words stay plain text, with names, tags, links and marks shown

Decided by the founder on 13 Dec (Register 13 Dec, 51): Lexical stays in plain-text mode and no library is added; the editor gains the rich parts that work on every network it serves. What is saved is still plain text in `draft_texts` and `draft_versions`, so an assistant, the preview and every connector read the same words. The editor adds marking and suggesting, never hidden formatting.

**Marked as the network will show it.** Links and hashtags are marked today. An @name is marked the same way, but only where it will be a real mention, because the editor's rule is that a mark shows what the network shows:

| Network | An @name in the words | Suggests names as you type |
|---|---|---|
| Bluesky | A mention (the connector looks the handle up when it posts) | Yes: Bluesky's public people search, no sign-in needed |
| Mastodon | A mention (`@name` or `@name@server`) | Yes: the server's account search, with the person's own sign-in (`read:accounts`, which Builtiz already asks for) |
| X | Marked once the live check has shown X accepts a mention in a new post (still to confirm, `docs/connectors.md`) | Not at first: X's people search exists, its price on pay-per-use is not confirmed |
| Threads | Marked when Threads opens, after its rules are read | No search is offered to apps |
| LinkedIn | Not marked: the connector posts `@` as a plain character, and LinkedIn offers a normal app no people search | No |
| Telegram | Marked: Telegram itself makes an @name a link when the words are sent as plain text (`docs/connectors.md`, Telegram, "Posting"). Whether it still does once `entities` are sent is not confirmed (below) | No: a bot has no people search |
| Discord | Not marked: Builtiz posts with `allowed_mentions: { parse: [] }`, so a post pings no one (`docs/connectors.md`, Discord, "Posting") | No |

In the shared words an @name is marked when at least one chosen network makes it a mention; the count line under the words does not change. The list of names opens after an `@` that starts a word and two letters (so `name@example.com` never starts a search), waits 300 ms after the last key, shows up to 5 people (name and handle, no pictures: a picture would make the browser fetch from the network's own hosts and tell them who is typing), and is used with the arrow keys, Enter or a press; Escape closes it and leaves the typed text. In a network's tab it searches that network. In the shared words it searches each chosen network that has a search and groups people under the network's name; a handle differs from network to network, so choosing a person there offers "Write a Bluesky version" beside the insert, and the handle goes in as plain text either way. A search that fails or is slow shows nothing: typing is never held up.

For a screen reader the list follows the combobox pattern: the words keep the keyboard and name the list and its active row (`aria-controls`, `aria-activedescendant`); the list is a `listbox`, each network's people a `group` named by the network, each person an `option` read as "Jo Lindqvist, @jo.lindqvist.dev". One polite line says the result ("3 people on Bluesky", "No one found"), once per search, not per key.

**Tags.** Typing `#` and one letter suggests tags from the person's own earlier drafts and posts, most used first. No network is asked, so it works for every network and costs nothing.

**Each network's count** stays as it is today: under the words, counted by that network's own rule.

**Bold and italic, on the Telegram and Discord tabs only.** These two networks show them; the others would show stray characters. So:

- The tools line gains "Bold" and "Italic" (Ctrl or Command with B and I) wherever every network that will get these words takes them: on a Telegram or Discord tab once that network has its own words ("Write a Telegram version"), and in the shared words when the only chosen networks are Telegram and Discord, which is also the case of a post to one network, where there are no tabs. Each button says whether the cursor is inside marked words (`aria-pressed`). If a network that takes no marks is chosen later, its tab appears with one line, "X would show the ** marks.", and the fix "Write an X version without them".
- A button wraps the selection in marks, `**bold**` and `*italic*`, which is how Discord itself writes them. The marks are plain characters in the saved words. The editor shows them grey and the words between them bold or italic; the Preview shows the post without the marks. Pressing the button again inside marked words takes the marks away.
- Discord gets the words as saved; it reads the marks itself, as it does today for anyone who types them. The marks count toward Discord's 2,000.
- Telegram gets the words without the marks, and the places of bold and italic as Telegram's `entities` (no `parse_mode`), so nothing in a person's words needs escaping. Telegram's 4,096 is counted without the marks. A star with no partner stays a star.
- **Stars a person typed are never taken away.** Marks are read for Telegram only in words where the person has used Bold or Italic: the first press sets `formatted` on that row (`draft_texts.formatted` or `draft_versions.formatted`, false for every row that exists today), and the post copies it with the words (`posts.formatted`). Without it Telegram gets every character as typed, as today: `2*3*4` in the shared words, an assistant's draft, and every post already scheduled stay exactly as they are. With it, the editor and the Preview already show what will be bold, so nothing changes unseen; a star meant as a star is written `\*`. An assistant's tools do not set it in slice 1.
- Lexical's plain-text mode has no formatting command of its own (checked in `node_modules`: the command is handled only by its rich-text package), so the buttons and shortcuts are a small handler of ours that edits the characters, and the styling is a text marker like the hashtag one.

This is a new path to a network for Telegram (the connector sends plain text with no entities today), so it is built test first: marks to entities with UTF-16 offsets, emoji before a mark, a lone star, nested marks, and the read-back after a lost reply comparing the words without marks. Not confirmed from Telegram's or Discord's pages, to prove in the live checks: that text sent with `entities` needs no escaping (it follows from no parsing; no sentence says so), that an image caption takes `caption_entities` the same way, Discord's exact marks (its help page could not be read), and whether Telegram still makes links and @names by itself once `entities` are sent (if it does not, Builtiz adds `url` and `mention` entities for the ones it marks, so the post looks as it does today).

## Phone (under 832 px of pane)

- The words fill the width; the strip scrolls sideways under them (tiles 72 px), with the Add tile first so it is always reachable without scrolling.
- The tools line sits under the strip: icon buttons with names for screen readers.
- Network tabs scroll sideways as today; a network's fields stack under its words.
- The image sheet opens from the foot at full height, the description field above the keyboard, ‹ ›, "Move earlier" and "Move later" at the top. A long press on a tile lifts it for dragging; the strip scrolls with a plain swipe.
- The rail stays folded to its 60 px line with the Preview button; the AI side later becomes a third sheet.
- The bar stays pinned at the foot; TikTok's Music Usage line sits right above it while TikTok is chosen.

## Stress (rule 3 in `apps/web/CLAUDE.md`)

| Case | What happens |
|---|---|
| No media (first visit) | Only "Add image or video" in the tools line; the strip takes no space |
| 1 image | One tile and the Add tile |
| 10 images (20 later) | Two rows (three) at 680 px; one scrolling row on a phone; the Add tile hides at the cap and the count says "10 of 10 images" |
| A failed upload | The rose tile with Try again and Remove; the draft saves without it; Schedule waits for uploads and refuses a refused file with a sentence |
| A very long description | Kept; the count turns rose past the shortest limit, and the network it is too long for is left out with "Shorten"; never cut |
| Keyboard only | Tab reaches the strip once; arrows move between tiles; Enter opens the sheet; Space picks a tile up, arrows move it, Space puts it down, Esc puts it back; Delete removes with Undo; the Add tile is a button. No shortcut uses Alt (browsers use it for Back and Forward) |
| Ticks by keyboard | In a network's tab each tile is a checkbox first ("Image 2, goes to Bluesky"): Space ticks it, as on any checkbox. Picking a tile up to reorder happens only in the shared words, where a tile has no tick, so Space never means two things in one place |
| Screen reader | One polite live region for the strip says: "photo.png, uploading", "photo.png added, image 3 of 6", "photo.heic was not added" with its reason, "Image 3 moved to place 2 of 6", "Image 3 removed. Undo". Progress is said at start and end, not at each percent |
| Small targets | On 72 px tiles (the phone layout) the × and the Description mark each keep a 44 px press area, laid out so the two never overlap (× top right, Description across the foot); the tile's own press opens the sheet. On 88 px tiles the press areas are 32 px with 8 px between |
| Enter in the description | Enter goes to the next image only when no text is being composed (an input method's Enter confirms its own text first: `isComposing`). On the last image Enter closes the sheet and returns to the tile; nothing wraps to the first |
| The name list | No match: "No one found", and typing goes on. A slow or failed search: no list. 5 people at most; a long name is cut with an ellipsis and read whole by a screen reader. On a phone the list sits above the keyboard, each row 44 px |
| Narrow Calendar panel | Same as the phone layout (it is chosen by the pane's width) |
| Offline | Picking files queues them with "Offline · waiting to upload"; nothing is lost while the page stays open |
| A network added later | Its slice adds a `rules.ts` row (media counts, shapes) and, if needed, a fields entry; the screen does not change |

## Data, in plain words

Slice 1's tables stay as decided (`facts.md`, section 2). The end state adds, each in the slice that first needs it:

| Table or column | Holds | Slice |
|---|---|---|
| `draft_media_choices`: `draft_id`, `network`, `mode` (`first`, `chosen`, `none`), and later `kind` (`images`, `video`; empty means the kind of the first tile) | How one network takes this draft's media. No row is the same as `first`: the first ones the network can take. `chosen`: the ticked rows of `draft_media_networks`. `none`: the words alone. `kind` is its own column, because "the images, and these ticked ones" needs both answers at once. A row may hold `first`, so a network with only a cover or a shape chosen still has its row | **Slice 1** (`mode`; new in this design); `kind` with the video base |
| `media.kind` `video`, `media.duration_ms` | A video and its length | Video base |
| `draft_media_choices.cover_at_ms`, `.cover_media_id` | The cover for this network: a frame of the video, or an uploaded image (YouTube's thumbnail). Per network, because each network picks its own | Video base, YouTube |
| `draft_media_choices.aspect` (`1:1`, `4:5`, `1.91:1`, `9:16`, `16:9`) | The one shape this network cuts the post's images to | Instagram |
| `draft_media_crops`: `draft_id`, `media_id`, `network`, `crop_left`, `crop_top`, `crop_width`, `crop_height` (fractions of the image, 0 to 1) | Where one image sits inside that shape. No row: centred. It names the image the way `draft_media` and `draft_media_networks` do, by `draft_id` and `media_id` (the slice 1 plan gives `draft_media` no `id` of its own); the slice 1 build owns those tables, and this one follows whatever key it settles | Instagram |
| `posts.media_aspect`, `posts.cover_at_ms`, `posts.cover_media_id`; `post_media.crop_left` … `crop_height` | The same, copied at approval as the words are (a post is one network and one account). The file clean-up counts `cover_media_id` as in use | Video base, Instagram |
| `draft_network_details`: `draft_id`, `network`, `details` (JSON, checked against the network's own shape in `packages/connectors`), `chosen_at`, `chosen_by_user_id` | A network's fields for this draft: YouTube `video_title`, `visibility`, `made_for_kids`; TikTok `photo_title`, `visibility`, `made_with_ai`, `allow_comments`, `allow_duet`, `allow_stitch`, `disclose_your_brand`, `disclose_branded`; Instagram `post_kind`. `chosen_at` and `chosen_by_user_id` are written only when a signed-in person saves the fields on Builtiz's own screen, never by an assistant or a copy | First of YouTube, TikTok, Instagram |
| `posts.network_details` | The same fields, copied at approval onto each post | Same |

**A change to slice 1's decided tables:** `draft_media_networks` alone cannot say "post the words without images" or, later, "the video, not the images", and both are fixes this design offers from slice 1. `draft_media_choices` holds that, and `draft_media_networks` keeps its meaning (the ticked images, read only when the mode is `chosen`). The new child tables join the "reached through their draft" list in `packages/db/CLAUDE.md`.

Names, chosen by the naming rules: "title" stays the draft's name, so YouTube's is `video_title` ("Video title" on screen, a new glossary row) and TikTok's is `photo_title`. One word for who can see a post: `visibility` in both networks ("Who can see it" on screen), with each network's own values. Fields are keyed by network, as `draft_versions` is; a network whose fields belong to an account (TikTok, YouTube) takes one account per post, so the two are the same thing. One name to settle in slice 1 before its migration merges: the glossary says "Image description" and the decided column is `alt_text`; "one word per idea, in code too" asks for `description` (and `descriptionMax` in the rules). It is the slice 1 build session's call, noted in the hand-over.

**Rules that protect a person's work** (plain code with tests, `apps/web/CLAUDE.md` rule 5): the media checks per network (`imageProblems`, extended to video and fields) run in one function used by the composer, the API and the MCP tools, as the character count is; a TikTok post whose details carry no `chosen_at` newer than the last change to them is refused by the API, whatever sent it.

## What slice 1 builds of this

Slice 1 (images, with Bluesky) builds the parts every later network sits on, and nothing a network of its own brings:

- The media strip, Add tile, drop and paste, upload states, reorder by pointer and keyboard, remove with Undo.
- The tools line with two buttons: "Add image or video" and "Emoji", with the emoji picker.
- Names, tags and marks in the words: @names marked and suggested on Bluesky and Mastodon, tag suggestions, and "Bold" and "Italic" on the Telegram and Discord tabs, with Telegram's entities built test first.
- The image sheet with description, ‹ ›, Enter to the next, "Move earlier" and "Move later".
- Network tabs that appear when a network needs something, with the shared words shown and not editable there; the ticks for a network that takes fewer; `draft_media_networks` and `draft_media_choices` (`first`, `chosen`, `none`).
- The count line with media (Telegram's 1,024, "posts the first 4").
- The left-out reasons for images (too many is never a reason: the first ones post; a refused file is; a description too long for a network is; a network whose images are not built yet is, with "Post on {network} without images").
- X's one GIF and the dropped link preview, as the slice 1 plan lists them.
- Media and its choices counted in `revision`; "Edited · post not updated" and Update post for a scheduled post; the strip shown and not editable on a posted or failed post.
- Previews with images for every network that is live (the slice 1 plan says "see them in every network's preview", and it wins: the image rules of every network land in slice 1's shared `rules.ts`, so each preview can draw its grid, album or attachments from them). A network that does not post images from Builtiz yet still shows its preview, with its left-out reason above it.
- The phone layout of all of the above.

**Size, as an estimate and not measured:** against the slice 1 plan's composer work, the first design added the tabs that appear on need, the image sheet in place of a field under each tile, `draft_media_choices` and the not-built-yet reason: about 1 to 1.5 days (question 2). The founder's later answers add: the emoji button, about half a day; @names marked and tags suggested, about half a day; the name search route with its list, limits and privacy line, about a day; bold and italic with Telegram's entities built test first and both live checks, about a day. Together about 4 to 4.5 days on top of the plan's slice 1. The plan called slice 1's window full, so the coordinator decides whether names and marks ride in slice 1's pull request or in one right after it; neither changes slice 1's tables beyond the `formatted` columns.

Each later slice adds only its own: video tiles and cover frames (video base), crop (Instagram), a fields entry (YouTube, TikTok, Instagram), and the AI side (after launch).

## Connected pieces

From this design (`CLAUDE.md`, "Connected pieces"). **All seven were approved by the founder on 13 Dec** (pieces 1 to 6: Register 13 Dec, 52; piece 7: Register 13 Dec, 53).

1. **The MCP and assistant tools** (`create_draft`, `update_draft`, `preview_post`, `schedule_post`): in slice 1 an assistant's draft carries no images (the person adds them; plan.md). Later a tool that attaches a file needs its own Register row. From TikTok's slice, `schedule_post` leaves out a TikTok post whose visibility the person has not chosen in Builtiz, and says so in plain words.
2. **The public pages:** `apps/web/lib/site-networks.ts` ("It does not post images or videos.") changes per network in its slice; `site-claims.ts`, `README.md` and `apps/web/PRODUCT.md` list images once Bluesky posts them; the landing page's demo stays text-only (no change asked).
3. **The public docs and the self-host guide:** the storage values, and that a copy without them runs text only (already in slice 1's approved list, Register 13 Dec, 30).
4. **`docs/ui-copy.md`:** new glossary rows ("Video title", "Who can see it", "Image" and "Video" as the words for media, never "media" or "file" on screen; "Image description" stays), Instagram, TikTok and YouTube added to the "Network" row in their slices, and the new left-out sentences.
5. **`docs/design-system.md`:** the media strip, tools line and image sheet as rows; the tab rule widened (a tab for a network that needs something).
6. **Approvals:** an assistant's draft shows its images once the person adds them, and, from TikTok's slice, "Choose who can see it on TikTok" before Approve.
7. **A name search route in the API** (Register 13 Dec, 51 and 53): the editor asks Builtiz, and Builtiz asks Bluesky's public search or the person's Mastodon server, so no token reaches the browser. It reads only. Its rules:
   - The letters typed travel in the request's body, never in an address, and are left out of logs and error reports; nothing typed is kept.
   - Mastodon is asked with `resolve=false`, so the person's server looks nobody up on other servers.
   - No pictures in the list, so the browser contacts only Builtiz.
   - A search starts only after an `@` that starts a word and two letters; an email address never starts one.
   - Limits: at most one search a second per person after the 300 ms wait, and a cap per account in the shared rate-limit store the rate-limits work is building (this route takes its number from there). Mastodon counts searches against the same allowance as posting on that server, so Builtiz stops suggesting for that account when the server answers 429 or reports little allowance left, and posting always goes first.
   - The privacy page says, in the same pull request as the route, that letters typed after `@` are sent to Bluesky or to the person's Mastodon server to find people.
   - Free on both networks. X's search costs per read and is not part of this yes.

## Later, with reasons

- Different images uploaded for one network only: the tick per network covers it (add it to the post, untick it elsewhere). A separate upload per network would double the rules for little gain.
- Image editing beyond crop (filters, text): no network rule needs it; people edit in their own tools.
- A media library across drafts: files are kept only while a post needs them (Register 13 Dec, 14).
- Name suggestions on X, Threads and LinkedIn: each waits for that network's own answer (the table under "The words stay plain text").
- Threads (several posts in a row), a first comment: each its own slice; each fits the network's tab or the tools line.

## Not checked

- No screen here is built; the wireframes are drawn, not tried with a real pointer or keyboard.
- TikTok's audit requirements did not load (`5-tiktok.md`, section 9); whether its reviewers accept a choice made at Schedule time for a post sent later is not confirmed, and is the largest open risk in this design.
- How Instagram and Threads cut a carousel whose images differ in shape was read in Buffer's help, not tried on the networks.
