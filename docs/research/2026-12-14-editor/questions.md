# The editor: questions for the founder

As of 13 Dec 2026. **Answered by the founder on 13 Dec: 1 A, 2 A, 3 A, 4 B, 5 A** (Register 13 Dec, 45 to 49); each answer is marked under its question. The seven connected pieces listed in `design.md` were approved by the founder on 13 Dec (Register 13 Dec, 52 and 53). One batch, asked once. The design is `design.md`; facts and sources are `facts.md`. Names of tables and fields are decided in the design, not asked here.

## 1. Where does a network's own setup go (YouTube's video title, who can see a TikTok)?

**Why you:** it sets how every later network looks on the screen, and it is built once in slice 1.

**Found:** Postiz puts each channel's settings in a band under the editor, stacked by channel (seen 13 Dec). Publer uses one "Privacy & Interaction Settings" window for all networks, and hides TikTok's fields until scheduling fails. Hootsuite gives YouTube its own mode and TikTok its own tab. Metricool and Buffer use a tab per network.

| Option | Pros | Cons |
|---|---|---|
| **A. In the network's own tab, under its words and images** | One place per network: words, images and fields together; a tab with something missing has a dot; fits the tabs we already have | A network's fields are not all visible at once with many networks. A tab stops meaning only "this network has its own words": a network that needs something gets a tab that shows the shared words, not editable, until "Write a YouTube version" is pressed |
| B. One "Network settings" band under the words, every chosen network stacked | Everything visible by scrolling | Long with 4 or more networks; a second place for each network beside its tab |
| C. A window per network, opened from its mark in the rail | Keeps the words clean | One more click, and fields out of sight are forgotten (Publer's failure) |

**Recommendation: A.** It adds no new kind of place, and the left-out list's fix opens the tab on the field. What would change it: you want one screen that shows every network's setup at once; then B. **Confidence: 80%.**

**Answer, 13 Dec: A** (Register 13 Dec, 45).

## 2. How much of this design does image slice 1 build?

**Why you:** it is time against the launch window, and the slice 1 plan called its window full.

**Found:** that a network taking fewer images gets the first ones, with a way to choose others, is already in slice 1's plan (Buffer keeps the first ones automatically; Hootsuite and Publer let a person set media per network; Postiz and Publer warn or block). On top of the plan, this design adds four things to slice 1: network tabs that appear when a network needs something; the image sheet (one flow for descriptions) in place of a field under each tile; one small table for "post this network without images"; and a left-out reason for a network whose images are not built yet. My estimate is 1 to 1.5 days more; it is an estimate, not measured.

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. All of it in slice 1** | The composer has its final shape when the first image posts; slices 2 to 7 add no screen work of this kind | Slice 1 grows | About 1 to 1.5 days (estimate) |
| B. Slice 1 builds the strip, the sheet and the left-out reasons; the tabs on need and the per-network ticks come with slice 2 | Slice 1 stays near its plan | With Bluesky alone, a post of 6 images posts the first 4 with no way to choose others until slice 2; the tab work lands while three network sessions run in parallel | Moves about a day to slice 2 |
| C. Slice 1 as first planned, this design from the video slice on | No change now | The composer is reworked later, which the 13 Dec decision set out to avoid | A rework later |

**Recommendation: A.** It is what "design once, build inside slice 1" asked for, and the parallel network sessions of slice 2 then touch no shared screen. What would change it: slice 1 already runs late when its screen work starts; then B. **Confidence: 70%.**

**Answer, 13 Dec: A**, all of it in slice 1 (Register 13 Dec, 46).

## 3. Images without a description: ask, remind, or require?

**Why you:** accessibility against speed; it is a product stance.

**Found:** Bluesky, Mastodon, X, LinkedIn, Threads, Discord and Instagram images all take a description; TikTok, YouTube and Telegram have none. On X each description is a separate call. X's price list has a "Media Metadata" row at $0.005 a request and does not say which calls it covers; if it covers this one, 4 described images add $0.02 to a post. Typefully, Later, Publer and Postiz offer it; none of the tools read requires it.

| Option | Pros | Cons |
|---|---|---|
| **A. Offered on every image (the "+ Description" mark), and one line in the schedule check: "2 images have no description · Add"** | Easy to do, hard to forget, never blocks | A person can still skip it; on X, descriptions may cost Builtiz $0.005 each (if that price row covers the call) |
| B. Required before Schedule where the network takes one | Every image is described | A stop on every post; people type filler to get past it; the X cost on every image |
| C. Offered only, no reminder | Fastest | Many images go out undescribed |

**Recommendation: A.** What would change it: you want Builtiz to stand for accessible posts as a promise on the site; then B, with a setting to turn it off. **Confidence: 70%.**

**Answer, 13 Dec: A** (Register 13 Dec, 47).

## 4. An emoji button in the editor?

**Why you:** a new dependency needs your yes (`CLAUDE.md`, "Stack").

**Found:** every phone keyboard has emoji; a Mac has Control+Command+Space and Windows has Windows+. . Postiz (seen), and Buffer, Hootsuite and Semrush on Mobbin, show an emoji button. Candidates (npm, 13 Dec): `frimousse` 0.4.0, MIT, 296 KB as a package on disk (less in the browser), by Liveblocks, published 21 Sep 2026, no look of its own (styled with our tokens); `emoji-picker-react` 5.1.5, MIT, 24 MB on disk, published 11 Dec 2026; `emoji-mart` 5.6.0, MIT, not published since April 2024.

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. No button now; the tools line keeps room for one** | No dependency; the system's picker already works | People who don't know the shortcut on a computer look for a button | None |
| B. A button with `frimousse`, loaded only when pressed | Expected by many; small; styled as Builtiz | A young library (0.4); one more thing to keep up to date | About half a day in slice 1 |
| C. A button with `emoji-picker-react` | Mature, full featured | The largest package of the three; its own look to override | About half a day |

**Recommendation: A.** Builders write on computers that already have a picker, and the tools line can take a button later without a redesign. What would change it: you see people in your own use or at launch asking for it; then B. **Confidence: 65%.**

**Answer, 13 Dec: B**, against the recommendation: an emoji button with `frimousse`, built in slice 1 (Register 13 Dec, 48). The founder's reason became a rule (Register 13 Dec, 50; `docs/slice-recipe.md`): a small thing people expect is built while the feature is built, so nobody comes back for it.

## 5. Where does AI drafting live after launch?

**Why you:** it is the feature after Results, and its place is reserved now so it needs no redesign.

**Found:** Buffer opens AI in a right-hand "Tools" panel; Typefully has ✨ on selected text plus a sidebar assistant; Hootsuite a side panel; Publer and Semrush a button in the toolbar; Postiz a hidden side chat, and its AI makes images and video rather than words.

| Option | Pros | Cons |
|---|---|---|
| **A. "Write with AI" in the tools line, opening a third side of the rail, "AI", beside Posting to and Preview** | Drafts sit beside the words, with "Use these words" or "Use for X only"; the rail and its phone sheet already exist | The rail gets a third tab |
| B. Only at the start: "New post from a link, a changelog or a commit" | Fits the main job (a draft from what you shipped) | No help once you are writing |
| C. A floating chat panel | Familiar from chat apps | A second way to talk to Builtiz beside the AI assistants people already connect; covers the words |

**Recommendation: A, with B as its first action** (the AI side opens with "Draft from a link, changelog or commit"). What would change it: you want AI only through the connected assistants; then no in-app place at all. **Confidence: 70%.**

**Answer, 13 Dec: A, with B as its first action** (Register 13 Dec, 49).

## Decided in the design, not asked

Said here so nothing is a surprise; say so if you want any of them as a question.

- **One TikTok account per post, and one YouTube channel per post**, as X is today: their fields belong to an account.
- **A TikTok post is scheduled only from Builtiz's own check**, where TikTok's consent line shows; the Calendar, "Approve all" and an assistant leave TikTok out until the person has chosen there. Whether TikTok's reviewers accept a choice made at Schedule time for a post sent later is not confirmed.
- **YouTube's video title is not filled from the draft's title**, which is promised as seen only by the person; one press copies it.
- **"Made for kids" is asked on every video**, with no default.
- **A network whose images are not built yet is left out** of a post with images, with "Post on X without images" as its fix, never posted with the images quietly dropped.
- **Images and a network's fields count as changes to a draft**, so Approvals and an assistant's yes ask again after one changes.
