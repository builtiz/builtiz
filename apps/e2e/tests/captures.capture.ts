import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
// @ts-expect-error: a plain script shared with scripts/check-captures.mjs, which has no types.
import { sourcesHash } from '../../../scripts/capture-hash.mjs';

/**
 * The screens of the app that the public pages show, retaken on this run's sample data (`pnpm --filter @builtiz/e2e
 * captures`). Each is listed with the files that draw it in apps/web/lib/site-captures.json; scripts/check-captures.mjs
 * fails a pull request that changes one of those files and not its picture (a hash of them is kept in a `.json` beside
 * each picture). Taken at twice the size, from the form alone with clear corners (nothing of the page behind it), once
 * the fonts have loaded, and saved as WebP at quality 80 by the browser itself, so no image tool is needed. A picture
 * whose pixels did not change is not written again, so a retake adds nothing to the history but its `.json`.
 */
const root = fileURLToPath(new URL('../../../', import.meta.url));
const list = JSON.parse(readFileSync(`${root}apps/web/lib/site-captures.json`, 'utf8')) as { sharedSources: string[]; captures: { id: string; file: string; sources: string[] }[] };

/** How each capture is reached on the app's own screens, as a person gets there. */
const steps: Record<string, (page: Page) => Promise<Locator>> = {
  'connect-bluesky': async (page) => {
    await page.goto('/social-accounts');
    await page.getByRole('button', { name: 'Connect Bluesky' }).click();
    const form = page.getByRole('dialog');
    await expect(form).toBeVisible();
    return form;
  },
  'connect-mastodon': async (page) => {
    await page.goto('/social-accounts');
    await page.getByRole('button', { name: 'Connect Mastodon' }).click();
    const form = page.getByRole('dialog');
    await expect(form).toBeVisible();
    return form;
  },
  // LinkedIn and X sign in on their own sites, so Builtiz has no form for them: the picture is that network's own row
  // of Social accounts, with what Builtiz may do there and its Connect button (scripts/run.mjs offers both here).
  'connect-linkedin': (page) => networkRow(page, 'LinkedIn'),
  'connect-x': (page) => networkRow(page, 'X'),
};

/** A network's row in Social accounts, drawn on its own card so the picture reads as one piece of the screen. */
async function networkRow(page: Page, name: string): Promise<Locator> {
  await page.goto('/social-accounts');
  const button = page.getByRole('button', { name: `Connect ${name}`, exact: true });
  await expect(button).toBeVisible();
  const row = page.getByRole('listitem').filter({ has: button });
  await row.evaluate((element) => element.setAttribute('data-capture', ''));
  return row;
}

// As on a laptop: the form at its own width, as the public pages show it beside the steps.
test.use({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });

for (const capture of list.captures) {
  test(`capture ${capture.id}`, async ({ page }) => {
    const reach = steps[capture.id];
    if (!reach) throw new Error(`No steps for the capture "${capture.id}": add them in captures.capture.ts.`);
    const form = await reach(page);
    // Still, with no cursor blinking in a field and nothing moving.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    // Only the form: the page and the dimmed layer behind it are hidden, so its round corners stay clear.
    await page.addStyleTag({
      content:
        '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important} html,body{background:transparent!important} body{visibility:hidden} [role=dialog],[data-capture]{visibility:visible} [data-capture]{background:var(--card);border-radius:16px;padding:22px;width:360px}',
    });
    await page.evaluate(() => document.fonts.ready);
    const png = await form.screenshot({ animations: 'disabled', omitBackground: true });
    const sidecar = `${root}${capture.file}.json`;
    const pixels = createHash('sha256').update(png).digest('hex');
    const before = existsSync(sidecar) ? (JSON.parse(readFileSync(sidecar, 'utf8')) as { pixels?: string }).pixels : undefined;
    const meta = { sources: sourcesHash(capture, list.sharedSources, root), pixels };
    if (before === pixels && existsSync(`${root}${capture.file}`)) {
      writeFileSync(sidecar, `${JSON.stringify(meta, null, 2)}\n`);
      return;
    }
    const webp = await page.evaluate(async (base64) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext('2d')!.drawImage(image, 0, 0);
      return canvas.toDataURL('image/webp', 0.8).split(',')[1]!;
    }, png.toString('base64'));
    writeFileSync(`${root}${capture.file}`, Buffer.from(webp, 'base64'));
    writeFileSync(sidecar, `${JSON.stringify(meta, null, 2)}\n`);
  });
}
