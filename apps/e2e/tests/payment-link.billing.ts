import { expect, test } from '@playwright/test';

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

for (const terminalEvent of ['checkout.closed', 'checkout.error']) {
  test(`payment link accepts a matching completion after ${terminalEvent}`, async ({ page }) => {
    await page.route('https://*.paddle.com/**', (route) => route.abort());
    await page.route(sdkUrl, (route) => route.fulfill({ contentType: 'application/javascript', body: `
      window.Paddle = {
        Environment: { set() {} },
        Initialize({ eventCallback }) {
          window.addEventListener('paddle-test-event', event => eventCallback(event.detail));
        },
        Checkout: { open() { document.documentElement.dataset.fixtureCheckout = 'open'; } },
      };
    ` }));
    const emit = (name: string, id?: string) => page.evaluate(({ name, id }) => {
      window.dispatchEvent(new CustomEvent('paddle-test-event', { detail: { name, data: { transaction_id: id } } }));
    }, { name, id });

    await page.goto(`/pay?_ptxn=${transactionId}`);
    const start = page.getByRole('button', { name: 'Continue to sandbox checkout' });
    await start.click();
    await expect(start).toBeDisabled();
    // The SDK fixture registers its callback only after the script finishes loading.
    await expect(page.locator('html')).toHaveAttribute('data-fixture-checkout', 'open');
    await emit(terminalEvent, transactionId);
    await expect(start).toBeEnabled();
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
