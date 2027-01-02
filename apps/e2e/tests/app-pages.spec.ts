import { readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import type { APIRequestContext, Page } from '@playwright/test';
import { E2E } from '../ports.mjs';
import { expect, isOwn, isPostHog, test, watchErrors } from './traffic.ts';

/**
 * Every signed-in screen of the app (the sign-in screens are not walked yet). A screen added under apps/web/app/(app) fails the first test until it is
 * listed here, so no screen goes unchecked.
 */
const ROUTES: Record<string, string> = {
  '/': '/',
  '/analytics': '/analytics',
  '/approvals': '/approvals',
  '/calendar': '/calendar',
  '/dashboard': '/dashboard',
  // The list of drafts is the Write screen itself.
  '/drafts': '/',
  '/drafts/[id]': '/drafts/[id]',
  // Without assistant parameters this route shows its safe recovery state.
  '/drafts/[id]/review': '/drafts/[id]/review',
  '/drafts/new': '/drafts/new',
  '/settings': '/settings',
  '/settings/plan': '/settings/plan',
  '/settings/support': '/settings/support',
  '/social-accounts': '/social-accounts',
  // "This week" became the Calendar.
  '/week': '/calendar',
};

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
    const found = axe.violations.flatMap((violation) => violation.nodes.map((node) => `${violation.id}: ${node.target.join(' ')}`));
    expect(found).toEqual([]);
    expect(outside()).toEqual([]);

    // The brand's one accent marks one main action per screen and nothing else (docs/design-system.md, "Orange").
    expect(await orangeFills(page)).toBeLessThanOrEqual(1);
  });
}

/** How many visible things on the page are filled with the brand orange, `--primary` (#ff4f00). */
async function orangeFills(page: Page): Promise<number> {
  return page.evaluate(() => {
    const orange = 'rgb(255, 79, 0)';
    return [...document.querySelectorAll<HTMLElement>('body *')].filter((element) => {
      if (getComputedStyle(element).backgroundColor !== orange) return false;
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && element.checkVisibility();
    }).length;
  });
}

/** How many orange fills are in the window now: what a visitor sees at once. */
async function orangeInView(page: Page): Promise<number> {
  return page.evaluate(() => {
    const orange = 'rgb(255, 79, 0)';
    return [...document.querySelectorAll<HTMLElement>('body *')].filter((element) => {
      if (getComputedStyle(element).backgroundColor !== orange || !element.checkVisibility()) return false;
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < window.innerHeight;
    }).length;
  });
}

test.describe('guide actions on touch screens', () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 820 } });

  test('the header keeps the orange action and setup shortcuts have room to tap', async ({ page }) => {
    for (const path of ['/', '/networks', '/networks/linkedin']) {
      await page.goto(E2E.siteUrl + path);
      const guide = page.locator('[data-draft-pair] a[href^="/assistants/"]').first();
      await guide.scrollIntoViewIfNeeded();
      await expect(guide).toBeInViewport();
      await expect.soft(guide).toHaveCSS('background-color', 'rgb(27, 29, 34)', { timeout: 1500 });
      expect.soft(await orangeInView(page)).toBe(1);
      if (path === '/') {
        for (const name of ['Try a sample with AI', 'Try the editor', 'Take the product tour', 'See setup and permissions', 'Compare plans and X limits']) {
          const link = page.getByRole('main').getByRole('link', { name, exact: true }).first();
          await expect(link).toBeVisible();
          expect.soft(await link.evaluate(element => element.getBoundingClientRect().height), name).toBeGreaterThanOrEqual(44);
        }
      }
    }
    await page.goto(E2E.siteUrl + '/assistants/claude');
    for (const label of ['Copy a draft request', 'Already connected?', 'Need help?', 'Access to templates and groups']) {
      const item = page.locator('main a, main summary').filter({ hasText: label }).first();
      await expect(item).toBeVisible();
      expect.soft(await item.evaluate(element => element.getBoundingClientRect().height), label).toBeGreaterThanOrEqual(44);
    }
  });
});

test('the public pages show one orange button in view while a visitor moves between them in the browser', async ({ page }) => {
  // Moved by the pages' own links, so the bar stays and only the page under it changes, as for a visitor.
  await page.goto(`${E2E.siteUrl}/`);
  const launch = page.getByRole('banner').getByRole('link', { name: 'Email me at launch' });
  await expect(launch).toBeVisible();
  // The bar keeps its color over the demo, the form, and pages without an in-page action.
  const form = page.getByRole('form', { name: 'Email me at launch' }).locator('[data-main]');
  const schedule = page.getByRole('region', { name: /One draft/ }).getByRole('button', { name: 'Preview schedule', exact: true });
  await expect(schedule).toHaveAttribute('data-main', '');
  await schedule.scrollIntoViewIfNeeded();
  await expect(launch).toHaveCSS('background-color', 'rgb(255, 79, 0)');
  await expect(schedule).toHaveCSS('background-color', 'rgb(27, 29, 34)');
  await expect.poll(() => orangeInView(page)).toBe(1);
  await form.scrollIntoViewIfNeeded();
  await expect(launch).toHaveCSS('background-color', 'rgb(255, 79, 0)');
  await expect.poll(() => orangeInView(page)).toBe(1);
  // To a page with no main button of its own: the launch button stays orange.
  await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy policy' }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect.poll(() => orangeInView(page)).toBe(1);
  await expect.poll(() => launch.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe('rgb(255, 79, 0)');
  // Through the networks, then home again with its form in view: still one, never two.
  const banner = page.getByRole('banner');
  await banner.locator('summary:visible').filter({ hasText: /^Networks$/ }).press('Enter');
  await banner.getByRole('link', { name: 'All networks', exact: true }).click();
  await expect(page).toHaveURL(/\/networks$/);
  await expect.poll(() => orangeInView(page)).toBe(1);
  // From a page with no main button, the bar's own link leads to the home page's form, in view on arrival: sampled on
  // every frame from the press, there is never a moment with two orange buttons.
  await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy policy' }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect.poll(() => orangeInView(page)).toBe(1);
  await page.evaluate(() => {
    const orange = 'rgb(255, 79, 0)';
    const most = { value: 0 };
    (window as unknown as { mostOrange: typeof most }).mostOrange = most;
    const end = performance.now() + 2000;
    const sample = () => {
      const now = [...document.querySelectorAll<HTMLElement>('body *')].filter((element) => {
        if (getComputedStyle(element).backgroundColor !== orange || !element.checkVisibility()) return false;
        const box = element.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < window.innerHeight;
      }).length;
      most.value = Math.max(most.value, now);
      if (performance.now() < end) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await launch.click();
  await expect(form).toBeInViewport();
  await page.waitForTimeout(2100);
  expect(await page.evaluate(() => (window as unknown as { mostOrange: { value: number } }).mostOrange.value)).toBe(1);
  await page.getByRole('link', { name: 'Builtiz, home' }).click();
  await expect(page).toHaveURL(new RegExp(`${E2E.siteUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/?$`));
  await form.scrollIntoViewIfNeeded();
  await expect(launch).toHaveCSS('background-color', 'rgb(255, 79, 0)');
  await expect.poll(() => orangeInView(page)).toBe(1);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => orangeInView(page)).toBe(1);
});

test('the tab icons answer on both hosts, signed out too', async ({ playwright }) => {
  // Signed out: a browser asks for /favicon.ico before any sign-in, and it must never be sent to the sign-in screen.
  const request = await playwright.request.newContext();
  for (const origin of [E2E.appUrl, `http://127.0.0.1:${E2E.webPort}`]) {
    for (const [path, type] of [['/favicon.ico', /image\/(x-icon|vnd\.microsoft\.icon)/], ['/icon.svg', /image\/svg\+xml/], ['/apple-icon.png', /image\/png/]] as const) {
      const response = await request.get(`${origin}${path}`, { maxRedirects: 0, headers: origin.includes('127.0.0.1') ? { host: E2E.siteHost } : {} });
      expect(response.status(), `${origin}${path}`).toBe(200);
      expect(response.headers()['content-type'], `${origin}${path}`).toMatch(type);
    }
  }
  await request.dispose();
});


type AnalyticsIdleTrace = {
  callback: (() => void) | null;
  canceled: boolean;
  milestones: string[];
  released: boolean;
};

/** Hold only the public analytics idle callback; other page idle work still uses the browser scheduler. */
async function holdAnalyticsIdle(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const nativeRequest = window.requestIdleCallback?.bind(window);
    const nativeCancel = window.cancelIdleCallback?.bind(window);
    const heldHandle = 2_000_001;
    const trace: AnalyticsIdleTrace = { callback: null, canceled: false, milestones: [], released: false };
    Object.defineProperty(window, '__builtizAnalyticsIdleTrace', { value: trace, configurable: true });
    window.addEventListener('load', () => trace.milestones.push('load'), { once: true });
    window.requestIdleCallback = (callback, options) => {
      if (options?.timeout === 2_000) {
        trace.callback = () => callback({ didTimeout: false, timeRemaining: () => 50 });
        trace.milestones.push('idle scheduled');
        return heldHandle;
      }
      if (nativeRequest) return nativeRequest(callback, options);
      return window.setTimeout(() => callback({ didTimeout: false, timeRemaining: () => 0 }), 0);
    };
    window.cancelIdleCallback = (handle) => {
      if (handle === heldHandle) {
        trace.canceled = true;
        return;
      }
      nativeCancel?.(handle);
    };
  });
}

async function releaseAnalyticsIdle(page: Page): Promise<void> {
  await page.evaluate(() => {
    const trace = (window as unknown as { __builtizAnalyticsIdleTrace: AnalyticsIdleTrace }).__builtizAnalyticsIdleTrace;
    trace.released = true;
    trace.milestones.push('idle released');
    trace.callback?.();
  });
}

test('public analytics waits for load and idle before it sends a page view', async ({ page, traffic }) => {
  await holdAnalyticsIdle(page);
  await page.goto(E2E.siteUrl + '/networks/x');
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { __builtizAnalyticsIdleTrace: AnalyticsIdleTrace }).__builtizAnalyticsIdleTrace.milestones,
  )).toEqual(['load', 'idle scheduled']);
  expect(traffic.sent.filter(isPostHog)).toEqual([]);

  await releaseAnalyticsIdle(page);
  const captures = () => traffic.sent.filter((sent) => isPostHog(sent) && sent.body.includes('$pageview'));
  await expect.poll(() => captures().length, { timeout: 20_000 }).toBe(1);
  expect(captures()[0]!.body).toContain('/networks/x');
  expect(captures()[0]!.body).toContain(E2E.posthogKey);
});

test('a queued launch click navigates immediately and keeps its original route', async ({ page, traffic }) => {
  await holdAnalyticsIdle(page);
  await page.goto(
    E2E.siteUrl + '/networks/x?utm_source=threads&utm_medium=social&utm_campaign=build-in-public&utm_content=private-visitor',
    { referer: 'http://news.example/private/item?id=secret' },
  );
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { __builtizAnalyticsIdleTrace: AnalyticsIdleTrace }).__builtizAnalyticsIdleTrace.milestones,
  )).toEqual(['load', 'idle scheduled']);
  expect(traffic.sent.filter(isPostHog)).toEqual([]);

  const banner = page.getByRole('banner');
  const captures = () => traffic.sent.filter((sent) =>
    isPostHog(sent) && (sent.body.includes('$pageview') || sent.body.includes('site_launch_clicked')),
  );
  // Follow the real launch link straight to the form, with no wait for the analytics request.
  await banner.getByRole('link', { name: /Email me/ }).click();
  await expect(page).toHaveURL(/\/#early-access$/);
  await expect(page.locator('#early-access')).toBeInViewport();
  await expect.poll(() => captures().length, { timeout: 20_000 }).toBe(3);
  expect(await page.evaluate(() => {
    const trace = (window as unknown as { __builtizAnalyticsIdleTrace: AnalyticsIdleTrace }).__builtizAnalyticsIdleTrace;
    return { canceled: trace.canceled, released: trace.released };
  })).toEqual({ canceled: true, released: false });

  const origin = new URL(E2E.siteUrl).origin;
  const captured = captures();
  const launch = captured.find((sent) => sent.body.includes('site_launch_clicked'));
  const pageViews = captured.filter((sent) => sent.body.includes('$pageview'));
  const firstView = pageViews.find((sent) => sent.body.includes('"$current_url":"' + origin + '/networks/x"'));
  const laterView = pageViews.find((sent) => sent.body.includes('"$current_url":"' + origin + '/"'));
  expect(launch).toBeDefined();
  expect(pageViews).toHaveLength(2);
  expect(firstView).toBeDefined();
  expect(laterView).toBeDefined();
  expect(firstView!.body).toContain('"$pathname":"/networks/x"');
  expect(launch!.body).toContain('"$current_url":"' + origin + '/networks/x"');
  expect(launch!.body).toContain('"$pathname":"/networks/x"');
  expect(laterView!.body).toContain('"$pathname":"/"');
  for (const sent of [firstView!, launch!, laterView!]) expect(sent.body).toContain(E2E.posthogKey);
  for (const sent of [firstView!, launch!]) {
    expect(sent.body).toContain('"utm_source":"threads"');
    expect(sent.body).toContain('"utm_medium":"social"');
    expect(sent.body).toContain('"utm_campaign":"build-in-public"');
    expect(sent.body).toContain('"$referring_domain":"news.example"');
    expect(sent.body).toContain('"$referrer":"http://news.example/"');
  }
  const allPostHogBodies = traffic.sent.filter(isPostHog).map((sent) => sent.body).join('\n');
  expect(allPostHogBodies).not.toContain('private-visitor');
  expect(allPostHogBodies).not.toContain('private/item');
  expect(allPostHogBodies).not.toContain('id=secret');
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, '']);
  expect(await page.context().cookies(E2E.siteUrl)).toEqual([]);

  // Releasing the now-stale idle callback cannot duplicate the route or conversion.
  await releaseAnalyticsIdle(page);
  expect(captures()).toHaveLength(3);
});

test('the public pages do count visits, so the check above can fail', async ({ page, traffic }) => {
  await page.goto(`${E2E.siteUrl}/`);
  // A page view sent with the build's key: PostHog's code loaded, started and was not stopped as an automated browser.
  const pageViews = () => traffic.sent.filter((sent) => isPostHog(sent) && sent.body.includes('$pageview') && sent.body.includes(E2E.posthogKey)).length;
  await expect.poll(pageViews, { timeout: 20_000 }).toBeGreaterThan(0);
});

test('a visit from another site says which site, as its host only, and keeps nothing in the browser', async ({ page, traffic }) => {
  await page.goto(`${E2E.siteUrl}/networks`, { referer: 'http://news.example/item?id=1&q=secret' });
  const views = () => traffic.sent.filter((sent) => isPostHog(sent) && sent.body.includes('$pageview') && sent.body.includes(E2E.posthogKey));
  await expect.poll(() => views().length, { timeout: 20_000 }).toBeGreaterThan(0);
  const body = views()[0]!.body;
  expect(body).toContain('"$referring_domain":"news.example"');
  expect(body).toContain('"$referrer":"http://news.example/"');
  expect(body).not.toContain('secret');
  expect(body).not.toContain('item?id');
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, '']);
  expect(await page.context().cookies(E2E.siteUrl)).toEqual([]);
});

test('a campaign link keeps its source on a pageview without disclosing visitor-specific parameters', async ({ page, traffic }) => {
  await page.goto(`${E2E.siteUrl}/?utm_source=threads&utm_medium=social&utm_campaign=build-in-public&utm_content=private-visitor`);
  const pageViews = () => traffic.sent.filter((sent) => isPostHog(sent) && sent.body.includes('$pageview'));
  await expect.poll(() => pageViews().length, { timeout: 20_000 }).toBeGreaterThan(0);
  const body = pageViews()[0]!.body;
  expect(body).toContain('"utm_source":"threads"');
  expect(body).toContain('"utm_campaign":"build-in-public"');
  expect(body).not.toContain('private-visitor');
  expect(await page.context().cookies(E2E.siteUrl)).toEqual([]);
});

test('help prepares an email without sending it', async ({ page }) => {
  await page.goto('/settings/support');
  await page.getByLabel('Topic').selectOption('Billing');
  await page.getByLabel('Your message').fill('Question about my invoice');
  await page.getByLabel('Reference or other context (optional)').fill('ref 123');
  const email = new URL((await page.getByRole('link', { name: 'Open email draft' }).getAttribute('href'))!);
  expect(email.protocol).toBe('mailto:');
  expect(email.pathname).toBe('hello@builtiz.com');
  expect(email.searchParams.get('subject')).toBe('Builtiz Billing');
  expect(email.searchParams.get('body')).toContain('ref 123');
  await page.getByText('Show text to copy').click();
  await expect(page.getByText('To: hello@builtiz.com', { exact: false })).toBeVisible();
});

test('in-app support sends only after a person chooses send', async ({ page }) => {
  let sends = 0;
  await page.route('**/api/support', async route => {
    sends++;
    expect(route.request().postDataJSON()).toEqual({ topic: 'Billing', message: 'Invoice question', reference: 'ref 123' });
    await route.fulfill({ status: 202, contentType: 'application/json', headers: { 'x-builtiz-reference': 'sup_0123456789abcdef0123456789abcdef' }, body: '{"accepted":true}' });
  });
  await page.goto('/settings/support');
  await page.getByLabel('Topic').selectOption('Billing');
  await page.getByLabel('Your message').fill('Invoice question');
  await page.getByLabel('Reference or other context (optional)').fill('ref 123');
  expect(sends).toBe(0);
  await page.getByRole('button', { name: 'Send to Builtiz' }).click();
  const receipt = 'sup_0123456789abcdef0123456789abcdef';
  await expect(page.getByText('Your message was sent to Builtiz.')).toContainText(receipt);
  await expect(page.getByRole('link', { name: 'Open email draft' })).toHaveAttribute('href', new RegExp(receipt));
  await page.getByLabel('Your message').fill('Different issue');
  await expect(page.getByRole('link', { name: 'Open email draft' })).not.toHaveAttribute('href', new RegExp(receipt));
  expect(sends).toBe(1);
});

test('support lets a person retry the same message when the server confirms nothing was sent', async ({ page }) => {
  const payloads: unknown[] = [];
  await page.route('**/api/support', route => {
    payloads.push(route.request().postDataJSON());
    return payloads.length === 1
      ? route.fulfill({ status: 503, json: { code: 'support_retryable' } })
      : route.fulfill({ status: 202, json: { accepted: true } });
  });
  await page.goto('/settings/support');
  await page.getByLabel('Your message').fill('Help please');
  const send = page.getByRole('button', { name: 'Send to Builtiz' });
  await send.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Nothing was sent. Try again in a moment or use email.' })).toBeVisible();
  await expect(send).toBeEnabled();
  await send.click();
  await expect(page.getByText('Your message was sent to Builtiz.')).toBeVisible();
  expect(payloads).toEqual([{ topic: 'Help', message: 'Help please' }, { topic: 'Help', message: 'Help please' }]);
});

test('an uncertain send carries the server reference into the email follow-up', async ({ page }) => {
  const serverReference = 'sup_0123456789abcdef0123456789abcdef';
  await page.route('**/api/support', route => route.fulfill({
    status: 409, json: { code: 'support_unconfirmed', reference: serverReference },
  }));
  await page.goto('/settings/support');
  await page.getByLabel('Your message').fill('Help please');
  await page.getByLabel('Reference or other context (optional)').fill('Order details');
  const send = page.getByRole('button', { name: 'Send to Builtiz' });
  await send.click();
  await expect(page.getByRole('alert').filter({ hasText: 'We could not confirm delivery' })).toContainText(serverReference);
  const email = new URL((await page.getByRole('link', { name: 'Open email draft' }).getAttribute('href'))!);
  expect(email.searchParams.get('body')).toContain(`Support reference: ${serverReference}`);
  expect(email.searchParams.get('body')).toContain('Order details');
  await expect(send).toBeDisabled();
});

for (const status of [409, 502, 503, 504]) {
  test(`an uncertain support handoff keeps the original intact after ${status} until starting a new message`, async ({ page }) => {
    await page.route('**/api/support', route => route.fulfill({ status, json: { code: 'support_unconfirmed', reference: 'Submitted reference' } }));
    await page.goto('/settings/support');
    const message = page.getByLabel('Your message');
    await message.fill('Help please');
    const send = page.getByRole('button', { name: 'Send to Builtiz' });
    await send.click();
    const alert = page.getByRole('alert').filter({ hasText: 'could not confirm delivery' });
    await expect(alert).toBeVisible();
    await expect(alert).not.toContainText('Submitted reference');
    await expect(message).not.toBeEditable();
    await expect(message).toHaveValue('Help please');
    await expect(send).toBeDisabled();
    await page.getByRole('button', { name: 'Write another message' }).click();
    await expect(message).toBeFocused();
    await expect(message).toHaveValue('');
    await expect(alert).toHaveCount(0);
    await message.fill('Different question');
    await expect(send).toBeEnabled();
  });
}

for (const [status, code, text] of [
  [503, 'support_unavailable', 'Support is unavailable'],
  [403, 'support_email_unverified', 'Confirm your email'],
  [403, undefined, 'Check which account is signed in'],
] as const) {
  test(`support explains a known refusal for ${code ?? 'a stale account'}`, async ({ page }) => {
    await page.route('**/api/support', route => route.fulfill({ status, json: { code } }));
    await page.goto('/settings/support');
    await page.getByLabel('Your message').fill('Help please');
    await page.getByRole('button', { name: 'Send to Builtiz' }).click();
    await expect(page.getByRole('alert').filter({ hasText: text })).toBeVisible();
    await expect(page.getByText(/could not confirm delivery/)).toHaveCount(0);
  });
}

test('an expired session opens sign-in without resending a support request', async ({ page }) => {
  let attempts = 0;
  await page.route('**/api/support', route => {
    attempts++;
    return route.fulfill({ status: 401, json: {} });
  });
  await page.goto('/settings/support');
  await page.getByLabel('Your message').fill('Help please');
  await page.getByRole('button', { name: 'Send to Builtiz' }).click();
  await expect(page.getByRole('dialog', { name: 'Sign in again' })).toBeVisible();
  expect(attempts).toBe(1);
});
