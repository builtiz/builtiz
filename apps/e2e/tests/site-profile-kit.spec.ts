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
