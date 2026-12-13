# The editor: questions for the founder

As of 13 Dec 2026. One batch, asked once. Each answer becomes its own Register row before image slice 1 builds on it. The design is `design.md`; facts and sources are `facts.md`. Names of tables and fields are decided in the design, not asked here.

## 1. Where does a network's own setup go (YouTube's video title, who can see a TikTok)?

**Why you:** it sets how every later network looks on the screen, and it is built once in slice 1.

**Found:** Postiz puts each channel's settings in a band under the editor, stacked by channel (seen 13 Dec). Publer uses one "Privacy & Interaction Settings" window for all networks, and hides TikTok's fields until scheduling fails. Hootsuite gives YouTube its own mode and TikTok its own tab. Metricool and Buffer use a tab per network.

| Option | Pros | Cons |
|---|---|---|
| **A. In the network's own tab, under its words and images** | One place per network: words, images and fields together; a tab with something missing has a dot; fits the tabs we already have | A network's fields are not all visible at once with many networks |
| B. One "Network settings" band under the words, every chosen network stacked | Everything visible by scrolling | Long with 4 or more networks; a second place for each network beside its tab |
| C. A window per network, opened from its mark in the rail | Keeps the words clean | One more click, and fields out of sight are forgotten (Publer's failure) |

**Recommendation: A.** It adds no new kind of place, and the left-out list's fix opens the tab on the field. What would change it: you want one screen that shows every network's setup at once; then B. **Confidence: 80%.**

## 2. A network takes fewer images than the post has (Bluesky 4, the post 6). What happens?

**Why you:** it decides whether a person is ever stopped by an image count.

**Found:** Buffer keeps the first ones automatically. Postiz and Publer warn or block. No tool found lets the person pick which ones.

| Option | Pros | Cons |
|---|---|---|
| **A. The first ones post; the count line says so, with Choose to pick others** | Never stops a post; one press to pick; nothing hidden | Someone who never reads the line posts the first 4 |
| B. Block that network until the person picks | Nothing posts unexpectedly | A stop for something with a sensible default |
| C. The first ones, no way to pick | Simplest | Reordering the whole post just to change one network |

**Recommendation: A.** It follows "a sensible default the person can change" (`docs/slice-recipe.md`) and the check before Schedule shows it too ("Bluesky: the first 4 of 6 images"). What would change it: you want nothing to post that the person did not see per network; then B. **Confidence: 85%.**

## 3. Images without a description: ask, remind, or require?

**Why you:** accessibility against speed; it is a product stance.

**Found:** Bluesky, Mastodon, X, LinkedIn, Threads, Discord and Instagram images all take a description; TikTok, YouTube and Telegram have none. Typefully, Later, Publer and Postiz offer it; none of the tools read requires it.

| Option | Pros | Cons |
|---|---|---|
| **A. Offered on every image (the "+ Description" mark), and one line in the schedule check: "2 images have no description · Add"** | Easy to do, hard to forget, never blocks | A person can still skip it |
| B. Required before Schedule where the network takes one | Every image is described | A stop on every post; people type filler to get past it |
| C. Offered only, no reminder | Fastest | Many images go out undescribed |

**Recommendation: A.** What would change it: you want Builtiz to stand for accessible posts as a promise on the site; then B, with a setting to turn it off. **Confidence: 70%.**

## 4. An emoji button in the editor?

**Why you:** a new dependency needs your yes (`CLAUDE.md`, "Stack").

**Found:** every phone keyboard has emoji; a Mac has Control+Command+Space and Windows has Windows+. . Postiz (seen), and Buffer, Hootsuite and Semrush on Mobbin, show an emoji button. Candidates (npm, 13 Dec): `frimousse` 0.4.0, MIT, 296 KB, by Liveblocks, published 21 Sep 2026, no look of its own (styled with our tokens); `emoji-picker-react` 5.1.5, MIT, 24 MB, published 11 Dec 2026; `emoji-mart` 5.6.0, MIT, not published since April 2024.

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. No button now; the tools line keeps room for one** | No dependency; the system's picker already works | People who don't know the shortcut on a computer look for a button | None |
| B. A button with `frimousse`, loaded only when pressed | Expected by many; small; styled as Builtiz | A young library (0.4); one more thing to keep up to date | About half a day in slice 1 |
| C. A button with `emoji-picker-react` | Mature, full featured | 24 MB package, its own look to override | About half a day |

**Recommendation: A.** Builders write on computers that already have a picker, and the tools line can take a button later without a redesign. What would change it: you see people in your own use or at launch asking for it; then B. **Confidence: 65%.**

## 5. Where does AI drafting live after launch?

**Why you:** it is the feature after Results, and its place is reserved now so it needs no redesign.

**Found:** Buffer opens AI in a right-hand "Tools" panel; Typefully has ✨ on selected text plus a sidebar assistant; Hootsuite a side panel; Publer and Semrush a button in the toolbar; Postiz a hidden side chat, and its AI makes images and video rather than words.

| Option | Pros | Cons |
|---|---|---|
| **A. "Write with AI" in the tools line, opening a third side of the rail, "AI", beside Posting to and Preview** | Drafts sit beside the words, with "Use these words" or "Use for X only"; the rail and its phone sheet already exist | The rail gets a third tab |
| B. Only at the start: "New post from a link, a changelog or a commit" | Fits the main job (a draft from what you shipped) | No help once you are writing |
| C. A floating chat panel | Familiar from chat apps | A second way to talk to Builtiz beside the AI assistants people already connect; covers the words |

**Recommendation: A, with B as its first action** (the AI side opens with "Draft from a link, changelog or commit"). What would change it: you want AI only through the connected assistants; then no in-app place at all. **Confidence: 70%.**
