import { execFileSync } from 'node:child_process';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../ports.mjs';
import { PERSON } from './person.ts';

const PADDLE_SCRIPT = 'https://cdn.paddle.com/paddle/v2/paddle.js';
const PORTAL_URL = 'https://sandbox-customer-portal.paddle.com/cpl_' + 'e'.repeat(26);
const PORTAL_LABEL = 'Manage sandbox billing in Paddle';

function billingSql(query: string): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  if (!database.endsWith(`/${E2E.database}`)) throw new Error('This test seeds only the dedicated browser test database.');
  return execFileSync('psql', ['-X', database, '-At', '-v', 'ON_ERROR_STOP=1', '-c', query]).toString().trim();
}

// The browser talks to Builtiz's real API, which calls the local stand-in for Paddle's server API.
// Replace Paddle.js at the browser boundary so it cannot contact Paddle directly.
async function standInForCheckout(page: Page, silent = false) {
  await page.route('https://*.paddle.com/**', (route) => route.abort());
  await page.route(PADDLE_SCRIPT, (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `
        let environment;
        let onEvent;
        window.Paddle = {
          Environment: { set(value) { environment = value; } },
          Initialize(options) {
            onEvent = options.eventCallback;
            window.addEventListener('paddle-test-event', event => onEvent(event.detail));
            const auto = new URLSearchParams(location.search).get('_ptxn');
            if (auto) this.Checkout.open({ transactionId: auto });
          },
          Checkout: {
            close() { document.documentElement.dataset.fixtureCheckout += 'close'; },
            open({ transactionId }) {
              if (${silent}) {
                document.documentElement.dataset.fixtureCheckout = (document.documentElement.dataset.fixtureCheckout || '') + 'open';
                return;
              }
              const dialog = document.createElement('dialog');
              dialog.setAttribute('aria-label', 'Payment provider stand-in');
              dialog.dataset.environment = environment;
              dialog.dataset.transaction = transactionId;
              for (const [label, name] of [
                ['Close test checkout', 'checkout.closed'],
                ['Fail test checkout', 'checkout.error'],
                ['Return from test checkout', 'checkout.completed'],
              ]) {
                const button = document.createElement('button');
                button.textContent = label;
                button.addEventListener('click', () => {
                  dialog.remove();
                  onEvent({ name, data: { transaction_id: transactionId } });
                });
                dialog.append(button);
              }
              document.body.append(dialog);
              dialog.showModal();
            },
          },
        };
      `,
    }),
  );

}

function emitCheckoutEvent(page: Page, name: string, id?: string) {
  return page.evaluate(({ name, id }) => {
    window.dispatchEvent(new CustomEvent('paddle-test-event', { detail: { name, data: { transaction_id: id } } }));
  }, { name, id });
}

function checkoutResponse(page: Page) {
  return page.waitForResponse((response) => new URL(response.url()).pathname === '/api/plan/checkout' &&
    response.request().method() === 'POST');
}

async function startCheckout(page: Page, plan: 'builder' | 'pro', interval: 'month' | 'year') {
  await standInForCheckout(page);
  await page.goto(`/settings/plan?plan=${plan}&interval=${interval}&_ptxn=txn_00000000000000000000000001`);

  const start = page.getByRole('button', { name: 'Continue to sandbox checkout' });
  const response = checkoutResponse(page);
  await start.click();
  const checkout = await response;
  expect(checkout.request().postDataJSON()).toEqual({ plan, billingInterval: interval });
  expect(checkout.status()).toBe(200);
  const { transactionId } = await checkout.json();
  expect(transactionId).toMatch(/^txn_[0-9]{26}$/);

  const dialog = page.getByRole('dialog', { name: 'Payment provider stand-in' });
  await expect(dialog).toHaveCount(1);
  expect(new URL(page.url()).searchParams.has('_ptxn')).toBe(false);
  await expect(dialog).toHaveAttribute('data-environment', 'sandbox');
  await expect(dialog).toHaveAttribute('data-transaction', transactionId);
  return { dialog, transactionId };
}

function transactionOnFixture(transactionId: string): string {
  const fixture = process.env.E2E_PADDLE_FIXTURE;
  if (!fixture || !/^http:\/\/127\.0\.0\.1:\d+$/.test(fixture) || !/^txn_[0-9]{26}$/.test(transactionId)) {
    throw new Error('Expected a transaction on the local Paddle stand-in.');
  }
  return fixture;
}

async function reportFixtureStatus(transactionId: string, action: 'process' | 'cancel') {
  const fixture = transactionOnFixture(transactionId);
  const response = await fetch(`${fixture}/fixtures/transactions/${transactionId}/${action}`, { method: 'POST' });
  expect(response.status).toBe(200);
}

test('closing checkout preserves the transaction until the person switches plans', async ({ page }) => {
  const { dialog, transactionId } = await startCheckout(page, 'builder', 'month');
  let transactionToClean = transactionId;
  try {
    await dialog.getByRole('button', { name: 'Close test checkout' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Checkout closed.', { exact: true })).toBeVisible();

    // Use the URL rendered by the public pricing page when paid checkout opens. The sandbox
    // keeps the public gate closed. Sign-in must return to the new choice without replacing anything.
    const link = '/settings/plan?plan=pro&interval=year';
    const attempts: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/plan/checkout') attempts.push(request.method());
    });
    await page.context().clearCookies();
    await page.goto(link);
    await expect(page).toHaveURL(url => url.pathname === '/sign-in' && url.searchParams.get('next') === link);
    await page.getByLabel('Email', { exact: true }).fill(PERSON.email);
    await page.getByLabel('Password', { exact: true }).fill(PERSON.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(url => url.pathname + url.search === link);
    await expect(page.getByRole('radio', { name: /^Pro/ })).toBeChecked();
    await expect(page.getByRole('radio', { name: 'Yearly' })).toBeChecked();
    await expect(page.getByRole('button', { name: 'Replace sandbox checkout' })).toBeVisible();
    await page.getByRole('button', { name: 'Keep Builder monthly' }).click();
    expect(attempts).toEqual([]);
    await expect(page.getByText('You have a sandbox checkout in progress.')).toBeVisible();
    await expect(page.getByRole('radio', { name: /^Builder/ })).toBeChecked();
    await expect(page.getByRole('radio', { name: 'Monthly' })).toBeChecked();
    const reopened = checkoutResponse(page);
    await page.getByRole('button', { name: 'Resume sandbox checkout' }).click();
    const response = await reopened;
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ transactionId });
    await expect(dialog).toHaveAttribute('data-transaction', transactionId);
    await dialog.getByRole('button', { name: 'Close test checkout' }).click();

    await page.getByRole('radio', { name: /^Pro/ }).check();
    await page.getByRole('radio', { name: 'Yearly' }).check();
    await expect(page.getByText('To continue with Pro yearly, replace your open Builder monthly checkout.')).toBeVisible();
    const provider = transactionOnFixture(transactionId);
    const previousStatus = async () => {
      const response = await fetch(`${provider}/transactions/${transactionId}`);
      expect(response.status).toBe(200);
      return (await response.json()).data.status;
    };
    expect(await previousStatus()).toBe('draft');

    const switched = checkoutResponse(page);
    await page.getByRole('button', { name: 'Replace sandbox checkout' }).click();
    const replacement = await switched;
    expect(replacement.request().postDataJSON()).toEqual({ plan: 'pro', billingInterval: 'year', replaceTransactionId: transactionId });
    expect(replacement.status()).toBe(200);
    const { transactionId: newId } = await replacement.json();
    transactionToClean = newId;
    expect(newId).not.toBe(transactionId);
    expect(await previousStatus()).toBe('canceled');
    await expect(dialog).toHaveAttribute('data-transaction', newId);
    await emitCheckoutEvent(page, 'checkout.completed', transactionId);
    await emitCheckoutEvent(page, 'checkout.completed');
    await expect(dialog).toHaveAttribute('data-transaction', newId);
    await expect(page.getByText('Waiting for payment confirmation.', { exact: true })).toHaveCount(0);

    await dialog.getByRole('button', { name: 'Close test checkout' }).click();

    // Settings has no explicit selection. Restore the open checkout rather than the default.
    await page.goto('/settings/plan');
    await expect(page.getByRole('radio', { name: /^Pro/ })).toBeChecked();
    await expect(page.getByRole('radio', { name: 'Yearly' })).toBeChecked();
    await expect(page.getByRole('button', { name: 'Resume sandbox checkout' })).toBeVisible();
    expect(attempts).toEqual(['POST', 'POST']);
  } finally {
    await reportFixtureStatus(transactionToClean, 'cancel');
  }
});

for (const closeButton of ['Close test checkout', 'Fail test checkout']) {
  test(`plan waits for verification after late completion following ${closeButton}`, async ({ page }) => {
    const { dialog, transactionId } = await startCheckout(page, 'builder', 'month');
    try {
      await dialog.getByRole('button', { name: closeButton }).click();
      const resume = page.getByRole('button', { name: 'Resume sandbox checkout' });
      await expect(resume).toBeEnabled();
      await emitCheckoutEvent(page, 'checkout.completed', 'txn_99999999999999999999999999');
      await emitCheckoutEvent(page, 'checkout.completed');
      await expect(resume).toBeEnabled();

      // Paddle's transaction read can still be open when the completion callback comes in.
      await emitCheckoutEvent(page, 'checkout.completed', transactionId);
      await expect(page.getByText('Waiting for payment confirmation.', { exact: true })).toBeVisible();
      await expect(resume).toHaveCount(0);
      await expect(page.getByText('Current plan · Free')).toBeVisible();
    } finally {
      await reportFixtureStatus(transactionId, 'cancel');
    }
  });
}

for (const loaded of [false, true]) {
  test(`plan checkout waits for a late completion when the form is ${loaded ? 'loaded' : 'silent'}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const now = new Date();
    await page.clock.install({ time: now });
    await page.clock.pauseAt(new Date(now.getTime() + 1_000));
    await standInForCheckout(page, true);
    const transactionId = 'txn_00000000000000000000000002';
    let attempts = 0;
    await page.route('**/api/plan/checkout', route => {
      attempts++;
      return route.fulfill({ json: { transactionId } });
    });
    // A real order can still look open while the provider is confirming payment.
    await page.route('**/api/plan', route => route.fulfill({ json: {
      plan: 'free', checkoutAvailable: true,
      ...(attempts ? { checkout: { plan: 'builder', billingInterval: 'month', state: 'open', transactionId } } : {}),
    } }));
    await page.goto('/settings/plan');
    await page.getByRole('button', { name: 'Continue to sandbox checkout' }).click();
    const sdk = page.locator('html');
    await expect(sdk).toHaveAttribute('data-fixture-checkout', 'open');
    const warning = page.getByText('The payment form is taking longer than expected.');
    if (loaded) await emitCheckoutEvent(page, 'checkout.loaded', transactionId);
    await page.clock.fastForward(14_999);
    await expect(warning).toHaveCount(0);
    await page.clock.fastForward(1);
    if (loaded) {
      await expect(warning).toHaveCount(0);
    } else {
      await expect(warning).toBeVisible();
      await expect(page.getByText('Checking your plan…')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Resume sandbox checkout' })).toBeDisabled();
      const checked = page.waitForResponse(response => new URL(response.url()).pathname === '/api/plan');
      await page.getByRole('button', { name: 'Check plan status' }).click();
      await checked;
      await expect(page.getByText('Checking your plan…')).toHaveCount(0);
      await emitCheckoutEvent(page, 'checkout.completed', 'txn_99999999999999999999999999');
      await expect(page.getByText('Waiting for payment confirmation.')).toHaveCount(0);
    }
    await expect(sdk).toHaveAttribute('data-fixture-checkout', 'open');
    await emitCheckoutEvent(page, 'checkout.completed', transactionId);
    await expect(page.getByText('Waiting for payment confirmation.', { exact: true })).toBeVisible();
    await expect(warning).toHaveCount(0);
    await expect(page.getByText('Current plan · Free')).toBeVisible();
    await expect(sdk).toHaveAttribute('data-fixture-checkout', 'open');
    expect(attempts).toBe(1);
  });
}

test('a status read started before a late completion cannot release the checkout hold', async ({ page }) => {
  const now = new Date();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(new Date(now.getTime() + 1_000));
  await standInForCheckout(page, true);
  const transactionId = 'txn_00000000000000000000000003';
  let attempts = 0;
  await page.route('**/api/plan/checkout', route => {
    attempts++;
    return route.fulfill({ json: { transactionId } });
  });
  let release!: () => void;
  const stalled = new Promise<void>(resolve => { release = resolve; });
  let readsAfterOpening = 0;
  await page.route('**/api/plan', async route => {
    if (attempts && ++readsAfterOpening > 1) {
      // The fresh read after completion still sees this very same order as open.
      return route.fulfill({ json: { plan: 'free', checkoutAvailable: true,
        checkout: { plan: 'builder', billingInterval: 'month', state: 'open', transactionId },
      } });
    }
    if (attempts) await stalled;
    await route.fulfill({ json: { plan: 'free', checkoutAvailable: true } });
  });
  await page.goto('/settings/plan');
  await page.getByRole('button', { name: 'Continue to sandbox checkout' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-fixture-checkout', 'open');
  const checking = page.waitForRequest(request => new URL(request.url()).pathname === '/api/plan');
  await page.clock.fastForward(15_000);
  await checking;
  try {
    await expect(page.getByText('Checking your plan…')).toBeVisible();
    await emitCheckoutEvent(page, 'checkout.completed', transactionId);
    await expect(page.getByText('Waiting for payment confirmation.', { exact: true })).toBeVisible();
  } finally {
    release();
  }
  await expect(page.getByText('Checking your plan…')).toHaveCount(0);
  await expect(page.getByText('Waiting for payment confirmation.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue to sandbox checkout' })).toHaveCount(0);
  expect(readsAfterOpening).toBe(2);
  // The next scheduled read, not a second checkout, resolves the hold.
  await page.route('**/api/plan', route => route.fulfill({ json: {
    plan: 'builder', checkoutAvailable: false, activeInterval: 'month',
    subscription: { status: 'active', billingInterval: 'month', periodEndsAt: '2028-06-01T12:00:00.000Z', cancelAt: null },
  } }));
  await page.clock.fastForward(2_000);
  await expect(page.getByText('Your sandbox plan is active.')).toBeVisible();
  expect(attempts).toBe(1);
});

test('a late completion prevents a racing replacement response from opening checkout', async ({ page }) => {
  const { dialog, transactionId } = await startCheckout(page, 'builder', 'month');
  const newId = 'txn_99999999999999999999999999';
  let releaseReplacement!: () => void;
  const replacementResponse = new Promise<void>(resolve => { releaseReplacement = resolve; });
  try {
    await dialog.getByRole('button', { name: 'Close test checkout' }).click();
    await page.getByRole('radio', { name: /^Pro/ }).check();
    await page.route('**/api/plan/checkout', async route => {
      await replacementResponse;
      await route.fulfill({ json: { transactionId: newId } });
    });
    const requested = page.waitForRequest(r => new URL(r.url()).pathname === '/api/plan/checkout' && r.method() === 'POST');
    await page.getByRole('button', { name: 'Replace sandbox checkout' }).click();
    const request = await requested;
    expect(request.postDataJSON().replaceTransactionId).toBe(transactionId);

    await emitCheckoutEvent(page, 'checkout.completed', transactionId);
    const response = checkoutResponse(page);
    releaseReplacement();
    await response;
    await expect(page.getByText('Waiting for payment confirmation.', { exact: true })).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Current plan · Free')).toBeVisible();
  } finally {
    releaseReplacement();
    await reportFixtureStatus(transactionId, 'cancel');
  }
});

test('checking payment after a reload keeps the prior plan until confirmation', async ({ page }) => {
  const { dialog, transactionId } = await startCheckout(page, 'pro', 'year');
  try {
    await reportFixtureStatus(transactionId, 'process');
    await dialog.getByRole('button', { name: 'Return from test checkout' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Waiting for payment confirmation.', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('Waiting for payment confirmation.', { exact: true })).toBeVisible();
    const refresh = page.getByRole('button', { name: 'Check plan status' });
    await expect(refresh).toBeEnabled();
    const status = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/plan' && response.request().method() === 'GET');
    await refresh.click();
    expect(await (await status).json()).toMatchObject({
      plan: 'free',
      checkout: { plan: 'pro', billingInterval: 'year', state: 'processing' },
    });
    await expect(page.getByText('Current plan · Free')).toBeVisible();
    await expect(page.getByRole('button', { name: /sandbox checkout/i })).toHaveCount(0);
  } finally {
    await reportFixtureStatus(transactionId, 'cancel');
  }
});

test('an active subscriber keeps access to past invoices after returning to Free', async ({ page }) => {
  const subscription = 'sub_eeeeeeeeeeeeeeeeeeeeeeeeee';
  // Recreate the state left by a verified billing event without simulating a payment or calling the provider.
  billingSql(`insert into subscriptions (
    account_id, provider, provider_env, provider_subscription_id, provider_customer_id, plan, billing_interval,
    status, current_period_starts_at, current_period_ends_at, provider_updated_at
  ) values (
    (select id from accounts order by created_at limit 1), 'paddle', 'sandbox', '${subscription}',
    'ctm_eeeeeeeeeeeeeeeeeeeeeeeeee', 'pro', 'year', 'active', now(), now() + interval '1 year', now()
  )`);
  try {
    await page.goto('/settings');
    await page.getByRole('link', { name: 'Plan & billing' }).click();
    await expect(page.getByText('Current plan · Pro')).toBeVisible();
    const portal = page.getByRole('link', { name: PORTAL_LABEL });
    await expect(portal).toHaveAttribute('href', PORTAL_URL);
    await expect(portal).toHaveAttribute('referrerpolicy', 'no-referrer');
    await expect(page.getByText('Next renewal', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /sandbox checkout/i })).toHaveCount(0);

    // Simulate the final cancellation after the paid time has ended.
    billingSql(`update subscriptions set status = 'canceled', current_period_ends_at = null, stopped_at = now()
      where provider_env = 'sandbox' and provider_subscription_id = '${subscription}'`);
    await page.reload();
    await expect(page.getByText('Current plan · Free')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Payments and invoices' })).toBeVisible();
    await expect(portal).toHaveAttribute('href', PORTAL_URL);
    await expect(portal).toHaveAttribute('referrerpolicy', 'no-referrer');

    await page.route(PORTAL_URL, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<h1>Sandbox billing portal stand-in</h1>' }),
    );
    const navigation = page.waitForRequest(PORTAL_URL);
    await portal.click();
    expect(await (await navigation).headerValue('referer')).toBeNull();
    await expect(page.getByRole('heading', { name: 'Sandbox billing portal stand-in' })).toBeVisible();
  } finally {
    billingSql(`delete from subscriptions where provider_env = 'sandbox' and provider_subscription_id = '${subscription}'`);
  }
});

// Keep the synthetic usage response in the same state as the synthetic subscription.
async function showPaidUsage(page: Page, plan: 'builder' | 'pro', onHold = () => false) {
  await page.route('**/api/plan/usage', route => route.fulfill({ json: { usage: {
    plan, startsAt: new Date(Date.now() - 86_400_000).toISOString(),
    resetsAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    other: { used: 14, limit: null },
    x: { used: 6, limit: onHold() ? 0 : plan === 'builder' ? 150 : 300 },
    xLinks: { used: 1, limit: onHold() ? 0 : plan === 'builder' ? 25 : 60 },
  } } }));
}

for (const width of [375, 820, 1280]) {
  test(`an active plan refreshes after returning from Paddle at ${width}px without a new checkout`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
    let checkoutCalls = 0;
    await showPaidUsage(page, 'pro');
    let cancelAt: string | null = null;
    const endsAt = new Date(Date.now() + 31_536_000_000).toISOString();
    await page.route('**/api/plan/checkout', route => { checkoutCalls++; return route.abort(); });
    await page.route('**/api/plan', route => route.fulfill({ json: {
      plan: 'pro', checkoutAvailable: false,
      subscription: {
        status: 'active', billingInterval: 'year', periodEndsAt: endsAt, cancelAt,
      },
    } }));
    await page.route(PORTAL_URL, route => route.fulfill({ contentType: 'text/html', body: '<h1>Manage renewal</h1>' }));
    await page.goto('/settings/plan');
    await expect(page.getByText('Next renewal', { exact: true })).toBeVisible();
    await expect(page.locator('dd time')).toHaveAttribute('datetime', endsAt);
    await expect(page.locator('dd time')).toContainText(/\b\d{4}\b.*\d{1,2}:\d{2}/);
    const checked = page.getByText('Plan status checked', { exact: false });
    await expect(checked.locator('time')).toBeVisible();
    const portal = page.getByRole('link', { name: PORTAL_LABEL });
    await portal.press('Enter');
    await expect(page.getByRole('heading', { name: 'Manage renewal' })).toBeVisible();

    cancelAt = endsAt;
    await page.goBack();
    await expect(page.getByText('Subscription ends', { exact: true })).toBeVisible();
    await expect(page.getByText('Renewal is canceled.', { exact: true })).toBeVisible();
    await expect(page.getByText(/switches to Free/)).toBeVisible();
    await expect(page.getByText(/X posts and posts beyond the monthly limit of 15/)).toBeVisible();
    await expect(page.getByText(/or cancel renewal/)).toHaveCount(0);
    const review = page.getByRole('link', { name: 'Review scheduled posts' });
    await expect(review).toHaveAttribute('href', '/?view=scheduled');
    const message = page.getByRole('status').filter({ hasText: 'Renewal is canceled.' });
    const line = message.getByText('Renewal is canceled.', { exact: true });
    expect(await line.evaluate(node => node.clientWidth)).toBeGreaterThan(200);
    await expect(page.getByText('6 of 300')).toBeVisible();
    expect(await message.evaluate(node => node.getBoundingClientRect().top))
      .toBeLessThan(await page.getByRole('heading', { name: 'Your monthly usage' }).evaluate(node => node.getBoundingClientRect().top));
    await expect(portal).toHaveAttribute('href', PORTAL_URL);
    await expect(page.locator('dd time')).toHaveAttribute('datetime', endsAt);
    await expect(page.getByText('Next renewal', { exact: true })).toHaveCount(0);
    expect(checkoutCalls).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    // The signed-in fixture contains only synthetic plan data. Keep evidence scoped to the main region so no account
    // chrome or provider page reaches the revision-bound artifact.
    const evidence = page.locator('main');
    await expect(evidence).toBeVisible();
    const billingAccount = evidence.locator('p').filter({ hasText: /^Billing account · / });
    await expect(billingAccount).toBeVisible();
    const evidencePath = testInfo.outputPath(`plan-return-${width}.png`);
    await evidence.screenshot({ path: evidencePath, mask: [billingAccount], maskColor: '#111827' });
    await testInfo.attach(`plan-return-${width}`, {
      path: evidencePath,
      contentType: 'image/png',
    });
    await review.press('Enter');
    await expect(page).toHaveURL(url => url.searchParams.get('view') === 'scheduled');
    expect(checkoutCalls).toBe(0);
  });
}
test('a failed renewal explains the X cutoff and rechecks after returning from Paddle without a new checkout', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  let checkoutCalls = 0;
  let expired = false;
  let recovered = false;
  await showPaidUsage(page, 'builder', () => expired && !recovered);
  const usage = page.getByRole('region', { name: 'Your monthly usage' });
  const endsAt = new Date(Date.now() + 86_400_000).toISOString();
  await page.route('**/api/plan/checkout', route => { checkoutCalls++; return route.abort(); });
  await page.route('**/api/plan', route => route.fulfill({ json: {
    plan: 'builder', checkoutAvailable: false,
    subscription: {
      billingInterval: 'month', periodEndsAt: null, cancelAt: null,
      ...(recovered ? { status: 'active' } : { status: 'past_due', xGrace: { endsAt, expired } }),
    },
  } }));
  await page.route(PORTAL_URL, route => route.fulfill({ contentType: 'text/html', body: '<h1>Payment methods</h1>' }));
  await page.goto('/settings/plan');
  await expect(page.getByText(/Posting on X will pause on/)).toBeVisible();
  await expect(page.locator('time[datetime="' + endsAt + '"]')).toBeVisible();
  await expect(page.getByText(/limits on other networks stay the same/)).toBeVisible();
  await expect(page.getByText('Next renewal', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /sandbox checkout/i })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

  await expect(usage.getByText('6 of 150')).toBeVisible();
  // Even if the local clock is behind, the server decides when the hold starts.
  expired = true;
  await page.getByRole('button', { name: 'Check plan status' }).press('Enter');
  await expect(page.getByText('Posting on X is on hold.', { exact: false }).first()).toBeVisible();
  await expect(usage.getByText(/Posting on X is on hold/)).toBeVisible();
  await expect(usage.getByText('6 of 150')).toHaveCount(0);
  await expect(page.getByText(/Reschedule any missed posts/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Get help with billing' })).toHaveAttribute('href', '/settings/support?topic=billing');
  const portal = page.getByRole('link', { name: PORTAL_LABEL });
  await expect(portal).toHaveAttribute('referrerpolicy', 'no-referrer');
  await portal.click();
  await expect(page.getByRole('heading', { name: 'Payment methods' })).toBeVisible();
  recovered = true;
  await page.goBack();
  await expect(page.getByText('Your sandbox plan is active.')).toBeVisible();
  await expect(page.getByText(/Payment is past due/)).toHaveCount(0);
  await expect(usage.getByText('6 of 150')).toBeVisible();
  expect(checkoutCalls).toBe(0);
});

test('billing history is hidden for an account outside the sandbox allowlist', async ({ page }) => {
  const allowed = billingSql('select id from accounts order by created_at limit 1');
  if (!/^[a-f0-9-]{36}$/.test(allowed)) throw new Error('Missing the browser fixture account.');
  const other = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  // Keep the signed-in fixture person and point its membership at a real unlisted account.
  billingSql(`begin;
    insert into accounts (id) values ('${other}');
    update memberships set account_id = '${other}' where account_id = '${allowed}';
    commit;`);
  try {
    const settingsPlan = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/plan' &&
      response.request().method() === 'GET');
    await page.goto('/settings');
    expect(await (await settingsPlan).json()).toEqual({ plan: null, checkoutAvailable: false });
    await expect(page.getByRole('link', { name: 'Plan & billing' })).toHaveCount(0);

    const plan = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/plan' &&
      response.request().method() === 'GET');
    await page.goto('/settings/plan');
    expect(await (await plan).json()).toEqual({ plan: null, checkoutAvailable: false });
    await expect(page.getByText('Sandbox checkout is unavailable for this account.')).toBeVisible();
    await expect(page.getByRole('link', { name: PORTAL_LABEL })).toHaveCount(0);
    await expect(page.locator(`a[href="${PORTAL_URL}"]`)).toHaveCount(0);
  } finally {
    billingSql(`begin;
      update memberships set account_id = '${allowed}' where account_id = '${other}';
      delete from accounts where id = '${other}';
      commit;`);
  }
});

test('compare prices on a phone with the keyboard before contacting Paddle', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const requests: string[] = [];
  await page.route('https://*.paddle.com/**', (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  await page.goto('/settings/plan?plan=builder&interval=month');
  await page.getByRole('radio', { name: 'Monthly' }).press('ArrowRight');
  await expect(page.getByText('Builder · $290 USD per year')).toBeVisible();
  await page.getByRole('radio', { name: /^Builder/ }).press('ArrowRight');
  await expect(page.getByText('Pro · $490 USD per year')).toBeVisible();
  await expect(page.getByText('Save $98 a year on Pro')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(axe.violations.map(({ id }) => id)).toEqual([]);
  expect(requests).toEqual([]);
});

test('a declined checkout never loads the payment form supplied in a URL', async ({ page }) => {
  let loads = 0;
  await page.route(PADDLE_SCRIPT, route => { loads++; return route.abort(); });
  await page.route('**/api/plan/checkout', route => route.fulfill({ status: 409, json: { message: 'Checkout refused.' } }));
  await page.goto('/settings/plan?_ptxn=txn_00000000000000000000000001');
  await page.getByRole('button', { name: 'Continue to sandbox checkout' }).click();
  await expect(page.getByText('Checkout refused.')).toBeVisible();
  expect(loads).toBe(0);
});

test('a delayed checkout recovers automatically after a failed status read without opening checkout', async ({ page }) => {
  let checks = 0;
  let checkoutCalls = 0;
  await page.route('**/api/plan/checkout', route => { checkoutCalls++; return route.abort(); });
  await page.route('**/api/plan', route => {
    checks++;
    if (checks === 2) return route.fulfill({ status: 503, json: {} });
    return route.fulfill({ json: checks > 2 ? {
      plan: 'builder', checkoutAvailable: false, activeInterval: 'month',
      subscription: { status: 'active', billingInterval: 'month', periodEndsAt: '2028-06-01T12:00:00.000Z', cancelAt: '2028-06-01T12:00:00.000Z' },
    } : {
      plan: 'free', checkoutAvailable: false,
      checkout: { plan: 'builder', billingInterval: 'month', state: 'uncertain' },
    } });
  });
  await page.goto('/settings/plan');
  await expect(page.getByText(/checking your checkout status/)).toBeVisible();
  await expect(page.getByRole('button', { name: /sandbox checkout/i })).toHaveCount(0);
  await expect(page.getByText('Subscription ends', { exact: true })).toBeVisible({ timeout: 12_000 });
  await expect(page.getByText('Next renewal', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /sandbox checkout/i })).toHaveCount(0);
  expect(checks).toBe(3);
  expect(checkoutCalls).toBe(0);
});

for (const trigger of ['manual refresh', 'completion'] as const) {
  test(`a ${trigger} during the final automatic read gets one fresh status without another checkout`, async ({ page }) => {
    const now = new Date();
    await page.clock.install({ time: now });
    await page.clock.pauseAt(new Date(now.getTime() + 1_000));
    await standInForCheckout(page, true);
    const transactionId = 'txn_00000000000000000000000003';
    let starts = 0;
    let reads = 0;
    let settled = false;
    let release!: () => void;
    const stalled = new Promise<void>(resolve => { release = resolve; });
    const reference = (n: number) => `123e4567-e89b-42d3-a456-${String(n).padStart(12, '0')}`;
    await page.route('**/api/plan/checkout', route => {
      starts++;
      return route.fulfill({ json: { transactionId } });
    });
    await page.route('**/api/plan', async route => {
      if (trigger === 'completion' && !starts) return route.fulfill({ json: { plan: 'free', checkoutAvailable: true } });
      const n = ++reads;
      const snapshot = settled ? {
        plan: 'builder', checkoutAvailable: false, activeInterval: 'month',
        subscription: { status: 'active', billingInterval: 'month', periodEndsAt: '2028-06-01T12:00:00.000Z', cancelAt: null },
      } : {
        plan: 'free', checkoutAvailable: false,
        checkout: { plan: 'builder', billingInterval: 'month', state: 'processing', reference: reference(n) },
      };
      if (n === 7) await stalled;
      await route.fulfill({ json: snapshot });
    });
    await page.goto('/settings/plan');
    if (trigger === 'completion') {
      await page.getByRole('button', { name: 'Continue to sandbox checkout' }).click();
      await expect(page.locator('html')).toHaveAttribute('data-fixture-checkout', 'open');
      await page.clock.fastForward(15_000);
    }
    await expect(page.getByText(reference(1), { exact: false })).toBeVisible();
    for (const [index, delay] of [2, 4, 8, 16, 32].entries()) {
      await page.clock.fastForward(delay * 1_000);
      await expect(page.getByText(reference(index + 2), { exact: false })).toBeVisible();
    }
    const finalRead = page.waitForRequest(r => new URL(r.url()).pathname === '/api/plan');
    await page.clock.fastForward(32_000);
    await finalRead;
    try {
      await expect.poll(() => reads).toBe(7);
      settled = true;
      if (trigger === 'completion') await emitCheckoutEvent(page, 'checkout.completed', transactionId);
      else await page.getByRole('button', { name: 'Check plan status' }).click();
      await expect(page.getByText('Checking your plan…')).toBeVisible();
      await expect(page.getByRole('button', { name: /sandbox checkout/i })).toHaveCount(0);
      expect(reads).toBe(7);
    } finally {
      release();
    }
    await expect(page.getByText('Your sandbox plan is active.')).toBeVisible();
    await page.clock.fastForward(60_000);
    expect(reads).toBe(8);
    expect(starts).toBe(trigger === 'completion' ? 1 : 0);
    expect(await page.locator('html').getAttribute('data-fixture-checkout')).toBe(trigger === 'completion' ? 'open' : null);
  });
}

test('a payment verified after 52 seconds becomes active while the plan page waits', async ({ page }) => {
  let settled = false;
  let checkoutCalls = 0;
  let checks = 0;
  const referenceFor = (check: number) => `123e4567-e89b-42d3-a456-${String(check).padStart(12, '0')}`;
  const now = new Date();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(new Date(now.getTime() + 1_000));
  await page.route('**/api/plan/checkout', route => { checkoutCalls++; return route.abort(); });
  await page.route('**/api/plan', route => {
    checks++;
    return route.fulfill({ json: settled ? {
      plan: 'builder', checkoutAvailable: false, activeInterval: 'month',
      subscription: { status: 'active', billingInterval: 'month', periodEndsAt: '2028-06-01T12:00:00.000Z', cancelAt: null },
    } : {
      plan: 'free', checkoutAvailable: false,
      checkout: { plan: 'builder', billingInterval: 'month', state: 'processing', reference: referenceFor(checks) },
    } });
  });
  await page.goto('/settings/plan');
  await expect(page.getByText('Waiting for payment confirmation.', { exact: true })).toBeVisible();
  await expect(page.getByText(referenceFor(1), { exact: false })).toBeVisible();
  for (const delay of [2, 4, 8, 16]) {
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/plan');
    await page.clock.fastForward(delay * 1_000);
    await response;
    await expect(page.getByText(referenceFor(checks), { exact: false })).toBeVisible();
    await expect(page.getByText('Waiting for payment confirmation.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /sandbox checkout/i })).toHaveCount(0);
  }
  await page.clock.fastForward(22_000);
  settled = true;
  await expect(page.getByText('Waiting for payment confirmation.', { exact: true })).toBeVisible();
  const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/plan');
  await page.clock.fastForward(10_000);
  await response;
  await expect(page.getByText('Your sandbox plan is active.')).toBeVisible();
  await expect(page.getByText('Waiting for payment confirmation.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /sandbox checkout/i })).toHaveCount(0);
  await page.clock.fastForward(60_000);
  expect(checks).toBe(6);
  expect(checkoutCalls).toBe(0);
});

test('a completion callback blocks another checkout across a reload while the provider still reports open', async ({ page }) => {
  const { dialog, transactionId } = await startCheckout(page, 'builder', 'month');
  try {
    await dialog.getByRole('button', { name: 'Return from test checkout' }).click();
    await expect(page.getByText('Waiting for payment confirmation.', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('Waiting for payment confirmation.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /sandbox checkout/i })).toHaveCount(0);
    await expect(page.getByText('Your sandbox plan is active.')).toHaveCount(0);
  } finally {
    await reportFixtureStatus(transactionId, 'cancel');
  }
});

test('a verified cancellation releases a completed checkout in the same tab', async ({ page }) => {
  const { dialog, transactionId } = await startCheckout(page, 'builder', 'month');
  let transactionToClean = transactionId;
  try {
    await dialog.getByRole('button', { name: 'Return from test checkout' }).click();
    await expect(page.getByText('Waiting for payment confirmation.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /sandbox checkout/i })).toHaveCount(0);
    await reportFixtureStatus(transactionId, 'cancel');
    // Allow the automatic status check to clear the pending state without a reload.
    const start = page.getByRole('button', { name: 'Continue to sandbox checkout' });
    await expect(start).toBeVisible({ timeout: 8500 });
    const second = checkoutResponse(page);
    await start.click();
    const response = await second;
    expect(response.status()).toBe(200);
    transactionToClean = (await response.json()).transactionId;
    expect(transactionToClean).not.toBe(transactionId);
    await expect(dialog).toHaveAttribute('data-transaction', transactionToClean);
    await dialog.getByRole('button', { name: 'Close test checkout' }).click();
  } finally {
    await reportFixtureStatus(transactionToClean, 'cancel');
  }
});

test('a checkout error displays a support reference for the customer to copy', async ({ page }) => {
  const reference = '123e4567-e89b-42d3-a456-426614174000';
  await page.route('**/api/plan/checkout', route => route.fulfill({ status: 503, contentType: 'application/json', headers: { 'x-builtiz-reference': reference }, body: '{}' }));
  await page.goto('/settings/plan?plan=builder&interval=month');
  await page.getByRole('button', { name: 'Continue to sandbox checkout' }).click();
  await expect(page.getByText(new RegExp(reference))).toBeVisible();
  await page.goto('/settings/support');
  await page.getByLabel('Reference or other context (optional)').fill(reference);
  await page.getByText('Show text to copy').click();
  await expect(page.getByText(new RegExp(reference))).toBeVisible();
});


test('a checkout with payer details requires explicit confirmation before restart', async ({ page }) => {
  const previousId = 'txn_00000000000000000000000001';
  const newId = 'txn_00000000000000000000000002';
  const requests: unknown[] = [];
  await standInForCheckout(page);
  await page.route('**/api/plan', (route) => route.fulfill({ json: {
    plan: 'free', checkoutAvailable: true,
    checkout: { plan: 'builder', billingInterval: 'month', state: 'restart', transactionId: previousId },
  } }));
  await page.route('**/api/plan/checkout', (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { transactionId: newId } });
  });

  await page.goto('/settings/plan?plan=pro&interval=year');
  const review = page.getByRole('button', { name: 'Review restart' });
  const confirmation = page.getByRole('alertdialog', { name: 'Restart checkout?' });
  const provider = page.getByRole('dialog', { name: 'Payment provider stand-in' });
  await expect(page.getByRole('button', { name: /resume.*checkout/i })).toHaveCount(0);
  await review.click();
  await expect(confirmation).toContainText('Builder monthly');
  await expect(confirmation).toContainText('Pro yearly');
  await confirmation.getByRole('button', { name: 'Go back' }).click();
  await expect(confirmation).toHaveCount(0);
  await expect(review).toBeFocused();
  await expect(provider).toHaveCount(0);
  expect(requests).toEqual([]);

  await review.click();
  await confirmation.getByRole('button', { name: 'Close and start new checkout' }).click();
  await expect(provider).toHaveAttribute('data-transaction', newId);
  expect(requests).toEqual([{ plan: 'pro', billingInterval: 'year', replaceTransactionId: previousId, restart: true }]);
});

test('an uncertain checkout hands off its reference to support without opening or repeating checkout', async ({ page }) => {
  const reference = '123e4567-e89b-42d3-a456-426614174000';
  const initialReference = 'd0f566b7-4d7c-47f9-8b58-b7b1d2f801a8';
  const newerReference = '345e6789-e89b-42d3-a456-426614174000';
  let statusReference: string | undefined = reference;
  let checkoutCalls = 0;
  let scriptLoads = 0;
  await page.route(PADDLE_SCRIPT, (route) => { scriptLoads++; return route.abort(); });
  let checks = 0;
  const now = new Date();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(new Date(now.getTime() + 1_000));
  await page.route('**/api/plan', route => {
    if (!checkoutCalls) return route.fulfill({ json: { plan: 'free', checkoutAvailable: true } });
    checks++;
    return route.fulfill({ json: {
      plan: 'free', checkoutAvailable: false,
      checkout: { plan: 'builder', billingInterval: 'month', state: checks % 2 ? 'processing' : 'uncertain', reference: statusReference },
    } });
  });
  await page.route('**/api/plan/checkout', (route) => {
    checkoutCalls++;
    return route.fulfill({
      status: 503, headers: { 'x-builtiz-reference': initialReference }, json: { code: 'checkout_unconfirmed' },
    });
  });

  await page.goto('/settings/plan');
  await page.getByRole('button', { name: 'Continue to sandbox checkout' }).click();
  await expect(page.getByText(/checking your checkout status/)).toBeVisible();
  await expect(page.getByText(initialReference, { exact: false })).toBeVisible();
  for (const delay of [2, 4, 8, 16, 32, 32]) {
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/plan');
    await page.clock.fastForward(delay * 1_000);
    await response;
    await expect(page.getByText(checks % 2 ? /Waiting for payment confirmation/ : /checking your checkout status|taking longer/)).toBeVisible();
    await expect(page.getByText(reference, { exact: false })).toBeVisible();
    await expect(page.getByText(initialReference, { exact: false })).toHaveCount(0);
  }
  await expect(page.getByText(/taking longer than usual/)).toBeVisible();
  await page.clock.fastForward(60_000);
  expect(checks).toBe(6);
  await page.clock.resume();
  await expect(page.getByText(reference, { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: /sandbox checkout|try again/i })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(reference, { exact: false })).toBeVisible();
  const support = page.getByRole('link', { name: 'Contact Builtiz support' });
  await expect(support).toHaveAttribute('href', '/settings/support?ref=' + reference);

  statusReference = undefined;
  await page.getByRole('button', { name: 'Check plan status' }).click();
  await expect(support).toHaveAttribute('href', '/settings/support?topic=billing');
  await expect(page.getByText(reference, { exact: false })).toHaveCount(0);

  await page.setViewportSize({ width: 375, height: 812 });
  statusReference = newerReference;
  const refresh = page.getByRole('button', { name: 'Check plan status' });
  await refresh.press('Enter');
  await expect(support).toHaveAttribute('href', '/settings/support?ref=' + newerReference);
  await expect(refresh).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(support).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Help and feedback' })).toBeVisible();
  await expect(page.getByLabel('Topic')).toHaveValue('Billing');
  await expect(page.getByLabel('Reference or other context (optional)')).toHaveValue(newerReference);
  expect(checkoutCalls).toBe(1);
  expect(scriptLoads).toBe(0);
});

test('a Free account with upgrades unavailable can continue writing or get billing help without paying', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route('**/api/plan', route => route.fulfill({ json: { plan: 'free', checkoutAvailable: false } }));
  await page.goto('/settings/plan');
  await expect(page.getByText(/X requires a paid plan/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to Write' })).toHaveAttribute('href', '/');
  await expect(page.getByRole('button', { name: /Continue to .*checkout/ })).toHaveCount(0);
  await page.getByRole('link', { name: 'Get help with billing' }).click();
  await expect(page.getByLabel('Topic')).toHaveValue('Billing');
  await expect(page.getByRole('link', { name: /Open Plan and billing/ })).toHaveCount(0);
  await expect(page.getByText(/Write a message to enable sending/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send to Builtiz' })).toBeDisabled();
  await page.getByLabel('Your message').fill('When will upgrades be available?');
  await expect(page.getByRole('button', { name: 'Send to Builtiz' })).toBeEnabled();
});

test('returning to a Free tab rechecks an open checkout before resuming a payment completed elsewhere', async ({ page }) => {
  let settled = false;
  let starts = 0;
  await page.route('**/api/plan/checkout', route => { starts++; return route.abort(); });
  await page.route('**/api/plan', route => route.fulfill({ json: settled ? {
    plan: 'builder', checkoutAvailable: false, activeInterval: 'month',
    subscription: { status: 'active', billingInterval: 'month', periodEndsAt: '2028-06-01T12:00:00.000Z', cancelAt: null },
  } : {
    plan: 'free', checkoutAvailable: true,
    checkout: { state: 'open', plan: 'builder', billingInterval: 'month', transactionId: 'txn_00000000000000000000000008' },
  } }));
  await page.goto('/settings/plan');
  const resume = page.getByRole('button', { name: 'Resume sandbox checkout' });
  await expect(resume).toBeVisible();
  settled = true;
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.getByText('Next renewal', { exact: true })).toBeVisible();
  await expect(resume).toHaveCount(0);
  expect(starts).toBe(0);
});

test('a past-due plan keeps its cancellation date and rechecks before showing Free', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const start = new Date('2028-02-18T14:00:00.000Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1_000));
  const cancelAt = new Date(start.getTime() + 61_000).toISOString();
  let ended = false;
  let reads = 0;
  let attempts = 0;
  await page.route('**/api/plan/checkout', route => { attempts++; return route.abort(); });
  await page.route('**/api/plan', route => {
    reads++;
    return route.fulfill({ json: ended ? { plan: 'free', checkoutAvailable: false } : {
      plan: 'builder', checkoutAvailable: false,
      subscription: {
        status: 'past_due', billingInterval: 'month', periodEndsAt: null, cancelAt,
        xGrace: { endsAt: '2028-02-19T14:00:00.000Z', expired: false },
      },
    } });
  });
  await page.goto('/settings/plan');
  await expect(page.getByText(/Payment is past due/)).toBeVisible();
  await expect(page.getByText('Subscription ends', { exact: true })).toBeVisible();
  await expect(page.locator('dd time')).toHaveAttribute('datetime', cancelAt);
  await expect(page.getByText(/Posting on X will pause on/)).toHaveCount(0);
  await expect(page.getByText(/or cancel renewal/)).toHaveCount(0);
  await expect(page.getByRole('link', { name: PORTAL_LABEL })).toHaveAttribute('href', PORTAL_URL);
  const before = reads;
  await page.clock.fastForward(60_000);
  await expect.poll(() => reads).toBe(before + 1);
  // The provider still reports the plan. Do not infer Free or retry in a loop from the clock alone.
  await page.clock.fastForward(5_000);
  await expect(page.getByText('Current plan · Builder')).toBeVisible();
  expect(reads).toBe(before + 1);
  ended = true;
  await page.getByRole('button', { name: 'Check plan status' }).click();
  await expect(page.getByText('Current plan · Free')).toBeVisible();
  await expect(page.getByText('Renewal is canceled.')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Refund policy' })).toHaveAttribute('href', E2E.siteUrl + '/refunds');
  await expect(page.getByRole('link', { name: PORTAL_LABEL })).toHaveAttribute('href', PORTAL_URL);
  expect(attempts).toBe(0);
});
