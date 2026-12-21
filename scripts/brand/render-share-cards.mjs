import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(new URL('../../apps/e2e/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const root = new URL('../../', import.meta.url);
const read = (path, encoding) => readFile(new URL(path, root), encoding);
const assets = new URL('apps/web/public/brand/', root);
const cards = JSON.parse(await read('apps/web/lib/site-share-cards.json', 'utf8'));
const wordmark = await read('apps/web/public/brand/wordmark.svg', 'utf8');
const staticRoot = resolve(process.argv[2] ?? 'apps/web/.next/static');
const cssFiles = (await readdir(resolve(staticRoot, 'chunks'))).filter((name) => name.endsWith('.css'));
const css = (await Promise.all(cssFiles.map((name) => readFile(resolve(staticRoot, 'chunks', name), 'utf8')))).join('\n');
const fonts = await Promise.all(['Fredoka', 'Figtree'].map(async (family) => {
  // Use the Latin subset Next already fetched for the marketing build.
  const declaration = css.split('@font-face').find((block) => {
    const face = block.split('}')[0];
    return face.includes('font-family:' + family + ';') && /U\+(?:\?\?|0{2,4}-0{0,2}FF),/i.test(face);
  });
  const file = declaration?.match(/\.\.\/media\/([^)'"]+\.woff2)/)?.[1];
  if (!file) throw new Error(`Could not find the ${family} Latin font in ${staticRoot}`);
  const data = (await readFile(resolve(staticRoot, 'media', file))).toString('base64');
  return `@font-face{font-family:${family};src:url(data:font/woff2;base64,${data});font-weight:${family === 'Fredoka' ? '600' : '300 900'}}`;
}));

const escaped = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
function markup([category, title, description, ...examples]) {
  const samples = [];
  for (let index = 0; index < examples.length; index += 2) {
    samples.push(`<li><strong>${escaped(examples[index])}</strong><p>${escaped(examples[index + 1])}</p></li>`);
  }
  return `<!doctype html><html lang="en"><meta charset="utf-8"><style>
    ${fonts.join('\n')}
    * { box-sizing:border-box }
    body { margin:0; background:#f2f3f7; color:#1b1d22; font:500 26px/1.3 Figtree,sans-serif }
    header { position:absolute; left:76px; top:62px }
    header svg { width:142px; height:auto; display:block }
    main { position:absolute; inset:153px 76px 80px; display:grid; grid-template-columns:560px 1fr; gap:42px; align-items:center }
    .category { display:flex; align-items:center; gap:12px; font-size:24px; font-weight:700; margin:0 0 20px }
    .category::before { content:""; width:12px; height:12px; background:#ff4f00; border-radius:100% }
    h1 { font:600 69px/1.03 Fredoka,sans-serif; letter-spacing:-.02em; margin:0 }
    .description { color:#444954; margin:24px 0 0; max-width:460px }
    ul { list-style:none; padding:0; margin:0; display:grid; gap:15px }
    li { background:#fff; border:1px solid #dedfe6; border-radius:22px; padding:24px 25px; border-left:5px solid #ff4f00 }
    li strong { display:block; font-size:20px; margin:0 0 8px }
    li p { font-size:27px; margin:0 }
  </style><header>${wordmark}</header><main>
    <div><p class="category">${escaped(category)}</p><h1>${escaped(title)}</h1><p class="description">${escaped(description)}</p></div>
    <ul>${samples.join('')}</ul>
  </main></html>`;
}

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  for (const [path, card] of Object.entries(cards)) {
    const slug = path === '/' ? 'home' : path.slice(1).replaceAll('/', '-');
    await page.setContent(markup(card));
    await page.evaluate(() => document.fonts.ready);
    const overflow = await page.locator('main').evaluate((main) => {
      const frame = main.getBoundingClientRect();
      return [...main.children].some((child) => {
        const box = child.getBoundingClientRect();
        return box.top < frame.top - 1 || box.bottom > frame.bottom + 1 || child.scrollWidth > child.clientWidth;
      });
    });
    if (overflow) throw new Error(`Share card content overflows for ${path}`);
    await page.screenshot({ path: new URL(`share-${slug}.png`, assets).pathname, animations: 'disabled' });
  }
} finally {
  await browser.close();
}
