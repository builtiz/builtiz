---
version: 1
slug: "app-site-site-page-tsx"
primary_target: "app/(site)/site/page.tsx"
related_targets: []
---

# Landing (builtiz.com `/`)

Scope: the public home page. Mode: Persuade. World: the app's own (Airy, `docs/design-system.md`), at marketing scale.

Audience: solo builders who shipped something and must post about it on several networks. Job: understand in seconds that Builtiz shapes one post for each network, try it, leave an email for launch. Action before launch: "Email me at launch" (email only). Proof: the product itself, live; no testimonials, numbers or logos. Constraints: no personal name; only true claims, from `lib/site-claims.ts`; words per `docs/ui-copy.md`.

## Direction contract

THESIS: The page is a working instrument, not a pitch: the visitor types a post and watches it land on each network, annotated with what that network does to it. It refuses the centred headline over three feature cards and the screenshot-in-a-browser-frame hero.

OWN-WORLD: Airy: #F2F3F7 canvas, white 16–20px cards, one #2563EB action, pastel state pairs (posted green, scheduled lilac, over rose). Schibsted Grotesk 800 at 64px display, tight tracking. Network marks in their own colours. Dashed #8B90A0 leader lines from the typed post to each network card; pill annotations ("Bluesky · fits, 88 left", "LinkedIn · folds after 210", "X · 9 over") in ink with a state dot.

STORY: Read the headline; see a real post already shaped three ways; type your own and see every card change at once; scroll to how scheduling works and "It posts once."; leave an email.

FIRST VIEWPORT (1440x900): bar with mark, How it works, Pricing (when it exists), Sign in, and the blue "Email me at launch". Left column (520px): headline in two lines, one-sentence lede, the editable post box with a blue focus ring and the live count line, "No account needed. Nothing you type here is kept." Right column: three network cards stacked, each with a leader line from the box and an annotation pill; cards for networks not live are marked "soon". Phone (375): headline, box, then the cards stacked under it, one annotation each, the bar keeping the mark and the launch button.

FORM: chosen structure 2 of the dealt three (B, "Type and see"), ranked 5th of 7 grounded structures; seed:50a28913d47705eb.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Built 26 Nov 2026: where the build differs from the contract, and why

- Headline in three lines, not two: at 64 px "Write once, shaped for" is about 700 px wide, wider than the 480 px writing column the box needs beside the cards.
- One card per network that is live or in `BUILT_NOT_OPEN` (`lib/site-demo.ts`): Bluesky and LinkedIn as of 26 Nov. The registry holds five networks; X, Mastodon and Threads join when built, and a page never draws a network's limits by hand. A fifth network joins the same column; at five the cards stay full width on a phone and the column scrolls with the page.
- No link card in the demo: the link-preview call needs a signed-in person, and the demo makes no request.
- Notes say their unit ("3 characters over") for a visitor who has not met the app.
- A network in `BUILT_NOT_OPEN` is marked "Soon in Builtiz" under its card, not on its corner, so the pair never runs off a 320 px screen (none since LinkedIn went live, 26 Nov).
