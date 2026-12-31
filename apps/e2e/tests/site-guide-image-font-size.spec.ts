import { E2E } from '../ports.mjs';
import { expect, test } from './traffic.ts';
import { drawn } from './site-guide-image-measure.ts';

test.use({
  launchOptions: {
    executablePath: process.env.E2E_CHROMIUM || undefined,
    args: [
      '--disable-blink-features=AutomationControlled',
      `--host-resolver-rules=MAP ${E2E.siteHost} 127.0.0.1:${E2E.webPort}`,
      '--blink-settings=defaultFontSize=20',
    ],
  },
});

for (const [width, file, nextBreakpoint] of [
  [768, 'calendar-week-phone.', '40rem'],
  [1200, 'calendar-week-tablet.', '64rem'],
] as const) {
  test(`at ${width} px the Calendar screenshot enlarges with a 20px default font`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(E2E.siteUrl);
    expect(await page.evaluate((size) => matchMedia(`(min-width: ${size})`).matches, nextBreakpoint)).toBe(false);

    const opener = page.getByRole('link', { name: 'Enlarge the Calendar screenshot' });
    const small = await drawn(opener.getByRole('img'));
    expect(small.src).toContain(`/${file}`);
    expect(small.width).toBeLessThanOrEqual(small.appWidth + 1);
    expect(await opener.evaluate((element) => element.getBoundingClientRect().width)).toBeCloseTo(small.width, 0);

    await opener.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Screenshot' });
    const large = await drawn(dialog.getByRole('img'));
    expect(large.src).toContain(`/${file}`);
    expect(large.width).toBeGreaterThanOrEqual(large.appWidth - 1);
    expect(large.width).toBeGreaterThanOrEqual(small.width * 1.4 - 1);
    await expect(dialog.getByRole('button', { name: 'Close screenshot' })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });
}
