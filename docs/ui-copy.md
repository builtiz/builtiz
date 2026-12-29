# UI copy: how Builtiz talks to people

As of 26 Dec 2026. Every word Builtiz shows a person follows this page: screens, emails, API and MCP answers, and the words Builtiz writes with AI for the person (chat replies, habit names, summaries). Drafts are the builder's own words and follow their voice, not this page.

`pnpm check:copy` (`scripts/check-copy.mjs`) checks the rules a script can check. CI runs it on every pull request.

Decided 19 Nov 2026: the list of scheduled posts is called "Scheduled", not "Queue". A connected network account is an "X account" (with its @name), and the list of them is "Social accounts", not "channels". A waiting post is "On hold", not "Held". An app that uses Builtiz for the person is an "AI assistant", not an "agent". A network's raw error text is never shown on screen or in an email.

## Who we write for

A busy builder. Many read English as a second language, often on a phone, sometimes through a browser's translate button. They know their own product well, but not how Builtiz works inside. Write so they understand on the first read, and so each sentence can be translated on its own.

## Rules

**Make the next step easy.** State what stopped and what happened to the person’s work. When the fix is known, put a direct link or button beside the message. Open the affected item and focus the relevant control. Avoid instructions to search through settings. Keep changes separate from navigation and check the result before showing success.

1. **Plain words.** Words a learner knows after a few years of English (CEFR level B1). Each screen reads at US grade 8 or lower (Flesch-Kincaid).
2. **Short.** At most 20 words in a sentence, 25 in an email body. One idea per sentence. Buttons: 1 to 4 words, at most 24 characters. Headings: at most 6 words.
3. **Active voice.** Say who did it: "X refused this post", "Builtiz paused posting". The outcome sentences are the one exception.
4. **Every message about a post says three things, in this order:** what happened, whether anything was posted (an outcome sentence, word for word), and what to do next, as a button that acts.
5. **Never blame the person.** "That address didn't load", not "You entered an invalid URL". Say sorry only when Builtiz caused the problem, and only once.
6. **One word per idea.** Use the glossary word, every time.
7. **No idioms, and one plain verb instead of a two-word verb.** "Posted", not "went out". "Failed", not "didn't go through". "Appear", not "land".
8. **Numbers as digits:** "3 posts", "about 1 minute". Plurals come from the plural rule, never "post(s)".
9. **Dates and times are placeholders,** shown in the account's time zone. Name the zone by its city ("2:03 PM (Los Angeles time)") in emails and the first time a screen shows a time. Never a bare abbreviation (PT, IST), never "midnight" or "noon", never an all-number date like 11/12. Give the weekday. Add the year only when it is not this year.
10. **Never shown:** error codes, HTTP status numbers, stack traces, internal names (the list at the end), names of the services Builtiz runs on (except on the data and privacy page), AI model names, and a network's or a service's raw error text. Builtiz shows its own plain message for each error and keeps the raw text for support. When support may need it, show a **Reference** with a Copy button.
11. **Labels from other sites** are quoted exactly, so the person can find them: Bluesky's "App passwords". On the legal pages, a quoted label may hold a word the list below bars: X's "Apps and sessions" is the one, listed in `scripts/check-copy.mjs` (`QUOTED_LABELS`). A sentence that names Discord may also use Discord's own "channel" and "server", and quote its labels "Integrations", "Webhooks" and "Add a webhook to" (`NETWORK_PLACE_WORDS`, `NETWORK_QUOTED_LABELS`, 8 Dec 2026); written as a placeholder (`${place}`), "channel" still needs the network named in the same sentence. On the public pages only (keys `site.`), a sentence that names Mastodon may use Mastodon's own "server" (9 Dec 2026, for the free tool "Mastodon character limit by server", whose title was decided 2 Dec); the app's Mastodon screens still say "address" (`NETWORK_PLACE_KEYS`). A sentence that names YouTube may say "channel", YouTube's own word for where a video goes (14 Dec 2026).
12. **Contractions:** only don't, doesn't, didn't, can't, couldn't, won't, isn't, aren't, wasn't, weren't, hasn't, haven't, it's, you're, we're, that's, there's and let's. Never 'd, 'll or 've.
13. **No exclamation marks, semicolons, or dashes used as pauses.**
14. **US spelling** (canceled, labeled, color) and sentence case everywhere.
15. **Whole sentences with placeholders.** Never build a sentence from pieces in code: word order changes between languages. Text from outside (draft text, an assistant's chosen name, a handle) is always a placeholder and never goes in an email subject.
16. **Say what the person sees, not how Builtiz stores it.** To the person there is one thing, their post. Never make them tell a draft from its post, or name a state Builtiz keeps inside ("changes not in the post yet", "move it to drafts to schedule it again"). Say what will happen and the one thing to press: "This post will still be posted with the old text. Press Update post to use your edits." Read every new sentence on its real screen, as someone who has never seen the code.
17. **A name that owns something** takes 's, and a name ending in s takes only the apostrophe: "LinkedIn's settings", "Threads' settings", never "Threads's". In code, `possessive(name)` (`apps/web/lib/possessive.ts`), never `${name}'s`.

## Outcome sentences

Every message about a post uses one of these, word for word:

| Case | Sentence |
| --- | --- |
| Confirmed that nothing went out | Nothing was posted. |
| The same, in an email that lists the accounts: the post may be on others | Nothing was posted there. |
| A check did not find the post | Builtiz couldn't find this post on Bluesky. It may still appear. Check Bluesky before trying again. |
| A person marked a post missing | You said this post isn't on LinkedIn. It may still appear. Check LinkedIn before trying again. |
| No clear reply after Schedule or Post now, including a draft dropped on the Calendar | Builtiz didn't confirm your request. Reload Calendar to check before trying again. |
| Giving missed posts new times, when a post now has a different status | Your Bluesky post was already posted. Check Calendar for details. We left the rest unchanged. |
| Giving missed posts new times, when only the person can check | Builtiz couldn't confirm your post. Check Bluesky before trying again. |
| Giving missed posts new times, when the next draft cannot be read | Builtiz couldn't read this draft. |
| Giving missed posts new times, when a reply is lost after a confirmed post | 1 of 3 posts is scheduled again. Builtiz didn't confirm the next request. Check Calendar before scheduling any more. |
| Some networks posted | Posted on {posted}. Not posted on {notPosted}. |
| Posted | Posted on {network}. (with a link to the post: View on {network}; where the network gave only the account's profile, as TikTok does for a post that is not public: Your {network} profile) |
| Not known yet | We don't know yet. We are checking with {network}. |
| An edit came too late | The earlier text was posted. Your changes were not. |

## Tone

| Moment | How it sounds | Example |
| --- | --- | --- |
| Success | Quiet. The fact, then the time. No praise | Scheduled for Tue, Nov 25, 2:03 PM on X. |
| Waiting | What is happening, how long it usually takes, and that the person can leave | Writing drafts… This usually takes under 1 minute. You can leave this page. |
| Failure | Calm. What happened, whether anything was posted, what to do | X refused this post because it matches one of your recent posts. Nothing was posted. [Edit and try again] |
| Limits | The fact, the reset date, the ways forward, and always "Not now" | You have no X posts with links or images left until Mon, Dec 14, 9:30 AM. You may still have room for plain text. [See plans] [Not now] (the day and time in the person's zone: each person's month starts when they created their account or when their plan started, never on the 1st) |
| Risk | Name the count and the result before the button | Cancel 4 scheduled posts? None of them has posted. [Cancel posts] [Keep posts] |

## Glossary: the words people see

| Say | Means | Never say |
| --- | --- | --- |
| Network | X, LinkedIn, Bluesky, Mastodon, Threads, Telegram or Discord. The network is always "Threads", with a capital; a chain of replies is "a thread" | platform, provider, integration |
| Discord channel | Where Builtiz posts on Discord: the person picks it, and its server, on Discord's page, and names it in Builtiz. "Channel" and "server" are allowed only in a sentence that names Discord (decided 8 Dec 2026, "Allow, scoped"; `NETWORK_PLACE_WORDS` in `scripts/check-copy.mjs`). Discord's own labels "Integrations", "Webhooks" and "Add a webhook to" are quoted exactly; "webhook" is never Builtiz's own word | social account (for one channel), webhook |
| X account (with @name) | A person's account on a network, connected to Builtiz. The list is "Social accounts" | channel, connection, integration |
| Builtiz app | What Builtiz registers on a network: the page a person agrees to there (Builtiz's LinkedIn, X or Meta app). On Mastodon it is made by itself, once per server (`server_apps`) | client, OAuth app, integration |
| Brand account | @builtiz on a network, where Builtiz markets itself. To Builtiz it is one more connected account | official account, company account |
| Test account | An account used only for checks | dummy account, fake account |
| Product | What the person markets | project, workspace |
| Source | Where drafts come from, named in sentences: "your GitHub repository" | feed, input |
| Draft | Text not approved yet | suggestion |
| Title | A draft's name. Only the person sees it | name, subject |
| Untitled draft | A draft with no title yet | (blank), no name |
| Untitled post | A scheduled, posted or failed post with no title | Untitled draft (once it is a post) |
| Edited · post not updated | A scheduled post whose text was edited after it was scheduled. The post still has the old text until the person presses Update post | Changes not in the post yet, unapplied, pending changes |
| Saving…, Saved, Not saved yet | Whether Builtiz has the draft's newest text | synced, stored, autosaved |
| Offline, Offline · not saved yet | The browser has no connection: with nothing unsaved (an amber pill), or with text only this browser has (a rose pill) | disconnected, no network, connection lost |
| Delete draft, Keep draft | Remove a draft from the person's drafts, or leave it | discard, remove, trash |
| Post | An approved item with a time. "The X version" is its text for X | target, job, tweet |
| post (verb) | Put it on a network | publish, go out, go live, send |
| Approve | Say yes to a draft. It then gets a time | accept, OK |
| Scheduled | Has a time and waits for it. Also the name of the screen | Queue, queued, pending |
| Posting now | Builtiz is posting it at this moment | publishing, in progress |
| Posted | The network has it | live, published, sent |
| Partly posted | Some networks have it, some don't | partial |
| Checking | Builtiz sent it and is making sure it posted | unconfirmed, unknown |
| Needs you | Only the person can settle it. The sentence always names the action | action required |
| Failed | Not posted. The person can try again | error, rejected |
| On hold | Waiting, for a reason we always name: "On hold: X needs reconnecting" | held, blocked |
| Paused by you, Builtiz paused posting | Always say who paused | "paused" alone |
| Canceled | Will not post. "Cancel" is only for posts and plans | aborted |
| Unschedule | From the open post's own bar, and its "…" menu while a post waits: the waiting post back to a draft, words and accounts kept (the same action as "Move to drafts", decided 25 Nov) | deschedule, cancel schedule |
| Try again, Edit and try again | Do it again, with or without a change | retry |
| Reconnect | Sign in to the network again so Builtiz can post | reauthorize, refresh |
| Posting times | Weekly times when Builtiz posts, a few minutes after the hour | slots |
| Next open time | The next posting time with no post | next free slot |
| Voice | How the person writes: habits, things they never do, example posts | voice profile, model |
| Is this true?, Never say | A statement in a draft the person must check, and statements they marked as not true | claim, rejected claims |
| Limit | How much a plan allows: "8 of 10 used" | allowance, quota, units, credits |
| X posts with links or images | An X post with a link, images or both counts once | link posts |
| Plan | What the person pays for | subscription, tier |
| Payment method | A card or another way to pay | billing instrument |
| AI assistant | An app, like Claude, that uses Builtiz for the person | agent, client, MCP client |
| API key | A secret that lets the person's own scripts use Builtiz | token, credential |
| Reference | A code to give support, with a Copy button | request ID, error code, trace ID |
| Image description | Words that describe an image for people who can't see it | alt text |
| Link preview | The card a network shows under a link | link card, unfurl |
| Hide, Close | Remove a notice from view, close a dialog | dismiss |
| Delete key, Disconnect | End a key, end an assistant's access | revoke |
| Sign in, Sign out | The verbs. "Sign-in" is the noun | log in, log out |
| Confirm your email | Show that the address works | verify |
| Share how I use Builtiz, count | Builtiz counting what an account does (connecting, scheduling, posting), never what it writes; the setting in Settings > Privacy | analytics, tracking, telemetry, usage data |

## Where a technical word may appear

| Word | Only here | Explained as |
| --- | --- | --- |
| API key | The API keys page, the activity log, the key's security emails, the API docs | "An API key lets your own scripts use Builtiz. Keep it secret, like a password." |
| What a key can do | Creating an API key | "Can read" and "Can read and create drafts", never "scope" |
| MCP, server address | The AI assistants page and its setup steps | "Builtiz works with AI assistants that support MCP, a standard way for AI apps to connect to other apps. Paste this address into your assistant." |
| Telegram channel, group, bot, bot token, admin, BotFather | The Telegram connect form and its refusals only (`components/telegram-dialog.tsx`, `lib/telegram-connect.ts` and the API's `TELEGRAM_REFUSALS`, read with the key `telegram.connect`; any other file is read as usual, emails too), and the network and legal pages, which quote each network's own words. Decided 8 Dec 2026 ("Allow, scoped") | "A bot token is the key BotFather gives your bot. Builtiz keeps it locked and uses it only to post." "Channel" and "group" are Telegram's own words for where the bot posts; the account in Builtiz is still a "Telegram account" |
| Bluesky app password | The Bluesky connect form | "An app password is a separate password you make in Bluesky, under "App passwords" in its settings. Never enter your main Bluesky password here." |
| X developer app, X's own labels | The page for using your own X developer app | Numbered steps that quote X's labels |
| Webhook, server, SMTP, setting names | The self-host guide and self-host pages | Written for the person running the server, still in plain sentences |
| Names of services Builtiz runs on | The data and privacy page. The payment partner also on billing screens | "Who processes your data, and why", one line each |
| HEIC, JPEG, GIF, MB | The image errors that need them | "This browser can't open photo.heic, an iPhone photo format." |
| MP4, MOV, WebM, GB | The video errors that need them (videos on) | "big.mov is over 1 GB. Make it smaller or shorter and add it again." |
| Raw error text and codes | Builtiz support's own view, and the details a problem report sends | Never on the person's screens or in emails |

## Patterns

- **Error:** what happened, the outcome sentence, a button that acts, then "Reference: 7F3A-91C2 [Copy]" if support may need it. A form problem sits next to its field and says what to change.
- **Waiting:** a verb ending in "…" ("Reading your page…"). After 10 seconds, say how long it usually takes and that the person can leave.
- **Empty:** what will appear here, and one way to start. Never fake data.
- **Confirmation:** a question that names the action and the count, one sentence on what happens, and buttons that name both choices ("Cancel post", "Keep post"). Never "OK", "Yes", "Submit" or a bare "Cancel". When it can't be undone, say "You can't undo this."
- **Message (toast):** one sentence, or two, in one of five tones: done (a change with Undo), worked, news, do this first (the press did nothing: say what to do, as in "Choose where this posts. Nothing was scheduled."), failed ("Builtiz couldn't …", stays until closed). At most Undo and one more action ("Write another", "Try again"). Undo stays at least 10 seconds, 30 for a post, and, once the activity log exists, is also there.
- **Notice after a failed save goes through:** "Saved. Builtiz has your newest text." (green, "Saved." in bold). A rose notice puts its first sentence in bold.
- **Banner:** at most 2 sentences and 1 button. It says what stopped and whether posts are safe.
- **Limit:** the number used, the reset date, every way forward, and "Not now".
- **Email:** the subject has at most 50 characters, states the fact and holds no draft text. The first sentence repeats the fact, says whether anything was posted, and gives the time with its city. It is written with `writeEmail` (`apps/api/src/email-template.ts`), which makes the plain text and the HTML from one list, so both hold the same sentences and addresses.
  - **One button,** the one thing to do, after a paragraph that leads to it and ends with a colon. Its label says what the press does and no more: "Open the Undo page", since the press opens a page and stops nothing by itself. Any other place is a link. A sentence that sends the person somewhere has that place's link below it, never "from the sign-in screen" alone.
  - **A preview** of at most 90 characters, the line an inbox shows after the subject: the next thing to know or do, in Builtiz's words, nothing from outside.
  - **Words from outside** (an assistant's name, a post's words) go in a box, after the button. Two boxes come before it, since the button is about them: which assistant connected, and what an account taken back already held. A handle or a safe name may stand in a sentence. Builtiz never makes any of them a link.
  - Under the button: If the button does not work, open this link: {link} · The last line: Sent by Builtiz at {app.builtiz.com} (this copy's own address, so a person can tell which Builtiz wrote)
- **API and MCP answers:** a person often reads these through an AI assistant. The first sentence states the result in plain words, including whether anything was posted or scheduled. A second sentence may name a field for developers, in backticks: "Send `publishAt` as a date and time." Codes stay in their own fields.
- **Text Builtiz writes with AI:** the prompt carries these rules and the list below. Drafts follow the person's voice instead.

## One post to several accounts

Added 24 Nov 2026. One post can go to several social accounts. To the person it is still one post, with a row per account. The words below live in `apps/web/lib` (`network-words.ts`, `schedule-actions.ts`, `post-rows.ts`, `post-targets.ts`, `composer-time.ts`, `social-accounts.ts`).

| Say | Means | Never say |
| --- | --- | --- |
| Shared words | The words every chosen network posts, unless it has its own | base text, default copy |
| Bluesky version, "Bluesky has its own words" | A network's own words for this post (the glossary's "version") | override, variant |

| Where | Words |
| --- | --- |
| The one line under the words (replaced the counter per network, 25 Nov) | 33 left · Bluesky is the shortest · 33 left on Bluesky · 12 over on Bluesky · See the fixes · Too long for 2 networks · See the fixes · On a network's tab: 298 left on Bluesky · Nothing chosen: Choose where this posts to see how much room is left. |
| Tab line over the words (always there with 2 or more connected networks; 1 network: no tabs) | Shared words (with "1 network" once a version exists) · Bluesky (with "12 over") · beside it: Every network posts these · + Own words for a network (narrow: Own words) opens: Write a Bluesky version |
| The rail beside the words: its two sides | Posting to · Preview (group named "This side shows") · once a post has gone out and cannot change: Posted to, without All, None or saved choices |
| The count, two lines (Posting to) | 2 accounts on 2 networks · 2 accounts on Bluesky · @name on Bluesky · Nowhere yet · second line: 1 left out (for screen readers: "1 left out. Show why" / "Hide why") · All 2 networks (one network: All accounts; a network whose account holds this post counts, so the number does not drop once it posts) · None · Nothing chosen is said one way: the state "Nowhere yet", and every ask starts "Choose where this posts" |
| A network's mark (a checkbox; its state for screen readers and in the line under the marks) | Bluesky · 288 left · 12 over · its version is empty · needs reconnecting · own words · 1 of 2 accounts · as @name (a network that takes one account per post) · 1 account left out · no posts left · Off · 2 accounts · under the name: 12 over · No words · Reconnect · No posts left · 1 left out (an account's own limit or count) · count: 1/2 ("Bluesky: 1 of 2 accounts are on. Choose accounts"; on X: "X: posting as @name. Change account", hint "X takes one account per post. Press to change the account.") · Shift-click for several. (4 or more networks; with a mouse or pen: Drag or Shift-click for several.) · no posts left · monthly limit reached for posts with links or images (the X tile says "Limit" for the account’s own allowance or "Plan" for a plan limit) |
| A network's accounts, under the marks | 1 of 2 · Off · Only Bluesky · Close Bluesky · This post will not go to Bluesky. Choose an account to add it. · Bluesky posts the shared words, with 288 left. [Write a Bluesky version] · Bluesky has its own words, with 298 left. [Edit them] · [Use the shared words again] · 288 left on Bluesky. · See how it looks on Bluesky |
| Left-out list, under the marks | Left out · 1 account · This account is chosen, but this post will not go to it. / These accounts are chosen, but this post will not go to them. · [Post without it / Post without them] · each network's sentence (as the main button's) and its fix: Write a Bluesky version · Edit the Bluesky version · Use the shared words again · Nothing is left out now. |
| Saved choices, under the count (chips; group "Saved choices") | Last post (tooltip: The same as your last post · 2 accounts on 2 networks) · each saved choice by its name (tooltip: Launch · Saved choice · 3 accounts on 2 networks) · beside All and None: Save this choice (tooltip: Name these accounts. One press chooses them again.) · while a saved choice is chosen: a × on its chip (named "Delete saved choice: Launch"; tooltip: Delete saved choice) |
| Naming a saved choice (an inline field, 24 characters) | Name this choice (a visible label) · Type a name first. · [Save choice] · Close · the API's own refusal (a name another choice has, the limit) as it says it · Builtiz couldn't save this choice. Nothing was changed. |
| After a saved choice, with Undo | This post now goes to 3 accounts on 2 networks. · This post now goes to 2 accounts on 2 networks, the same as your last post. · worked (green tick): Saved as Launch. One press chooses these accounts again. · Deleted the saved choice Launch. · stays until closed: Builtiz couldn't delete this choice. It is still saved. |
| A drag across the marks, with Undo | 2 networks added. This post now goes to 3 accounts on 2 networks. · This post will not go to 2 networks. |
| Search in the rail (6 or more accounts and saved choices; ⌘K or Ctrl K) | Find a network or an account ("Find a network, an account or a saved choice") · ⌘K / Ctrl K · Clear · Results · Bluesky · Network · 1 of 2 on / 2 accounts · @name · Bluesky · Launch · Saved choice · 3 accounts on 2 networks · Nothing matches “lin”. · for screen readers: 1 result / 3 results |
| The link card in the Preview (a network that shows link cards, once typing stops) | the page's picture, its site (example.com) and its title; nothing when the page gives none |
| The link preview API's refusals (the web shows no card) | Builtiz couldn't read this page, so there is no link preview. · Builtiz is reading many pages right now, so there is no link preview. Try again in 1 minute. |
| The API's refusal of too many calls in a minute (429 with `retry-after`; the editor shows "not saved" and tries again) | Builtiz is getting too many requests right now. Nothing was changed. Try again in 1 minute. · Builtiz couldn't answer this right now. Nothing was changed. Try again in 1 minute. (the count could not be made; for connect tries the middle sentence is "Nothing was connected.", for the Mastodon tool "Nothing was saved.") |
| The date's month, said to screen readers per day | Wed, Nov 25, today · Thu, Nov 26, has a post · Fri, Nov 27, chosen |
| An account to reconnect (red, not left out: its post waits on hold) | Bluesky needs reconnecting, so its post will wait on hold until you reconnect. |
| After a change in the rail, with Undo | This post will not go to Bluesky. · This post will not go to 2 networks. · This post now goes to 2 accounts on 2 networks. · This post now goes to LinkedIn only. · This post goes nowhere yet. (A message about the choice goes once the choice changes again: a network or an account turned on.) · For screen readers only, when a network is turned on: Bluesky is on this post. Posting to 2 accounts on 2 networks. |
| Rail, loading / did not load / nothing connected | Loading your social accounts… · Social accounts did not load · Builtiz couldn't load your social accounts. Your words are saved. Nothing was changed. [Try again] · No social account yet · Connect one so Builtiz can post there. You can write first. · Under the words meanwhile: Your words are saved as you type. · (did not load) Your words are saved as you type. Scheduling waits until your social accounts load. |
| The line between the words and the rail (a separator) | Width of the words and of Posting to · Words 880 pixels wide, Posting to 360 · after Enter or a double-click: Posting to is back to its usual width. |
| Preview, in the rail (one network at a time) | Preview on (group) · All · Phone · Computer ("Show it as on") · Bluesky · as @name · Bluesky: show it larger · The words show here as you write. · Choose where this posts to see how it looks there. [Choose in Posting to] · One network: Choose an account above to see how this post looks there. · This looks close to Bluesky. It is not Bluesky's own screen. |
| Phone layout: the rail folded to one line over the words (a press opens a sheet) | Posting to · 3 accounts on 2 networks · Posting to · 1 left out (rose) · +2 (more networks than the 3 marks) · nothing connected: No social account yet · Connect one to post · while loading: Loading your social accounts… · Social accounts did not load |
| Phone layout: the sheets | Where this post goes (read, not shown) [Done] · the button beside the line: Preview · its sheet: Preview [Back to the words] |
| Write's list folded beside an open draft (under 1600 px) | Drafts 3 › Launch day (the list the item is in: Drafts · Scheduled · Posted · Failed, then its count, then the title; no title: Untitled draft · Untitled post · New post) · the list over the draft: Your drafts and posts · opened from the Calendar: Calendar (the way back) |
| Mark on a network with its own words | Bluesky has its own words |
| "Use the shared words again" (at once, no question: Undo puts the exact words back) | Bluesky uses the shared words again. [Undo] |
| Main button (the one count of networks, never more than one name; 25 Nov) | Schedule on 2 networks · Schedule on Bluesky (one network, however many of its accounts) · Post now on 2 networks (in the check). The quiet button beside it stays "Post now". Nothing connected where one can be: Connect a social account (no Post now). While changing the time: Keep this time · Update post |
| Beside the date and time, two short lines | Tomorrow · Los Angeles time · Today · In 3 days · Your next posting time with no post · [Next open time: Wed, 1:05 PM] · Scheduled now for Wed, Nov 25, 9:05 AM (changing the time) · edited: This post will still be posted with the old text. Press Update post to use your edits. [Unschedule] · the date field's name: Date (each day: Wed, Nov 25, has a post, chosen) |
| The check before Schedule and Post now (a dialog; decided 25 Nov) | Schedule on 2 networks? · 2 accounts post on Wed, Nov 25 at 9:05 AM (Los Angeles time). · Post now on Bluesky? · 1 account posts in 15 seconds. You can cancel until then. · Goes to · 2 networks (rows: Bluesky, its accounts, own words) · Left out · 1 account [See the fixes] (rows: LinkedIn, 12 over; an account left out by its own limit is named: Mastodon · @sam@small.example, 129 over) · Nothing is left out. · [Keep editing] [Schedule on 2 networks / Post now on Bluesky] · while it sends: Scheduling… / Posting… |
| The settled bar, after Schedule or Post now (no message; decided 25 Nov) | Scheduled for Wed, Nov 25, 9:05 AM on Bluesky and LinkedIn · Los Angeles time · [Change the time] · [Unschedule] [See it on the Calendar] [Write another] · Posting on Bluesky in 12 seconds (in 1 second) · Nothing is posted yet. · [Cancel post] · Posting on Bluesky now · Posted on Bluesky and LinkedIn · Just now · three networks or more: on 3 networks · header pill: Scheduled · Wed, Nov 25, 9:05 AM · Posting now · Posted · read aloud once: Scheduled for Wed, Nov 25, 9:05 AM (Los Angeles time) on Bluesky. Unschedule is in the bar. · Posting on Bluesky in 15 seconds. Cancel post is in the bar. |
| After Unschedule and Cancel post (Unschedule is Move to drafts: the post is a draft again, words and accounts kept) | Unscheduled. [Undo] (then any account that stayed, as after Move to drafts) · Canceled. Nothing was posted. |
| Main button with no words yet (no line shows; told to screen readers, and a press takes the keyboard to the words) | Write something first. |
| Main button, no account chosen | Choose where this posts · A new draft with no set kept in this browser starts here (Register 15 Dec) unless the person has exactly one connected social account, which it starts on (16 Dec): the count says Nowhere yet, and All picks every network |
| A chosen account left out (once per network) | Bluesky is 12 characters over, so this will not post there. · The Bluesky version is empty, so this will not post there. |
| Press with nothing chosen | Choose where this posts. Nothing was scheduled. |
| Press when every chosen account has a post already | This post is already scheduled or posted on every account you chose. Nothing was changed. |
| A failed row | Try again on LinkedIn, and under it: The Bluesky post will not be posted again. |
| The whole post | Partly posted · Posted on Bluesky. Not posted on LinkedIn. |
| After Move to drafts, for accounts that stayed (by why) | Moved to drafts. LinkedIn was already posting, so its post was not moved. · LinkedIn already posted it, so its post was not moved. · LinkedIn did not post, so its post stays in Failed. |
| After Update post or Change time | LinkedIn was already posting, so its post keeps its words. · …keeps its time. Several: "Bluesky and LinkedIn were already posting, so their posts keep their time." Two accounts on one network: "Bluesky (@a)" |
| Change time, an account the API refused or that got no answer | LinkedIn was not moved. {the API's sentence} · LinkedIn was not moved. Builtiz did not answer. Try again. |
| A move or Undo has no confirmed result | Builtiz couldn't confirm the move to drafts. Open the post to check its status. · Builtiz couldn't confirm the undo. Open the post to check its status. · Builtiz couldn't confirm the undo for every account. Open the post to check each account. |
| A post could still appear after a check | This post may still appear. Nothing was changed. Check your social account again in 15 minutes. · The earlier post may still appear. Nothing new was sent or scheduled. Check your social account again in 15 minutes. |
| After answering whether a post arrived | Marked as posted on LinkedIn. · Marked as not posted. |
| No confirmation after an answer or Post as planned | Builtiz couldn't confirm your answer. Check the post before answering again. · Builtiz couldn't confirm the schedule. Check the post before trying again. |
| An Undo that worked for some accounts only | Builtiz couldn't undo this for every account. Open the post to check each account. · Builtiz couldn't change the time back on every account. Open the post to check each time. |
| The line under the date and time, only for the date that time falls on | Earliest 2:05 PM |
| The bar over the open post (wide windows) | New post · Draft · Post |
| A list or a Calendar range whose last read failed | Builtiz couldn't check these posts. They may be out of date. |
| Account chips (a group named for screen readers) | Post to |
| Tabs over the words, once a network has its own (named "Words for") | Shared words · Bluesky |
| The post pane's rows (named for screen readers) | Where this post goes |
| Disconnect LinkedIn | Open "Permitted services" on LinkedIn (LinkedIn's own page, quoted as LinkedIn names it) |
| After Disconnect, when the network did not confirm Builtiz's access ended (Google's revoke still failing after its tries; a network whose rules name its own page, `removeAccessAt`) | Disconnected {name}. Google did not confirm that Builtiz's access ended. Remove Builtiz at Google too. [Remove Builtiz at Google] (opens Google's page of apps with access to the account, in a new tab). Shown as a problem, not a success, and it stays until closed. |
| While the browser goes to LinkedIn, told to screen readers too | Opening LinkedIn… |
| In Mastodon's dialog, before leaving: what Mastodon's page lists and why Builtiz reads posts | Mastodon's page lists reading your posts. Builtiz reads only your newest ones, to check that a post it sent arrived. Builtiz posts only what you schedule, and reads your name and picture. |
| While the browser goes to a Mastodon account's sign-in page, told to screen readers too: the page's host on the button, which may differ from the address's domain; the browser leaves at once | Opening mastodon.social… |
| Account chips, a chip whose account's post still waits, pressed: that account comes off at once, with Undo | This post will not go to LinkedIn. [Undo] |
| Account chips, a chip whose account is posting or posted it, pressed | LinkedIn is posting this now. · This post is already on LinkedIn. |
| Account chips, said to screen readers with a chip that has a post | scheduled, press to take it off · posting now · posted |
| Over a network's own words | Bluesky posts these words, not the shared words. [Use the shared words again] |
| Told to screen readers when the words pass a limit, and when they fit again | The words are too long for Bluesky. · The words fit every network now. |
| Preview, one per chosen account | Preview · …see more (LinkedIn's fold) · Over the Bluesky limit, not posted: (for screen readers, before the words past 300) |
| Post pane, a chosen account with no post yet | While a post waits: Not scheduled on this account [Schedule on LinkedIn] · Scheduling… · Otherwise (it posts at once): Not posted on this account [Post now on LinkedIn] · Posting… |
| Post pane, a waiting account with edits not in its post | Edited · post not updated (the one Update post is the main button) |
| After Schedule on several accounts, with Undo (from a list, the Calendar or Add to this post; the open post's own press settles its bar instead, unless a post went on hold) | Scheduled for Tue, Nov 24, 5:00 PM (Los Angeles time) on Bluesky and LinkedIn. · The LinkedIn post is on hold until you reconnect LinkedIn. It then posts on … · then each account left out, as its line said |
| After Post now on several accounts, with Undo (as above) | Posting on Bluesky and LinkedIn in 15 seconds. · The LinkedIn post is on hold until you reconnect. |
| Over posts about to be posted | The settled bar's count: Posting on Bluesky and LinkedIn in 12 seconds. [Cancel post] ("Don't post" until 25 Nov) |
| Drop dialog on the Calendar | This will post on Bluesky. · LinkedIn needs reconnecting, so its post will wait on hold until you reconnect. |
| Drop dialog, a network with its own words | LinkedIn posts its own words: (then those words) |
| Drop dialog, no chosen account can take the draft | each left-out line, and [Open draft] (Schedule stays neutral) |
| A Calendar block or list row on more accounts than fit | +2 (the names in the title, and for screen readers) · its "…" is named "More for {title} on Bluesky (@a) and LinkedIn" |
| A Calendar block of the accounts that did not post, beside ones that did | Posted on Bluesky. Not posted on LinkedIn. |
| API, moving a post to an account the post is already on | This post is already on that account. Nothing was changed. |
| API, versions it cannot read | Builtiz couldn't read the versions. Send `versions` as an object with a network's words, like `{ "bluesky": "…" }`, or `null` to use the shared words. Nothing was saved. |
| A post on hold, or posting, with words newer than its own | This post is on hold with its earlier text. Your changes are not in it. · Builtiz is posting the earlier text. Your changes were not added. |
| Save state of a waiting post with edits not in it | Edited · post not updated ("Edits saved · post not updated" until 25 Nov) |
| Header of an open draft, offline | Offline · Offline · not saved yet |
| Notice, a save failed while offline | You are offline, so this draft is not saved yet. Your text is kept in this browser. Builtiz saves it when you are back online. |
| Notice, a failed save went through | Saved. Builtiz has your newest text. |
| Copy to a new draft did not work | Builtiz couldn't copy your changes to a new draft. Nothing was changed. Try again. |
| API, a list of accounts with one not connected | One of those social accounts is not connected. Nothing was saved. · …Nothing was scheduled. |

## Public pages

The pages on builtiz.com (`apps/web/app/(site)`), decided 25 Nov 2026. The same rules as every screen, and these:

- **A page says only what is true the day it is built.** Every claim comes from `apps/web/lib/site-claims.ts`: the phase (before launch or open, from `SIGNUPS`), each network's state on the hosted copy, the features that exist, and the pages that exist. A sentence, a section or a link whose claim is not true is not drawn. Never "coming soon", never a date. The demo marks networks you can preview but cannot post to as "Preview only".
- **"Builtiz" only.** No person's name, face or "made by" line on any page.
- **Headline:** "Write once, shaped for each network." Once AI drafting works on the hosted copy, `FEATURES.aiDrafting` switches it to "Posts from what you shipped, in your voice."
- **Before launch** the pages say Builtiz is not open to new accounts yet ("Builtiz is not open to new accounts yet.", `CLOSED_WORDS` in `lib/site-claims.ts`: one sentence, said the same in the home and pricing email sections and under the lead of every page with steps, followed there by "Leave your email"), and offer "Email me at launch": the bar's button leads to the form on the home page, with the cursor in its field. The form and the button show only while the privacy page exists (since 26 Nov); without it the question "Can I use Builtiz now?" answers "Not yet. New accounts open at launch." At launch: "Start free" (a free plan, no trial; Register, 27 Nov).
- **Sample content** is named as a sample where it shows. The sample product is Builtiz itself (Register 10 Dec, 11): a sample says only what is true of Builtiz the day it goes live, from Builtiz's own account names (`builtiz.bsky.social`), and names no company but Builtiz and the networks. Tests and stand-ins no one sees keep Paperkite.
- **Words kept off every page,** because a payment partner refuses products sold with them: grow, growth, engagement, viral, boost, reach (as an audience), followers, autopilot, guaranteed, platform. The copy check refuses growth, engagement, viral, boost, followers, autopilot and guaranteed everywhere, and platform already. Grow and reach stay allowed in the app ("when you reach a limit"), so check them by eye on a page.
- **Words that oversell, added 2 Dec 2026:** supercharge, unlock, elevate, empower, effortless, delve, leverage, streamline, and on public pages "automation", "automated" and "best time to post" (Builtiz suggests your next open time; it does not claim the best one). The copy check refuses them everywhere, since none is used in the app today and it cannot tell a public page from a screen; only "automated" is allowed on the legal pages (a privacy policy may need to say "automated decisions"). "Automatically" stays allowed in the app; on a page, check it by eye.
- **The networks are named from the registry,** never typed into a sentence by hand: "You can schedule posts on {networks}."

| Where | Words |
| --- | --- |
| Home page | Write once, shaped for each network. · Builtiz schedules posts across your social accounts. Type a post below to preview it on each network. · Start from a sample: · A release · A fix · Launch day · A milestone · Type your own post · Fits {n} of {total} previews · Write a post… · {n} characters · {n} link · {n} characters, the most this demo takes · {n} network previews · Too long for {n} of {n} networks. · Fits on all {n} networks. · {n} more (read as: {n} more networks it is too long for) · See all {n} networks · Fits on {n} · Show · Hide · Find a network · No network by that name. · Showing Bluesky: 3 characters over. (read aloud) · Put the sample back · Put my words back · Put my other words back · No account needed. Nothing you type here is sent or kept. · Bluesky · 88 characters left · Bluesky · 3 characters over · LinkedIn · folds after about 210 characters · Preview only · In Builtiz you can give Bluesky its own, shorter words. · The preview cards use example accounts. · Under X's card over its limit with a link: X counts each link as 23 characters. In Builtiz you can give X its own, shorter words. |
| Home schedule preview | Try a schedule · Hide schedule · Schedule preview · Close preview · Choose one time for these three posts. You can edit any of them. · Edit · Done · Written for this sample · Edited for this network · Uses your main post · Use main post · Undo reset · Edit to add a {network} post. · Write your {network} post… · Add any missing text and shorten any posts over their limit before reviewing. · Friday, Pacific time · Review schedule · Your three posts · Preview only. Nothing was scheduled. · Back to editing |
| Home page, below the demo | Every sentence is in `apps/web/lib/site-claims.ts` (`HOME_WORDS` for the page's own, since the 13 Dec audit; `PRODUCT_LINES`, `LOAD_TEST`, `networksAnswer`, `soonAnswer`). Under “What happened to my post?” the local test is quoted separately. Tested on one computer on {date}, against a stand-in network and with no real social account: {n} posts due in the same minute. None was sent twice, and the latest was posted {n} seconds after its time. Headings: See your whole week. · What happened to my post? · Where Builtiz posts (a row per network: {Network} · Connect {network} in {n} steps) · All networks · Draft posts from your AI assistant (a row per assistant shown: {Name} · Connect {name} in {n} steps; not drawn while none is shown, Register 13 Dec, 3) · All assistants · Questions (Can I use Builtiz now? · Which networks does Builtiz post on? · Will Builtiz post without asking? (its answer names the AI assistant you allowed, beside the promise "Builtiz cannot check what you agreed to in chat. Choose “Drafts only” to review and schedule posts yourself.", Register 13 Dec, 6) · Is the demo saved anywhere?) · Get an email when Builtiz opens. · The Calendar in Builtiz, with sample posts. · Sample posts. · {network} refused this post. Nothing was posted. · Try again on {network} |
| Email me at launch | Your email · Email me at launch · Saving… · Builtiz emails you when it opens, and may ask you up to 3 short questions before then. To leave the list, write to hello@builtiz.com. Read the privacy policy. (kept with each address: an address given before 3 Dec 2026 keeps its own sentence, "Builtiz uses your email address only to email you once when it opens."; "privacy policy" links to the page) · This form needs JavaScript. You can also write to hello@builtiz.com to join the list. · You're on the list. · Type your email address first. · Check this email address. · Builtiz couldn't save your email. Try again. · Builtiz got too many email addresses from here. Yours was not saved. Try again in 1 hour. · Builtiz is getting too many email addresses right now. Yours was not saved. Try again in 1 hour. |
| Legal pages | The words are in `apps/web/app/(site)/site/{privacy,data-deletion,terms,refunds}/page.tsx`, checked with the key `site.legal.page`, where Vercel, Render and Supabase may be named (rule 10). Titles: Privacy policy · Delete your Builtiz data · Terms of service · Refund policy · Effective {date}. · On this page. Every other rule applies: 20 words a sentence, plain words, no "go live". Contact for data: privacy@builtiz.com; for the rest: hello@builtiz.com |
| Create account, and Sign in while sign-ups are open | By creating an account, you agree to the Terms of service. The Privacy policy says what Builtiz does with your data. (on a copy with public pages; also on Choose your password, where the account is made; on Sign in, because a first sign-in with Google or GitHub makes an account) |
| Create account with mail, and its link (16 Dec, `sign-up-by-link.ts`) | Email · New to Builtiz? Look for a link to choose your password. · Continue with email · Checking… · Check your email · Check {email} for a message from Builtiz. If it includes a link to choose your password, open it within 24 hours. · Check your inbox again. · Builtiz is not taking new accounts right now. · Builtiz could not check whether sign-ups are open. Reload this page to try again. · This copy of Builtiz sends no email. Sign in with your password. · Choose your password · For {email}. This finishes creating your account and signs you in. · Create account · Creating your account… · This link no longer works · A link works once, for 24 hours. If you already chose your password, sign in. If not, create your account again to get a new link. · You already have an account with this email. Sign in, or choose "Forgot password?" there. · This link is for another account · You are signed in as {email}. This link is for {email}. Sign out, then open the link again. It still works. · Go to Builtiz · Set-up code (on a new copy, when this browser has not entered it: This browser has not entered it yet. It is in the log of this copy of Builtiz.) · A network that did not confirm the email: That service didn't confirm your email, so no account was made. Create your account with your email instead. · A password sign-in to an account never confirmed, on a copy not taking new accounts, or on an open one whose new link was refused: This account's email was never confirmed. Choose "Forgot password?": the link it sends sets your password and confirms your email. · The same on a new copy with nobody yet: This account's email was never confirmed. Enter the set-up code, then create your account with this email. · An address with a character Create account does not take: Builtiz takes an email address made of the letters a to z, digits, dots, hyphens, underscores and plus signs. Nothing was created. · After a takeover, in the "password changed" email when the account held any: This account was made before its email was confirmed, so someone else may have set it up. It already had these social accounts connected: (one per line, network: handle or name, at most 10) It has 2 posts scheduled or on hold. If any of this is not yours, disconnect it on the Social accounts page, and check them in Calendar: [Open Social accounts] [Open Calendar] (Each sentence and link only when its part exists.) · A password change, first password or new network from a session on an account never confirmed (with mail): This account's email was never confirmed, so nothing was changed. Confirm it with "Forgot password?" on the sign-in screen. · A password change that straddled a takeover: Your password was not changed: this account changed while you were changing it. Sign in again. · Email: Finish creating your Builtiz account (subject) · Choose your password to finish creating your Builtiz account: [Choose your password] The link works once, for 24 hours. If you did not ask for a Builtiz account, you can ignore this email. Nothing is created until the password is chosen. |
| Account menu | Privacy policy (on a copy with public pages; opens the site's page in a new tab) |
| The site's not-found | Page not found (the tab) · Builtiz has no page here · Check the address, or start from the home page. · Home page |
| Pricing (`/pricing`) | Use `apps/web/lib/site-pricing.ts` for the wording, `PLANS` for allowances and `PLAN_PRICES_USD` for prices. State the monthly Free allowance and which plans include X. While checkout is closed, say “Paid plans aren’t available yet.” Show the account notice and optional launch list only while registration is closed. Keep each sentence to 20 words or fewer. |
| Under the sign-in card (a copy with public pages) | Pricing · Terms · Privacy · Refunds (named "About Builtiz" for screen readers; each opens the site in a new tab) |
| Networks list (`/networks`) | Where Builtiz posts · Schedule one update across your social accounts. Change the wording for each network without starting a new draft. · a row per network: {Network} · what Builtiz counts there (`counts`: 300 characters, counted as you see them) · Connect {network} in {n} steps · Which networks can I preview but not post to? · {soonAnswer} |
| AI assistants list (`/assistants`, hidden until an assistant is tested) | Words in `apps/web/lib/site-assistants.ts` (`ASSISTANTS_WORDS`): Draft posts from your AI assistant · Connect Builtiz to the AI assistant you already use. Ask it to draft a post about what you shipped, and approve it in Builtiz. · Connect {name} in {n} steps (each row, as its page's heading counts them; Register 13 Dec, 3) · Will it post without asking me? · Builtiz tells every assistant to show you the words and wait for your yes in the chat. Builtiz cannot see your chat, so it also sets limits. … (no page promises the yes itself: Builtiz cannot see the chat) · Footer: AI assistants · All assistants · then each shown assistant's name (Register 10 Dec, 6) |
| AI assistant page (`/assistants/{id}`, hidden until tested) | Words in `lib/site-assistants.ts` (the steps, shared with Settings) and `lib/site-assistant-pages.ts`, key `site.assistants.page`, where the assistant's name, MCP, server, agent and connector may be said, and its own labels quoted (`ASSISTANT_QUOTED_LABELS`: "OAuth", "HTTP (HTTP or Server-Sent Events)", "Successfully logged in.", "Insufficient scope", "Submit"; a line the terminal prints, `prints`, is read as quoted). A command inside a sentence is written between backticks, read as code and drawn in the terminal's type: run `codex mcp login builtiz`. A label or a button is quoted, never put in backticks. Copy (heard as "Copy the settings lines", under a question's settings lines). The steps in `lib/site-assistants.ts` are read again with the key `settings.assistants.steps`, as Settings shows them: Settings' rules, plus only the labels in `SETTINGS_STEP_LABELS` ("Add custom connector", "Add a custom connector", "OAuth", "HTTP (HTTP or Server-Sent Events)", "Successfully logged in.", "Submit", "grok.com/connectors", "New Connector"), quoted. In both, an assistant's name that holds a barred word (`ASSISTANT_NAMES`: "Grok Bot", 14 Dec) is read as a name; the word alone stays barred. Builtiz in {name} · Last tested in {name} on {date}. What {name} itself needs comes from {name}'s help page, read on {date}. · Connect in {n} steps · Step {n}. (heard before each step, whose big number is hidden from screen readers) · Copy (heard as "Copy step {n}") · Copied · Copied. · Builtiz couldn't copy it. Select it and copy it. · Approvals in Builtiz, where a draft from {name} waits for you. Sample draft. (under the picture) · In the steps you copy and see (`connect`, Register 10 Dec, 9): {where}, then the assistant's places as labels · Copy (heard as "Copy the Server URL, step 1") · Download builtiz-icon.png (a link to save the file a form takes, in its field) · Part of Builtiz's own screen, where you choose what {name} may do. Sample account. · Try it · Copy (heard as "Copy the message to send") · Builtiz saves the draft and answers {name}: "Saved the draft. Nothing was scheduled." {name} tells you this in its own words. Your draft then waits in Approvals in Builtiz. ("Approvals" links to the app's Approvals once Builtiz is open to new accounts; before that it is a plain word, as a visitor with no account would meet a sign-in) · You should see something like this: (before the real chat, Register 13 Dec, 2) · If something looks different, see what to do (a link to "If something looks different"; "If {name} shows something else, see Questions" where a page has none) · If a step looks different, see what to do (under "Connect in {n} steps") · Added an MCP server before? Here is Builtiz's address. · Copy (heard as "Copy Builtiz's address") · On a page whose first step is a command (`leadCopy`: Claude Code, Codex), under the lead instead: Step 1 of {n}: run this in your terminal. · Copy (heard as "Copy the command that adds Builtiz"), and after "Try it": Adding Builtiz another way? Here is Builtiz's address. · Copy (heard as "Copy Builtiz's address") (Register 12 Dec, 7) · Under the lead, before step 1, while Builtiz is not open to new accounts (`closedLine`, Register 13 Dec, 5; never a date): Builtiz is not open to new accounts yet. Leave your email. (the first sentence in ink at 600; "Leave your email" links to the home page's form, shown only while its list is open; the line is gone once Builtiz is open) · First under "What {name} needs" (`accountLine`): You need a Builtiz account. (once Builtiz is open: You need a Builtiz account. You can connect an AI assistant on every Builtiz plan, Free too.) · You should see: {what shows next} · In a step you run (`command`): {line}, then the command · Copy (heard as "Copy the command, step {n}") · You should see: then the line the terminal prints, quoted as it prints, then what shows next · Another message, from our test in {name} on {date}, drafting posts for Builtiz itself. Open the chat picture to zoom in. (under the real chat) · {name}'s form on {date}, with the fields to fill marked. Open the form picture to zoom in. (under step 1's form; each links to the picture's own file, as a tap on the picture does; not "full size": a phone fits the file to its screen) · Headings, in order (Register 13 Dec, 4): Things to ask · If something looks different · What happens · What to do · What {name} can do · What {name} needs · How to disconnect · Questions |
| Network pages | The words are in `apps/web/lib/site-networks.ts`, checked with the key `site.networks.page`, where a network's own label in quotes may hold a word Builtiz never uses itself (`QUOTED_LABELS`: "Apps and sessions", "Revoke"). Connect {network} in {n} steps · The steps (heard by screen readers) · {Network}'s own labels last checked {date}. · Builtiz's own screen, as a new account sees it. · {Network}'s own sign-in page opens next. (LinkedIn, X) · Headings: What a post holds on {network} · What Builtiz can do · What Builtiz does not do · How to disconnect · Questions · Other networks · All networks |
| Mastodon character limit (`/tools/mastodon-character-limit`) | The words are in `apps/web/lib/site-tools.ts` (`MASTODON_TOOL_WORDS`), checked with the key `site.tools.page`: Mastodon character limit by server · Mastodon server · Look up · Looking up… · Looking up {server}… · {n} characters in a post on {server} · Read from the Mastodon server itself on {date}. · Check a post · {used} of {n} characters. It fits on {server}. · Cut {n} characters to post it on {server}. The API's refusals are in `apps/api/src/tools.controller.ts`. On Home, under "Where Builtiz posts": Free tool: Mastodon character limit. On the Mastodon page: Look up any Mastodon server's limit |
| Launch post skill (`/tools/claude-launch-post-skill`) | Words in its page and `components/site/skill-actions.tsx`: Launch post skill for {name} · Tell {name} what you shipped. Get a different post for Bluesky, X and LinkedIn, and a follow-up for next week. · Download the skill · Free. No Builtiz account needed. · See what it writes · You give {name} the facts · This is a real Builtiz launch. Your posts will use your own facts. · Add it to {name} · Using another assistant? · Copy the instructions · Copied · Select the instructions below and copy them. · Read the instructions · Open “Read the instructions”, then select and copy them. (with no JavaScript) · One week later · Before you post · Check each post’s length · See launch post examples · Use {name} with Builtiz. The steps, the two lines for a different menu, and the five questions are in the page file. Links to it: “Launching something? Get the launch post skill for {name}.” on the bio generator page, and “Can {name} write launch posts without Builtiz?” on {name}’s page · The sample posts are the skill's own answer, unedited, so they alone may say "server" without naming Mastodon (decided 29 Dec 2026) |
| Bar and footer | Skip to the page · Sign in · Builtiz · Pages (the row of the bar's places under 768 px, named for screen readers) · Footer (the footer's links, named for screen readers) · Networks (All networks, then each network page by name) · AI assistants (All assistants, then each shown assistant's page by name) · Free tools (Character counter, Image checker, Link length checker, Social media bio generator, Mastodon character limit, Launch post skill for {name}) · Legal (Privacy policy · Delete your data · Terms of service · Refund policy) · Contact · hello@builtiz.com · Builtiz is open source under the AGPL-3.0 license. (once the code is public) |

## More networks: the shared base (25 Nov 2026)

| Where | Words |
| --- | --- |
| Connect by address, title, field and example | Connect Mastodon · Your Mastodon address · @name@mastodon.social. Never "server" or "instance" on screen; the self-host guide may say server |
| Under the field | It looks like @name@mastodon.social. Builtiz opens the sign-in page for your Mastodon account. You allow posting there, then return here. (A copied profile link, https://mastodon.social/@name, is read as the address.) |
| Under the networks to connect (Social accounts: one line for every network, 9 Dec) | A network's page may list more than Builtiz uses. Builtiz posts only what you schedule, and reads at most your profile and newest posts. ("At most": LinkedIn reads only the profile; Telegram and Discord read nothing. Each network's own details are in its form: Bluesky, Telegram, Mastodon, Discord. LinkedIn's 60 days show on its row: Signed in until …; Threads' 90 days for a private profile are in its connected message) |
| A network's tile (Social accounts) | {network}, and Channel under Discord. Read aloud: Connect {network} · Add another {network} account · Connect Discord channel · Add another Discord channel (the visible words are in the name). While leaving: Opening {network}… |
| Before leaving, in a network's form (Mastodon's) | Builtiz posts only what you schedule, and reads your name and picture. (A network that words its permission broadly says so first; one whose sign-in ends says when after) |
| Address refused | Enter your Mastodon address, like @name@mastodon.social. · That is not a Mastodon address. Write it with both parts, like @name@mastodon.social. · Builtiz couldn't find @name@server. Check the spelling of both parts. · Builtiz couldn't reach server. Check the part after the last @, or try again in 1 minute. · Mastodon asked Builtiz to wait. Nothing was connected. Try again in 10 minutes. · Builtiz couldn't reach Mastodon. Nothing was connected. Try again in 1 minute. |
| Connected social account | Discord · Open channel · {name} Discord · Open channel in a new tab · You post as yourself. LinkedIn doesn’t share your profile link here. · Open {name} on {network} in a new tab · LinkedIn, X or private Telegram with a known post link: Open recent post · Read aloud: Open recent post on {network} for {name} in a new tab |
| Refresh a connected account’s photo | Refresh photo · Refreshing photo… · Photo loaded. · You can refresh this photo again in 1 minute. · You can refresh this photo again in {n} minutes. · This account has no profile photo. · This photo could not load. Try again later. · Builtiz could not refresh this photo. Try again later. · Builtiz could not refresh this photo. If your TikTok username changed, reconnect this account. Otherwise, try again later. |
| Check who owns a profile before opening it | Open {name} on {network} · Checking {name} on {network} · Checking profile… · Reconnect this account to confirm its profile. · Builtiz could not confirm this profile. Try again later, or reconnect if your username changed. |
| Name a channel (Discord), after connecting and from the row's menu | What should Builtiz call this Discord channel? (first) · Rename this Discord channel · Discord doesn't tell Builtiz the channel's name. Builtiz shows this name wherever you choose where a post goes. · Discord channel name · #releases on Builtiz · Save name · Not now (first) or Cancel · Type a name for this Discord channel. · Use 60 characters or fewer. · Saved. This Discord channel is now called {name}. · Row: {name} / Discord · Channel; unnamed: Discord channel; menu: Name it or Rename |
| Connect Discord: its box before a new Discord channel, and its messages | Connect Discord / On Discord's page: / 1. Choose your Discord server under "Add to server". Discord lists only the servers where you have "Manage Server". If yours is missing, ask the Discord server's owner. 2. Pick the Discord channel under "Add a webhook to". 3. Press "Authorize" at the end of Discord's page. / Builtiz posts only what you schedule in that Discord channel, and can't read it. [Continue to Discord] [Close]; while leaving: Opening Discord… (a reconnect goes straight to Discord's page) · Disconnect: Builtiz deletes its sign-in here, and asks Discord to delete its link in your Discord server. Anything left is under "Integrations", then "Webhooks", in the Discord server's settings. · Discord channel connected. · You picked another Discord channel on Discord's page, not the one you asked to reconnect. Nothing was connected. Press Reconnect again, and pick the same Discord channel. · Discord won't take posts from Builtiz in this channel. Builtiz posts only to Discord text and announcement channels where it may send messages. Check the channel's settings on Discord, or connect a text Discord channel. · We don't know if this was posted on Discord. Check the Discord channel there. |
| Back from a network's page, nothing connected because of the account or a wait | Mastodon says this account can't post right now. Nothing was connected. Check your account on Mastodon. · Mastodon asked Builtiz to wait. Nothing was connected. Try again in 10 minutes. · X asked Builtiz to wait. Nothing was connected. Try again in 15 minutes. (no Try again button: the wait comes first) |
| One account per post (X) | X takes one account per post. This post now goes to @maya_two, not @maya_builds. · API: X takes one account per post. Nothing was scheduled. Choose one X account. |
| One account per post (X), the other account pressed while one holds this post, by that post's state | X takes one account per post. To post as @maya_two, first take this post off @maya_builds. · X takes one account per post. This post is already on X as @maya_builds. · X takes one account per post. @maya_builds is posting this now. |
| Left out before Schedule | With the person's zone (X counts days in UTC; a month is the person's own, from when they created their account or when their plan started): @maya has no X posts with links or images left until Mon, Nov 30, 4:00 PM, so this will not post there. Remove the link, or choose a later time. · A month ahead that is full: @maya has no X posts with links or images left from Sun, Feb 14, 2027, 9:30 AM to Sun, Mar 14, 2027, 9:30 AM, so this will not post there. Remove the link, or choose an earlier or later time. · A plan's month: Your plan does not cover more X posts until Mon, Dec 14, 9:30 AM, so this will not post on X. Choose a later time. (a month ahead: Your plan does not cover more posts from … to …, so this will not post on Bluesky. Choose an earlier or later time.; without a day: Your plan does not cover more posts in this post's month, … Choose a later time.) · @maya has no X posts left until today, 4:00 PM, so this will not post there. Choose a later time. · After Post now: @maya has no X posts left until today, 4:00 PM, so this did not post there. Schedule it for later. · The tile says "Plan" when the plan leaves an account out. Preview and confirmation say "Not covered by your plan" (its state: not covered by your plan), never "No posts left", which stays for the account's daily count. The tile says "Limit" for the account's own shared allowance and Preview and confirmation say "Link or image limit". Read aloud: monthly limit reached for posts with links or images. On a plan, read the plan's words first. With plans on, posts with links or images are the plan's count and say so, in the plan's words: Your plan does not cover more X posts with links or images until Mon, Nov 30, 4:00 PM, so this will not post on X. Remove the link, or choose a later time. (with plans off the count is the account's own, and keeps "@maya has no X posts with links or images left until …") · Without a zone: @maya used all its X posts with links or images for this post's month, so this will not post there. Remove the link, or choose a later time. · @maya has no X posts left for that day, so this will not post there. Choose another day. · After Post now, said as news when the API left one out: @maya has no X posts left today, so this did not post there. Schedule it for another day. · An account's own text limit: @sam@small.example on Mastodon is 129 characters over, so this will not post there. · API (the account's zone, "universal time" while it has none): You have no X posts with links or images left until Mon, Dec 14, 9:30 AM (Los Angeles time). Nothing was changed. Remove the link to post it on X, or schedule it for Mon, Dec 14, 9:30 AM or later. · API, a plan's month: Your plan does not cover more X posts until Mon, Dec 14, 9:30 AM (Los Angeles time). Nothing was scheduled. Schedule it for Mon, Dec 14, 9:30 AM or later. · API, a month ahead: Your plan does not cover more posts from Sun, Feb 14, 2027, 9:30 AM to Sun, Mar 14, 2027, 9:30 AM (Los Angeles time). Nothing was scheduled. Schedule it for Sun, Mar 14, 2027, 9:30 AM or later. · API, without a day: Your plan does not cover more posts in this post's month. Nothing was scheduled. Choose a later time. · API, Post now: This X account has no posts left today. Nothing was posted. Schedule it for another day. · In an account's first week, the reason before what to do: @maya has no X posts left until today, 4:00 PM, so this will not post there. In its first week on Builtiz, @maya posts at most 10 times a day on X. Choose a later time. (the API: this account posts at most 10 times a day on X.) · With another network chosen, a link in the text and no images: … Write an X version without the link, or choose a later time. (the API: Write an X version without the link, or schedule it for <day, time> or later.) · A post counted for its images (X counts a post with images as one with a link), the reason before what to do: @maya has no X posts with links or images left until Mon, Nov 30, 4:00 PM, so this will not post there. Post it on X without images, or choose a later time. (images and a link: Remove the link and post it on X without images, or choose a later time.) · API, `imageCount` not a whole number from 0 to 20: Builtiz couldn't read one of the social accounts to check. Nothing was changed. Send `imageCount` as a whole number from 0 to 20. |
| Said to screen readers when an account the check left out fits again | @maya will post on X again. |
| A post held for a plan (billing on) | At its time: Your plan did not cover this X post in the month ending Mon, Dec 14, 9:30 AM. Nothing was posted. Move it to drafts. (without the month's end from the API: Your plan did not cover this X post at its time. …; still ahead of its time: Your plan does not cover this X post. Nothing was posted. Review Plan & billing or move it to drafts.) · API, an edit refused on a plan with X, the post's time passed: Your plan did not cover this X post in the month ending Mon, Dec 14, 9:30 AM (Los Angeles time). Nothing was posted. Schedule it for Mon, Dec 14, 9:30 AM or later, or move it to drafts. (that month over: Your plan did not cover this X post at its time. Nothing was posted. Schedule it again, or move it to drafts.) · API, the post still ahead of its time, as its pane says it: Your plan does not cover this X post in the month ending Mon, Dec 14, 9:30 AM (Los Angeles time). Nothing was changed. Change its time to Mon, Dec 14, 9:30 AM or later, or move it to drafts. (off X on Free: Free covers 15 posts a month on networks other than X. It does not cover this post in the month ending …. Nothing was changed. Change its time, move it to drafts, or choose a plan.; on a plan with no X: Your plan does not cover this post. Nothing was changed. Move it to drafts, or choose a plan.) · One wording for the idea, everywhere: the plan "does not cover" a post (never "no room", never a count of posts left, which a translate button may turn into something else) · Row: Not covered by your plan · Held ahead on another network after a plan ended (decided 8 Dec, every end 11 Dec): Free covers 15 posts a month on networks other than X. It does not cover this LinkedIn post in the month ending Thu, Jan 14, 2027, 9:30 AM. Builtiz posts it at its time if your plan covers it by then. You can change its time, move it to drafts, or choose a plan. (with no month's end from the API, no Change time is offered: … in its month. … You can move it to drafts, or choose a plan.) (the month is the person's own, `Post.planUntil`, said in their zone; no Try again; only here "choose a plan", since only the end of a plan makes it, so the account is on Free) |
| Another post a change left waiting for the plan (an Undo or a new time took its place among the month's earliest; billing on) | One button on the toast: [Open post] when it names one post, [Open Scheduled] when it counts several · After Change time from a list or the post, a new time the plan does not cover says the time first, as the Calendar does: Moved to Sat, Dec 19, 10:00 AM (Los Angeles time), and on hold. Your plan does not cover this Bluesky post in the month ending … · Under a draft whose chosen accounts are all on X, the open time's line names X: Your plan does not cover more X posts until … · Toast: Your X post for Sun, Nov 22, 9:00 AM (Los Angeles time) is now on hold. Your plan does not cover it in the month ending Mon, Dec 14, 9:30 AM. Builtiz posts it at its time if your plan covers it by then. You can change its time, or move it to drafts. (several: 2 other posts are now on hold. Your plan does not cover them in their month. Builtiz posts each at its time if your plan covers it by then. You can change their times, or move them to drafts.; one post on several accounts: Another post for Sun, Nov 22, 9:00 AM (Los Angeles time) is now on hold. …; with no month from the API, a plan with no X: … is now on hold. Your plan does not cover it. Nothing was posted. Move it to drafts.; several of which only some have a month: 2 other posts are now on hold. Your plan does not cover them. Nothing was posted. You can change the time of some, or move them to drafts.; several, none with a month: … Nothing was posted. Move them to drafts.) It stays until closed, so the change's own message ("Moved to …", with Undo) shows over it and it is still there after. It names only posts it is still true of: a post the person then moves or moves to drafts, or one a later change sends back to waiting, leaves it, and it closes with the last. A post the change sent back to waiting gets no words: its row says Scheduled. · Change time for a post none of whose accounts can take a new time, by what the post is: This post failed, so its time can't change. Nothing was changed. Open the post to see what you can do. · This post is on hold, so its time can't change now. Nothing was changed. Open the post to see what it needs. · Builtiz is posting this post or has posted it, so its time can no longer change. Nothing was changed. · (its accounts differ) This post's time can no longer change. Nothing was changed. Open the post to see each account. · In Change time, for a post waiting for the plan: Your plan does not cover more posts in the month ending Mon, Dec 14, 9:30 AM. Choose a time after that. · Under a draft, when the open time was moved past a full month: Your plan does not cover more posts until Mon, Dec 14, 9:30 AM. This is the first open time after that. Its link, a week or more away, names the date: Next open time: Wed, Jan 13, 2027, 5:00 PM |
| A post waiting for the plan ahead of its time (a new time or an Undo left it past what the plan covers; billing on) | Toast: On hold. Your plan does not cover this X post in the month ending Mon, Dec 14, 9:30 AM. Builtiz posts it at its time if your plan covers it by then. You can change its time, or move it to drafts. (after a move: Moved to Sun, Nov 22, 9:00 AM (Los Angeles time), and on hold. Your plan does not cover …; the Undo of Move to drafts, which has no zone to say a day in: … in its month. …; with no month from the API: On hold. Your plan does not cover this X post. Nothing was posted. Review Plan & billing or move it to drafts.) · Its pane, on X: Your plan does not cover this X post in the month ending Mon, Dec 14, 9:30 AM. Builtiz posts it at its time if your plan covers it by then. You can change its time, or move it to drafts. Never "until you reconnect" (a reconnect does not send it), never a count (which count held it is not known on the screen: plain X posts may remain), never "move an earlier post" and no other way the plan comes to cover it (there may be none still waiting, and a post with no link moved does not free a post held by the links' count): the steps are the actions themselves. |
| A scheduled post a network asked Builtiz to wait with | X asked Builtiz to wait. Nothing was posted. This post stays scheduled, and Builtiz tries again by itself. |
| A post Builtiz cannot settle on X (more posts since than it reads) | We don't know if this was posted on X. Look at your recent posts there, then say which. [Your posts on X] [It's on X] [It's not there] |
| A YouTube post asked about again after Schedule again, because the earlier upload may still become the video (16 Dec 2026) | We don't know if this was posted on YouTube. YouTube may still be making the video from your earlier try, so Builtiz posted nothing new. Look at your videos there. If it still isn't there later, press "It's not there" and schedule it again. [It's on YouTube] [It's not there] |
| Schedule again, Post now or Move to drafts on a Mastodon post that failed as not found, when Builtiz cannot read Mastodon | Builtiz couldn't check whether the post that failed is on Mastodon. Nothing was scheduled. That post now waits for you under Scheduled. Look for it on Mastodon, then press "It's on Mastodon" or "It's not there". ("Nothing was posted." · "Nothing was moved to drafts.") · To an AI assistant: … That post now waits for the person under Scheduled in Builtiz. Ask them to look for it on Mastodon, then to say in Builtiz whether it is there. |
| The same press, when Mastodon has the post and another press changed it meanwhile | Builtiz found the post that failed on Mastodon, after it was moved or scheduled again somewhere else. Nothing was scheduled. It is on Mastodon already: do not schedule this draft there again. · When the other press scheduled it again: Builtiz found the post that failed on Mastodon, after it had been scheduled again. Then, by what the new post is: stopped: Nothing new was scheduled or posted. Builtiz stopped the new post, so the post is on Mastodon once. Do not schedule this draft there again. · posted: Nothing was scheduled. Builtiz had already posted the new one, so the post is on Mastodon twice. Delete one there. · being sent: … Builtiz was posting the new one and could not stop it. Look on Mastodon: if the post is there twice, delete one. Do not schedule this draft there again. · being checked: Builtiz had sent the new one and is still checking whether it went out. … · tried: Builtiz had already tried to post the new one. … ("Nothing was posted." · "Nothing was moved to drafts." as the press) · To an AI assistant, each ends by saying what to tell or ask the person. |
| Move to drafts from a place that does not read Mastodon first (an AI assistant, the Undo of Approve all), on such a post | Builtiz has to check Mastodon for this post first. Nothing was changed. Open Failed and press "Move to drafts" on the post. · To an AI assistant: Builtiz has to check Mastodon for this post before it can be moved, and only the person can start that. Nothing was changed. Ask them to open Failed in Builtiz and press "Move to drafts" on the post. |
| An allowance, where it is spent | This is post 4 of your 25 X posts with links or images. The count starts again Mon, Dec 14, 9:30 AM. (with a plan: Post 12 of your 150 X posts. This is post 4 of your 25 with links or images. The count starts again Mon, Dec 14, 9:30 AM.; the reset only when the answer gives the month's end) (Under the words, with one network or many and on a phone, only while the post goes there. For screen readers on the network's mark.) A post with both a link and an image uses one slot. |
| A post X refused as the same words as an earlier post of the person's, when Builtiz finds no such post within X's day (found, the post is marked posted with that link) | X refused this post because it matches one of your earlier posts there. Nothing was posted. Edit it, then schedule it again. |
| Back from a network's page, connected | LinkedIn connected as Maya Chen until Thu, Jan 21, 2027. · Discord channel connected. · Threads connected as @maya. If your profile is private, Threads asks you to sign in again every 90 days. Then, when it happened: 3 posts are scheduled again. 1 post needs a new time. |
| Back from a network's page, nothing connected | That sign-in ran out of time, or was already used. Nothing was connected. · X didn't give Builtiz permission to post, so nothing was connected. Try again, and allow Builtiz on X's page. |
| Builtiz's own account cannot post (X out of credit) | Row: Builtiz can't post on X · Pane: Builtiz can't post on X right now. Nothing was posted. This post stays scheduled, and Builtiz tries again by itself. · Owner's email: Builtiz can't post on X (the network's own answer is in the log, never in the email) |
| A network's own count, beside the count (composer and landing card) | On Threads, an emoji counts as more than 1 character. (from `RULES[…].text.countNote`, only while the words hold an emoji, and only under a count that is Threads') |
| A network's most links (Threads: 5) | Left out: Threads takes at most 5 different links, and this has 6, so this will not post there. · Named: @maya on Threads takes at most 5 different links, and this has 6, so this will not post there. · Press and API: Remove 1 link to post this on Threads. · Remove 2 links to post this on Threads. (then "Nothing was scheduled." or "The post was not changed.") |
| An account's own limit | Cut 200 characters to post this on Mastodon. (counted to the account's own limit: the count under the words to the shortest chosen account, named when limits differ, "141 over for @sam@small.example") |

## AI assistants (4 Dec 2026)

The permission screen an assistant opens to connect, and Settings > AI assistants. `{name}` is the name the assistant gives itself, cleaned (`this AI assistant` when it gives none); `{address}` is where its sign-in comes from.

| Case | Words |
|---|---|
| Permission screen title | Allow {name} to use Builtiz? (while loading: Connect an AI assistant) |
| Under it | Signed in as {email}. · {name} connects through {address}. Allow it only if you asked {name} to connect to Builtiz. (`{address}` is an https host, "an app on this computer" for 127.0.0.1, localhost or [::1] (http or https), or "an app on this computer that opens cursor: links" for an app's own scheme) |
| The two choices | Allow scheduling · It can see connected accounts, read posts and edit drafts. It can schedule, post and unschedule only on accounts you choose. Builtiz tells it to ask you first but cannot check what you agreed to in chat. — Drafts only · It can see connected accounts, read posts and edit drafts. You schedule or post them yourself. |
| Where it may post | Social accounts {name} may post to (a box per social account, all ticked at first; "Needs reconnecting" beside one that does) · No social account yet. Once you connect one, you can choose it in Settings, under AI assistants. · Builtiz couldn't load your social accounts. You can choose them later in Settings, under AI assistants. · In Change: No social account yet. Connect one, then choose it here. · Builtiz couldn't load your social accounts, so they stay as they are. Close this and try again in 1 minute. |
| Email box (with posting chosen) | Email me before an AI assistant posts (Settings' words: one setting for every assistant) / Before {name} posts now or within the hour, Builtiz emails you a link to undo it. This applies to all your AI assistants. (Ticked while the account keeps email notices on.) · A refused value: Builtiz couldn't read the email setting, so nothing was connected. Send `assistantPostEmails` as true or false. |
| Limits that always apply | With posting and none chosen, added: It can't post until you choose a social account for it. — With posting: You can unschedule a post in Builtiz until posting starts. · It can't post to a social account you didn't choose. · Your AI assistants together can make up to 10 scheduling or posting requests a day. — Drafts only: It can't schedule or post. — Both: You can change this or disconnect {name} at any time in Settings, under AI assistants. |
| Buttons | Allow · Not now (while waiting: Allowing… · Going back to {name}…) |
| After Allow or Not now, when the browser stays (an app's own link) | You allowed {name} · Return to {name} to finish connecting. You can close this tab. ("allowed": the app still has to collect its sign-in) — Nothing was connected · You can close this tab. |
| A request that can't be used | This request can't be used · This request ran out of time, or was already used. Nothing was connected. Start again from your AI assistant. |
| Builtiz did not answer | Builtiz did not answer · Nothing was connected. Try again in 1 minute. [Try again] (also the page a browser gets when it opens an assistant's sign-in link while Builtiz is down or too slow; Try again opens the link again) · Above Allow and Not now (the first press may have worked; pressing again is safe): Builtiz did not answer, so this may not have worked. Press Allow again. · Builtiz did not answer. Press Not now again. · A request that ran out while the screen was open shows "This request can't be used". |
| An app's own link Builtiz will not send a code to | Builtiz doesn't send a sign-in to the address this AI assistant gave, so nothing was connected. Its makers can use a web address or one on this computer. |
| Settings row | Under the title, once: Builtiz cannot check what you agreed to in chat. Choose “Drafts only” to review and schedule posts yourself. Each row: a globe (a web address) or a laptop (an app on this computer), never a company's logo; {name} · {address}, and Last used today (in the account's zone; Not used yet) beside the buttons; on a phone the address and time go under the name ("An app on this computer" starts with a capital; a web address never changes). Then Drafts only, or May post to with the pictures of those social accounts (each named on hover and to screen readers; past 6, +N), or No social accounts connected yet, or Builtiz couldn't load its social accounts. With an amber sign, when it can't post as chosen: It can't post until you choose a social account for it., or {name} can't post to 1 social account you chose, because it is disconnected. Connect it again in Social accounts, and {name} may post there again. Then, for chosen ones that need reconnecting (their pictures stay, each named "(needs reconnecting)" on hover and to screen readers; a reconnect sends only held posts whose time is still ahead; the same words when the network says the account can't post, since Social accounts labels it "Needs reconnecting" and says there what it needs): 1 social account you chose for {name} needs reconnecting in Social accounts. Posts from {name} there wait on hold, and post at their time only if you reconnect first. (2 or more: 2 social accounts you chose for {name} need reconnecting in Social accounts. …) [Change] and "…" (More for {name}) with Disconnect. In Change, under its line: Connected Fri, Dec 4. A row shows only once its app has collected its sign-in after Allow (Register, 9 Dec, 19): never one that waits for its app. The list is read again when the tab comes back into view or the window takes focus, and once more 5 seconds later. |
| Settings, none yet | No AI assistant is connected yet. To connect one, paste this address into your AI assistant. Your assistant then opens Builtiz, and you choose what it may do. [Copy] — Under the list: To connect another AI assistant, paste this address into it. · Builtiz couldn't load your AI assistants. Nothing was changed. [Try again] |
| Settings, which assistant (once one is tested) | Which assistant do you use? · Choose one · {each tested assistant} · Another assistant (both show "Settings, none yet") · the chosen assistant's one step with [Copy] (heard as "Copy the address" or "Copy this step"); a step that asks for a file has its link between the words and Copy (ChatGPT: Download builtiz-icon.png); then More steps (folded: the rest, numbered from 2, with no Copy) · Steps for {name} below. (heard only) · Copied the step. · Builtiz couldn't copy the step. Select it and copy it. (Copied the address. when the step copies the address) |
| Change | Change what {name} may do · Your changes apply the next time {name} uses Builtiz. ("Drafts only" now, added: If you allow it to schedule and {name} then says it can't schedule, connect Builtiz again from {name}.) [Keep as it is] [Save changes] · Saved. {name} follows this the next time it uses Builtiz. · Posting turned on: Saved. If {name} says it can't schedule yet, connect Builtiz again from {name}. (its token keeps what it was given) |
| Disconnect | Disconnect {name}? · {name} will no longer be able to use Builtiz. You can't undo this. The drafts it wrote stay. The posts it scheduled still post at their times. You can unschedule them in Builtiz. To use it again, connect Builtiz again from {name}. [Keep connected] [Disconnect] · {name} is disconnected. It can no longer use Builtiz. |
| Email: an assistant connected (sent when its app collects its first sign-in after Allow, Register 9 Dec, 19) | Subject: An AI assistant connected to Builtiz · Body: An AI assistant connected to your Builtiz account. / Name: {name} / Connects through: {address} / It can see connected accounts, read posts and edit drafts. It can schedule, post and unschedule only on accounts you choose. Builtiz tells chat assistants to ask you first but cannot check what you agreed to in chat. (or: It can see connected accounts, read posts and edit drafts. It cannot schedule or post.) / If this was not you, disconnect it in Settings, under AI assistants: [Open AI assistants] / Then sign out of your other devices there, and change your password if you have one. |
| Email: a connected assistant may do more (sent at Allow, since the change applies at once: posting turned on, or a social account added) | Subject: An AI assistant may do more in Builtiz · Body: An AI assistant on your Builtiz account may now do more. / then the same lines as the email above |
| Email: password changed, with assistants | … and Builtiz signed out your other devices. It also disconnected your AI assistant. To use it again, connect Builtiz again from it. (or: your 2 AI assistants. To use one again, …) / If you did not change it, reset your password now: [Reset your password] (the page that emails a new link, so the person needs no other screen) |
| Email: reset your password | Subject: Reset your Builtiz password · Body: Choose a new password for your Builtiz account: [Choose a new password] / The link works once, for 1 hour. / If you did not ask for it, you can ignore this email. Your password stays the same. |
| Email: you already have an account | Subject: You already have a Builtiz account · Body: Someone tried to create a Builtiz account with this email. You already have one, so nothing changed. / Sign in here: [Sign in] / If you forgot your password, reset it: [Reset your password] |
| Email: welcome (once, when the account is made) | Subject: Your Builtiz account is ready · Body: Your account is ready, and uses this email address. / Start by connecting a social account, so Builtiz has somewhere to post: [Connect an account] / Then write a post and pick its time. Nothing is posted until you schedule it. (It sells nothing and asks for nothing.) |
| Email: account deleted (`account-deleted-email.ts`) | Subject: Your Builtiz account was deleted · Body: Builtiz deleted your account and everything in it. / Posts already on your networks stay there. To remove one, delete it on that network. / To remove Builtiz from a network too, follow the steps for it: [Open the steps] / Builtiz's own backups of your data are gone within 7 days. This page lists everything that stays: [See what stays] (no social account: no steps, and See what stays is the button. A copy someone else runs: no link, nothing about backups, and: If you allowed Builtiz on a network, you can remove it in that network's settings.) |
| Email: posts failed (`failed-posts-email.ts`) | Subject: {1} of your posts failed · Body: {1} of your posts failed on {Bluesky} (or: on the accounts listed below). Nothing was posted there. / Open Failed to see why, and what to do next: [Open Failed] / Which one, in {Los Angeles time}: a box of up to 5 lines, {Bluesky: ada.test, Tue, Dec 8, 2:08 PM}, and {2} more · None refused, only not found: Subject: Check {1} of your posts · Builtiz could not find {1} of your posts on {X}. It may still appear. / Look at your social account before you schedule it again. (Never "nothing was posted" for a post Builtiz could not find: it may be there. Beside refused posts its line ends "(not found there)".) |
| Email: payment failed (`billing/plan-email.ts`) | Subject: Your Builtiz payment failed · Body: The payment for your {Builder} plan failed. / Posting on X pauses on {time, city}, unless a payment works before then. Your other networks keep posting. (After it: Posting on X is on hold until a payment works.) / {1 X post is} scheduled after that. It goes on hold then. / A post whose time passes on hold needs a new time. / Update your payment method in Plan and billing: [Open Plan and billing] |
| Email: plan ends | Subject: Your Builtiz {Pro} plan ends soon · Body: Your {Pro} plan ends on {time, city}. After that, your account is on Free. / {1 post is} scheduled after that. Free covers 15 posts a month and none on X. Posts it does not cover wait on hold, and nothing is deleted. / To keep your plan, open Plan and billing before then: [Open Plan and billing] |
| Email: the terms or the privacy policy change (`terms-change-email.ts`) | Subject: Builtiz is changing its {terms} · Body: Builtiz is changing its {terms} on {Mon, Feb 1, 2027}. If you agree, there is nothing to do. / What changes: / {one whole sentence for each change} / Read the {terms} in full: [Read the terms] / If you do not agree, you can delete your account before then. Write to privacy@builtiz.com from this address. |
| MCP answer to a disconnected assistant | This AI assistant is no longer connected to Builtiz. Nothing was changed. Connect Builtiz again in your AI assistant. |
| MCP answer when Builtiz could not mark an assistant connected (its row would not show in Settings) | Builtiz couldn't finish connecting this AI assistant. Nothing was changed. Try again in 1 minute. |
| MCP, a tool call the web app got no answer to (too slow, not reached, unreadable) | A tool that changes something: Builtiz did not answer, so this may or may not have worked. Check with list_drafts or list_posts before you try again, or the person can check in Builtiz. · A tool that only reads: Builtiz did not answer. Nothing was changed. Try again in 1 minute. (any other call, and the browser's own calls: Builtiz did not answer in time. Try again in 1 minute. · Builtiz is not answering right now. Try again in 1 minute. · Builtiz gave an answer this app cannot read. Try again in 1 minute.) |

### Approvals and the MCP tools (4 Dec 2026, pull request 2)

| Case | Words |
|---|---|
| Approvals, top | Approvals · Times are in {city} time. Then two cards: Ready · {n} (or: Ready · 4, 1 skipped) with [Approve all {n}] on it, its header kept in view on a wide window (on a phone the button sits at the foot of the screen), and Needs a change · {n}, shown only when one does. Ready with nothing in it: Nothing is ready yet. Each draft below needs a change first. The menu shows the same {n} beside Approvals, as Write shows its count (none at 0). |
| The list is behind (an assistant wrote a draft meanwhile, or one was scheduled in another tab) | The drafts that wait have changed since this list was read. [Show the newest list] — rows never join or change by themselves |
| A row | First line: its networks' marks, each with its account's name when two share a network / Tomorrow, 9:00 AM, or No time yet (pressing it opens the time; a screen reader hears "Tomorrow, 9:00 AM, change time for {draft}") / a Needs reconnecting badge when one does / a grey Skipped badge / one button: [Approve] (quiet), or the fix: [Edit], [Choose time] or [Change time] / […] with Edit, Choose time or Change time, Skip or Include, Delete. Then the title, two lines of its words, its files as small tiles (a video as its first frame with a play mark, and its length once open; to a screen reader "1 video and 2 images", each named by its description or "Video 1, no description"), then From {name} · X has its own words (or: Own words for 2 networks) · YouTube's choices · [Show all]. [Show all] opens every word, each network's own words under "Mastodon posts these words instead", YouTube's choices, the needs in whole sentences, and the post as each account shows it, one tab an account (none for one); then [Show less]. Delete is at once, then the delete's own message: Draft deleted. [Undo] |
| A row a chosen network still needs something for (the composer's own check) | A chip per network, its mark and a short mark: No video or images · No video · 20 over · Choices to make · No words · Schedule in the post (TikTok, always); a screen reader hears the whole sentence instead. Then the row's own: No time yet · No social account · Time has passed · Too soon · Too far ahead. [Show all] says each in a whole sentence: Instagram needs a video or images. · YouTube needs a video. · YouTube needs a title for the video. · YouTube asks whether the video is made for kids. · X is 20 characters over, so this will not post there. · then: Press Edit to change it. — TikTok: Builtiz schedules a TikTok post only from the post itself, where TikTok's choices and its declaration are shown. · then: Press Edit, then schedule it from there. |
| A row that cannot go yet | Choose a time for this post. · Choose where this posts. Press Edit to choose. · the API's own sentence after a refused Approve all, or: This draft changed after this page loaded. Nothing was scheduled. Press Edit to check it, then approve it again. |
| The main button | Approve all {n} (every Ready row goes) · Approve {n} (some skipped or not ready) · Approve all, quieter, when every ready row is skipped · none when nothing is ready · while waiting: Scheduling… · pressed with every Ready row skipped (counted over the Ready card, whatever waits under Needs a change): You skipped every draft. Nothing was scheduled. · With one row left to send, the card's [Approve 1] is its only Approve: the row shows none Not said while the last press's message with Undo shows, so its Undo stays |
| After Approve all | Scheduled {n} posts. · Rows a network still needs something for are left out and named after it: Left out: "{draft}". What it needs is under it. · Left out: "{a}", "{b}" and "{c}". What each needs is under it. · past three: 4 drafts were left out. What each needs is under it. · Scheduled {n} posts. 2 posts need you. · Nothing was scheduled. 1 post needs you. [Undo] (30 seconds), then, when it happened: 1 post is on hold until you reconnect its social account. · A draft scheduled before the press (another tab, an assistant after the yes), never in the Undo: 1 post was already scheduled for {Wed, Dec 9, 10:00 AM}, so nothing was changed. · 1 post was already scheduled and is on hold until you reconnect its social account, so nothing was changed. · 1 post was already posting, so nothing was changed. · 1 post was already posted, so nothing was changed. · 2 posts were already scheduled or posted, so nothing was changed for them. Open Scheduled to see them. · Its Undo, when the draft keeps posts the press did not make: Moved 1 post back from the social accounts you approved. It stays in Scheduled on the ones it had before. · a left-out account's own sentence, or: 2 social accounts were left out. Open Scheduled to see which. — a post on two social accounts counts as 1 · No answer: Builtiz did not answer. Some posts may be scheduled. Check Scheduled before you try again. |
| Delete while a press is scheduling | Builtiz is scheduling your drafts. Delete it once that ends. |
| After Undo | Moved {n} posts back. They wait here again. · Moved 2 posts back. 1 post was not fully moved back. Check its status before trying again. · Builtiz couldn't confirm the undo. Check Scheduled before trying again. |
| Time sheet for a row with no time | Choose time · [Use Sat, Dec 5, 9:00 AM] |
| Empty, more, failed | After approving the last one: You approved every draft. They are in Scheduled. [Open Scheduled] — 1 more waits. They appear here after you approve these. — Nothing waits for your approval (alone until Builtiz has read which assistants are connected, so nobody with one is told to connect one) · with no AI assistant connected: When an AI assistant writes drafts for you, they appear here. You approve them all with one press. [Connect an AI assistant] · with one: Ask Claude to draft a post. It waits here until you approve it. [New post] · with several: Ask one of your AI assistants to draft a post. It waits here until you approve it. [New post] — Builtiz couldn't load the drafts that wait for you. Nothing was changed. [Try again] |
| MCP answers | Saved the draft. Nothing was scheduled. The person approves it in Builtiz: {link} · the same, and in get_draft, when YouTube's choices are on a draft that posts to no YouTube account: YouTube's choices are saved, but this draft posts to no YouTube account. Send one in `socialAccountIds` with update_draft, or the person chooses one in Builtiz. · Saved the draft. Its scheduled post keeps its earlier words until the person presses Update post in Builtiz. · This draft changed after you read it. Nothing was saved. Read it again with get_draft and send the newest revision. · This post fits on {networks}. It is too long for {networks}. Nothing was saved. · On {address end}, a post can have {n} characters. Nothing was saved. · {n} drafts wait for approval. Nothing was scheduled. The person approves them here: {link} |
| MCP refusals | Builtiz needs you to connect this AI assistant first. Nothing was changed. Connect Builtiz in your AI assistant, then try again. · Builtiz is getting too many requests from this AI assistant. Nothing was changed. Try again in 1 minute. · The draft had no words in it. Nothing was saved. Send `text`. · 100 drafts already wait for approval in Builtiz. Nothing was saved. Ask the person to approve or delete some first: {link} · That time has passed. Nothing was saved. Send a later `publishAt`. · That time is more than a year away. Nothing was saved. Send a time within a year. · Builtiz is reading many Mastodon addresses right now. Nothing was saved. Try again in 1 minute. · Builtiz is getting too many requests right now. … (without sign-in) |
| A missing draft (routes, the web proxy, Approve all, MCP) | One sentence everywhere: Builtiz couldn't find this draft. It may have been deleted. A change adds its outcome: Nothing was scheduled. (Schedule, Approve all) · Nothing was posted. (Post now) · Nothing was saved. (a draft's words) · Nothing was changed. (anything else, and the web proxy for any change); a read adds none. |

The MCP tools' titles and descriptions are read by the assistant and shown by some hosts, so they follow these rules too; `pnpm check:copy` reads `assistant-tools.ts`, `approvals.ts`, `draft-input.ts` and `mcp-server.ts`. A Mastodon server is "a Mastodon address, or only its end" there, as on screen.

The promise in the first limit is the founder's 4 Dec decision (the yes typed in the chat counts). "goes out" is a refused word, so it ends "before it posts"; it is said the same on the permission screen, in the terms and in the MCP server's instructions.

### After a restore, and late posts (13 Dec 2026)

Builtiz says "went back to a copy of its data", never "restore" or "backup" on a screen; the email names the copy's time with its city.

| Case | Words |
|---|---|
| Paused, time ahead | Builtiz paused posting after it went back to a copy of its data. You may have changed or posted this post since. If it is still right and not on {Bluesky} yet, post it as planned. · Button: Post as planned (while sending: Scheduling…) · After: Scheduled as planned. · After, account not connected: This post is on hold until you reconnect {Bluesky}. It posts at its time only if you reconnect before then. (disconnected: until you connect {Bluesky} again … only if you connect before then.) |
| Paused, time passed | Builtiz paused posting after it went back to a copy of its data, and this post's time passed. Look for it on {Bluesky}. If it is not there, pick a time and schedule it again. · Account not connected: … If it is not there, reconnect {Bluesky}, then pick a time and schedule it again. (disconnected: connect {Bluesky} again, then …) with its Reconnect or Connect again button. The row never offers Post now or Try again, and never says "Nothing was posted": the post may be on its network. (The editor's own bar still schedules or posts the draft: that press moves the paused post aside and makes one new post.) Link where the network has one: Your posts on {X}. |
| In a list or on the Calendar | Builtiz paused posting |
| More than 24 hours late | Builtiz was more than 24 hours late with this post. Nothing was posted. Pick a time and schedule it again. |
| Not posted, and its network was still asking Builtiz to wait | Builtiz could not post this for 24 hours. {Bluesky} was still asking Builtiz to wait, so Builtiz stopped trying. Nothing was posted. Pick a time and schedule it again. · In the email, one network: Builtiz could not post 2 posts for 24 hours, because {Bluesky} was still asking it to wait. Nothing was posted. · Several networks: Builtiz could not post 3 posts for 24 hours, because their networks were still asking it to wait. (One post: its network was.) (Not "Builtiz was late", and not "kept asking": only the last try is known to have been a wait.) |
| Not posted after 24 hours of tries | Builtiz could not post this on {Mastodon} for 24 hours. Nothing was posted. Pick a time and schedule it again. (No "could not reach": a try fails for more reasons than a network that is down.) |
| An image changed or is gone | An image in this post changed or is gone. Nothing was posted. Add the image again, then schedule it again. |
| An image cannot be made small enough for the network | Builtiz couldn't make an image small enough for {Bluesky}. Nothing was posted. Use a smaller image, then schedule it again. |
| A post has more images than the network takes (a backstop) | {Bluesky} takes up to {4} images in a post. Nothing was posted. Remove some, then schedule it again. ("1 image" when the most is 1) |
| An image the network can't take (`image_refused`: refused by the network for its kind or shape, or by Builtiz's own check before the send) | {Telegram} can't take an image in this post. Nothing was posted. Change or remove the image, then schedule it again. |
| A post has images where Builtiz sends none (a backstop; every network that posts words takes images now, so it shows only for a network added without them, as YouTube, which needs a video) | Builtiz can't post images on {YouTube} yet. Nothing was posted. Remove the images, then schedule it again. · In the composer, the network's choice: Post on {YouTube} without images |
| Too many uploads open at once, on the file's row in the composer | {name} wasn't uploaded. Too many images are uploading. Try again when they finish. |
| Uploading past the most images Builtiz keeps (API) | Your account has 2,000 files or 5 GB, the most Builtiz keeps. Nothing was uploaded. Builtiz deletes a file 30 days after nothing uses it. |
| … the same, on the file's row in the composer | {name} wasn't added. Your account has 2,000 files or 5 GB, the most Builtiz keeps. Builtiz deletes a file 30 days after nothing uses it. |
| Deleting an image a draft uses | This image is on a draft. Nothing was deleted. Remove it from the draft first. |
| … one a draft deleted in the last day uses | This image is on a draft deleted in the last day, which can still be brought back. Nothing was deleted. Try again tomorrow. |
| … one a post not yet posted uses | This image is on a post that has not posted yet. Nothing was deleted. Remove it from that post first. |
| … one a post that didn't post uses | This image is on a post that didn't post. Nothing was deleted. Move that post to drafts, then remove the image there. |
| Pressed after its time | This post's time has passed. Nothing was scheduled. Pick a time and schedule it again. |
| Pressed on a post no longer paused | Builtiz no longer pauses this post. Nothing was changed. Open it to see its time. |
| Pressed on a post the plan or the network's count does not cover | The sentence Schedule gives for the same reason, with: Nothing was scheduled. |
| A paused post edited or moved by a route | Builtiz paused posting for this post. Nothing was changed. Open it to post it as planned, or schedule it again. |
| An AI assistant schedules or posts a draft whose post is paused | Builtiz paused this post after it went back to a copy of its data. Nothing was scheduled. The person can post it as planned or change it in Builtiz: {link} ("Nothing was posted." for Post now) |
| Email after a restore | Subject: Builtiz paused {2} of your posts · Builtiz is checking {3} of your posts (none paused). Ask people to check the network before releasing a paused post and leave it paused if unsure. Say "a copy" and "whose time has passed". Avoid "backup" and promises that nothing was posted twice. The body is in `apps/api/src/restore-settle.ts`. |
| Email for late posts | Subject: {3} posts were not posted · {1} post needs you to check (only posts Builtiz could not read on their network for 24 hours) · {3} posts need a check or a new time (both kinds). It names no network and links to Scheduled (Failed when every post failed). For a post Builtiz could not read it never says "Nothing was posted." Beside such posts, the ones it settled are named: "That post was not posted." · "Those posts were not posted." The body is in `apps/api/src/late-posts-email.ts`. |

### Images in the composer (13 Dec 2026)

Builtiz says "image", never "media", "attachment" or "photo", and "description" for the words that describe one. A sentence names the file ("photo.heic") while it is being added and the image's place ("Image 2") once it is on the post. A network that leaves the post out says why in its own row; Schedule still posts to the others.

| Case | Words |
|---|---|
| The buttons under the words | Add image · Emoji |
| A tile's name | Image 2 of 4, no description · Image 2 of 4, described: {the description} |
| The mark on a tile | + Description · Description (on a phone: + Describe · Described) |
| The image's own panel | Title: Image 2 of 4 · Field: Description · Hint: Say what the image shows, for people who can't see it. · Count: 120 of 2,000 (the smallest limit of the networks it goes to) · Move earlier · Move later · Remove |
| While a file is added | Getting it ready… |
| Dropping files on the words | Drop to add 1 image · Drop to add 3 images |
| A post is full | 10 of 10 images · A post holds 10 images. Remove one to add another. · Added 2. A post holds 10 images. |
| Removed | Image 2 removed. · Button: Undo |
| Said to a screen reader | photo.png added, image 3 of 3 · Image 3 moved to place 1 of 3 · Image 3 picked up. Use the arrow keys to move it, Space to put it down, Escape to put it back. · Image 3 is back in place 3. · photo.png was not added. {the reason} |
| A file Builtiz cannot open | Builtiz can't open {photo.png} as an image. Export it as a JPEG and add it again. |
| A file that did not arrive | {photo.png} wasn't uploaded. Check your connection, then try again. · {photo.png} didn't arrive. Add it again. · Buttons: Try again · Remove |
| Too large, too many pixels | The sentence names the file, the limit that applies and what to do ("Export it as a JPEG and add it again.", "Make it smaller and add it again.") |
| This copy stores no images | This copy of Builtiz isn't set up to store images. |
| A network takes fewer images | {Bluesky} posts the first 4 images · Link: Choose |
| In a network's own tab | Uses the shared words · Write a {Bluesky} version · {Bluesky} takes 4 images. The ticked ones post there. · A tick's name: Image 2, goes to {Bluesky} · On an image left out: Not on {Bluesky} |
| A network left out for its images | Builtiz can't post images on {X} yet. · On {Bluesky}, a GIF must be the only image. · Image 2's description is 40 over for {Bluesky}. · {Bluesky} takes up to 4 images in a post. · {Bluesky} is 12 characters over with images, so this will not post there. · Image 2 is too long and narrow for {Telegram}. · Fixes: Post on {X} without images · Shorten · Choose for {Bluesky} |
| The check before Schedule | 2 images have no description · Link: Add (it opens the first of them) |
| An assistant reads a draft with images | Here is the draft. It has 2 images, which only the person can add or change in Builtiz. Nothing was changed. |

### Videos in the composer (14 Dec 2026; only where this copy takes videos)

The words for images stay as they are where videos are off. Where they are on, "video" is said for a video and "file" where either is meant ("2 files, uploading"). The storage cap says "files" in both cases, since videos count in it.

| Case | Words |
|---|---|
| Labels | Add image or video · The strip: Images and videos (in a tab: Images and videos on {Bluesky}) · Video 2 of 4, no description · Video 2 of 4, described: {the description} · Video 2, goes to {Bluesky} · Remove video 2 · Next video · Its length on the tile: 0:07 |
| The video's own panel | Title: Video 2 of 4 · Hint: Say what the video shows, for people who can't see it. · Enter goes to the next video. Shift with Enter makes a new line. |
| Said to a screen reader | clip.mp4 added, video 2 of 2 · Video 2 moved to place 1 of 2 · Video 2 picked up. … · Video 2 is back in place 2. · Video 2 removed. · The arrow keys move between images and videos. … |
| Dropping files | Drop to add 1 file · Drop to add 3 files |
| While it gets ready | Getting it ready… · Under the strip: Getting a video ready can take a few minutes. Keep this tab open. |
| Added with other files | Builtiz takes images and videos here. That file was not added. · 3 files, uploading |
| Refused in the composer | {clip.avi} isn't an image or video Builtiz takes. Add a JPEG, PNG, GIF, WebP, AVIF or HEIC, or an MP4, MOV or WebM. · {big.mov} is over 1 GB. Make it smaller or shorter and add it again. · Builtiz can't open {clip.mp4} as a video. Export it as an MP4 and add it again. · {clip.mp4} is longer than 10 minutes. Make it shorter and add it again. · {clip.mp4} is shorter than 1 second. Add a longer video. · Builtiz took too long to get {clip.mp4} ready. Make it shorter or smaller and add it again. · {clip.mp4} wasn't uploaded. Builtiz takes 3 videos at a time. Try again in a few minutes. |
| A network left out for a video | Builtiz can't post videos on {Bluesky} yet. · Tag: Video · Fix: Post on {Bluesky} without the video (its images stay) |
| API refusals | This copy of Builtiz doesn't take videos yet. Nothing was uploaded. · A video can be at most 1 GB. Nothing was uploaded. · Builtiz takes 3 videos at a time. Nothing was uploaded. Try again in a few minutes. · Builtiz couldn't tell how many parts of the video were sent. Send `parts` as a whole number. Nothing was saved. · This video is on a draft. Nothing was deleted. Remove it from the draft first. (and the other "in use" sentences, with "video") |
| An assistant reads a draft with a video | Here is the draft. It has 2 images and 1 video, which only the person can add or change in Builtiz. Nothing was changed. |

### TikTok (14 Dec 2026; only where TikTok is offered)

TikTok says "private" for an account only its approved followers see, as the TikTok app does. Until TikTok approves Builtiz, posts are visible only to the person (`TIKTOK_AUDITED` off).

| Case | Words |
|---|---|
| Checking (TikTok took the post, or its answer was lost) | We don't know yet. We are checking with TikTok. TikTok can take a few minutes to process a post. |
| On hold: a choice TikTok no longer allows, or none saved (`network_choice_changed`) | This post's TikTok choices are missing or don't fit what TikTok allows for this account now. Nothing was posted. Change its TikTok choices, then schedule it again. · In a list: Check TikTok choices |
| On hold: a video longer than the account may post (`video_too_long`) | This video is longer than TikTok lets this account post. Nothing was posted. Use a shorter video, then schedule it again. · In a list: Video too long for TikTok |
| On hold: a public account before the approval (`account_not_private`) | Until TikTok approves Builtiz, Builtiz can post only to a private TikTok account. Nothing was posted. Turn on "Private account" in the TikTok app, then schedule it again. · In a list: Your TikTok account must be private |
| On hold: TikTok's posts for the day are used (`cannot_post_now`) | TikTok isn't taking more posts from this account right now. Nothing was posted. Pick a later time and schedule it again. · In a list: TikTok isn't taking posts now |
| Failed: TikTok could not use a file (`video_refused`) | TikTok couldn't use a file in this post. Nothing was posted. Change the video or images, then schedule it again. |
| Failed: TikTok could not get the files (`fetch_failed`) | TikTok couldn't get this post's video or images. Nothing was posted. Pick a time and schedule it again. |
| A post with no video or image | TikTok needs a video or images. · Add images, or leave TikTok out (until the engine sends TikTok videos). · Tag: No video or images |
| A video with images, or two videos | TikTok takes one video, or only images, in a post. · Choose one video or only images for TikTok. |

| TikTok's tab | Posts to TikTok as {nickname} · Photo title (Optional; "{n} of 90") · Who can see it: Everyone, Friends, Followers, Only you (none chosen until the person chooses) · Allow comments · Made with AI (Tick it when the post shows realistic people, places or events made or changed with AI. TikTok labels it.) · Disclose this post (Tick it when the post promotes you, a brand, a product or a service.), with Your brand (TikTok labels it Promotional content) and Branded content (TikTok labels it Paid partnership) · Under the title: The words above are the post's description. · Before TikTok's approval, the private-account line above (left out while the account itself must turn private) |
| TikTok's tab, what still stops it (and what to do, where a refusal says it) | Choose who can see it on TikTok. (Choose it in TikTok's tab, then schedule the post.) · Tick Your brand or Branded content to disclose this post. (Or turn Disclose this post off.) · TikTok doesn't allow branded content that only you can see. (Choose who else can see it, or untick Branded content.) · Under Branded content, greyed while only Only you is offered (before TikTok's approval): TikTok doesn't allow branded content that only you can see. Until TikTok approves Builtiz, only you can see its posts. · Under who can see it, while Branded content is ticked: Untick Branded content to choose Only you. · TikTok takes a photo title of up to 90 characters. (Shorten the title.) · TikTok's choices were made for another TikTok account. (Open TikTok's tab to check them for this account, then schedule the post.) · On the tab: a dot, read as "TikTok's choices need a look" |
| TikTok's tab, greyed | Comments are off for this account in TikTok. · TikTok doesn't allow branded content that only you can see. · A public account before the approval: Until TikTok approves Builtiz, Builtiz can post only to a private TikTok account. Turn on "Private account" in the TikTok app, then choose here. |
| TikTok's tab, the account can't be read | Reading your TikTok account's choices… · Builtiz couldn't read your TikTok account's choices. Try again in 1 minute. · Try again |
| TikTok's declaration (the check before Schedule and Post now, above its button; and above the bar while TikTok goes) | TikTok's row: {Only you} can see it · By posting, you agree to TikTok's Music Usage Confirmation. · With Branded content: By posting, you agree to TikTok's Branded Content Policy and Music Usage Confirmation. · "Music Usage Confirmation" and "Branded Content Policy" link to TikTok's own pages (a new tab), as TikTok's Content Sharing Guidelines write them |
| TikTok or YouTube with its own choices still to make | Left out, with the sentence of its tab (Choose who can see it on TikTok. · YouTube needs a title for the video.) · Tag: Choose · Fix: Choose for {TikTok}, which opens its tab · The bar, when it is the only network: the same sentence · Its hint under the marks: {TikTok} · choices to make |
| An account the check showed going no longer goes after the save (TikTok or YouTube the check did not show is left out instead, as it said) | Where this post goes changed while it saved. Nothing was scheduled. (Nothing was posted.) Check where it goes, then try again. |
| A TikTok draft dropped on the Calendar | Builtiz schedules a TikTok post only from the post itself, where TikTok's choices and its declaration are shown. Nothing was scheduled. Open the post in Builtiz and schedule it there. · Beside other networks: those go, and TikTok is left out with the first sentence |
| TikTok scheduled any other way (Approve all, the Calendar, an assistant) | Builtiz schedules a TikTok post only from the post itself, where TikTok's choices and its declaration are shown. · Open the post in Builtiz and schedule it there. |
| A scheduled TikTok post changed (Update post, a move to another account) | Builtiz can't change a scheduled TikTok post: TikTok asks you to agree to what it posts. · Unschedule it, change it, then schedule it again. |
| The account's choices, refused by the API | Builtiz couldn't find this social account. · TikTok ended Builtiz's sign-in. Reconnect TikTok, then choose again. · Builtiz couldn't reach TikTok to read this account's choices. Try again in 1 minute. |

Each on-hold line above, while the TikTok account needs signing in again, ends "Before that, reconnect TikTok." with a Reconnect button, or, once it is disconnected, "Before that, connect TikTok again." with a Connect again button.

Under the networks to connect, while TikTok has not approved Builtiz (the API's `privateOnly`, from `TIKTOK_AUDITED`): "Until TikTok approves Builtiz, your TikTok account must be private, and your posts from Builtiz are visible only to you. You can make a post visible to others in the TikTok app." It goes away the day `TIKTOK_AUDITED` is on. The TikTok tab says it too.

### Instagram (14 Dec 2026)

| Case | Words |
|---|---|
| Under the networks to connect, while Instagram is offered | Instagram posts only from business and creator accounts. Switching is free in the Instagram app, under Settings, then "Account type and tools". On Meta's page, pick your business portfolio, then your account. |
| Back from Meta's page, no professional account shared (`no_professional_account`) | Instagram didn't share a business or creator account, so nothing was connected. Builtiz posts only to those. In Instagram's settings, choose "Account type and tools" to switch, then try again. |
| Back from Meta's page, more than one account shared (`several_accounts`) | You shared more than one Instagram account, so nothing was connected. Try again, and pick one account. Each account is connected on its own. |
| Back from Meta's page, every account shared is connected already (`already_connected`) | The Instagram account you shared is connected already, so nothing changed. To connect another, pick it on Meta's page. |
| Under the Instagram preview, when a picture gets white bars | Instagram takes pictures from 4:5 tall to 1.91:1 wide, so white bars fill the rest. |
| Under the Instagram preview of a carousel, when a picture gets white bars | In a carousel, Instagram shows every picture at the first one's shape, so white bars fill the rest. |
| Over 30 tags or 20 @names, before Schedule | Remove 1 tag to post this on Instagram. · Remove {3} tags to post this on Instagram. · Remove 1 @name to post this on Instagram. · Remove {2} @names to post this on Instagram. |
| The same, on a social account left out | Instagram takes at most 30 tags, and this has {31}, so this will not post there. · Instagram takes at most 20 @names, and this has {21}, so this will not post there. |
| A Reel over Instagram's size, before Schedule | Instagram takes videos up to 300 MB. · Choose a smaller video for Instagram. The tag on its tile: "Too large" |
| `preview_post`, Instagram over its tags or @names | It has {31} tags, and Instagram takes 30. · It has {21} @names, and Instagram takes 20. |
| `preview_post`, what an Instagram post also needs | An Instagram post also needs photos or a video, which only the person can add in Builtiz. |

### Names, tags, bold and italic in the words (13 Dec 2026)

Builtiz says "name" for an @name and "tag" for a #tag, never "mention", "handle" or "hashtag" in a sentence (a person's handle shows as itself: @jo.bsky.social). "Bold" and "Italic" are the buttons' names; the stars are "marks".

| Case | Words |
|---|---|
| The buttons on the tools line (Telegram and Discord only) | Bold · Italic · Titles: Bold (⌘B) · Bold (Ctrl B) · Italic (⌘I) · Italic (Ctrl I) |
| The list after @ and 2 letters | Its name: People · One group per network when more than one is searched: Bluesky · Mastodon · An option: {Jo Lindqvist}, @{jo.bsky.social} · No one found |
| The list after # and one letter | Its name: Your tags · An option: #{buildinpublic} |
| Said to a screen reader once per search | 3 people on Bluesky · 1 person on Bluesky and 2 on Mastodon (one count per network, however many accounts) · No one found |
| Shared words with marks, chosen for a network that shows stars | {X} would show the stars around your bold or italic words. · Fix: Write an {X} version (its words are written without the marks) |
| API refusals | Builtiz couldn't search for this name. Nothing was changed. Send `query` with 2 to 64 characters and no @ or spaces, and `socialAccountIds` as a list. · Builtiz couldn't read `formatted`. Send `true` once Bold or Italic is used in the words, or leave it out. Nothing was saved. · Builtiz couldn't read `formattedVersions`. Send `formattedVersions` as a list of networks, like `["telegram"]`. Nothing was saved. · Builtiz has no network called "{name}". … |

### Posting from the chat (4 Dec 2026, pull request 3)

Builtiz cannot see the chat, so no answer, email or page says the person agreed; each says what Builtiz did and what is not posted yet.

| Case | Words |
|---|---|
| Scheduled | Scheduled for {Tue, Dec 8, 9:03 AM (Los Angeles time)} on {@name on Bluesky and @name on Mastodon}. The person can unschedule it in Builtiz until then. · Within the hour: Scheduled for {time} on {places}. Builtiz is emailing the person a link to undo it. The person can also unschedule it in Builtiz until then. (Email notices off: the first and last sentences only.) |
| Post now | Builtiz will post this on {places} at {2:08 PM (Los Angeles time)}. Nothing is posted yet. Builtiz is emailing the person a link to undo it, and the person can also unschedule it in Builtiz until then: {link} ("is emailing", never "emailed": the answer is written before the send) · Email notices off: Builtiz will post this on {places} at {time}. Nothing is posted yet. The person can unschedule it in Builtiz until then: {link} |
| On hold, left out | Nothing is scheduled to post yet. (when every post is on hold) · The plan's settle yielded to another change, so the plan's cover is not known: never "Scheduled": Builtiz is still checking the person's plan for this post on {@name on Bluesky}. Its time is {time}. It waits on hold if the plan does not cover it. Read it with get_post before you tell the person it is scheduled. The person can unschedule it in Builtiz until then: {link} · Held for the plan, said after the settle so the assistant tells the person: The post for {@name on Bluesky} is on hold, because the person's plan does not cover it in its month. Builtiz posts it at its time if the plan covers it by then. Tell the person they can change its time or move it to drafts in Builtiz: {link} · The post for {@name on Bluesky} is on hold, because Bluesky needs reconnecting. It posts at its time only if the person reconnects it first: {link} · a network's own left-out sentence |
| Unscheduled | Unscheduled the post on {place}. Nothing will post there. It is still scheduled on {places}. Its draft is in Builtiz: {link} |
| Refusals | {Name} can only write drafts. Nothing was scheduled. The person can schedule the draft in Builtiz: {link} · {Name} may not post to {@name on Mastodon}. Nothing was scheduled. The person can allow it in Builtiz, in Settings, under AI assistants: {link} · The person's AI assistants have scheduled 10 posts today, the most Builtiz allows in one day. Nothing was scheduled. The limit resets tomorrow. The person can schedule it in Builtiz: {link} · That time is less than 5 minutes away. Nothing was scheduled. Send a later `publishAt`, or use post_now. It waits 5 minutes, and the person can undo it until then. · This draft is already scheduled for {time} on {places}. Nothing else was scheduled. … · This post was moved back to drafts in Builtiz after you asked for it. Nothing was scheduled. If the person wants it again, they can schedule it in Builtiz: {link} · This draft has no social account to post to. Nothing was scheduled. Send `socialAccountIds` from list_social_accounts. · Builtiz couldn't confirm whether this worked. Check with list_drafts or list_posts before you try again, or the person can check in Builtiz. (a tool that changes something failed: it may have happened before the failure) · Builtiz couldn't answer this right now. Nothing was changed. Try again in 1 minute. (a tool that only reads failed) · You already asked for this, and Builtiz did it. Nothing else was scheduled. Its post may be posting or posted now: read it with get_draft, or the person can see it in Builtiz: {link} |
| Step-up (403), and the same in a tool | This AI assistant was connected before it was allowed to schedule and post. Nothing was changed. Connect Builtiz again in your AI assistant to use the new permission. |
| Email: a post within the hour | As Post now's, with the same subject · Body starts: An AI assistant asked Builtiz to schedule this. Nothing is posted yet. Builtiz will post it at {time} on {places}. |
| Email: Post now | Subject: An AI assistant will post for you soon (every account on hold: An AI assistant asked to post for you; held for the plan, never "reconnect": It is on hold on {place}, because your plan does not cover it in its month. Builtiz posts it at {time} if your plan covers it by then. … If you do nothing, it posts only if your plan covers it by then.; otherwise the body then says it posts only if you reconnect first, and closes: If you do nothing and do not reconnect, it does not post.) · Body: An AI assistant asked Builtiz to post this now. Nothing is posted yet. Builtiz will post it at {Tue, Dec 8, 2:08 PM (Los Angeles time)} on {places}. (On {place} it is on hold until you reconnect. It posts there at its time only if you reconnect first.) / To stop it, open the Undo page before then and press Undo. You don't need to sign in, and it works once: [Open the Undo page] / If you did not say yes to this in the chat, press Undo. Then disconnect the assistant in Settings, under AI assistants: [Open AI assistants] / If you do nothing, it posts at {time}. / Assistant: {name} / The words: … (Some networks post their own words. Builtiz shows them in the post.) The links come before the post's words, which come from outside |
| Email: Post now, and the post changed while Builtiz checked it | Subject: An AI assistant asked to post for you · Body: An AI assistant asked Builtiz to post for you. The post changed while Builtiz was checking it. A post is still waiting. / To stop any posts still waiting from this request, open the Undo page and press Undo. You don't need to sign in, and it works once: [Open the Undo page] / then as above, with no time and no words, since both may be old |
| Undo page | Stop this post? · An AI assistant asked Builtiz to post the words in your email. Press Undo to move them back to your drafts, so they do not post. [Undo] (Undoing…) — Stopped · Nothing was posted. The post is back in your drafts. (nothing left to move: Nothing was moved. The post was already back in your drafts, or changed in Builtiz.) — Partly stopped · Builtiz stopped this post on 1 social account. On 2 social accounts it had already started, so Builtiz could not stop it there. Open Builtiz to see where it posted. (a post still being checked, said apart: On 1 social account Builtiz is still checking whether it posted, so it was not moved.) — Too late to stop it · Builtiz had already started posting it. Nothing was moved back. Open Builtiz to see where it posted. — Still checking (every post left still being checked) · Builtiz is still checking whether this post was posted, so nothing was moved back. Open Builtiz in 15 minutes to see what happened. (With any post still being checked, the closing sentence is: Open Builtiz to see what happened.) — This link was already used · If you pressed Undo before, Builtiz got it. Open Builtiz to check the post. — This link has ended · Nothing was changed. Open Builtiz to see the post. — This link can't be used · … — Builtiz did not answer · Builtiz didn't answer, so it isn't known yet whether the post was stopped. Try again. [Try again] — always [Open Builtiz]. Without JavaScript: This page needs JavaScript. You can also unschedule the post in Builtiz. |
| "Scheduled by" | Scheduled by {name} (the post list, a wide Calendar card, the open post once for the whole post and in its bar; said to screen readers on a narrow card) |
| Settings | Under the list, once: Your AI assistants scheduled 3 of 10 posts today. (at 10: … The limit resets tomorrow. You can still schedule posts yourself.) · Under it, a switch: Email me before an AI assistant posts / Before an AI assistant posts now or within the hour, Builtiz emails you a link to undo it. · Saved. Builtiz emails you before an AI assistant posts. · Saved. Builtiz won't email you before an AI assistant posts. You can still unschedule its posts in Builtiz. · On a row: {Name} can't post to 1 social account you chose, because it is disconnected. Connect it again in Social accounts, and {name} may post there again. · 1 social account you chose for {name} needs reconnecting in Social accounts. Posts from {name} there wait on hold, and post at their time only if you reconnect first. |
| Permission screen limits | … · Your AI assistants together can make up to 10 scheduling or posting requests a day. |

### YouTube in the MCP tools (14 Dec 2026)

An assistant may send a YouTube post's title, who can see it and made with AI (`youtube` in create_draft and update_draft). The video and the made for kids answer are the person's alone (YouTube's own rule, `details.ts`): the tools say who does each step, and never let an assistant set or erase the answer.

| Case | Words |
|---|---|
| get_draft, what is missing (after any images line) | YouTube still needs a title for the video and who can see it. Send them in `youtube` with update_draft. (one: "a title for the video" or "who can see the video", "Send it …") · YouTube still needs a video and an answer to made for kids. The person adds them in Builtiz. (video only: The person adds it in Builtiz. · the answer only: The person answers it in Builtiz.) · A title the person wrote that YouTube would refuse: the composer's sentence, then: Send a new `videoTitle` with update_draft. |
| Refused while saving (nothing saved) | Only the person can answer whether a YouTube video is made for kids. Nothing was saved. Send `youtube` without `madeForKids`. The person answers it in Builtiz. · Builtiz couldn't read who can see the YouTube video. Nothing was saved. Send `visibility` as `public`, `unlisted` or `private`. · YouTube takes a title of up to 100 characters. Nothing was saved. Send a shorter `videoTitle`. · YouTube doesn't take < or > in a title. Nothing was saved. Send a `videoTitle` without them. · Builtiz couldn't read the YouTube title. Nothing was saved. Send `videoTitle` as plain text. |
| schedule_post and post_now refused ("Nothing was posted." for post_now) | YouTube needs a video. Nothing was scheduled. Only the person can add it, in Builtiz: {link} · YouTube asks whether the video is made for kids. Nothing was scheduled. Only the person can answer it, in Builtiz: {link} · YouTube needs a title for the video. (or: Choose who can see the video on YouTube.) Nothing was scheduled. Send `videoTitle` and `visibility` in `youtube` with update_draft, and show the person the new revision. · A title too long, or with < or >: the composer's sentence, then: Send a shorter `videoTitle` … · Remove them from `videoTitle` … |
| preview_post, YouTube's row | `alsoNeeds`: A YouTube post also needs a video, which only the person can add in Builtiz, and a title. · With < or >: YouTube doesn't take < in a description. Remove it to post there. (Schedule's own sentence) |

Approvals shows a draft's YouTube choices under its words, only when the draft posts to a YouTube account, so Approve all never posts a title or who can watch the person did not read: On YouTube / Title: {title} (or: not chosen yet) / Who can watch: {the composer's label} (or: not chosen yet) / Made for kids: yes, no (or: not answered yet) / Made with AI: yes (only when set).

`youtube: null` in update_draft removes the title, who can see it and made with AI; a made for kids answer the person gave stays. schedule_post and post_now tell the assistant to show the person the video's title and who can see it before the yes (YouTube Developer Policies III.E.1).

## Before you open a pull request

- New or changed words pass `pnpm check:copy` and use the glossary words.
- A message about a post has an outcome sentence and a next step.
- Read it once as someone who learned English at school, on a phone.

Builtiz has no message catalogue yet. The localization design will add one. Until then, `pnpm check:copy` checks text where it is written: in components under `apps/web` (text, text attributes, a question's `q` and this repo's other word props: `caption`, `legend`, `hint`, `what`, `waitingWords`, `showLabel`; and words in braces, both sides of a choice and behind `as` included; strings joined with `+` are not read), sentences in `apps/web/lib`, and API errors, emails (with their subjects, buttons and links) and controllers under `apps/api/src`. An email is a file whose name holds "email", "mailer" or "reminder", or a function whose name ends in "Email". Once the catalogue exists, every word a person sees moves into it as a whole sentence with placeholders, and text written in code fails the check.

## Words the copy check refuses

The check reads this block. One line per word: the word, what to say instead, and optionally the catalogue key prefixes where it is allowed. `*` matches any ending. A word in capitals is matched with its case. Until the catalogue exists, API error text counts as the key `api.errors` and component text as `web`.

```copy-banned
# Internal words
target* | your post on X
held | on hold
unconfirmed | Checking
claim* | Is this true? (or never shown)
idempoten* | never shown | api.
token* | access | selfhost., telegram., site.legal., site.networks.
OAuth | Sign in with X
PKCE | never shown
scope* | access
webhook* | never shown | selfhost.
queue* | Scheduled
job | never shown
jobs | never shown
worker* | Builtiz
sweeper | never shown
attempt* | try
outcome* | result
connector* | What X accepts | site.assistants.
slot* | posting time
digest* | daily drafts email, weekly summary
brief | never shown
angle | focus
preset* | style
look-back | How far back to read
lookback | How far back to read
significan* | what becomes a draft
runway | posts scheduled until (date)
allowance | limit
quota* | limit
unit | draft
units | drafts
usage counter* | limit
record key | never shown
DID | never shown
PDS | never shown
payload | never shown
endpoint* | never shown | api., settings.apiKeys.
pooler | never shown
Postgres | never shown | selfhost.
database | never shown | selfhost.
server* | Builtiz | selfhost., settings.assistants., site.assistants.
session* | signed-in device
sync* | save
cache* | never shown
polling | never shown
installation* | the Builtiz app on GitHub
provider* | name it: X, LinkedIn
platform* | network
integration* | social account
channel* | X account, social account | telegram., site.legal., site.networks.
bot | Telegram account | telegram., site.legal., site.networks.
bots | Telegram accounts | telegram., site.legal., site.networks.
BotFather | never shown | telegram., site.legal., site.networks.
admin* | never shown | telegram., site.legal., site.networks., site.assistants.
callback* | X's own label | settings.ownXApp.
tier | X Premium
facet* | link preview
link card* | link preview
hashtag* | tag | site.networks., site.tools.
mention* | @name | site.networks., site.tools.
alt text | image description
grapheme* | characters
not sent | Nothing was posted.
rejected | refused
unknown | We don't know yet
pending | waiting
release job | never shown
late drain | never shown
re-spac* | new times
summary call | never shown
# Codes, services and models
HTTP | never shown
429 | never shown
5xx | never shown
4xx | never shown
rate limit* | limit
error code* | Reference | help.report.
request ID* | Reference | help.report.
Ref | Reference
Render | never shown | settings.privacy., site.legal.
Vercel | never shown | settings.privacy., site.legal.
Supabase | never shown | settings.privacy., site.legal.
pg-boss | never shown
Claude | the assistant's name, from a placeholder | settings.assistants., consent., site.assistants.
model* | Builtiz | settings.privacy.
overloaded | not available right now
MCP | AI assistant | settings.assistants., site.assistants.
agent* | AI assistant | settings.assistants., site.assistants.
API | your own scripts | settings.apiKeys., activity., origin., email.security., api., help.
UTC | the city's time
# Words with a plainer twin
publish* | post
go out | post
goes out | posts
went out | was posted
gone out | posted
going out | posting
go live | post
live | posted, on X
go through | worked, failed
went through | worked
retry* | Try again
dismiss* | Hide
revoke* | Delete key, Disconnect
verif* | confirm
submit | name the action
discard* | Delete
on our side | at Builtiz
caught up | Nothing to review
all clear | Nothing to review
give back | did not count
given back | did not count
swap | replace
midnight | the time, or the hours left
noon | 12:00 PM
working day | business day
# Words a payment partner refuses a product for (Public pages)
growth | say what Builtiz does
viral | say what Builtiz does
engagement | say what Builtiz does
boost* | say what Builtiz does
followers | the people who read your posts
autopilot | Builtiz posts at your time, after your yes
guarantee* | say what Builtiz does
# Words that blame, oversell or say nothing
supercharge* | say what Builtiz does
unlock* | say what the person can do now
elevate* | say what changes
empower* | say what the person can do
effortless* | say how many steps
delve* | look at
leverage* | use
streamline* | say what is shorter now
automation | say what Builtiz does, and that it waits for your yes
automated | posted at your time, after your yes | site.legal.
best time to post | your next open time
oops
uh-oh
something went wrong | say what happened
error | say what happened | help.report.
invalid | say what is wrong
successfully
simply
just
easy
easily
seamless*
magic*
unfortunately
are you sure | name the action
# US spelling
cancelled | canceled
cancelling | canceling
labelled | labeled
colour* | color
behaviour* | behavior
recognis* | recognize
organis* | organize
licence | license
```
