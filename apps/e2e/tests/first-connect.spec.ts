import { execFileSync } from 'node:child_process';
import { expect, test } from './traffic.ts';
import { E2E } from '../ports.mjs';

/** The run's own database, as scripts/run.mjs names it: never any other. */
function runDatabase(): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  if (!database.endsWith(`/${E2E.database}`)) throw new Error(`This test reads only ${E2E.database}; E2E_DATABASE_URL names another database.`);
  return database;
}
const sql = (text: string): string => execFileSync('psql', ['-X', runDatabase(), '-At', '-v', 'ON_ERROR_STOP=1', '-c', text]).toString().trim();

// The API refuses network stand-ins in production, as these tests run it, so the connect itself is not made here:
// exercise the return address with fictional accounts and a saved draft.
test.describe('the first social account, from a new post (T9)', () => {
  test.afterAll(() => {
    sql(`delete from drafts where id in (select draft_id from draft_texts where text = 'My first post with Builtiz.')`);
  });

  test('opens the networks over the draft, a form network takes their place, and closing keeps the person on their words', async ({ page }) => {
    // The person starts with no social account: otherwise the draft offers no Connect, and this test would prove nothing.
    expect(sql('select count(*) from social_accounts')).toBe('0');

    await page.goto('/drafts/new');
    await page.getByRole('textbox', { name: 'Text' }).fill('My first post with Builtiz.');
    // The first save names the draft in the address.
    await expect(page).toHaveURL(/\/drafts\/[0-9a-f-]{36}$/);
    const draft = new URL(page.url()).pathname;

    await page.getByRole('button', { name: 'Connect a social account' }).click();
    const picker = page.getByRole('dialog');
    await expect(picker.getByRole('heading', { name: 'Connect a social account' })).toBeVisible();
    await picker.getByRole('button', { name: 'Connect Bluesky' }).click();

    // Bluesky's form takes the picker's place, still over the draft, with nothing lost behind it.
    const form = page.getByRole('dialog');
    await expect(form.getByPlaceholder('name.bsky.social')).toBeVisible();
    await expect(page).toHaveURL((address) => address.pathname === draft);
    await form.getByRole('button', { name: 'Close' }).first().click();

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).toHaveURL((address) => address.pathname === draft);
    await expect(page.getByRole('textbox', { name: 'Text' })).toHaveText('My first post with Builtiz.');
  });
});

test.describe('returning from a refused reconnect', () => {
  const original = '9eab8385-0881-4dfd-8779-9acbb822c607';
  const accounts = ['db19f51d-b9dd-41d6-9cdf-3906c0f03667', original].map((id, index) => ({
    id, network: 'linkedin', networkAccountId: `fixture-${index}`, handle: '', name: index ? 'Sunday Library' : 'Repair Club',
    state: 'connected', problem: null, signInEndsAt: null, textMax: null, senderName: null,
    avatarUrl: null, connectedAt: '2026-12-19T15:00:00Z', onHold: 0,
  }));

  test.beforeEach(async ({ page }) => {
    await page.route('**/api/social-accounts', route => route.fulfill({ json: {
      accounts, turnedOn: true, offered: ['linkedin'], onTestNetwork: 0, counted: [],
    } }));
    await page.route('**/api/assistants', route => route.fulfill({ json: [] }));
  });

  test.afterAll(() => {
    sql("delete from drafts where id in (select draft_id from draft_texts where text = 'Sunday opening hours.')");
  });

  test('one click opens the original account and Back returns to the saved draft without a second refusal', async ({ page, traffic }) => {
    await page.setViewportSize({ width: 375, height: 780 });
    await page.goto('/drafts/new');
    const text = page.getByRole('textbox', { name: 'Text' });
    await text.fill('Sunday opening hours.');
    await expect(page).toHaveURL(/\/drafts\/[0-9a-f-]{36}$/);
    const draft = new URL(page.url()).pathname;
    await page.goto(`${draft}?network=linkedin&problem=posting_not_allowed&repairAccount=${original}`);
    const view = page.getByRole('button', { name: 'View permissions', exact: true });
    await expect(view).toBeVisible();
    await expect(page).toHaveURL(draft);
    await expect(text).toHaveText('Sunday opening hours.');
    const explanation = page.locator('[data-message=failed]').getByText("Couldn't reconnect Sunday Library. LinkedIn didn't grant posting access.", { exact: true });
    await expect(explanation).toBeVisible();
    // Read both boxes in one frame while the notice is sliding into view.
    const layout = await explanation.evaluate(element => {
      const text = element.getBoundingClientRect();
      const action = element.closest('[data-message]')!.querySelector('button')!.getBoundingClientRect();
      return { width: text.width, gap: action.top - text.bottom };
    });
    expect(layout.width).toBeGreaterThan(200);
    expect(layout.gap).toBeGreaterThanOrEqual(0);
    const evidence = process.env.BUILTIZ_ACCESS_EVIDENCE;
    if (evidence) await page.screenshot({ animations: 'disabled', path: `${evidence}/refused-375.png` });
    await view.click();
    await expect(page.getByRole('heading', { name: 'Permissions for Sunday Library' })).toBeFocused();
    await expect(page.getByRole('heading', { name: 'Permissions for Repair Club' })).toHaveCount(0);
    if (evidence) await page.screenshot({ animations: 'disabled', path: `${evidence}/repair-375.png` });
    await page.goBack();
    await expect(page).toHaveURL(draft);
    await expect(text).toHaveText('Sunday opening hours.');
    await expect(view).toHaveCount(0);
    expect(traffic.sent.filter(item => item.method !== 'GET' && /\/api\/(social-accounts|assistants)/.test(item.url))).toEqual([]);
  });

  test('a callback naming an account on another network goes to the list without starting sign-in', async ({ page, traffic }) => {
    await page.goto(`/calendar?network=threads&problem=posting_not_allowed&repairAccount=${original}`);
    await page.getByRole('button', { name: 'View social accounts', exact: true }).click();
    await expect(page).toHaveURL('/social-accounts');
    await expect(page.getByRole('button', { name: 'Permissions for Sunday Library' })).toHaveAttribute('aria-expanded', 'false');
    expect(traffic.sent.filter(item => item.method !== 'GET' && /\/api\/(social-accounts|assistants)/.test(item.url))).toEqual([]);
  });

  test('an earlier panel cannot steer a refused reconnect to the wrong account', async ({ page, traffic }) => {
    const other = accounts[0]!.id;
    await page.goto(`/social-accounts?access=${other}&reconnect=${other}&network=linkedin&problem=other_account&repairAccount=${original}`);
    const view = page.getByRole('button', { name: 'View permissions', exact: true });
    await expect(view).toBeVisible();
    await expect(page).toHaveURL('/social-accounts');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Permissions for Repair Club' })).toHaveCount(0);
    await view.click();
    await expect(page.getByRole('heading', { name: 'Permissions for Sunday Library' })).toBeFocused();
    expect(traffic.sent.filter(item => item.method !== 'GET' && /\/api\/(social-accounts|assistants)/.test(item.url))).toEqual([]);
  });

  for (const width of [390, 640, 768, 820, 1366]) test(`an unavailable network offers a way back without starting over at ${width}px`, async ({ page, traffic }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/calendar?network=threads&problem=not_offered&newConnect=1');
    await expect(page.getByText('Threads connections are unavailable for this workspace. Nothing was connected.', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again', exact: true })).toHaveCount(0);
    await expect(page).toHaveURL(/\/calendar$/);
    const action = page.getByRole('button', { name: 'View social accounts', exact: true });
    const notice = page.locator('[data-sonner-toast]').filter({ has: action });
    await expect(notice).toBeVisible();
    await expect.poll(() => notice.evaluate(node => {
      const box = node.getBoundingClientRect();
      return box.left >= 11 && box.right <= window.innerWidth - 11 && node.scrollWidth <= node.clientWidth + 1;
    })).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await action.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/social-accounts$/);
    expect(traffic.sent.filter(item => item.method !== 'GET' && /\/api\/(social-accounts|assistants)/.test(item.url))).toEqual([]);
  });

  test('a disconnect during sign-in leaves the saved draft open without starting another connection', async ({ page, traffic }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/drafts/new');
    const text = page.getByRole('textbox', { name: 'Text' });
    await text.fill('Sunday opening hours.');
    await expect(page).toHaveURL(/\/drafts\/[0-9a-f-]{36}$/);
    const draft = new URL(page.url()).pathname;
    await page.goto(`${draft}?network=linkedin&problem=connection_changed&repairAccount=${original}`);
    await expect(page.getByText('This LinkedIn sign-in is no longer current. Nothing was connected.', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'View social accounts', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'View permissions', exact: true })).toHaveCount(0);
    await expect(page).toHaveURL(url => url.pathname === draft && !url.search);
    await expect(text).toHaveText('Sunday opening hours.');
    expect(traffic.sent.filter(item => item.method !== 'GET' && /\/api\/(social-accounts|assistants)/.test(item.url))).toEqual([]);
  });

  test('an ambiguous callback cannot offer a fresh sign-in, but a confirmed new connection can', async ({ page, traffic }) => {
    const landing = '/calendar?network=linkedin&problem=network_unreachable';
    const retry = page.getByRole('button', { name: 'Try again', exact: true });
    await page.goto(landing);
    await expect(page.getByRole('button', { name: 'View social accounts', exact: true })).toBeVisible();
    await expect(retry).toHaveCount(0);
    await page.goto(landing + '&newConnect=1');
    await expect(retry).toBeVisible();
    await expect(page).toHaveURL(url => !url.searchParams.has('newConnect'));
    expect(traffic.sent.filter(item => item.method !== 'GET' && /\/api\/(social-accounts|assistants)/.test(item.url))).toEqual([]);
  });
});
