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
| `secondary`, `accent` | `#F2F3F7`, `#E7E9F0` | Quiet buttons, hover |
| `posted` | `#E5F5EC` / `#1E6B45` | State: posted |
| `scheduled` | `#EDECFF` / `#4A42B0` | State: scheduled |
| `needs-you` | `#FFF1E6` / `#8A4A12` | State: a draft, or something only the person can settle |
| `not-posted` | `#FDECEE` / `#A3222F` | State: not posted, not saved, and buttons that delete |
| Radius | 10px controls, 14px top bar, 16px cards | |
| Shadow | `0 1px 2px rgba(27,29,34,0.05)` | Cards only |
| Type | Schibsted Grotesk; `text-body` 13px, `text-lead` 15px, `text-title` 17px | Served from the app itself |
| Sizes | `max-w-column` 680px, `w-menu` 212px, `w-list` 320px, `min-h-pane-header` 52px | A screen uses a named size, not a one-off pixel value |
| Theme | Light only | Airy was designed as a light look. A dark one is an open decision, not built |

State is always a pastel pair plus words. Color alone never carries meaning.

Measured contrast (20 Nov, WCAG formula): text on white 16.9 to 1, secondary text 8.1 (7.3 on grey), quiet text 5.2 (4.7 on grey), white on the blue button 5.2, links 5.2, and the four state pairs between 5.7 and 6.7. All pass 4.5. Two things are below 3 to 1 on purpose and never carry meaning alone: the small peach dot beside "Saving…", and the edge of the search field, which is marked by its icon and its words.

## Product components

| Component | File | Use it for |
| --- | --- | --- |
| `SideMenu` | `side-menu.tsx` | The menu: places only. A row across the top on a narrow window |
| `WriteFrame` | `write-frame.tsx` | The two panes of Write. The pattern for any later place with a list and an open item |
| `TopBar` | `top-bar.tsx` | The white bar on a screen with one pane: the place's name and its one main action. A place with two panes (Write) has none: each pane has its own strip at the top |
| `Section`, `SectionHeader`, `SectionBody`, `SectionFooter` | `section.tsx` | Every white card |
| `EmptyState` | `empty-state.tsx` | Nothing here yet, loading, or could not load: a heading, a sentence, one way forward |
| `Notice` | `notice.tsx` | A message that needs the person, with the buttons that act on it |
| Toast (`sonner`) | `ui/sonner.tsx` | One sentence and one action, such as "Draft deleted." with "Undo" |
| `Skeleton` | `ui/skeleton.tsx` | Loading, in the shape of what is coming |
| `PostEditor` | `post-editor.tsx` | Wherever a post's text is written |
| `NotReady` | `not-ready.tsx` | A menu item whose screen is not built yet |
| `Badge` (`posted`, `scheduled`, `needs-you`, `not-posted`) | `ui/badge.tsx` | Every state label |
| `DropdownMenu` | `ui/dropdown-menu.tsx` | The "…" menu on a row |
| `Button` (`default`, `secondary`, `outline`, `destructive`) | `ui/button.tsx` | `default` is the blue main action. `secondary` is every other button. `outline` sits on a colored notice. `destructive` deletes |

## The post editor

Posts are plain text: X, LinkedIn and Bluesky take no bold or italic, so the editor offers none and what is typed is what posts. The stored text is a plain string.

The editor is Lexical in plain-text mode. It adds marking, not formatting: links and hashtags are shown as a network shows them, and text past the limit is marked so the person sees what to cut. It grows with the text. Later pieces (a network's own counting rules, mentions, numbered sources from AI drafting, threads) are added to this one component, so every place a post is written gets them.

## How Builtiz screens behave

Taken on 20 Nov 2026 from a study of 18 screens in the best writing and scheduling tools (Typefully, Buffer, Substack, Linear, Coda, X), and applied to the composer and the list of drafts first. Later screens follow the same rules.

- **Writing has no boxes.** Where a person writes, the text sits on the page: a large title with no border, then the text. No field outlines and no visible "Title" or "Text" labels (the labels stay for screen readers). One calm column, about 680 pixels wide.
- **Feedback sits where the eyes are.** The character count is right under the text, quiet until the limit is passed. Then it turns into a peach badge that says how many to cut, and the text past the limit is marked.
- **Saving is quiet.** A small dot and one word at the top of the draft's pane: "Saved", "Saving…", "Not saved yet". It is seen, not read aloud, because it changes at every pause. A notice appears, and is read aloud, only when the person must act.
- **The menu holds places, never the person's content.** It is the same on every screen and for every account, so it can be used without looking: Write, Approvals, This week, Social accounts. A place may show a small count. A person's own things (drafts, posts, accounts) are never listed in it: with 200 of them the menu would be a different menu for everyone, and it would move while they work.
- **The things you work on are one click away, inside their place.** A place with many items shows two panes on a wide window: the list stays on the left, the open item is on the right. The list has its own scroll and search, so it works with 5 items or 200. On a narrow window there is one pane at a time, with a way back.
- **A long list comes in pages and groups.** 50 rows at a time with "Show more drafts", under the headings Today, This week and Older.
- **A row says what and when, and holds its actions.** A list row shows the title, how long ago it was edited ("2 hours ago", which needs no time zone), the start of the text, and a "…" menu for its actions.
- **One main action.** One blue button on a screen. Everything else is quiet.
- **Undo, not a question.** An action that can be undone happens at once, with one sentence and "Undo" for 10 seconds. A dialog is only for what truly cannot be undone; none exists yet, and the first one is added as a shared component (`pnpm dlx shadcn@latest add alert-dialog`) with a question that names the action and two buttons that name what they do.
- **A first visit is never empty.** With nothing yet, the screen opens ready to start: Write opens a blank draft with the cursor in it.
- **A list is one stop for the keyboard.** Tab enters a list once; arrow keys, Home and End move inside it. The fields of a boxless page show focus with a line at their left.
- **Loading keeps the shape.** While something loads, grey shapes stand where the content will be, so nothing jumps. A thing opened before shows at once.
- **When a third pane opens, the list folds.** Menu, list, text and a preview do not fit at 1280 pixels. A later preview is a panel the person opens, and the list pane folds away while it is open.
- **Motion is small.** 120 to 200 ms, on color and opacity only, and none for a person who asked for less motion.
- **Search looks everywhere it says.** A search field looks through the whole thing (every title and all of the text), on the API, never only through what is on screen. No result says so and offers "Clear search".
- **No shortcut until it can be changed.** A single letter fires by accident for people who use voice or switch input, and a letter with Alt or Option is how many keyboards type a character (Option+N is ñ on a Mac). A shortcut is added only together with a setting to change it or turn it off, and it is then shown next to its action.

## Adding a piece

1. Check the tables above. Use what exists.
2. A new base component: `pnpm dlx shadcn@latest add <name>` in `apps/web`, then tune it to the tokens.
3. A new product component: put it in `apps/web/components/`, build it from base components and tokens, and add a row here.
4. Words follow `docs/ui-copy.md`. Keyboard focus is visible, it works at 375 pixels wide, and reduced motion is respected.
