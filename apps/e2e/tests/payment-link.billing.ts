import { expect, test, type Page } from '@playwright/test';
import { PERSON } from './person.ts';

test.use({ storageState: { cookies: [], origins: [] } });

const sdkUrl = 'https://cdn.paddle.com/paddle/v2/paddle.js';
const transactionId = 'txn_00000000000000000000000001';

test('signed-out payment link opens exactly once on request and strips the provider query before starting Paddle', async ({ page }) => {
  await page.route('https://*.paddle.com/**', (route) => route.abort());
  let loads = 0;
  await page.route(sdkUrl, (route) => {
    loads += 1;
    return route.fulfill({ contentType: 'application/javascript', body: `
      let environment;
      let events;
      function show(transactionId) {
        const form = document.createElement('div');
        form.setAttribute('role', 'dialog');
        form.setAttribute('aria-label', 'Sandbox payment form fixture');
        form.dataset.transaction = transactionId;
        form.dataset.environment = environment;
        const done = document.createElement('button');
        done.textContent = 'Return from test checkout';
        done.onclick = () => {
          form.remove();
          events({name: 'checkout.completed', data: {transaction_id: transactionId}});
        };
        form.append(done);
        document.body.append(form);
      }
      window.Paddle = {
        Environment: { set(value) { environment = value; } },
        Initialize({ eventCallback }) {
          events = eventCallback;
          const fromQuery = new URLSearchParams(location.search).get('_ptxn');
          if (fromQuery) show(fromQuery);
        },
        Checkout: { open({ transactionId }) { show(transactionId); } }
      };` });
  });

  const response = await page.goto(`/pay?_ptxn=${transactionId}`);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Sandbox checkout' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'View plan in Builtiz' })).toHaveAttribute('href', '/settings/plan');
  expect(loads).toBe(0);
  await page.getByRole('button', { name: 'Continue to sandbox checkout' }).click();
  const form = page.getByRole('dialog', { name: 'Sandbox payment form fixture' });
  await expect(form).toHaveCount(1);
  await expect(form).toHaveAttribute('data-transaction', transactionId);
  await expect(form).toHaveAttribute('data-environment', 'sandbox');
  expect(new URL(page.url()).search).toBe('');
  expect(loads).toBe(1);
  await form.getByRole('button', { name: 'Return from test checkout' }).click();
  await expect(page.getByText('Check your plan in Builtiz for the payment status.')).toBeVisible();
});

async function silentPaymentForm(page: Page) {
  await page.route('https://*.paddle.com/**', route => route.abort());
  await page.route(sdkUrl, route => route.fulfill({ contentType: 'application/javascript', body: `
    window.Paddle = {
      Environment: { set() {} },
      Initialize({ eventCallback }) {
        window.addEventListener('paddle-test-event', event => eventCallback(event.detail));
      },
      Checkout: {
        open() { document.documentElement.dataset.fixtureCheckout = (document.documentElement.dataset.fixtureCheckout || '') + 'open'; },
        close() { document.documentElement.dataset.fixtureCheckout += 'close'; },
      },
    };
  ` }));
  return (name: string, id?: string) => page.evaluate(({ name, id }) => {
    window.dispatchEvent(new CustomEvent('paddle-test-event', { detail: { name, data: { transaction_id: id } } }));
  }, { name, id });
}

for (const loaded of [false, true]) {
  test(`signed-out payment link waits for a late completion when the form is ${loaded ? 'loaded' : 'silent'}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const now = new Date();
    await page.clock.install({ time: now });
    await page.clock.pauseAt(new Date(now.getTime() + 1_000));
    const emit = await silentPaymentForm(page);
    let attempts = 0;
    await page.route('**/api/plan/checkout', route => { attempts++; return route.abort(); });
    await page.goto(`/pay?_ptxn=${transactionId}`);
    await page.getByRole('button', { name: 'Continue to sandbox checkout' }).click();
    const sdk = page.locator('html');
    await expect(sdk).toHaveAttribute('data-fixture-checkout', 'open');
    const warning = page.getByText('The payment form is taking longer than expected.');
    if (loaded) await emit('checkout.loaded', transactionId);
    await page.clock.fastForward(14_999);
    await expect(warning).toHaveCount(0);
    await page.clock.fastForward(1);
    if (loaded) {
      await expect(warning).toHaveCount(0);
    } else {
      await expect(warning).toBeVisible();
      await expect(page.getByRole('button', { name: 'Continue to sandbox checkout' })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'View plan in Builtiz' })).toHaveAttribute('href', '/settings/plan');
      await emit('checkout.completed', 'txn_99999999999999999999999999');
      await expect(warning).toBeVisible();
    }
    await expect(sdk).toHaveAttribute('data-fixture-checkout', 'open');
    await emit('checkout.completed', transactionId);
    await expect(page.getByText('Check your plan in Builtiz for the payment status.')).toBeVisible();
    await expect(warning).toHaveCount(0);
    await expect(sdk).toHaveAttribute('data-fixture-checkout', 'open');
    expect(attempts).toBe(0);
  });
}

for (const terminalEvent of ['checkout.closed', 'checkout.error']) {
  test(`payment link accepts a matching completion after ${terminalEvent}`, async ({ page }) => {
    const emit = await silentPaymentForm(page);
    await page.goto(`/pay?_ptxn=${transactionId}`);
    const start = page.getByRole('button', { name: 'Continue to sandbox checkout' });
    await start.click();
    await expect(start).toBeDisabled();
    // The SDK fixture registers its callback only after the script finishes loading.
    await expect(page.locator('html')).toHaveAttribute('data-fixture-checkout', 'open');
    await emit(terminalEvent, transactionId);
    await expect(start).toBeEnabled();
    await expect(page.getByRole('link', { name: 'View plan in Builtiz' })).toHaveAttribute('href', '/settings/plan');
    await emit('checkout.completed', 'txn_99999999999999999999999999');
    await emit('checkout.completed');
    await expect(start).toBeEnabled();
    await emit('checkout.completed', transactionId);
    await expect(start).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'View plan in Builtiz' })).toHaveAttribute('href', '/settings/plan');
  });
}

test('missing, malformed and repeated links keep checkout unavailable', async ({ page }) => {
  let loads = 0;
  await page.route(sdkUrl, (route) => {
    loads += 1;
    return route.abort();
  });
  for (const query of ['', '?_ptxn=txn_invalid', `?_ptxn=${transactionId}&_ptxn=${transactionId}`]) {
    expect((await page.goto(`/pay${query}`))?.status()).toBe(200);
    await expect(page.getByText('This sandbox payment link is unavailable.')).toBeVisible();
    const recovery = page.getByRole('link', { name: 'Check my plan' });
    await expect(recovery).toHaveAttribute('href', '/settings/plan');
    await expect(recovery).toHaveAttribute('referrerpolicy', 'no-referrer');
    await expect(page.getByRole('button', { name: 'Continue to sandbox checkout' })).toHaveCount(0);
  }
  expect(loads).toBe(0);
});

test('payment link completion survives sign-in and waits through stale open and restart responses', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const emit = await silentPaymentForm(page);
  let starts = 0;
  let reported = 'open';
  await page.route('**/api/plan/checkout', route => { starts++; return route.abort(); });
  await page.route('**/api/plan', route => route.fulfill({ json: reported === 'active' ? {
    plan: 'builder', checkoutAvailable: false, activeInterval: 'month',
    subscription: { status: 'active', billingInterval: 'month', periodEndsAt: '2028-06-01T12:00:00.000Z', cancelAt: null },
  } : {
    plan: 'free', checkoutAvailable: true,
    checkout: { state: reported, plan: 'builder', billingInterval: 'month', transactionId },
  } }));
  await page.goto(`/pay?_ptxn=${transactionId}`);
  await page.getByRole('button', { name: 'Continue to sandbox checkout' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-fixture-checkout', 'open');
  await emit('checkout.completed', transactionId);
  await expect(page.getByText('Check your plan in Builtiz for the payment status.')).toBeVisible();
  await page.getByRole('link', { name: 'View plan in Builtiz' }).click();
  await expect(page).toHaveURL(url => url.pathname === '/sign-in' && url.searchParams.get('next') === '/settings/plan');
  await page.getByLabel('Email', { exact: true }).fill(PERSON.email);
  await page.getByLabel('Password', { exact: true }).fill(PERSON.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const waiting = page.getByText('Waiting for payment confirmation.', { exact: true });
  await expect(waiting).toBeVisible();
  await expect(page.getByRole('button', { name: /sandbox checkout/i })).toHaveCount(0);
  reported = 'restart';
  await page.reload();
  await expect(waiting).toBeVisible();
  await expect(page.getByRole('button', { name: /sandbox checkout/i })).toHaveCount(0);
  reported = 'active';
  await expect(page.getByText('Next renewal', { exact: true })).toBeVisible({ timeout: 8500 });
  await expect(waiting).toHaveCount(0);
  expect(starts).toBe(0);
});
