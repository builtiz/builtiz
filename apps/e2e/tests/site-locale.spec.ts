import { E2E } from '../ports.mjs';
import { expect, test } from './traffic.ts';

const SAMPLES = [
  { name: 'Portuguese', words: 'Uma atualização importante para criadores independentes, com detalhes claros e próximos passos para amanhã.', direction: 'ltr' },
  { name: 'Hindi', words: 'स्वतंत्र निर्माताओं के लिए एक महत्वपूर्ण अपडेट, स्पष्ट जानकारी और अगले चरणों के साथ।', direction: 'ltr' },
  { name: 'Arabic', words: 'مرحبا بالعالم — إطلاق جديد مع تفاصيل واضحة وخطوات تالية غدا.', direction: 'rtl' },
  { name: 'Japanese', words: '個人クリエイター向けの重要なお知らせです。詳しい内容と明日の次のステップをご案内します。', direction: 'ltr' },
] as const;

const NETWORKS = [
  { id: 'linkedin', name: 'LinkedIn' },
  { id: 'x', name: 'X' },
  { id: 'mastodon', name: 'Mastodon' },
  { id: 'telegram', name: 'Telegram' },
] as const;

for (const width of [375, 1280]) {
  test('Home previews multilingual post text in its own direction at ' + width + ' px', async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(E2E.siteUrl);
    const write = page.getByRole('button', { name: 'Write your own', exact: true });
    await write.focus();
    await expect(write).toBeFocused();
    await write.press('Enter');

    const words = page.getByLabel('Type your own post');
    for (const sample of SAMPLES) {
      await words.fill(sample.words);
      const preview = page.locator('[data-network="linkedin"]').getByText(sample.words, { exact: true });
      await expect(preview).toBeVisible();
      await expect(preview).toHaveCSS('direction', sample.direction);
      expect(await preview.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }

    const arabic = SAMPLES.find(({ name }) => name === 'Arabic')!;
    await words.fill(arabic.words);
    const allNetworks = page.getByRole('button', { name: /^See all \d+ networks/ });
    await allNetworks.focus();
    await expect(allNetworks).toBeFocused();
    await allNetworks.press('Enter');
    const list = page.locator('#demo-all');

    for (const network of NETWORKS) {
      const choice = list.getByRole('button', { name: new RegExp('^' + network.name + '\\b') });
      await choice.focus();
      await expect(choice).toBeFocused();
      await choice.press('Enter');
      const preview = page.locator('[data-network="' + network.id + '"]:visible').getByText(arabic.words, { exact: true });
      await expect(preview).toBeVisible();
      await expect(preview).toHaveCSS('direction', 'rtl');
      expect(await preview.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    }
    expect(await words.inputValue()).toBe(arabic.words);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
