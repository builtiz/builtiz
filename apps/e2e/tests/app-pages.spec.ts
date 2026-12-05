import { readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import type { APIRequestContext } from '@playwright/test';
import { E2E } from '../ports.mjs';
import { expect, isOwn, isPostHog, test, watchErrors } from './traffic.ts';

/**
 * Every signed-in screen of the app (the sign-in screens are not walked yet). A screen added under apps/web/app/(app) fails the first test until it is
 * listed here, so no screen goes unchecked.
 */
const ROUTES: Record<string, string> = {
  '/': '/',
  '/approvals': '/approvals',
  '/calendar': '/calendar',
  // The list of drafts is the Write screen itself.
  '/drafts': '/',
  '/drafts/[id]': '/drafts/[id]',
  '/drafts/new': '/drafts/new',
  '/settings': '/settings',
  '/social-accounts': '/social-accounts',
  // "This week" became the Calendar.
  '/week': '/calendar',
};

/**
 * Accessibility findings already known, each by its rule and the element it is on, so any other one fails. Each is
 * a screen's to fix, in its own pull request.
 */
const KNOWN: ReadonlyArray<{ rule: string; html: RegExp; why: string }> = [
  {
    rule: 'label-content-name-mismatch',
    html: /aria-label="Account: /,
    why: "The account menu's name is \"Account: <email>\"; axe reads its visible text with the hidden first letter in front (axe marks this rule experimental).",
  },
  {
    rule: 'list',
    html: /data-keep-scroll="drafts"/,
    why: 'The Write list puts each group\'s heading (Today, Earlier…) in an <li role="presentation">, which a list may not hold.',
  },
];

const appFolder = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', 'app', '(app)');

/** The routes the app has: each folder holding a page.tsx, with route groups such as `(write)` left out. */
function routesOnDisk(folder = appFolder): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) found.push(...routesOnDisk(path));
    else if (/^page\.(tsx|ts|jsx|js|mdx)$/.test(entry.name)) {
      const parts = relative(appFolder, dirname(path)).split(sep).filter((part) => part && !/^\(.*\)$/.test(part));
      found.push(`/${parts.join('/')}`);
    }
  }
  return found.sort();
}

/** A draft for `/drafts/[id]`, made through the web app's own address, as the app's screens make one. */
async function makeDraft(request: APIRequestContext): Promise<string> {
  const id = crypto.randomUUID();
  const response = await request.post('/api/drafts', {
    headers: { 'content-type': 'application/json', 'x-builtiz-client': 'web', origin: E2E.appUrl },
    data: { id, title: 'A draft for the browser tests', text: 'Shipped the browser tests today.' },
  });
  expect(response.status(), await response.text()).toBeLessThan(300);
  return id;
}

test('every route under app/(app) is listed', () => {
  expect(routesOnDisk()).toEqual(Object.keys(ROUTES).sort());
});

// One draft for the whole walk, so Write shows a list and `/drafts/[id]` has a draft to open.
let draftId = '';
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext({ baseURL: E2E.appUrl, storageState: '.auth/person.json' });
  draftId = await makeDraft(request);
  await request.dispose();
});

for (const [route, landsOn] of Object.entries(ROUTES)) {
  test(`${route} opens signed in, sends nothing to PostHog and has no accessibility violations`, async ({ page, traffic }) => {
    const address = route.replace('[id]', draftId);
    const errors = watchErrors(page);

    const response = await page.goto(address);
    expect(response?.status()).toBeLessThan(400);
    await page.waitForLoadState('networkidle');
    // Signed in, on the screen asked for: not sent to sign-in, and not the error screen.
    expect(new URL(page.url()).pathname).toBe(landsOn.replace('[id]', draftId));
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
    expect(errors).toEqual([]);

    // The app sends nothing to PostHog and nothing outside its own address (checked again after axe, a second later).
    const outside = () => traffic.sent.filter((sent) => isPostHog(sent) || !isOwn(sent)).map((sent) => sent.url);
    expect(outside()).toEqual([]);

    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    const found = axe.violations.flatMap((violation) =>
      violation.nodes
        .filter((node) => !KNOWN.some((known) => known.rule === violation.id && known.html.test(node.html)))
        .map((node) => `${violation.id}: ${node.target.join(' ')}`),
    );
    expect(found).toEqual([]);
    expect(outside()).toEqual([]);
  });
}

test('the public pages do count visits, so the check above can fail', async ({ page, traffic }) => {
  await page.goto(`${E2E.siteUrl}/`);
  // A page view sent with the build's key: PostHog's code loaded, started and was not stopped as an automated browser.
  const pageViews = () => traffic.sent.filter((sent) => isPostHog(sent) && sent.body.includes('$pageview') && sent.body.includes(E2E.posthogKey)).length;
  await expect.poll(pageViews, { timeout: 20_000 }).toBeGreaterThan(0);
});
