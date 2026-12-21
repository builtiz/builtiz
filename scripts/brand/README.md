# Brand files

Brand direction D, "Ruler + warmth", chosen 7 Dec 2026: the wordmark "builtiz" in Fredoka 600 with both i's dotted in
signal orange (#FF4F00), and the icon, a white "b" on an ink square with an orange dot.

| File | What it is |
| --- | --- |
| `apps/web/public/brand/wordmark.svg` | The wordmark. The letters are one path (Fredoka 600, SIL Open Font License), so it looks the same where the font is not loaded. `components/wordmark.tsx` draws the same path in the app and on the site |
| `apps/web/public/brand/icon.svg`, `apps/web/app/icon.svg` | The icon, also the browser tab's icon. Readable at 16 px: the dot and the "b" stay apart |
| `apps/web/app/apple-icon.png` | The icon at 180 px, for a phone's home screen |
| `apps/web/public/brand/builtiz-icon.png` | The icon at 256 px in 4 KB (palette PNG), for ChatGPT's "Add custom MCP server" form, which takes a PNG of at most 10 KB; ChatGPT's page offers it in step 1. Rendered from `icon.svg` with sharp: `sharp(svg).resize(256).png({ palette: true })` |
| `scripts/brand/link-preview.html` | The template of the link preview, 1200 x 630 |
| `apps/web/public/brand/link-preview.png` | The original link preview, rendered from the template |
| `scripts/brand/link-preview.json` | The networks the picture names (kept beside the template, not served). A test fails when they are not the live networks: render the picture again, then update the list |

To render the link preview again, with Chromium and Playwright (pre-installed in a cloud session):

```js
const { chromium } = require('playwright');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.goto('file://' + process.cwd() + '/scripts/brand/link-preview.html');
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: 'apps/web/public/brand/link-preview.png' });
```

The wordmark's path was made from Fredoka's glyphs with opentype.js, run once outside the repo; no build step uses it.

## Page-specific share images

`apps/web/lib/site-share-cards.json` carries the card text. The same lines supply image descriptions for Open Graph and X. Policy pages use the home card. The public site serves each image directly from `/brand/share-*.png`.

After building the web app, use the local Chromium from Playwright to render the cards at 1200 × 630. The renderer uses the built site's Fredoka and Figtree font files and the existing wordmark. Give it the built site's static directory if it differs from the default.

```sh
node scripts/brand/render-share-cards.mjs apps/web/.next/static
```

Set `CHROMIUM_PATH` to use an already installed Chromium executable.
