import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EARLY_ACCESS_ID } from './early-access';
import { planColumns, pricingNotice } from './site-pricing';
import { CLOSED_WORDS, emailListOpen } from './site-claims';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-12T12:00:00Z') });
  vi.stubEnv('SITE_HOST', 'builtiz.test');
  vi.stubEnv('APP_URL', 'https://app.builtiz.test');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('pricing before checkout', () => {
  it.each(['closed', 'first-person', 'open'])('shows an honest comparison with registration %s', async (mode) => {
    vi.stubEnv('SIGNUPS', mode);
    const { default: page } = await import('../app/(site)/site/pricing/page');
    const html = renderToStaticMarkup(page());
    const prelaunch = mode !== 'open';
    const notice = pricingNotice({ prelaunch, emailList: emailListOpen() });
    expect(html).toContain('Paid plans aren’t available yet.');
    expect(html.includes(CLOSED_WORDS)).toBe(prelaunch);
    expect(html).not.toMatch(/upgrade to|plans start at launch/i);
    expect(html.includes(`href="#${EARLY_ACCESS_ID}"`)).toBe(notice.email);
    expect(html.includes(`id="${EARLY_ACCESS_ID}"`)).toBe(notice.email);
    expect(html).not.toMatch(/every feature|checkout|subscribe now|buy now/i);
    expect(html).toContain('href="/networks"');
    expect(html).toContain('href="/assistants"');
    expect(html).toContain('No extra AI fees from Builtiz.');
    expect(html).toContain('href="/refunds"');
    expect(html).toContain('X posts with links or images');
    expect(html).toContain('role="status"');
    expect(html.match(/type="radio"/g)).toHaveLength(2);
    expect(html.match(/scope="col"/g)).toHaveLength(planColumns().length);
    for (const column of planColumns()) {
      expect(html).toContain(column.label);
      expect(html).toContain(column.month.price);
      expect(html).toContain(column.year.price);
    }
  });
});
