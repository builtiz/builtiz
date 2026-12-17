import { E2E } from '../ports.mjs';
import { expect, test, watchErrors } from './traffic.ts';

test('profile text stays local and never inherits the sample from a tone or network change', async ({ page, traffic }) => {
  const errors = watchErrors(page);
  await page.goto(`${E2E.siteUrl}/tools/social-media-bio-generator`);
  const editor = page.getByRole('region', { name: 'Write bios' });
  const bio = editor.getByRole('textbox', { name: 'Bluesky · Bio' });
  await expect(bio).toHaveValue(/Sunday Walks/);
  await editor.getByText('Want another tone or language? Use your AI assistant').click();
  await editor.getByRole('textbox', { name: 'Tone', exact: true }).fill('friendly');
  const description = 'Juniper print workshops. Bring your sketchbook.';
  await editor.getByRole('textbox', { name: 'Your description' }).fill(description);
  const prompt = editor.getByRole('textbox', { name: 'Prompt for your assistant' });
  await expect(prompt).toHaveValue(/Juniper print/);
  await expect(prompt).not.toHaveValue(/Sunday Walks|Bring your phone/);
  await bio.fill('Juniper workshops for everyone');
  const versions = editor.getByRole('group', { name: 'Choose a version to edit' });
  await versions.getByRole('button', { name: 'LinkedIn' }).click();
  await expect(editor.getByRole('textbox', { name: 'LinkedIn · Headline' })).toHaveValue('Juniper print workshops.');
  await versions.getByRole('button', { name: 'Bluesky' }).click();
  await expect(bio).toHaveValue('Juniper workshops for everyone');
  await editor.getByRole('button', { name: 'Start over' }).click();
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(bio).toHaveValue('Juniper workshops for everyone');
  expect(traffic.sent.some(request => /Juniper/.test(request.url + request.body))).toBe(false);
  expect(errors).toEqual([]);
});

test('a phone visitor can reach a bio, choose another network and reopen an edit', async ({ page, traffic }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto(`${E2E.siteUrl}/tools/social-media-bio-generator`);
  const editor = page.getByRole('region', { name: 'Write bios' });
  const description = editor.getByRole('textbox', { name: 'Your description' });
  const bio = editor.getByRole('textbox', { name: 'Bluesky · Bio' });
  await description.fill('Alder book club.');
  await description.press('Tab');
  const shortcut = editor.getByRole('link', { name: 'See my bios' });
  await expect(shortcut).toBeFocused();
  await shortcut.press('Enter');
  await expect(editor.getByRole('heading', { name: 'Your bios' })).toBeFocused();
  await expect(bio).toBeInViewport();
  await expect(bio).toHaveValue('Alder book club.');
  const hint = editor.getByText('These bios match.', { exact: false });
  await expect(hint).toBeVisible();
  await bio.fill('Alder book club meets on Fridays.');
  await expect(hint).toHaveCount(0);

  await editor.locator('summary').filter({ hasText: 'Choose networks' }).click();
  await editor.getByRole('group', { name: 'Choose networks' }).getByRole('button', { name: 'Mastodon' }).click();
  await expect(editor.getByRole('textbox', { name: 'Mastodon · Bio' })).toHaveValue('Alder book club.');

  const saved = page.waitForEvent('download');
  await editor.getByRole('button', { name: 'Save kit' }).click();
  const file = await saved;
  expect(file.suggestedFilename()).toBe('profile-kit.json');
  await editor.getByRole('button', { name: 'Start over' }).click();
  await editor.getByRole('button', { name: 'Clear text and choices' }).click();
  await expect(description).toHaveValue('');
  await editor.locator('input[type=file]').setInputFiles(await file.path());
  await expect(description).toHaveValue('');
  await editor.getByRole('button', { name: 'Replace' }).click();
  await expect(bio).toHaveValue('Alder book club meets on Fridays.');
  await expect(editor.getByRole('group', { name: 'Choose a version to edit' }).getByRole('button', { name: 'Mastodon' })).toBeVisible();
  expect(traffic.sent.some(request => /Alder/.test(request.url + request.body))).toBe(false);
});
