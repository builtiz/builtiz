import { expect, test } from '@playwright/test';
import { E2E } from '../ports.mjs';

for (const width of [375, 1280]) {
  test(`network shortcuts, sample delivery and assistant setup at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(E2E.siteUrl + '/assistants');
    const example = page.locator('#example');
    const preview = example.getByRole('group', { name: 'Choose a network' });
    const draft = page.locator('#story-draft-result');
    for (const name of ['LinkedIn', 'Bluesky', 'Discord', 'Telegram', 'Mastodon', 'X']) {
      const choice = preview.getByRole('button', { name, exact: true });
      const network = name.toLowerCase();
      const hash = '#draft-' + network;
      await choice.click();
      await expect(choice).toHaveAttribute('aria-pressed', 'true');
      const button = page.locator(hash);
      await expect(button).toHaveAttribute('aria-pressed', 'true');
      await expect(draft.getByRole('link')).toHaveAttribute('href', '/networks/' + network + '?assistant=chatgpt');
      await expect(page).toHaveURL(E2E.siteUrl + '/assistants' + hash);
      await expect(button).toBeInViewport();
    }
    await example.getByRole('button', { name: 'Choose assistant' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Claude', exact: true }).click();
    await expect(example.getByRole('link', { name: 'Claude setup' })).toHaveAttribute('href', '/assistants/claude?network=x');
    await expect(draft.getByRole('link')).toHaveAttribute('href', '/networks/x?assistant=claude');
    const journey = page.locator('#journey');
    if (width === 375) {
      await expect(journey).toBeHidden();
      await page.getByText('Follow a sample delivery', { exact: true }).click();
    }
    await journey.getByRole('button', { name: /Preview a schedule/ }).click();
    await expect(journey.getByText('Scheduled', { exact: true })).toHaveCount(2);
    await journey.getByRole('button', { name: /See delivery results/ }).click();
    await expect(journey.getByText('Posted', { exact: true })).toBeVisible();
    await expect(journey.getByText('Check delivery', { exact: true })).toBeVisible();
    await journey.getByRole('button', { name: /Start again/ }).click();
    await expect(journey.getByText('Draft', { exact: true })).toHaveCount(2);

    // Follow the current directory instead of presenting an expired integration.
    const hrefs = await page.locator('#assistants li a').evaluateAll(links => links.map(link => link.getAttribute('href')));
    for (const path of hrefs) {
      await page.goto(E2E.siteUrl + path);
      await page.getByRole('link', { name: 'See setup steps', exact: true }).click();
      await expect(page.locator('#connect-title')).toBeInViewport();
      const fallback = page.locator('#connect summary').filter({ hasText: /Set up manually|Use the terminal instead/ });
      if (await fallback.count()) {
        const link = page.locator('#connect a').filter({ hasText: 'Add to Claude' });
        if (await link.count()) {
          const url = new URL((await link.getAttribute('href'))!);
          expect(url.origin).toBe('https://claude.ai');
          expect(url.searchParams.get('connectorUrl')).toBe('https://app.builtiz.com/mcp');
        }
        await fallback.click();
      }
      await expect(page.locator('#connect pre').first()).toBeVisible();
      await page.getByRole('link', { name: 'Already connected?' }).click();
      await expect(page.locator('#check')).toBeInViewport();
      if (width === 375) {
        await expect(page.locator('#prompts')).toBeHidden();
        await page.goto(E2E.siteUrl + path + '#weekly');
        await expect(page.locator('#weekly')).toBeVisible();
        await expect(page.locator('#weekly')).toBeInViewport();
      }
      const tasks = page.getByRole('region', { name: 'What else can I ask?' });
      await expect(tasks.getByText('Use a saved template', { exact: true })).toBeVisible();
      await tasks.getByText('Write in your brand voice', { exact: true }).click();
      await expect(tasks.locator('#voice')).toContainText('Leave it in chat.');
      await tasks.getByText('Turn a published post into a follow-up', { exact: true }).click();
      await expect(tasks.locator('#voice')).toBeHidden();
      await expect(tasks.locator('#follow-up')).toContainText('Don’t save, schedule or post.');
      await tasks.getByText('Check posting times', { exact: true }).click();
      await expect(tasks.locator('#times')).toContainText('Don’t schedule anything.');
      await tasks.getByText('Check a delivery', { exact: true }).click();
      await expect(tasks.locator('#delivery')).toBeVisible();
      await expect(tasks.locator('#times')).toBeHidden();
      if (width === 375) await page.getByText('Prompts to copy', { exact: true }).click();
      await expect(page.locator('#prompts article').first()).toBeVisible();
      await expect(page.locator('main a[href="/pricing"]').first()).toBeVisible();
      await expect(page.locator('main table, main [id="plans"]')).toHaveCount(0);
    }
  });
}

test.describe('assistant guides without scripts', () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 375, height: 844 } });

  test('a fragment opens the optional prompt section and the general MCP setup', async ({ page }) => {
    await page.goto(E2E.siteUrl + '/assistants/chatgpt#weekly');
    await expect(page.locator('#weekly')).toBeVisible();
    await page.goto(E2E.siteUrl + '/assistants#other-assistants');
    await expect(page.locator('#connect-title')).toBeVisible();
    await expect(page.locator('#check')).toBeVisible();
  });
});

for (const width of [320, 375, 1280]) {
  test(`network choices keep the example, editor and setup link together at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(E2E.siteUrl + '/networks');
    const art = page.getByRole('group', { name: 'Jump to a network example' });
    const sample = page.locator('#sample-post');
    const choices = page.getByRole('group', { name: 'Choose a network example' });
    const linkedIn = art.getByRole('link', { name: /LinkedIn/ });
    await linkedIn.click();
    const linkedinChoice = choices.getByRole('button', { name: 'LinkedIn' });
    await expect(linkedinChoice).toHaveAttribute('aria-pressed', 'true');
    await expect(sample.getByRole('link', { name: 'LinkedIn setup guide' })).toHaveAttribute('href', '/networks/linkedin');
    for (const button of await choices.getByRole('button').all()) {
      const lines = await button.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el.lastChild!);
        return range.getClientRects().length;
      });
      expect(lines).toBe(1);
    }
    await choices.getByRole('button', { name: 'Discord' }).click();
    await expect(sample.getByRole('link', { name: 'Try your own words' })).toHaveAttribute('href', '/#write-discord');
    await expect(page).toHaveURL(E2E.siteUrl + '/networks#network-discord');
    await page.reload();
    await expect(choices.getByRole('button', { name: 'Discord' })).toHaveAttribute('aria-pressed', 'true');
    await linkedIn.click();
    await expect(linkedinChoice).toHaveAttribute('aria-pressed', 'true');
  });
}

for (const width of [375, 820, 1280]) {
  test(`the assistant example keeps the save choice explicit at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 880 });
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => { document.documentElement.dataset.copied = text; } },
    }));
    await page.goto(E2E.siteUrl + '/assistants/claude');
    const example = page.locator('#example');
    const option = example.getByLabel('Ask to save a draft in Builtiz');
    const copy = example.getByRole('button', { name: 'Copy prompt' });
    await expect(option).not.toBeChecked();
    await copy.click();
    await expect(page.locator('html')).toHaveAttribute('data-copied', /Keep it in this chat/);
    await option.press('Space');
    await example.getByRole('button', { name: 'Bluesky', exact: true }).click();
    await copy.click();
    await expect(page.locator('html')).toHaveAttribute('data-copied', /Bluesky.*Save one draft in Builtiz.*Don’t schedule or post/);
    await expect(example.getByText(/Review the draft in Approvals/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await example.screenshot({ path: info.outputPath(`example-${width}.png`), animations: 'disabled' });
    await option.uncheck();
    await expect(example.locator('#example-request')).toContainText('Keep it in this chat');
  });
}
