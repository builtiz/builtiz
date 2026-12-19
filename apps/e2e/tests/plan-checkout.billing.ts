import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const PADDLE_SCRIPT = 'https://cdn.paddle.com/paddle/v2/paddle.js';

// The browser talks to Builtiz's real API, which calls the local stand-in for Paddle's server API.
// Replace Paddle.js at the browser boundary so it cannot contact Paddle directly.
async function standInForCheckout(page: Page) {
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
            const auto = new URLSearchParams(location.search).get('_ptxn');
            if (auto) this.Checkout.open({ transactionId: auto });
          },
          Checkout: {
            open({ transactionId }) {
              const dialog = document.createElement('dialog');
              dialog.setAttribute('aria-label', 'Payment provider stand-in');
              dialog.dataset.environment = environment;
              dialog.dataset.transaction = transactionId;
              for (const [label, name] of [
                ['Close test checkout', 'checkout.closed'],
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

async function cancelFixtureTransaction(transactionId: string) {
  const fixture = process.env.E2E_PADDLE_FIXTURE;
  if (!fixture || !/^http:\/\/127\.0\.0\.1:\d+$/.test(fixture) || !/^txn_[0-9]{26}$/.test(transactionId)) {
    throw new Error('A checkout transaction can be canceled here only on the local provider stand-in.');
  }
  const response = await fetch(`${fixture}/fixtures/transactions/${transactionId}/cancel`, { method: 'POST' });
  expect(response.status).toBe(200);
}

test('monthly Builder checkout can be closed and started again', async ({ page }) => {
  const { dialog, transactionId } = await startCheckout(page, 'builder', 'month');
  try {
    await dialog.getByRole('button', { name: 'Close test checkout' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Checkout closed.', { exact: true })).toBeVisible();
    const restart = page.getByRole('button', { name: 'Continue to sandbox checkout' });
    const reopened = checkoutResponse(page);
    await restart.click();
    const response = await reopened;
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ transactionId });
    await expect(dialog).toHaveAttribute('data-transaction', transactionId);
  } finally {
    // Removing the browser overlay leaves the reservation open. Run the next test only
    // after the provider stand-in can report its own cancellation to Builtiz.
    await cancelFixtureTransaction(transactionId);
  }
});

test('yearly Pro returns to a pending state until the server confirms payment', async ({ page }) => {
  const { dialog, transactionId } = await startCheckout(page, 'pro', 'year');
  try {
    await dialog.getByRole('button', { name: 'Return from test checkout' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Waiting for payment confirmation.', { exact: true })).toBeVisible();
    const refresh = page.getByRole('button', { name: 'Check plan status' });
    await expect(refresh).toBeEnabled();
    const status = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/plan' && response.request().method() === 'GET');
    await refresh.click();
    expect(await (await status).json()).toMatchObject({ plan: 'free' });
    await expect(page.getByText('Waiting for payment confirmation.', { exact: true })).toBeVisible();
  } finally {
    await cancelFixtureTransaction(transactionId);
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
