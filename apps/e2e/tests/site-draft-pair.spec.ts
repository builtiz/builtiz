import { E2E } from '../ports.mjs';
import { expect, test } from './traffic.ts';

const networkNames = ['LinkedIn', 'Bluesky', 'Discord', 'Telegram', 'Mastodon', 'X'];
const assistantNames = ['ChatGPT', 'Claude', 'Claude Code', 'Codex', 'Gemini', 'Mistral Vibe'];
const featuredNames = ['ChatGPT', 'Claude', 'Gemini', 'Mistral Vibe'];

for (const width of [375, 820, 1280]) {
  test(`an assistant and network can be changed together and the selection follows its guide at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(E2E.siteUrl + '/');
    const pair = page.locator('[data-draft-pair]');
    const draft = pair.locator('[data-pair-draft]');
    const networks = pair.getByRole('group', { name: 'Preview a network draft', exact: true });
    const destination = pair.getByRole('button', { name: /, choose network$/ });
    const chooser = pair.getByRole('button', { name: /, choose assistant$/ });
    const dialog = page.getByRole('dialog', { name: 'Choose an assistant', exact: true });

    await expect(pair).toHaveCount(1);
    const access = page.locator('summary').filter({ hasText: 'How assistant access works' });
    await access.press('Enter');
    const setup = page.getByRole('link', { name: 'Check assistant access and setup' });
    await expect(setup).toHaveAttribute('href', '/assistants');
    await expect.poll(() => setup.evaluate(link => link.getBoundingClientRect().height)).toBeGreaterThanOrEqual(24);
    await access.press('Enter');
    await expect(networks.getByRole('button')).toHaveCount(networkNames.length);
    for (const name of networkNames) {
      await expect(networks.getByRole('button', { name, exact: true })).toBeVisible();
    }

    await expect(chooser).toHaveAccessibleName('ChatGPT, choose assistant');
    await expect(destination).toHaveAccessibleName('LinkedIn, choose network');
    await chooser.click();
    await expect(dialog).toBeVisible();
    for (const name of assistantNames) {
      await expect(dialog.getByRole('button', { name, exact: true })).toBeVisible();
    }
    await expect(dialog.getByRole('button', { name: 'OpenCode', exact: true })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Google Antigravity', exact: true })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Claude', exact: true }).click();
    await expect(dialog).toBeHidden();
    await networks.getByRole('button', { name: 'Bluesky', exact: true }).click();
    await expect(chooser).toHaveAccessibleName('Claude, choose assistant');
    await expect(destination).toHaveAccessibleName('Bluesky, choose network');
    await expect(draft).toContainText('Try reading your draft aloud.');

    await chooser.click();
    await dialog.getByRole('button', { name: 'ChatGPT', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(networks.getByRole('button', { name: 'Bluesky', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(draft).toContainText('What would you sketch first at Oak Park?');
    await networks.getByRole('button', { name: 'LinkedIn', exact: true }).click();
    await expect(draft).toContainText('Join us at Oak Park');
    await networks.getByRole('button', { name: 'Bluesky', exact: true }).click();
    await expect(draft).toContainText('What would you sketch first at Oak Park?');
    for (const name of networkNames) {
      await expect(networks.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', String(name === 'Bluesky'));
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    await pair.locator('a[href="/networks/bluesky?assistant=chatgpt"]').click();
    await expect(page).toHaveURL(E2E.siteUrl + '/networks/bluesky?assistant=chatgpt');
    await expect(pair).toHaveCount(1);
    await expect(networks.getByRole('button', { name: 'Bluesky', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(draft).toContainText('What would you sketch first at Oak Park?');
    await page.reload();
    await expect(draft).toContainText('What would you sketch first at Oak Park?');
  });
}

test('the assistant picker accepts keyboard selection and restores focus after dismissal', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(E2E.siteUrl + '/networks');
  const pair = page.locator('[data-draft-pair]');
  const trigger = pair.getByRole('button', { name: /, choose assistant$/ });
  const dialog = page.getByRole('dialog', { name: 'Choose an assistant', exact: true });
  await expect(trigger).toBeEnabled();
  await trigger.focus();
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  // Reopening immediately after the native dialog restores focus must work.
  for (const action of ['Escape', 'Close']) {
    if (action === 'Escape') await page.keyboard.press('Escape');
    else await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
  }
  const claude = dialog.getByRole('button', { name: 'Claude', exact: true });
  await claude.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(pair.locator('[data-pair-draft]')).toContainText('draft aloud');
});

test('the directories and individual guides show the eligible demo on the right surface', async ({ page }) => {
  const directoryPaths = ['/networks', '/assistants'];
  const assistantPaths = assistantNames.map(name => '/assistants/' + name.toLowerCase().replaceAll(' ', '-'));
  for (const path of [...directoryPaths, ...assistantPaths]) {
    await page.goto(E2E.siteUrl + path);
    const pair = page.locator('[data-draft-pair]');
    await expect(pair).toHaveCount(1);
    const network = pair.getByRole('group', { name: path === '/assistants' ? 'Choose a network' : 'Preview a network draft', exact: true });
    for (const name of networkNames) {
      await expect(network.getByRole('button', { name, exact: true })).toBeVisible();
    }
    await expect(network.getByRole('button', { name: 'Instagram', exact: true })).toHaveCount(0);
    await expect(network.getByRole('button', { name: 'YouTube', exact: true })).toHaveCount(0);
    if (assistantPaths.includes(path)) {
      const assistantId = path.split('/').at(-1)!;
      await expect(pair.getByRole('button', { name: /, choose assistant$/ })).toHaveCount(0);
      await network.getByRole('button', { name: 'Discord', exact: true }).click();
      await expect(pair.locator('[data-pair-draft]')).toBeVisible();
      if (assistantId === 'chatgpt') {
        await expect(pair.locator('[data-pair-draft]')).toContainText('Who’s coming to the free sketch walk?');
      }
      if (assistantId === 'gemini') {
        await expect(pair.locator('[data-pair-draft]')).toContainText('Who’s trying pottery this weekend?');
      }
      await expect(page.locator('#story-draft-result').getByRole('link')).toHaveAttribute('href', '/networks/discord?assistant=' + assistantId);
    } else {
      await expect(pair.getByRole('button', { name: /, choose assistant$/ })).toBeVisible();
    }
  }

  for (const name of networkNames) {
    await page.goto(E2E.siteUrl + '/networks/' + name.toLowerCase());
    const pair = page.locator('[data-draft-pair]');
    await expect(pair).toHaveCount(1);
    const networks = pair.getByRole('group', { name: 'Preview a network draft', exact: true });
    await expect(networks.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(pair.locator('[data-pair-draft]')).toBeVisible();
  }

  for (const path of ['/networks/instagram', '/networks/youtube']) {
    await page.goto(E2E.siteUrl + path);
    await expect(page.locator('main h1')).toBeVisible();
    await expect(page.locator('[data-draft-pair]')).toHaveCount(0);
  }

  // A visitor's URL may request an assistant that has not been verified yet.
  await page.goto(E2E.siteUrl + '/networks/bluesky?assistant=opencode');
  const pair = page.locator('[data-draft-pair]');
  await expect(pair).toHaveCount(1);
  await expect(pair.locator('a[href*="opencode"]')).toHaveCount(0);
});

for (const width of [320, 375, 820, 1280]) {
  test('the assistant puffin features four current guides and the complete list stays reachable on both pages at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    for (const path of ['/#try-assistants', '/assistants']) {
      await page.goto(E2E.siteUrl + path);
      const scene = page.locator('[data-assistant-mascot]');
      await expect(scene).toBeVisible();
      await expect(scene.getByRole('link')).toHaveCount(featuredNames.length);
      for (const name of featuredNames) {
        const link = scene.getByRole('link', { name, exact: true });
        await expect(link).toHaveAttribute('href', '/assistants/' + name.toLowerCase().replaceAll(' ', '-'));
        await expect(link).toBeVisible();
      }
      const allGuides = path === '/assistants'
        ? page.locator('#assistants')
        : page.getByRole('region', { name: 'Supported AI assistants' });
      for (const name of assistantNames) {
        await expect(allGuides.locator('a[href="/assistants/' + name.toLowerCase().replaceAll(' ', '-') + '"]')).toBeVisible();
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await scene.getByRole('link', { name: 'Gemini', exact: true }).click();
      await expect(page).toHaveURL(E2E.siteUrl + '/assistants/gemini');
      await expect(page.locator('[data-assistant-mascot]')).toHaveCount(0);
    }
  });
}
