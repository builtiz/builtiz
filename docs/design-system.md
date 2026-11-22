# Design system: how every screen is built

As of 20 Nov 2026. Builtiz should feel like one product. That comes from one rule: **a screen is built only from the pieces below.** A screen never writes its own colors, shadows or button styles. If a screen needs something new, the piece is added here first and then used.

The look is "Airy" (decided 19 Nov): a light grey canvas, white cards, one blue for the main action, and soft pastels for state. Three words: fast, calm, honest.

## The layers

| Layer | Where | What it is |
| --- | --- | --- |
| Tokens | `apps/web/app/globals.css` | Every color, radius and shadow, named once. Tailwind reads them, so a class like `bg-card` or `text-needs-you-foreground` is a token |
| Base components | `apps/web/components/ui/` | Buttons, fields, badges, dialogs. They come from shadcn/ui (built on Radix, which handles the keyboard, focus and screen readers) and are tuned to the tokens. The code is in this repo and is ours to change |
| Product components | `apps/web/components/` | The pieces a Builtiz screen is made of. They carry the product's rules, such as the wording pattern of a confirmation |
| Screens | `apps/web/app/` | Arrange product components. No styling decisions of their own |

Chosen 20 Nov 2026, with the reasons: Tailwind 4 for styling, shadcn/ui on Radix for base components, Lexical for the post editor. All are MIT, ISC or Apache licensed, which fits AGPL-3.0.

## Tokens

| Token | Value | Use |
| --- | --- | --- |
| `background` | `#F2F3F7` | The canvas behind everything |
| `card` | `#FFFFFF` | Section cards, the top bar, fields |
| `foreground`, `ink-secondary`, `muted-foreground` | `#1B1D22`, `#4B505C`, `#676C7C` | Text, secondary text, quiet text. Quiet text was `#6B7080` in the 19 Nov direction; measured at 4.45 to 1 on the canvas, it was darkened a touch to pass 4.5 |
| `primary` | `#2563EB` | The main action of a screen. One blue button per screen |
| `secondary`, `accent` | `#F2F3F7`, `#E7E9F0` | Quiet buttons, hover, and the grey of plain news (`Notice tone="note"`) |
| `input-edge` | `#8B90A0` | The edge of a field: 3.3 to 1 on white, so a field can be found without its label |
| `posted` | `#E5F5EC` / `#1E6B45` | State: posted |
| `scheduled` | `#EDECFF` / `#4A42B0` | State: scheduled |
| `needs-you` | `#FFF1E6` / `#8A4A12` | State: a draft, or something only the person can settle |
| `not-posted` | `#FDECEE` / `#A3222F` | State: not posted, not saved, and buttons that delete |
| Radius | 10px controls, 14px top bar, 16px cards | |
| Shadow | `0 1px 2px rgba(27,29,34,0.05)` | Cards only |
| Type | Schibsted Grotesk; `text-xs` 12px (marks, counts, the lines under fields), `text-body` 13px, `text-lead` 15px, `text-title` 17px | Served from the app itself |
| Sizes | `max-w-column` 680px, `max-w-card` 360px (the one card of a sign-in screen, and a dialog), `w-menu` 212px, `w-list` 320px, `w-tray` 208px (the drafts tray beside the Calendar), `max-w-sheet` 736px (a panel over a place), `max-h-pane` (a pane that stays while the page scrolls), `min-h-pane-header` 52px | A screen uses a named size, not a one-off pixel value |
| Theme | Light only | Airy was designed as a light look. A dark one is an open decision, not built. The base components' `dark:` styles apply only under a `.dark` class, which nothing sets, so a computer's own dark setting changes nothing |

State is always a pastel pair plus words. Color alone never carries meaning.

Measured contrast (20 Nov, WCAG formula): text on white 16.9 to 1, secondary text 8.1 (7.3 on grey), quiet text 5.2 (4.7 on grey), white on the blue button 5.2, links 5.2, and the four state pairs between 5.7 and 6.7. All pass 4.5. A field's edge is 3.3 to 1 (it was `#E7E9F0`, 1.2 to 1, until the 21 Nov audits). Keyboard focus is one pattern everywhere (the page's own outline, never a per-element ring): a 2px blue ring with a 2px gap, so it shows on the blue button too, and a menu's highlighted item has a blue inset ring. Two things are below 3 to 1 on purpose and never carry meaning alone: the small peach dot beside "Saving…", and the edge of the search field, which is marked by its icon and its words.

## Product components

| Component | File | Use it for |
| --- | --- | --- |
| `SideMenu` | `side-menu.tsx` | The menu: places only. A row across the top on a narrow window |
| `WriteFrame` | `write-frame.tsx` | The two panes of Write. One filter at the top of the list: Drafts, Scheduled, Posted, each with its count, and Failed while there are failed posts (two rows of two then). The choice is in the address (`/?view=scheduled`). The counts come from one light read and are kept right as posts change; a list of posts is read only when it is opened. The search field under the filter searches the list shown (drafts, or the posts' words and titles), after typing stops. The pattern for any later place with a list and an open item |
| `TopBar` | `top-bar.tsx` | The white bar on a screen with one pane: the place's name and its one main action. A place with two panes (Write) has none: each pane has its own strip at the top |
| `Section`, `SectionHeader`, `SectionBody`, `SectionFooter` | `section.tsx` | Every white card |
| `EmptyState` | `empty-state.tsx` | Nothing here yet, loading, or could not load: a heading, a sentence, one way forward |
| `Notice` | `notice.tsx` | A message that needs the person, with the buttons that act on it. Peach when the person must choose, rose when something was not saved, grey for plain news. Read at once (`role="alert"`) or, for news, when the reader is free (`role="status"`) |
| Toast (`sonner`) | `ui/sonner.tsx`, shown through `say` in `lib/toasts.ts` | One sentence and one action, such as "Draft deleted." with "Undo". A message of 2 or more sentences stays at least 10 seconds (`lib/toast-time.ts`) |
| `Skeleton` | `ui/skeleton.tsx` | Loading, in the shape of what is coming |
| `PostEditor` | `post-editor.tsx` | Wherever a post's text is written |
| `ScheduleRow` | in `composer.tsx` | When a post posts, always in view under the draft's strip: a date field and a time field in the account's zone, and one button. Under them one line: the date in words, the zone ("Times in Los Angeles"), and that it posts to the test network. A new draft starts on the next open time (worked out once, never moved under the person; or the time a suggested time asked for) and the blue button says "Schedule". A scheduled post shows its time, and one button, "Update post", puts whatever changed into the post (the words, the time, or both), blue while anything waits, with a line beside it that says what is not in the post yet. A time that cannot be used is said under the fields and the button is neutral until it is fixed. A failed post is scheduled again in the same row: one line above it says "This post failed, so nothing was posted. Pick a time and schedule it again.", the fields start on the next open time, and the blue button says "Schedule again" (no trip through Drafts; "Move to drafts" stays in the "…" menu). Leaving with words the post lacks, or with a time chosen but not applied, leaves a message that stays, with "Update post". No dialog. Rules in `lib/composer-time.ts` Beside the blue button, for a post that is not scheduled yet, a quiet "Post now": it posts 15 seconds after the press, and the message "Posting in 15 seconds." holds Undo for exactly that long. Command+Enter or Ctrl+Enter in the title or the text presses the row's main button (Schedule, Schedule again, Update post), and does nothing while that button waits or is refused; the button names it in its tooltip. After Schedule in Write the list shows Scheduled with the post selected. The message after Schedule and after Post now offers Undo and "Write another" (a new post, in Write or in the Calendar's panel) |
| `ScheduleSheet` | `schedule-sheet.tsx` (loaded on first open through `schedule-sheet-lazy.tsx`) | Change time from a list row or a Calendar card's "…" menu (the composer has its own two fields). Three quick choices with their real times, then a date and a time in 5-minute steps, in the account's zone, which it names by city. The blue button says the choice back ("Change to Sun, Nov 22, 9:00 AM"). A time that has passed is refused under the time. The chosen quick choice has a grey fill and a check mark, never colour alone. A dialog on a wide window, a sheet from the bottom on a narrow one; at most 90% of the screen high, scrolling inside. Its time rules are in `lib/schedule-times.ts` |
| `CalendarScreen` | `calendar/calendar-screen.tsx` | The Calendar place: a toolbar (Today, ‹ ›, the range in words, the view switch, the zone named and linked to Settings, the one blue "New post"), then Day, Week or Month. Every failed post of the account, whatever its date, puts one rose line on top: "Open it" for one, "See all" for more (Write, Failed). Today is a ring and bold type, the Now line is ink. Its rules are in `lib/calendar-*.ts` |
| `DayColumns` | `calendar/day-columns.tsx` | Week and Day: a column per day with posts as stacked cards in time order (no hour grid), the Now line on today, and from today on the suggested times as dashed marks and "Add post". Days stack on a narrow window |
| `MonthView` | `calendar/month-view.tsx` | Month: full weeks, up to 3 chips a day, then "+N more" (opens the day). Under 640 px a day shows dots, and the chosen day's posts show under the month |
| `PostCard`, `PostChip` | `calendar/post-card.tsx` | A post on the Calendar. Card: the time in bold with a dot in the state's colour and the network's mark at the right, then two lines of words (in a card under 112 px wide, such as a week column at 1280 px, the mark sits before the words instead, so it never hangs over the card's edge; under 160 px it gives way while "…" shows), a short note when the post needs the person or waits for its network ("Waiting for Bluesky"), and "Edited · post not updated" when its draft has words the post lacks (a pencil mark on a chip). On hover the card keeps its white and darkens its edge. The state is said in words only when it is news (Failed, Posting now, Checking, and Posted on today); otherwise it is the dot, with the word for screen readers. Chip: time and words in the state's fill, starting with the state word when it is Failed, Posting now or Checking (on a phone a failed post's dot is a diamond). Opens the post's draft; its "…" menu (seen on hover, on keyboard focus and always on touch) holds Open ("Schedule again" for a failed post), Change time, Move to drafts and, while a move's message shows, "Undo last move". A scheduled one also drags with a mouse or trackpad: after 6 px a small copy follows the pointer, the day or suggested time under it is ringed, releasing there moves it, Escape cancels (pointer events, `lib/pointer-drag.ts`; the browser's own drag never delivered a drop). A drag always answers: every card and chip can be picked up; one that cannot move (posted, posting, failed) is drawn muted with the not-allowed cursor, lights no place, and says why when it is let go; a day that has passed dims while something is dragged, and a release on it says "That day has passed. Nothing was changed."; a release outside any day says nothing. The card is the stop; its "…" is one Right arrow away (Left comes back). A day of Week or Day is one stop for the keyboard (arrow keys, Home, End inside); the month is one stop, arrow keys between days, Enter opens a day |
| `PostPanel` | `calendar/post-panel.tsx` | A post, a draft or a new post open over the Calendar in a `Sheet`, with the same composer Write uses. The address names it (`&post=` or `&new=`), so Back closes it and a reload opens it again; the Calendar behind keeps its view, date and scroll. After Schedule it closes and the new card takes the keyboard; closing puts the keyboard back on the card it was opened from |
| `PostNetwork`, `NetworkIcon` | `network-mark.tsx` | Where a post goes: the network's mark (Bluesky's butterfly, the test network's flask) and the social account's @name, or "Test network". The mark alone on a Calendar card, with the words for screen readers and on hover. The mark is drawn in the colour of the text around it. Names come from the networks' rules (`@builtiz/connectors/rules`). A new network is one row there |
| `AccountChip` | in `composer.tsx` | Above the words of the open draft: where it posts, as a chip with the network's mark and the @name. What it shows is what Schedule sends, always. "Test network" shows only when no account can be chosen (then with a "Connect Bluesky" link). Shown with one account too. With 2 or more accounts that can be chosen (connected, or needing reconnecting) it opens a small menu; an account that needs reconnecting is listed with "needs reconnecting" under its @name. Each draft keeps its own choice, and a new post starts on the one chosen last. A chosen account that needs reconnecting has a quiet line beside the chip ("Bluesky needs reconnecting. This post will wait on hold until you reconnect.") with "Reconnect", and the line under the date and time agrees. A scheduled post shows its own account, and changing it changes the post at once. A post on hold opens its chip when another account is connected: choosing one brings "Schedule again" for that account. The count under the text and the marking past the limit follow the chosen network's rules. Rules in `lib/social-accounts.ts` (`placeFor`, `chipFor`) and `lib/social-account-choice.ts` |
| `SocialAccountsScreen` | `social-accounts.tsx` | The Social accounts place: one card of rows (mark, @name in bold, the name on the network, the state), "Connect Bluesky" as the one blue button, a peach notice when scheduled posts have no social account (one button moves them), and the connect form of the app's frame (`ConnectDialog`). A row that needs reconnecting has a peach badge and "Reconnect" on the row; a disconnected one is listed while it has posts on hold, with "Connect again". Disconnect is in the row's "…" menu and asks first (`AlertDialog`), since Builtiz cannot undo it; after Escape or "Keep connected" the keyboard is back on that row's "…" button. Its words and rules are in `lib/social-accounts.ts` |
| `ConnectDialog`, `ConnectDialogHost` | `connect-dialog.tsx`, `connect-dialog-host.tsx` | The one connect form of the app, in the frame of every place: it opens over the place the person is in (`openConnectForm` in `lib/connect-form.ts`), from the banner, a post's "Reconnect" or "Connect again", and the Social accounts screen, so after a reconnect the person is still on their post. Its code loads when it first opens. To reconnect, or connect a disconnected account again, the handle is shown as text, so the form can only reconnect the account it names. A problem shows beside the field it is about. While it checks with Bluesky it cannot be closed (the X says so), and "Checking with Bluesky…" is read when the reader is free. When nothing answered it says "Builtiz could not tell if it connected." and never "Nothing was connected." |
| `ReconnectBanner` | `reconnect-banner.tsx` | Above every place in the app, except Social accounts (whose rows say it), while a social account needs reconnecting: at most 2 sentences and 1 button. "Reconnect" opens the form over the place the person is in; for several accounts "See social accounts" leads to the list. A peach `Notice`, read when the reader is free. It reads the social accounts in memory, so it costs no request per screen, and its words are in the small `lib/connect-form.ts` |
| `DraftsTray`, `DraftsSheet` | `calendar/drafts-tray.tsx` | Beside Week and Day from 1280 px: the drafts, to drag onto a day or a suggested time (one line says so). Below 1280 px the toolbar's "Drafts" opens them as a sheet, to open one and press Schedule |
| `DropDialog` | `calendar/drop-dialog.tsx` | After a draft is dropped: its words, the blue "Schedule for {time}" and "Keep as draft". The press is the approval |
| `StateBadge` | `post-state.tsx` | A post's state, everywhere: Scheduled and Posting now lilac, Posted green, Failed rose, On hold peach (it waits for the person to reconnect; a square dot on a phone's month), Checking grey (Builtiz is making sure; nothing for the person to do). A post on hold whose social account is connected again says "Needs you", in the same peach: its time passed, and only the person can pick a new one |
| `PostList` | `post-list.tsx` | The Scheduled, Posted and Failed lists of Write: the time first ("Today, 4:05 PM"), the title, the start of the text, a state badge, and a "…" menu (Change time, Move to drafts). Scheduled is grouped Today, Tomorrow, This week, Later; Posted and Failed are newest first |
| `SettingsTimeZone` | `settings-time-zone.tsx` | The account's time zone in Settings: every zone with its offset and city ("GMT−08:00 · Los Angeles (America)"), from the furthest west. Saved once the choice rests, so arrow keys through the list save once |
| `NotReady` | `not-ready.tsx` | A menu item whose screen is not built yet |
| `SessionGate` | `session-gate.tsx` | Stands in front of every place: nothing of anyone's is drawn before Builtiz knows who is asking |
| `AccountMenu` | `account-menu.tsx` | The signed-in person at the foot of the menu: their email, Settings, Sign out. The same control for everyone, so the menu stays a menu of places |
| `SignInCard`, `Field`, `PasswordInput`, `MainButton`, `CardMessage`, `NetworkButtons` | `sign-in/pieces.tsx` | The one card of a sign-in screen and what goes in it. A later form in a card (billing, a connect form) starts from these |
| `NetworkMark` | `sign-in/network-marks.tsx` | Each sign-in account's own mark in its own colors, beside its name. Decoration: the words say which it is |
| `SignInAgainDialog` | `sign-in/sign-in-again.tsx` | Over a screen when the sign-in ended while working. The first use of `Dialog` |
| `Input` | `ui/input.tsx` | Every one-line field, always with a visible label above it |
| `Dialog` | `ui/dialog.tsx` | Something the person must settle before going on, over the screen. Fades only, 150 ms, 360 px wide. Its close button is 44 px on a touch screen, and says it cannot be pressed while the dialog waits for an answer (`closeDisabled`) |
| `AlertDialog` | `ui/alert-dialog.tsx` | A question before something that cannot be undone, with two buttons that name what they do. The card's width and padding, a `text-title` question, the quiet button for staying and the rose one for going on |
| `Badge` (`posted`, `scheduled`, `needs-you`, `not-posted`) | `ui/badge.tsx` | Every state label |
| `DropdownMenu` | `ui/dropdown-menu.tsx` | The "…" menu on a row |
| `Popover` | `ui/popover.tsx` | A small panel beside the control that opened it: the Calendar title's "Go to a date" |
| `Sheet` | `ui/sheet.tsx` | A panel from the right edge, over the place it belongs to, which stays behind it as it was: for opening one item without leaving the place (a post over the Calendar). Full width on a phone. Its name and a close button stay at the top while it scrolls; Escape closes; a press on a message (a toast's Undo) does not close it. Fades only, 150 ms |
| `NativeSelect` | `ui/native-select.tsx` | A choice from a long list (the time zone): the browser's own list, dressed as a field, 44 px on a touch screen |
| `Tabs` | `ui/tabs.tsx` | Views of one place side by side (the Calendar's Day, Week, Month; Write's Drafts, Scheduled, Posted, Failed). One keyboard stop, arrow keys between tabs. The chosen tab is white on the grey track, with the card shadow. 44 px tall on a touch screen. Where a tab loads something (the Calendar's views), arrow keys only move and Enter opens (`activationMode="manual"`) |
| `Button` (`default`, `secondary`, `outline`, `destructive`) | `ui/button.tsx` | `default` is the blue main action. `secondary` is every other button. `outline` sits on a colored notice. `destructive` deletes |

## The post editor

Posts are plain text: X, LinkedIn and Bluesky take no bold or italic, so the editor offers none and what is typed is what posts. The stored text is a plain string.

The editor is Lexical in plain-text mode. It adds marking, not formatting: links and hashtags are shown as a network shows them, and text past the limit is marked so the person sees what to cut. It grows with the text. Later pieces (a network's own counting rules, mentions, numbered sources from AI drafting, threads) are added to this one component, so every place a post is written gets them.

## How Builtiz screens behave

Taken on 20 Nov 2026 from a study of 18 screens in the best writing and scheduling tools (Typefully, Buffer, Substack, Linear, Coda, X), and applied to the composer and the list of drafts first. Later screens follow the same rules.

- **Writing has no boxes.** Where a person writes, the text sits on the page: a large title with no border, then the text. No field outlines and no visible "Title" or "Text" labels (the labels stay for screen readers). One calm column, about 680 pixels wide.
- **Feedback sits where the eyes are.** The character count is right under the text, quiet until the limit is passed. Then it turns into a peach badge that says how many to cut, and the text past the limit is marked.
- **Saving is quiet.** A small dot and one word at the top of the draft's pane: "Saved", "Saving…", "Not saved yet". It is seen, not read aloud, because it changes at every pause. A notice appears, and is read aloud, only when the person must act.
- **The menu holds places, never the person's content.** It is the same on every screen and for every account, so it can be used without looking: Write, Approvals, Calendar, Social accounts. A place may show a small count. A person's own things (drafts, posts, accounts) are never listed in it: with 200 of them the menu would be a different menu for everyone, and it would move while they work.
- **The menu brings you back where you were.** Its link to a place you are not in opens that place as you left it this session: the same address (the Calendar's month and view, Write's filter and open draft) and the same scroll. Its link to the place you are in opens the place's start. One item of a place opens over the place, in a panel, when leaving would lose where you were.
- **The things you work on are one click away, inside their place.** A place with many items shows two panes on a wide window: the list stays on the left, the open item is on the right. The list has its own scroll and search, so it works with 5 items or 200. On a narrow window there is one pane at a time, with a way back.
- **A long list comes in pages and groups.** 50 rows at a time with "Show more drafts", under the headings Today, This week and Older.
- **A row says what and when, and holds its actions.** A list row shows the title, how long ago it was edited ("2 hours ago", which needs no time zone), the start of the text, and a "…" menu for its actions.
- **One main action.** One blue button on a screen. Everything else is quiet. A dialog is a screen of its own: while it is open its blue button is the one, and the screen behind is dimmed.
- **A button that waits looks like it waits.** It dims and shows the waiting cursor, and says what it is doing ("Updating…"). It refuses a second press instead of being switched off, so the keyboard keeps its place.
- **One name for starting a post: "New post",** in Write and in the Calendar.
- **Undo, not a question.** A message holds one sentence and at most two actions (Undo, and one way on such as "Write another"). An action that can be undone happens at once, with one sentence and "Undo": 30 seconds for a post (Schedule, Change time, a move, Move to drafts), 10 seconds for a deleted draft. A dialog is only for what truly cannot be undone. The first is signing out with unsaved text: the question names the action, and its two buttons name what they do ("Sign out and delete", "Stay signed in").
- **A first visit is never empty.** With nothing yet, the screen opens ready to start: Write opens a blank draft with the cursor in it.
- **A list is one stop for the keyboard.** Tab enters a list once; arrow keys, Home and End move inside it. The fields of a boxless page show focus with a line at their left.
- **Loading keeps the shape.** While something loads, grey shapes stand where the content will be, so nothing jumps. A thing opened before shows at once.
- **When a third pane opens, the list folds.** Menu, list, text and a preview do not fit at 1280 pixels. A later preview is a panel the person opens, and the list pane folds away while it is open.
- **Motion is small.** 120 to 200 ms, on color and opacity only, and none for a person who asked for less motion.
- **Search looks everywhere it says.** A search field looks through the whole thing (every title and all of the text), on the API, never only through what is on screen. No result says so and offers "Clear search".
- **No shortcut until it can be changed.** A single letter fires by accident for people who use voice or switch input, and a letter with Alt or Option is how many keyboards type a character (Option+N is ñ on a Mac). A shortcut is added only together with a setting to change it or turn it off, and it is then shown next to its action. The message area (sonner) has its own focus shortcut turned off for the same reason (its default Alt+T types a character on a Mac; F6 belongs to the browser): an Undo in a message is also in the post's own "…" menu while the message shows, and messages are reached with Tab at the end of the page. One shortcut is allowed without a setting, because it takes no typing key away: Command+Enter or Ctrl+Enter presses the composer's main button.

## Adding a piece

1. Check the tables above. Use what exists.
2. A new base component: `pnpm dlx shadcn@latest add <name>` in `apps/web`, then tune it to the tokens.
3. A new product component: put it in `apps/web/components/`, build it from base components and tokens, and add a row here.
4. Words follow `docs/ui-copy.md`. Keyboard focus is visible, it works at 375 pixels wide, and reduced motion is respected.

## Forms in a card

From a study of 76 sign-in and settings screens (20 Nov 2026), applied to the sign-in screens first:

- **One narrow card in the middle,** with the name above it and one short heading.
- **Other accounts first, then "or", then email and password.** Each button carries the account's own mark and says "Continue with …".
- **A label is always visible above its field.** Grey hint text is an example, never the label.
- **A password field can show what was typed.**
- **A problem is one message inside the form, just above its button,** read aloud, in a sentence that says what to do. The fields above it do not move. What was typed stays, except a wrong password, which is emptied and takes the cursor.
- **A field's hint is read with the field** (`aria-describedby`), and a link beside a label ("Forgot password?") comes after the field in Tab order.
- **A button that waits says what it is doing and keeps the keyboard's place:** it refuses a second press instead of being switched off, since a switched-off button sends the keyboard to the top of the page.
- **The cursor starts in the first field.**
- **While a card waits to learn what to show, grey shapes stand where the form will be.**
