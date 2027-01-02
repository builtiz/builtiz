# The web app: building a screen

This file loads when you work in `apps/web`. The order of a whole slice is in `docs/slice-recipe.md`; how screens look and behave is in `docs/design-system.md`.

Each rule here is a mistake already made once. `docs/slice-recipe.md` says when each one is done; say in the pull request what was done for each.

1. **Study before you design.** Look at 10 or more screens of the best products for the same job. Write down the patterns they share and build from those. Say plainly what you studied; never call one quick search research. Choosing libraries is not design. Study from three sources: Mobbin (its MCP tools `search_screens` and `search_sections`), competitors' live pages, and our screenshot boards (Okara, OpenTweet, ProductPost 360, reached from the Hub). They are references, never rules: our docs win. The pull request names what was studied in each source, and says where the built page follows them and where it differs. If a source cannot be reached, say so.
2. **Look ahead.** List what later slices add to this screen, and check that all of it fits at 1280 pixels wide and at 375. Decide now where it will go.
3. **Stress it before you build it.** Picture it with 0 items (the first visit), 1, and 200; with very long text; with the keyboard only; on a phone; with a save or a load that fails. A first visit must never be an empty screen with nothing to do.
4. **The menu holds places, never the person's content.** The rest of how screens behave is in `docs/design-system.md`. A screen is built only from its components and tokens.
5. **Rules that protect a person's work live in plain code with tests,** not inside a component (`apps/web/lib/draft-saver.ts` is the model). A component only shows what that code says.
6. **Prefer Undo to a question.** If an action can be undone, do it at once and offer Undo. Ask first only when it truly cannot be undone.
7. **Look at it in a browser, wide and narrow,** and use every path yourself before saying it is done. In the report, keep three lists apart: proven by a test, checked by hand, not checked. Use real input (the browser tool's own click, type and drag), and do it yourself even when a builder agent says it did.
8. **Measure speed; do not assume it.** Every list and search query is checked with `EXPLAIN` on thousands of rows: it must walk an index and read only the rows it shows (an index whose sort order differs from the query's is not used for sorting). No request per keystroke, and no reading a whole list again after one change. The heaviest code of a screen loads after the page. Put the numbers in the pull request: query times, and the first JavaScript of each screen from a production build.
9. **Get other eyes on it.** After a large change to a screen, run the UX, design and frontend audits and one independent code review (the `code-reviewer` agent, given the branch and not your conclusions). A public page gets the `site-auditor` agent, whose counts go in the pull request. Fix what they call must-fix before asking the founder to look.

## Traps already hit here

- **`history.replaceState` changes the address, not the screen.** Next.js keeps the old route's component; going back or to the same route again reuses it.
- **A link's `#target` must be in the page's first draw.** After a click from another page, Next.js looks for it once and, if it is missing, keeps the old page's scroll. An id inside `<noscript>`, or one an effect adds later, is missing then (31 Dec).
- **Keys typed before a text field's code has loaded must not be lost.** A stand-in that cannot be typed in drops them without a sign: on the hosted copy the editor's code arrives after the page, and Claude.ai's test lost 22 of 300 characters typed at once (23 Nov). The post editor's early form is a plain text box, drawn by the server too, bound to the draft; the editor starts from its text with the cursor at the end (`lib/early-text.ts`). A field whose code fills it from outside must still never overwrite what was typed.
- **A shortcut that is one letter, or a letter with Alt or Option, takes a key away from someone.** None without a setting to change it.
- **A field's `autoFocus` does nothing on a page drawn before its code loaded,** and nothing when the field appears after grey shapes. Place the cursor in an effect, once, when the field is there (`SignInCard`).
- **Anything that outlives the screen belongs to an account.** A saver retries, saves on leaving and saves when a sign-in comes back; by then another person may be signed in. Bind it to the account it was made for (`lib/owned-work.ts`), and never ask "who is signed in now" when writing something that was typed earlier.
- **"Unsaved" is more than the open draft.** Another draft, or another tab, may hold text only the browser has. Before deleting anything kept in the browser, look at all of it.
- **Anything kept in the browser belongs to an account:** local storage keys, and lists or drafts held in memory. List them in `docs/architecture.md` for sign-in.
- **`pnpm check:copy` reads text in JSX (words in braces, a `q` and this repo's word props too: `caption`, `legend`, `hint`, `what`, `waitingWords`, `showLabel`), API exceptions, and sentences in `lib/` and the API's emails and controllers** (3 words or more, a capital first, a full stop last); in `lib/`, every word of `HOME_WORDS` and the labels in `site-map.ts` are read whatever their shape. A shorter label, a fragment built in pieces, or text in another folder is still yours to check.
- **A drag fired from a script proves nothing.** The browser's own drag and drop started a drag but never delivered the drop, and scripted events hid it. Dragging here is built on pointer events (`lib/pointer-drag.ts`); check it with a real pointer drag, and check every path the way a person uses it.
- **CI also runs `pnpm check:captures`:** the site pictures hash every file that draws them, `lib/` included, so after changing one, run it before pushing and retake them with `pnpm --filter @builtiz/e2e captures` (#120).
- **Adding the styling pipeline or a new package while `next dev` runs** can loop reloads; restart the dev server.
- **`pnpm dlx shadcn@latest add …` can wait for an answer;** run it with `</dev/null`.
- **In `proxy.ts`, Next 16 has already taken off its own `rsc` and prefetch headers.** To tell a whole page load from the app's own requests, read `sec-fetch-dest: document` (and `accept: text/html` where a browser sends no fetch headers), as `lib/signed-out.ts` does.
- **A pixel breakpoint ignores the browser's font size; a rem one follows it.** At a 20 px browser font the site bar and pricing's switch pushed a 320 px page sideways while every `max-[359px]` rule stayed off; write a breakpoint that answers text size in rem (`max-[20rem]`), and check with Chrome's `--blink-settings=defaultFontSize=20` (13 Dec).
- **Time a page in a clean headless browser on a production build, never in a background tab.** A hidden tab puts off painting: one read 2 s for a page that takes 0.3 s.

## Commands here

- `pnpm --filter @builtiz/web dev` runs the web app on port 3001; it calls the API at `API_URL` (in development, `http://localhost:3000`).
- `pnpm --filter @builtiz/web test` runs the tests of the plain code in `lib/`. They need no database.
- A new base component: `pnpm dlx shadcn@latest add <name> </dev/null`, then tune it to the tokens in `app/globals.css` and add a row to `docs/design-system.md`.
