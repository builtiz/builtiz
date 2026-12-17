---
name: Builtiz public pages
description: The app's Airy look at marketing scale. Light grey canvas, white cards, one orange action, pastel state pairs.
colors:
  primary: "#ff4f00"
  primary-foreground: "#111111"
  link: "#c23800"
  background: "#f2f3f7"
  card: "#ffffff"
  foreground: "#1b1d22"
  ink-secondary: "#4b505c"
  muted-foreground: "#676c7c"
  accent: "#e7e9f0"
  border: "#eef0f4"
  input-edge: "#8b90a0"
  posted: "#e5f5ec"
  posted-foreground: "#1e6b45"
  scheduled: "#edecff"
  scheduled-foreground: "#4a42b0"
  not-posted: "#fdecee"
  not-posted-foreground: "#a3222f"
typography:
  landing:
    fontFamily: "Fredoka, Figtree, system-ui, sans-serif"
    fontSize: "4rem"
    fontWeight: 600
    lineHeight: "4.125rem"
    letterSpacing: "-0.035em"
  landing-phone:
    fontFamily: "Fredoka, Figtree, system-ui, sans-serif"
    fontSize: "2.5rem"
    fontWeight: 600
    lineHeight: "2.75rem"
    letterSpacing: "-0.03em"
  statement:
    fontFamily: "Fredoka, Figtree, system-ui, sans-serif"
    fontSize: "2.25rem"
    fontWeight: 600
    lineHeight: "2.75rem"
    letterSpacing: "-0.02em"
  promise:
    fontFamily: "Fredoka, Figtree, system-ui, sans-serif"
    fontSize: "1.625rem"
    fontWeight: 600
    lineHeight: "2.25rem"
    letterSpacing: "-0.015em"
  display:
    fontFamily: "Fredoka, Figtree, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: "2rem"
    letterSpacing: "-0.02em"
  step:
    fontFamily: "Fredoka, Figtree, system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 600
    lineHeight: "2rem"
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 400
    lineHeight: "1.75rem"
  lead:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "0.9375rem"
  body:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.45
  xs:
    fontFamily: "Figtree, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: "1rem"
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "14px"
  2xl: "16px"
  panel: "20px"
  full: "9999px"
spacing:
  gutter: "16px"
  gutter-wide: "24px"
  section-phone: "64px"
  section: "96px"
components:
  button-hero:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    typography: "{typography.lead}"
    rounded: "{rounded.xl}"
    padding: "0 20px"
    height: "48px"
  button-bar:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    typography: "{typography.lead}"
    rounded: "{rounded.lg}"
    padding: "0 16px"
    height: "40px"
  button-bar-quiet:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    typography: "{typography.lead}"
    rounded: "{rounded.lg}"
    padding: "0 16px"
    height: "40px"
  bar-link:
    textColor: "{colors.ink-secondary}"
    typography: "{typography.lead}"
    rounded: "{rounded.lg}"
    padding: "0 12px"
    height: "44px"
  bar-link-hover:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.foreground}"
  field-email:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    typography: "{typography.title}"
    rounded: "{rounded.xl}"
    padding: "0 16px"
    height: "48px"
  write-box:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    typography: "{typography.title}"
    rounded: "{rounded.panel}"
    padding: "24px 28px 16px"
  note-pill:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    typography: "{typography.body}"
    rounded: "{rounded.full}"
    padding: "4px 12px 4px 10px"
  network-card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    typography: "{typography.lead}"
    rounded: "{rounded.2xl}"
    padding: "24px"
  panel:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.panel}"
    padding: "56px 48px"
  badge-scheduled:
    backgroundColor: "{colors.scheduled}"
    textColor: "{colors.scheduled-foreground}"
    typography: "{typography.xs}"
    rounded: "{rounded.full}"
    padding: "2px 8px"
    height: "22px"
  badge-posted:
    backgroundColor: "{colors.posted}"
    textColor: "{colors.posted-foreground}"
    typography: "{typography.xs}"
    rounded: "{rounded.full}"
    padding: "2px 8px"
    height: "22px"
  badge-failed:
    backgroundColor: "{colors.not-posted}"
    textColor: "{colors.not-posted-foreground}"
    typography: "{typography.xs}"
    rounded: "{rounded.full}"
    padding: "2px 8px"
    height: "22px"
---

# Design System: Builtiz public pages

## Overview

**Creative North Star: "Airy"**

`docs/design-system.md` is the source of truth for the whole product. This file does not replace it. It records the Airy system as the public pages use it, read from the shipped landing page on 26 Nov 2026. The token values live in `app/globals.css`. If this file and the design system disagree, the design system wins and this file is stale.

Airy is a light grey canvas, white cards, one orange for the main action, and soft pastels for state. Its three words are fast, calm, honest. The public pages keep that look and raise the scale: a 64px headline, large sentences on the canvas, and 96px between sections. They show the product as itself. The first screen is a working box to type in, with the post drawn as each network shows it.

The app's tokens that the public pages do not use are not listed here. Those are the amber "needs you" pair, the composer's rail, the bar and message shadows, and the app's pane sizes. They are in `docs/design-system.md`.

**Key Characteristics:**
- The brand's type (7 Dec 2026): Fredoka for headings and buttons, Figtree for text, IBM Plex Mono for numbers. The app keeps Schibsted Grotesk.
- Text sits on the grey canvas. Only white cards lift off it.
- One orange button in view at a time.
- State is a pastel pair plus words, never colour alone.
- Pieces of the app appear as themselves, inert, with a caption that says they are samples.
- Light only. A dark look is not built. The one dark surface is the box of a command to run in a terminal, on an assistant's page (`CopyText`'s `command`, Register 13 Dec, 1): ink with the canvas's grey for its text, never a drawn terminal.

## Colors

A cool grey canvas, near-black ink, one signal orange (the brand's accent since 7 Dec 2026), and three pastel pairs for state.

### Primary
- **Signal orange** (`primary`, #FF4F00): the main button of the page, and nothing else, save the two dots of the wordmark's i's in the bar (`components/wordmark.tsx`), which are the brand's mark, not a fill.
- **Black on orange** (`primary-foreground`, #111111): the words on the orange button, 5.7 to 1 (white would be 3.3).
- **Link** (`link`, #C23800): links in running text, and links and hashtags inside a post preview. 5.4 to 1 on white.
- **Ink** (`foreground`): the focus outline and the ring of the box to type in.

### Secondary
- **Posted green** (`posted`, `posted-foreground`): the Posted badge, the "fits" dot on a note, the thanks line under the email field.
- **Scheduled lilac** (`scheduled`, `scheduled-foreground`): the Scheduled badge and the "folds" dot on a note.
- **Not-posted rose** (`not-posted`, `not-posted-foreground`): the Failed badge, the "over" dot, the words past a network's limit, a problem under a field. The failed row of the sample list has the rose fill at 40%.

### Neutral
- **Canvas grey** (`background`): the page, and the bar that stays on top. Also the fill of the grey "Checking" badge.
- **Card white** (`card`): every card, panel, pill and field.
- **Ink** (`foreground`): headings, labels, the words of a post, the brand mark's square.
- **Secondary ink** (`ink-secondary`): reading text under a heading, bar links at rest.
- **Quiet ink** (`muted-foreground`): captions, counts, placeholder text. It passes 4.5 to 1 on the canvas.
- **Hover grey** (`accent`): the fill of a bar link on hover.
- **Hairline** (`border`): the line inside a white card, and the ring of a small badge.
- **Field edge** (`input-edge`): the edge of a field at full strength. The same grey draws the dashed lines of the demo, and at lower strength the rules between sections on the canvas.

Network marks keep their network's own colour (Bluesky #1185FE, LinkedIn #0A66C2), from `components/network-mark.tsx`. They are not palette colours and are used for nothing else.

### Named Rules
**The One Orange Button Rule.** One orange button is in view at a time. The bar's button is orange until the form's button scrolls into view, then it turns white with a grey edge. Dark orange on a link does not count as a button.

**The Pastel Pair Rule.** State is a pastel fill with its own dark text, plus the state in words. A dot of colour always has words beside it.

## Typography

**Display Font:** Fredoka 600 (with Figtree, system-ui, sans-serif): headings and buttons
**Body Font:** Figtree 400 to 700 (with system-ui, sans-serif)
**Numbers:** IBM Plex Mono 400: counts marked `data-numbers`, such as the demo's count line

All three are SIL Open Font License and served from the site's own address: Fredoka and Figtree from `app/(site)/layout.tsx`, Plex Mono from the home page only (`components/site/numbers-font.ts`), the one page with numbers, where it is preloaded. **Character:** rounded, friendly headings over a plain, open text face; numbers set like a measuring tool. Fredoka stops at 700, so every heading size reads as 600 here.

### Hierarchy
- **Display** (`landing`, 600, 64/66, -0.035em; `landing-phone` 40/44, -0.03em under 1024px): the landing page's one `h1`. It is held to about 12 characters a line.
- **Headline** (`statement`, Fredoka 600, 36/44, -0.02em from 640px; `display` 24/32 under it): a section's `h2` on Home and Pricing. A page a person reads to do something (a network, an assistant, a free tool, a legal page) uses `heading`, 28/36, from 640px. Both are defined once, in `components/site/site-pieces.tsx`. The numeral of a step has the same size in Figtree 800.
- **Statement sentence** (`statement`, Figtree 700, from 640px; `promise` 26/36, -0.015em under it): a sentence set large on the canvas, such as the promises and the demo's "Too long for…".
- **Title** (`step`, 600, 22/32, -0.01em): the heading of one step.
- **Body** (`title`, 400, 17/28): reading text on a page, in secondary ink, held to between 30rem and 38rem wide. Also the words in the box to type in, in ink. At 600 it is a question in the list of questions.
- **Label** (`lead`, 15px): button words and the email field's label at 600, bar links at 500. At 15/24 and 400 it is the words inside a network card.
- **Small** (`body`, 13px, line height 1.45): the app's default size. On the pages it is the count line, the note pills (600) and the sample list.
- **Caption** (`xs`, 12/16): captions under a picture and the network's name in a card. Nothing is smaller.

Headings balance their lines. Paragraphs wrap "pretty".

### Named Rules
**The Marketing Scale Rule.** `landing`, `statement`, `promise` and `step` belong to the public pages. The app never uses them.

**The Digits Alone Rule.** `tabular-nums` goes only on a span that holds digits alone, such as a step's numeral. In this typeface it also widens the comma and the colon, so "9:05 AM" goes without it.

## Layout

Bar, main and footer line up on one column at most 1200px wide (`max-w-site`), with 16px gutters and 24px from 640px.

Sections are stacked with one gap between them: 96px from 640px (`pb-section`), and 64px under it. Each section carries the gap below itself only, so two never meet and double it; the first section after the demo also has it above, under its rule. A section is either one column or two. Two-column sections put the heading and its sentence on the left and the content on the right from 1024px, with a 96px gap. Under 1024px everything is one column.

The first screen is two columns from 1024px. The left is the headline, one sentence, and the box to type in, at most 480px wide. The right is the demo's sentence, its pills and "See all {n} networks", then up to three network cards, stacked, 40px apart. Dashed lines run from the box to each card. Under 1024px all of it goes under the box, with one card, and the lines are not drawn.

Sections on the canvas are split by a thin rule in the field-edge grey at low strength. Lists of steps and questions use the same rule between rows.

The bar stays on top as the page scrolls, on the canvas colour, 64px tall and 72px from 640px. A link to a place on the page stops 80px below the top, clear of the bar. Under 768px the mark and "Sign in" stay visible. When available, "Start free" or "Email me at launch" sits beside "Sign in". Up to 23rem, the email button shows "Email me" and keeps its full accessible name. Its places sit in a row under it, in the bar's order, and the row scrolls away with the page. The footer holds every page as well.

Controls are at least 44px tall on a touch screen.

## Elevation & Depth

Depth is a white card on the grey canvas with a soft shadow. Text on the canvas has no shadow and no box. There are four shadows, and each has one job. Their values are in the sidecar and in `app/globals.css`.

### Shadow Vocabulary
- **Card** (`shadow-card`): a card that rests on the canvas. The footer card and the note pills.
- **Lift** (`shadow-lift`): a card that stands off the canvas. The network cards, the product picture, the sample list, the launch panel.
- **Write** (`shadow-write`): the box to type in, and nothing else. A soft ink shadow with a 1.5px ink ring at 55%, which becomes a 2px full ink ring while its text has the keyboard.
- **Main** (`shadow-main`): a soft edge of its own orange under the orange button.

### Named Rules
**The One Invitation Rule.** Only the box to type in has `shadow-write` and an ink ring at rest. It marks the one place on the page where the visitor writes.

## Shapes

Corners are round and grow with the size of the thing. Small controls are 8px to 10px. Hero controls, the 48px button and field, are 14px. Cards are 16px. A public page's large panels are 20px (`rounded-panel`): the box to type in, the product picture, the sample list, the launch panel. Pills and badges are fully round.

Edges are thin. A card on the canvas has a shadow and no border. Where an edge is needed it is a 1px ring in the field-edge grey. The lines of the demo are dashed, 1.5px, with round ends.

The brand mark is the wordmark "builtiz" (`components/wordmark.tsx`, brand direction D, 7 Dec 2026): one path from Fredoka 600, both i's dotted in `primary`, 24px tall in the bar (28px from 640px). The icon is a white "b" on ink with an orange dot (`app/icon.svg`).

## Components

### Buttons
- **Shape:** 14px corners at hero size (48px tall, 20px sides). 10px corners in the bar (40px tall, 44px on touch).
- **Primary:** orange fill, black 15px semibold words, the `shadow-main` edge.
- **Hover / Focus:** the fill goes to 90% on hover. Focus is the page's own outline, as everywhere on the site and in the app: 2px of ink with a 2px gap (`:focus-visible` in `globals.css`). A box that holds its field (the demo's box) draws it round the box (`outline-within`); no control draws a ring of its own. A press moves the button down 1px.
- **Waiting:** it dims to 60%, shows the waiting cursor, says what it is doing, and keeps the keyboard's place.
- **Quiet (the bar's button while the form is in view):** white fill, ink words, a 1px field-edge ring at 60%. The colour changes over 150ms and the width stays.

### Chips
- **Note pill:** a white pill, 32px tall, 13px semibold ink, `shadow-card` and a 1px field-edge ring. It starts with an 8px dot in the state's dark colour, then the words ("Bluesky · 3 characters over"). A pill that can be pressed (over the list, to show a network's card) stays white under the pointer while its ring darkens, and takes the hover grey while pressed; the note on a card does neither. From 640px it hangs on the top right corner of its card. On a phone it sits above the card and may wrap.
- **State badge:** the app's own badge. 22px tall, fully round, 12px semibold, in the state's pastel pair. Checking is grey.
- **"Preview only"** marks a network people can preview but cannot post to. The white pill has a hairline ring and sits below the card (24px tall) or beside the note at widths of 1024px and up (28px tall).

### Cards / Containers
- **Corner Style:** 16px for a network card and the footer. 20px for a panel.
- **Background:** white.
- **Shadow Strategy:** `shadow-lift` for cards that stand off the canvas. `shadow-card` for the footer.
- **Border:** none. The product picture has a 1px field-edge ring at 40%.
- **Internal Padding:** 20px to 24px in a network card. 40px by 24px in the launch panel, 56px by 48px from 640px.

### Inputs / Fields
- **Email field:** white, 48px tall, 14px corners, a 1px field-edge border, 17px text. It always has a visible label above it.
- **Error:** a rose border and a soft rose ring. The problem is one rose line under the form. The thanks is a green line with a tick. Both sit in a place of fixed height, so nothing moves.
- **The box to type in:** a plain text box with no edge of its own, inside the write box. Its label is visible. A hairline under the words splits off the count line and one dark orange (`link`) underlined link.

### Navigation
- **Bar:** the mark at the left leads home. Links at the right are 15px medium in secondary ink, 44px tall, with 10px corners. Hover fills the link with hover grey and turns the words to ink. Under 768px the same links sit in a row under the bar; the page the visitor is in has ink words and a 2px ink underline there. The row scrolls sideways when the links do not fit, opening on the page the visitor is in, and no link breaks across two lines. A pressed link takes the hover grey. There is no menu yet; one comes with a fifth place.
- **Footer:** one white card, a column per group under a 13px semibold heading. Links are secondary ink and underline on hover.

### The demo
The page's signature piece. Four moment chips (a release, a fix, launch day, a milestone) over a box to type in, each filling the box with a sample post; then one large sentence on how many networks the post is too long for ("Too long for {n} of {total} networks.", or "Fits on all {total} networks.", counted from the demo's networks, never typed), a note pill for each network it is too long for (the first 3, then "{n} more"), and a white line "See all {n} networks" that opens every network as a row, with a field to find one past 12. Pressing a pill or a row shows that network's card: the app's own `PreviewCard`, drawn larger, with its note pill. A phone shows one card; from 1024px up to three, the chosen one first, and a dashed line runs from the box to each. The dashes move toward the cards for one second on arrival and after each change. With reduced motion they do not move.

### The product, shown as itself
The Calendar is a real capture in a 20px panel with no window frame. The sample list of posts uses the app's own badges and marks. Both are out of the tab order. Each has one sentence for screen readers and a visible caption that says the posts are samples.

## Do's and Don'ts

### Do:
- **Do** read `docs/design-system.md` first. Add a new piece or token there, then use it here.
- **Do** build a page from the shared components and the tokens in `app/globals.css`.
- **Do** keep one orange button in view. Mark a page's main button with `data-main` so the bar's button turns quiet.
- **Do** set large sentences on the canvas with no box, and put only working things in white cards.
- **Do** say a state in words beside its colour.
- **Do** show the app as itself: real pieces, inert, with a caption that says "sample".
- **Do** keep every control at least 44px tall on touch, and keep the 2px ink focus outline.
- **Do** stop all movement for a person who asked for less motion.

### Don't:
- **Don't** use anything in "What Builtiz never looks like" (`docs/design-system.md`): it holds the full list for the app and the site, and wins over this file.
- **Don't** use `landing`, `statement`, `promise`, `step` or `rounded-panel` inside the app.
- **Don't** give anything but the box to type in `shadow-write`.
- **Don't** put a window frame around a capture of the app on a public page.
- **Don't** style for a dark setting. Airy is built light only, and a dark look is an open decision in `docs/design-system.md`.
- **Don't** use a network's colour for anything but that network's mark.
- **Don't** set text smaller than 12px.
- **Don't** let colour alone carry a meaning.
