import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
// @ts-expect-error: a plain script shared with scripts/check-captures.mjs, which has no types.
import { fileHash, sourcesHash, withCaptureSources } from '../../../scripts/capture-hash.mjs';
import { E2E } from '../ports.mjs';

/**
 * The screens of the app that the public pages show, retaken on this run's sample data (`pnpm --filter @builtiz/e2e
 * captures`). Each is listed with the files that draw it in apps/web/lib/site-captures.json; scripts/check-captures.mjs
 * fails a pull request that changes one of those files and not its picture (a hash of them is kept in a `.json` beside
 * each picture). Taken at twice the size, from the form alone with clear corners (nothing of the page behind it), once
 * the fonts have loaded, and saved as WebP at quality 80 by the browser itself, so no image tool is needed. A picture
 * whose pixels did not change is not written again, so a retake adds nothing to the history but its `.json`.
 */
const root = fileURLToPath(new URL('../../../', import.meta.url));
type Viewport = { width: number; height: number };
const list = JSON.parse(readFileSync(`${root}apps/web/lib/site-captures.json`, 'utf8')) as { sharedSources: string[]; captures: { id: string; file: string; sources: string[]; viewport?: Viewport; assistant?: string; phone?: boolean; allow?: string; returnTo?: string }[] };

list.captures = withCaptureSources(list.captures);

/**
 * What a capture takes: one element (a form, alone with clear corners), the full viewport, or the top of
 * a card down to an element in it (`until`), alone like a form.
 */
type Shot = Locator | { viewport: Viewport } | { card: Locator; until: Locator };

/** How each capture is reached on the app's own screens, as a person gets there. */
const steps: Record<string, (page: Page) => Promise<Shot>> = {
  'connect-bluesky': async (page) => {
    await page.goto('/social-accounts');
    await page.getByRole('button', { name: 'Connect Bluesky' }).click();
    const form = page.getByRole('dialog');
    await expect(form).toBeVisible();
    return form;
  },
  'connect-telegram': async (page) => {
    await page.goto('/social-accounts');
    await page.getByRole('button', { name: 'Connect Telegram' }).click();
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
  // LinkedIn and X connect on their own sites, so Builtiz has no form for them: the picture is the card of networks to
  // connect, the pointer on that network's tile (scripts/run.mjs offers them here).
  'connect-linkedin': (page) => connectCard(page, 'LinkedIn'),
  'connect-x': (page) => connectCard(page, 'X'),
  'connect-youtube': (page) => connectCard(page, 'YouTube'),
  'connect-instagram': (page) => connectCard(page, 'Instagram'),
  // Discord: the box Builtiz shows before Discord's page, with the steps that page asks for.
  'connect-discord': async (page) => {
    await page.goto('/social-accounts');
    await page.getByRole('button', { name: 'Connect Discord' }).click();
    const box = page.getByRole('dialog');
    await expect(box).toBeVisible();
    return box;
  },
};

/** The networks in review (`review` in apps/web/lib/site-claims.ts), by name. */
const IN_REVIEW = ['YouTube', 'Instagram'];

/** The card of networks to connect in Social accounts, with the pointer on one network's tile. */
async function connectCard(page: Page, name: string): Promise<Locator> {
  await page.goto('/social-accounts');
  const tile = page.getByRole('button', { name: `Connect ${name}`, exact: true });
  await expect(tile).toBeVisible();
  const card = page.locator('[aria-labelledby="connect-networks"]');
  // A network in review (YouTube, Instagram) shows its tile only in its own picture: a new account on the hosted copy cannot see it
  // yet, and every other picture says it shows what a new account sees.
  for (const hidden of IN_REVIEW.filter((one) => one !== name)) {
    await page.getByRole('button', { name: `Connect ${hidden}`, exact: true }).evaluate((element) => element.closest('li')?.remove() ?? element.remove());
    await page.locator(`[data-network-note="${hidden}"]`).evaluate((element) => element.remove());
  }
  // The card takes its picture size (the [data-capture] rule below) before the pointer moves, so the tiles stay
  // where they are and the pointer stays on this network's tile.
  await card.evaluate((element) => {
    element.setAttribute('data-capture', '');
    Object.assign((element as HTMLElement).style, { width: '360px', padding: '22px' });
  });
  await tile.hover();
  return card;
}

/** The run's own database, as scripts/run.mjs names it: never any other (the seeds add rows). */
function runDatabase(): string {
  const database = process.env.E2E_DATABASE_URL ?? '';
  if (!database.endsWith(`/${E2E.database}`)) throw new Error(`The capture job seeds only ${E2E.database}; E2E_DATABASE_URL names another database.`);
  return database;
}

/** One value from the run's database. -X: no ~/.psqlrc, so the answer is only the value asked for. */
function ask(database: string, sql: string): string {
  return execFileSync('psql', ['-X', database, '-At', '-c', sql]).toString().trim();
}

/**
 * An assistant page's picture: Approvals with the sample draft, marked "From {assistant}". The sample assistant is
 * seeded once (scripts/site-assistant-seed.sql) and renamed for each picture; as on the sample week's Thursday morning.
 */
async function approvals(page: Page, name: string, phone = false): Promise<Shot> {
  seedSampleWeek();
  const database = runDatabase();
  if (!assistantIn(database)) {
    execFileSync('psql', ['-X', database, '-q', '-v', `acc=${ask(database, 'select id from accounts order by created_at limit 1')}`, '-f', `${root}scripts/site-assistant-seed.sql`]);
  }
  // The name goes in as a psql variable, quoted by psql itself (`:'name'`), which works only on standard input.
  execFileSync('psql', ['-X', database, '-q', '-v', 'ON_ERROR_STOP=1', '-v', `name=${name}`], { input: "update assistants set name = :'name' where id = '33333333-3333-4333-8333-333333333333';" });
  await page.clock.setFixedTime(new Date('2026-12-10T09:30:00-08:00'));
  // `phone`: the screen as a 390 px phone lays it out, for the assistant page under 640 px, where the wide picture would
  // be drawn at half its size (the 13 Dec site audit).
  if (phone) await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/approvals');
  // The Ready card alone: a card with its own corners, so the page's rounding cuts nothing (the 16 Dec audit).
  const section = page.locator('section[data-group="ready"]');
  await expect(section.getByText(`From ${name}`, { exact: true })).toBeVisible();
  // The clock above controls the browser, not PostgreSQL. The visible creation time must belong to the sample week.
  await expect(section.locator('time[datetime]').first()).toHaveAttribute('datetime', '2026-12-10T17:00:00.000Z');
  // Shown as it is on the screen: its own card, at the width the screen gives it.
  await section.evaluate((element) => element.setAttribute('data-capture-as-is', ''));
  return section;
}

/**
 * Builtiz's own Allow screen as an assistant opens it, on the sample week's account (Register 10 Dec, 9): the
 * assistant's server registers itself with its name and the address its codes go back to (`returnTo`, whose host the
 * screen names), as ChatGPT's does, then the person's browser opens its sign-in link through the web app, as on
 * app.builtiz.com. Nothing is pressed, so nothing is connected.
 */
async function allowScreen(page: Page, capture: { allow?: string; returnTo?: string }): Promise<Shot> {
  seedSampleWeek();
  const name = capture.allow!;
  const registered = await fetch(`${E2E.apiUrl}/api/auth/oauth2/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: name, redirect_uris: [capture.returnTo], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }),
  });
  if (registered.status !== 201) throw new Error(`Registering ${name} answered ${registered.status}: ${await registered.text()}`);
  const { client_id: clientId } = (await registered.json()) as { client_id: string };
  const challenge = createHash('sha256').update(randomBytes(32).toString('base64url')).digest('base64url');
  const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: capture.returnTo!, code_challenge: challenge, code_challenge_method: 'S256', state: 'capture', scope: 'openid offline_access drafts posts', resource: `${E2E.appUrl}/mcp` });
  await page.clock.setFixedTime(new Date('2026-12-10T09:30:00-08:00'));
  await page.goto(`/api/auth/oauth2/authorize?${query}`);
  await expect(page.getByRole('heading', { name: `Allow ${name} to use Builtiz?` })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Allow', exact: true })).toBeVisible();
  // The card alone, at the width the screen gives it, from its title down to the choices of what the assistant may do:
  // the page's step names that choice, and Builtiz's own Allow button is not shown to be pressed on a public page.
  const card = page.locator('#main .max-w-card');
  await card.evaluate((element) => element.setAttribute('data-capture-as-is', ''));
  return { card, until: card.getByRole('group', { name: `What ${name} may do` }) };
}

/** Whether the sample week is in this run's database: its Bluesky account is there. */
function sampleWeekIn(database: string): boolean {
  return ask(database, "select count(*) from social_accounts where id = '11111111-1111-4111-8111-111111111111'") !== '0';
}

/**
 * Puts the sample week into this run's database once, for the account the set-up made. The posts keep the states the
 * seed gives them, as on that Thursday, only because the capture run starts no worker to post or sweep them. Only the
 * pictures on the sample week call it (`onSampleWeek`); the others must show an account with no Bluesky connected, and
 * refuse to be taken once it is there.
 */
let seeded = false;
function seedSampleWeek(): void {
  if (seeded) return;
  const database = runDatabase();
  const account = ask(database, 'select id from accounts order by created_at limit 1');
  if (!sampleWeekIn(database)) execFileSync('psql', ['-X', database, '-q', '-v', `acc=${account}`, '-f', `${root}scripts/site-demo-seed.sql`]);
  seeded = true;
}

/** The pictures taken on the sample week: the Calendar's and the assistants'. The rest are taken before it is seeded. */
function onSampleWeek(capture: { id: string; assistant?: string; allow?: string }): boolean {
  return Boolean(capture.assistant) || Boolean(capture.allow) || /^(calendar-week|workspace-active|editor-draft|editor-delivery)/.test(capture.id);
}

// Capture the whole signed-in screen. Let the app lay itself out before inspecting it.
async function workspace(page: Page, id: string, viewport: Viewport): Promise<Shot> {
  await page.setViewportSize(viewport);
  await page.clock.setFixedTime(new Date('2026-12-10T09:30:00-08:00'));
  // The capture server offers test-only networks for their individual guides.
  // Supply the normal public catalog to the app without changing its rendered UI.
  await page.route('**/api/social-accounts', async route => {
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    const catalog = await response.json();
    const offered = catalog.offered.filter((network: string) => !IN_REVIEW.some(name => name.toLowerCase() === network));
    await route.fulfill({ response, json: { ...catalog, offered } });
  });
  const screen = id.replace(/-(tablet|phone)$/, '');
  switch (screen) {
    case 'editor-first':
      await page.goto('/');
      await expect(page).toHaveURL(/\/drafts\/new$/);
      await expect(page.getByRole('region', { name: 'First post guidance' })).toBeVisible();
      await expect(page.getByRole('textbox', { name: 'Text', exact: true }).and(page.locator('[contenteditable=true]'))).toBeEmpty();
      break;
    case 'workspace-empty':
      await page.goto('/dashboard');
      await expect(page.getByRole('heading', { name: 'Write your first post' })).toBeVisible();
      await expect(page.getByRole('list', { name: 'Networks available to connect' }).getByRole('listitem')).toHaveCount(6);
      break;
    case 'workspace-active':
      await page.goto('/dashboard');
      await expect(page.getByText('Coming up', { exact: true })).toBeVisible();
      await expect(page.getByText('Which network next', { exact: true })).toBeVisible();
      await expect(page.getByText('Recently posted', { exact: true })).toBeVisible();
      // The weekly strip loads independently of the dashboard lists.
      await expect(page.getByRole('region', { name: 'This week' })
        .getByText('1 failed · 7 posted · 4 scheduled', { exact: true })).toBeVisible();
      break;
    case 'editor-draft': {
      const draft = ask(runDatabase(), "select id from drafts where title = 'Which network next'");
      await page.goto(`/drafts/${draft}`);
      await expect(page.getByRole('textbox', { name: 'Text', exact: true }).and(page.locator('[contenteditable=true]'))).toContainText('Which network should Builtiz');
      break;
    }
    case 'editor-delivery': {
      const failed = ask(runDatabase(), "select id from drafts where title = 'Sunday notes'");
      await page.goto(`/drafts/${failed}?view=failed`);
      await expect(page.getByRole('heading', { name: 'Delivery by account' })).toBeVisible();
      break;
    }
    case 'calendar-week': {
      await page.goto('/calendar?view=week&date=2026-12-06');
      // The navigation loads the draft count separately from the calendar.
      await expect(page.locator('[data-slot="menu-link"]').filter({ hasText: 'Write' }).locator('[data-slot="menu-count"]')).toHaveText('2');
      await expect(page.getByText('Telegram and Discord', { exact: false }).first()).toBeVisible();
      await expect(page.getByText('1 post needs a delivery review', { exact: false })).toBeVisible();
      if (viewport.width >= 1280) await expect(page.getByText('Roadmap for January')).toBeVisible();
      const days = page.getByRole('list', { name: 'Week', exact: true }).locator(':scope > li');
      await expect(days).toHaveCount(7);
      const stacked = await days.evaluateAll(items => items[1]!.getBoundingClientRect().top > items[0]!.getBoundingClientRect().top);
      expect(stacked).toBe(viewport.width < 1024);
      break;
    }
    default: throw new Error(`No full-screen route for ${id}`);
  }
  if (screen === 'editor-draft' || screen === 'editor-delivery') {
    // The suggested time loads after the saved text and delivery result. Avoid capturing the disabled first frame.
    await expect(page.getByLabel('Time', { exact: true })).toHaveValue(/^\d{2}:\d{2}$/);
    const schedule = page.getByRole('button', { name: 'Schedule on Bluesky', exact: true });
    await expect(schedule).toBeVisible();
    await expect(schedule).toBeEnabled();
  }
  await page.evaluate(() => document.fonts.ready);
  const actual = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, scale: devicePixelRatio }));
  expect(actual).toEqual({ ...viewport, scale: 2 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  return { viewport: { width: actual.width, height: actual.height } };
}

// As on a laptop: the form at its own width, as the public pages show it beside the steps.
test.use({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });

type Capture = (typeof list.captures)[number];

// Three groups, in this order, each refusing a database the group before it would not have left, so no picture
// depends on the order of the list: the connect forms and rows on an account with no social account; the Calendar on
// the sample week, before any assistant is there; then Approvals, with the sample assistant's draft.
const ASSISTANT = '33333333-3333-4333-8333-333333333333';
const assistantIn = (database: string) => ask(database, `select count(*) from assistants where id = '${ASSISTANT}'`) !== '0';

test.describe('before the sample week', () => {
  for (const capture of list.captures.filter((one) => !onSampleWeek(one))) take(capture, () => {
    if (sampleWeekIn(runDatabase())) throw new Error(`"${capture.id}" shows an account with no social account, and the sample week is already seeded: run the captures from a fresh database (pnpm --filter @builtiz/e2e captures).`);
  });
});

test.describe('on the sample week', () => {
  test.beforeAll(() => seedSampleWeek());
  for (const capture of list.captures.filter((one) => onSampleWeek(one) && !one.assistant && !one.allow)) take(capture, () => {
    if (assistantIn(runDatabase())) throw new Error(`"${capture.id}" shows the sample week with no assistant, and the sample assistant is already seeded: run the captures from a fresh database (pnpm --filter @builtiz/e2e captures).`);
  });
});

test.describe('with the sample assistant', () => {
  test.beforeAll(() => seedSampleWeek());
  // The Allow screens too: a sign-in started there connects nothing, so the order does not matter to them.
  for (const capture of list.captures.filter((one) => Boolean(one.assistant) || Boolean(one.allow))) take(capture, () => {});
});

/**
 * One element alone, or the top of a card down to 16 px below `until`. Only the image pixels the element fills whole
 * are taken: Playwright's own element screenshot rounds outward, which left a line under a card that ends part way
 * through a pixel. Measured once the fonts have loaded.
 */
async function cut(page: Page, card: Locator, until?: Locator): Promise<Buffer> {
  await card.scrollIntoViewIfNeeded();
  const box = await card.boundingBox();
  const end = until ? await until.boundingBox() : null;
  if (!box || (until && !end)) throw new Error('The card to cut out is not on the screen.');
  // Two image pixels to one on the screen (`deviceScaleFactor`).
  const x = Math.ceil(box.x * 2) / 2;
  const y = Math.ceil(box.y * 2) / 2;
  const right = Math.floor((box.x + box.width) * 2) / 2;
  const bottom = Math.floor((end ? end.y + end.height + 16 : box.y + box.height) * 2) / 2;
  const view = page.viewportSize()!;
  if (x < 0 || y < 0 || right > view.width || bottom > view.height) throw new Error('The card to cut out does not fit in the window, so its picture would miss a part.');
  return page.screenshot({ animations: 'disabled', omitBackground: true, clip: { x, y, width: right - x, height: bottom - y } });
}

/** How solid a picture is half way along each side (top, right, bottom, left): 255, or it holds something beside the card. */
function edges(page: Page, png: Buffer): Promise<number[]> {
  return page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const middle = [[width >> 1, 0], [width - 1, height >> 1], [width >> 1, height - 1], [0, height >> 1]] as const;
    return middle.map(([x, y]) => context.getImageData(x, y, 1, 1).data[3]!);
  }, png.toString('base64'));
}

function take(capture: Capture, guard: () => void): void {
  test(`capture ${capture.id}`, async ({ page }) => {
    guard();
    const reach = capture.viewport ? (page: Page) => workspace(page, capture.id, capture.viewport!) : capture.assistant ? (page: Page) => approvals(page, capture.assistant!, capture.phone) : capture.allow ? (page: Page) => allowScreen(page, capture) : steps[capture.id];
    if (!reach) throw new Error(`No steps for the capture "${capture.id}": add them in captures.capture.ts.`);
    const shot = await reach(page);
    const form = 'viewport' in shot ? null : 'card' in shot ? shot.card : shot;
    // Still, with no cursor blinking in a field and nothing moving.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    if (!form) await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}' });
    // Only the form: the page, the dimmed layer behind it and its own shadow are hidden, so its round corners stay clear.
    // A dialog is centred by half its own size, which can end part way through a pixel: here it stands on whole ones.
    else await page.addStyleTag({
      content:
        '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important} html,body{background:transparent!important} body{visibility:hidden} [role=dialog],[data-capture],[data-capture-as-is]{visibility:visible;box-shadow:none!important} [role=dialog]{top:16px!important;left:16px!important;translate:none!important} [data-capture]{background:var(--card);border-radius:16px;padding:22px;width:360px}',
    });
    await page.evaluate(() => document.fonts.ready);
    const png = form ? await cut(page, form, 'card' in shot ? shot.until : undefined) : await page.screenshot({ animations: 'disabled', fullPage: false });
    expect(await edges(page, png), 'The picture ends in the card itself on all four sides, with no shadow or part of a pixel').toEqual([255, 255, 255, 255]);
    const sidecar = `${root}${capture.file}.json`;
    const pixels = createHash('sha256').update(png).digest('hex');
    const taken = existsSync(sidecar) ? (JSON.parse(readFileSync(sidecar, 'utf8')) as { pixels?: string; webp?: string }) : {};
    // The picture on disk is kept only when it is the very file this job wrote last time: a picture swapped or edited
    // by hand is written again, never blessed by a retake.
    const before = existsSync(`${root}${capture.file}`) && taken.webp === fileHash(`${root}${capture.file}`) ? taken.pixels : undefined;
    // `webp`: the hash of the picture file this .json goes with; scripts/check-captures.mjs compares it with the file.
    const meta = (webp: string) => ({ sources: sourcesHash(capture, list.sharedSources, root), pixels, webp, ...('viewport' in shot ? { viewport: shot.viewport } : {}) });
    if (before === pixels) {
      writeFileSync(sidecar, `${JSON.stringify(meta(fileHash(`${root}${capture.file}`)), null, 2)}\n`);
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
    writeFileSync(sidecar, `${JSON.stringify(meta(fileHash(`${root}${capture.file}`)), null, 2)}\n`);
  });
}
