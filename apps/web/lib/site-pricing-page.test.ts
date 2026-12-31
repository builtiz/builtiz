import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EARLY_ACCESS_ID } from './early-access';
import { ASSISTANT_REQUEST_DETAILS, PRICING_WORDS, dailyAssistantExample, monthlyPostingExample, planColumns, pricingNotice } from './site-pricing';
import { CLOSED_WORDS, emailListOpen } from './site-claims';

const release = vi.hoisted(() => ({ ready: false }));
vi.mock('@builtiz/contracts', async (importOriginal) => ({
  ...await importOriginal<typeof import('@builtiz/contracts')>(),
  get PAID_CHECKOUT_READY() { return release.ready; },
}));

beforeEach(() => {
  release.ready = false;
  vi.stubEnv('BILLING', 'live');
  vi.stubEnv('PADDLE_LIVE_CLIENT_TOKEN', 'live_synthetic_token');
  vi.stubEnv('PADDLE_LIVE_PORTAL_URL', 'https://customer-portal.paddle.com/cpl_' + 'a'.repeat(26));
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
    expect(html).not.toContain('/settings/plan?');
    expect(html.includes('href="https://app.builtiz.test/create-account"')).toBe(!prelaunch);
    expect(html).toContain('No extra AI fees from Builtiz.');
    expect(html).toContain('href="/refunds"');
    expect(html).toContain('X posts with links or images');
    expect(html.match(/<table\b/g)).toHaveLength(1);
    const comparison = html.slice(html.indexOf('<table'), html.indexOf('</table>'));
    for (const { label, fit, month, year } of planColumns()) {
      expect(comparison.match(new RegExp(`>${label}<`, 'g'))).toHaveLength(1);
      expect(comparison).toContain(fit);
      expect(comparison).toContain(month.price);
      expect(comparison).toContain(year.price);
    }
    expect(html).not.toContain('What counts as one post?');
    expect(html).toContain('Posts on available networks except X');
    const freeNames = 'Bluesky, Mastodon, Discord, LinkedIn and Telegram';
    expect(comparison).toContain(freeNames);
    expect(html.split(freeNames)).toHaveLength(2);
    expect(html).not.toContain('Posts on all networks except X');
    expect(html).toContain('Monthly posts');
    expect(html.split(monthlyPostingExample())).toHaveLength(2);
    expect(html.split(dailyAssistantExample())).toHaveLength(2);
    expect(html).toContain('What counts toward the daily assistant limit?');
    expect(html).toContain('Drafting, editing and scheduling posts yourself do not count.');
    expect(html).toContain('Unscheduling does not restore a used request.');
    const limitSummary = html.slice(html.indexOf('id="counting-example"'), html.indexOf('aria-labelledby="questions"'));
    expect(limitSummary).not.toContain('Unscheduling does not restore a used request.');
    expect(html).toContain('15 posts a month');
    expect(html).not.toContain('post at most 10 times a day');
    expect(html).not.toContain('account deliveries');
    expect(html).toContain('role="status"');
    expect(html.match(/type="radio"/g)).toHaveLength(2);
    expect(html.match(/scope="col"/g)).toHaveLength(planColumns().length);
    expect(html.match(/href="\/networks\/x"/g)).toHaveLength(1);
    expect(html).toContain(`>Posting on X</a> requires a paid plan. ${PRICING_WORDS.xFirstWeek}`);
  });
});

describe('assistant request details', () => {
  it('uses the same request rules on the terms page without changing the effective date', async () => {
    const { default: terms } = await import('../app/(site)/site/terms/page');
    const html = renderToStaticMarkup(terms());
    expect(html).toContain(dailyAssistantExample());
    expect(html).toContain(ASSISTANT_REQUEST_DETAILS);
    expect(html).toContain('dateTime="2026-12-15"');
  });

  it('keeps the pricing summary and FAQ when no named assistant listing is current', async () => {
    vi.setSystemTime(new Date('2027-05-01T12:00:00Z'));
    const { default: page } = await import('../app/(site)/site/pricing/page');
    const html = renderToStaticMarkup(page());
    expect(html).toContain(dailyAssistantExample());
    expect(html).toContain(ASSISTANT_REQUEST_DETAILS);
  });
});

describe('pricing after the release gate is approved', () => {
  it.each(['closed', 'first-person'])('keeps acquisition closed with registration %s', async (mode) => {
    vi.stubEnv('SIGNUPS', mode);
    release.ready = true;
    const { default: page } = await import('../app/(site)/site/pricing/page');
    const html = renderToStaticMarkup(page());
    expect(html).toContain('Paid plans aren’t available yet.');
    expect(html).toContain(CLOSED_WORDS);
    expect(html).not.toContain('/settings/plan?');
    expect(html).not.toContain('/create-account');
    expect(html).toContain('When plans start, Paddle sells them');
  });

  it.each([
    ['BILLING', 'sandbox'],
    ['PADDLE_LIVE_CLIENT_TOKEN', 'test_synthetic_token'],
    ['PADDLE_LIVE_CLIENT_TOKEN', ''],
    ['PADDLE_LIVE_PORTAL_URL', 'https://sandbox-customer-portal.paddle.com/cpl_' + 'a'.repeat(26)],
    ['PADDLE_LIVE_PORTAL_URL', ''],
  ])('keeps acquisition closed when %s is missing or mismatched', async (name, value) => {
    vi.stubEnv('SIGNUPS', 'open');
    vi.stubEnv(name, value);
    release.ready = true;
    const { default: page } = await import('../app/(site)/site/pricing/page');
    const html = renderToStaticMarkup(page());
    expect(html).toContain('Paid plans aren’t available yet.');
    expect(html).toContain('When plans start, Paddle sells them');
    expect(html).not.toContain('/settings/plan?');
    expect(html).toContain('/create-account');
  });

  it('carries the chosen plan and interval to the app for both radio options', async () => {
    vi.stubEnv('SIGNUPS', 'open');
    release.ready = true;
    const { default: page } = await import('../app/(site)/site/pricing/page');
    const html = renderToStaticMarkup(page());

    expect(html).not.toContain('Paid plans aren’t available yet.');
    expect(html).toContain('Paddle sells Builtiz plans and handles payments and tax.');
    for (const [plan, label] of [['builder', 'Builder'], ['pro', 'Pro']]) {
      expect(html).toMatch(new RegExp(
        `<span class="group-has-\\[\\.choice-second:checked\\]/choice:hidden"><a aria-label="Choose ${label}, monthly billing"[^>]*href="https://app.builtiz.test/settings/plan\\?plan=${plan}&amp;interval=month"`,
      ));
      expect(html).toMatch(new RegExp(
        `<span class="hidden group-has-\\[\\.choice-second:checked\\]/choice:inline"><a aria-label="Choose ${label}, yearly billing"[^>]*href="https://app.builtiz.test/settings/plan\\?plan=${plan}&amp;interval=year"`,
      ));
    }
  });
});
