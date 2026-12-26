import { describe, expect, it } from 'vitest';
import { ASSISTANT_POSTS_PER_DAY } from '@builtiz/contracts';
import { CLOSED_WORDS, FEATURES, liveNetworks, networksSentence, SITE_PAGES } from './site-claims';
import { barLinks } from './site-map';
import { PLAN_NAMES, PLAN_PRICES_USD, PLANS } from './site-prices';
import {
  dailyAssistantExample,
  freeNetworks,
  monthlyPostingExample,
  monthsFree,
  PLAN_ENDS,
  periodAnnouncement,
  planColumns,
  planRows,
  PRICING_HREF,
  pricingAnswer,
  pricingNotice,
  pricingQuestions,
  pricingStatus,
  PRICING_WORDS,
  yearlySaving,
  yearlyLabel,
} from './site-pricing';
import { cancellationAnswer } from './site-cancellation';
import { pricingStructuredData } from './site-structured-data';

const columns = planColumns();
const rows = planRows();
const column = (name: (typeof PLAN_NAMES)[number]) => columns.find((one) => one.name === name)!;
const row = (id: ReturnType<typeof planRows>[number]['id']) => rows.find((one) => one.id === id)!;
/** A row's cell for a plan. */
const cell = (id: ReturnType<typeof planRows>[number]['id'], name: (typeof PLAN_NAMES)[number]) => row(id).cells[PLAN_NAMES.indexOf(name)]!;

/** Every sentence the page says outside the table. */
const prose = [
  ...pricingQuestions().flatMap((one) => [one.q, one.a]),
  ...Object.values(PRICING_WORDS),
  periodAnnouncement('month'),
  periodAnnouncement('year'),
  pricingAnswer(),
  ...planRows().flatMap((one) => (one.note ? [one.note] : [])),
  ...[true, false].flatMap((prelaunch) => Object.values(pricingNotice({ prelaunch, emailList: true })).filter((part) => typeof part === 'string')),
];

describe('the pricing page', () => {
  it('has one column per plan, the free plan first, and a cell per plan in every row', () => {
    expect(columns.map((one) => one.name)).toEqual([...PLAN_NAMES]);
    expect(columns[0]!.name).toBe('free');
    for (const one of rows) expect(one.cells).toHaveLength(PLAN_NAMES.length);
  });

  it("draws each paid plan's price from the one place prices are kept", () => {
    for (const name of ['builder', 'pro'] as const) {
      expect(column(name).month).toEqual({ price: `$${PLAN_PRICES_USD[name].month}`, per: 'a month' });
      expect(column(name).year).toEqual({ price: `$${PLAN_PRICES_USD[name].year}`, per: 'a year' });
    }
    expect(column('free').month).toEqual({ price: '$0', per: 'No card' });
    expect(column('free').year).toEqual(column('free').month);
  });

  it('keeps the price promise short and says its condition right under it', () => {
    expect(PRICING_WORDS.promise).toBe('Will my price change?');
    expect(PRICING_WORDS.promiseWhile).toBe('Your price stays the same for as long as you keep your plan.');
  });

  it('ties the refund of unused months to X limits going down', () => {
    // "they" could be read as X's prices, named in the sentence before; the refund policy says "yours".
    expect(PRICING_WORDS.promiseYearly).toMatch(/^If your X limits go down while you pay yearly/);
  });

  it('says a plan renews until you cancel, as the terms do', () => {
    expect(pricingQuestions().find((one) => one.q === 'Who takes the payment?')!.a).toContain('A plan renews each month or each year until you cancel.');
  });

  it("shows the cancellation control and limits every network to Free, as the billing job does", () => {
    const cancel = pricingQuestions().find((one) => one.q === 'What happens when I cancel?')!.a;
    expect(cancel).toBe(cancellationAnswer());
    expect(cancel).toContain('Settings, then Plan');
    expect(cancel).toContain('Manage billing in Paddle');
    expect(cancel).toContain('Then a new month on Free begins.');
    expect(cancel).toContain(`more than ${PLANS.free.postsPerMonth} posts a month on other networks wait for a plan.`);
    expect(cancel).toContain('Nothing is deleted.');
    expect(cancel).not.toContain('Posts you already scheduled on other networks still post.');
    // Each person's own month (Register 11 Dec 2026, 8): a plan's end starts a month on Free.
    expect(PLAN_ENDS).toContain('your month on Free starts then.');
    expect(PLAN_ENDS).toContain('Posts sent while you had the plan do not count');
    expect(PLAN_ENDS).toContain(`posts past ${PLANS.free.postsPerMonth} a month on other networks, wait for a plan.`);
    // Only holds still ahead are sent when a plan comes back (billing-job.ts): the terms promise no more.
    expect(PLAN_ENDS).toContain("Choose one before a post's time, and it posts then.");
    // Decided 11 Dec: Free starts when the plan ends.
    expect(PLAN_ENDS).toContain(`Posts sent while you had the plan do not count toward those ${PLANS.free.postsPerMonth}.`);
  });

  it('says the limits the API enforces', () => {
    expect(cell('other', 'free')).toEqual({ value: String(PLANS.free.postsPerMonth), unit: 'posts a month' });
    expect(cell('x', 'free')).toEqual({ value: 'No X', unit: 'on Free', none: true });
    expect(cell('x-links', 'free')).toEqual({ value: 'None', unit: 'on Free', none: true });
    for (const name of ['builder', 'pro'] as const) {
      expect(PLANS[name].postsPerMonth).toBeNull();
      expect(cell('other', name)).toEqual({ value: 'No limit', unit: 'on posts' });
      expect(cell('x', name)).toEqual({ value: String(PLANS[name].xPostsPerMonth), unit: 'posts a month' });
      expect(cell('x-links', name)).toEqual({ value: String(PLANS[name].xLinkPostsPerMonth), unit: `of the ${PLANS[name].xPostsPerMonth}` });
    }
    for (const name of PLAN_NAMES) expect(cell('accounts', name)).toEqual({ value: String(PLANS[name].socialAccountsPerNetwork), unit: 'on each network' });
  });

  it('says in every cell what its figure counts', () => {
    for (const one of rows) for (const each of one.cells) expect(each.unit.length, `${one.id}: ${each.value}`).toBeGreaterThan(0);
  });

  it('works out the yearly saving and the months free, never typed', () => {
    expect(yearlySaving('builder')).toBe(PLAN_PRICES_USD.builder.month * 12 - PLAN_PRICES_USD.builder.year);
    expect(yearlySaving('pro')).toBe(PLAN_PRICES_USD.pro.month * 12 - PLAN_PRICES_USD.pro.year);
    expect(monthsFree()).toBe(2);
    expect(yearlyLabel()).toBe('2 months free');
  });

  it('says no months free when the plans do not share a whole number of them', () => {
    expect(monthsFree({ builder: { month: 29, year: 300 }, pro: { month: 59, year: 590 } })).toBeNull();
    expect(monthsFree({ builder: { month: 29, year: 319 }, pro: { month: 59, year: 590 } })).toBeNull();
    expect(yearlyLabel({ builder: { month: 29, year: 300 }, pro: { month: 59, year: 590 } })).toBeNull();
  });

  it('announces the selected prices to screen readers', () => {
    expect(periodAnnouncement('year')).toBe(`Yearly: Builder $${PLAN_PRICES_USD.builder.year} a year, Pro $${PLAN_PRICES_USD.pro.year} a year.`);
    expect(periodAnnouncement('month')).toBe(`Monthly: Builder $${PLAN_PRICES_USD.builder.month} a month, Pro $${PLAN_PRICES_USD.pro.month} a month.`);
  });

  it('has no founding-member line while that price is not offered', () => {
    expect(FEATURES.foundingOpen).toBe(false);
    const table = [...columns.flatMap((one) => [one.label, one.fit, one.month.price, one.year.price]), ...rows.flatMap((one) => [one.name, one.note, ...one.cells.flatMap((each) => [each.value, each.unit])])];
    expect([...prose, ...table].join(' ')).not.toMatch(/founding/i);
  });

  it('sells nothing while plans cannot be paid for', () => {
    expect(FEATURES.billing).toBe(false);
    expect(pricingStatus({
      SIGNUPS: 'open',
      BILLING: 'live',
      PADDLE_LIVE_CLIENT_TOKEN: 'live_synthetic_token',
      PADDLE_LIVE_PORTAL_URL: 'https://customer-portal.paddle.com/cpl_' + 'a'.repeat(26),
    })).toBe('before');
    expect(pricingNotice({ prelaunch: true, emailList: true })).toEqual({ strong: 'Paid plans aren’t available yet.', rest: CLOSED_WORDS, email: true });
    expect(pricingNotice({ prelaunch: true, emailList: false }).email).toBe(false);
    // Accounts open before plans can be paid for: it no longer says "when Builtiz opens".
    expect(pricingNotice({ prelaunch: false, emailList: true })).toEqual({ strong: 'Paid plans aren’t available yet.', rest: null, email: false });
    expect(pricingQuestions().find((one) => one.q === 'Who takes the payment?')!.a).toMatch(/^When plans start, Paddle sells them/);
  });

  it('keeps every sentence to 20 words', () => {
    for (const sentence of prose.flatMap((words) => words.split(/(?<=[.?])\s+/))) expect(sentence.split(/\s+/).length, sentence).toBeLessThanOrEqual(20);
  });

  it('distinguishes posts per account from plan months, including yearly billing', () => {
    expect(row('other').name).toBe('Posts on available networks except X');
    expect(row('other').note).toBe('Bluesky, Mastodon, Discord, LinkedIn and Telegram');
    expect(monthlyPostingExample()).toBe('One update to three accounts counts as three posts.');
    expect(dailyAssistantExample()).toBe(`Your assistants share ${ASSISTANT_POSTS_PER_DAY} posting or scheduling requests a day. One request can cover several accounts.`);
    const assistantQuestion = 'What counts toward the daily assistant limit?';
    const assistantAnswer = pricingQuestions('before', true).find(({ q }) => q === assistantQuestion)?.a;
    expect(assistantAnswer).toContain('Requests count when Builtiz schedules posts or accepts Post now.');
    expect(assistantAnswer).toContain('Drafting, editing and scheduling posts yourself do not count.');
    expect(assistantAnswer).toContain('Unscheduling does not restore a used request.');
    expect(assistantAnswer).toContain('The limit resets at the start of each day in your account’s time zone.');
    expect(pricingQuestions('before', false).map(({ q }) => q)).not.toContain(assistantQuestion);
    expect(pricingQuestions().map(({ q }) => q)).not.toContain('What counts as one post?');
    expect(row('x').note).toBe('Shared across your X accounts.');
    const reset = pricingQuestions().find((one) => one.q === 'When do my limits reset?')!;
    expect(reset.a).toContain('when you create your account');
    expect(reset.a).toContain('when your plan begins');
    expect(reset.a).toContain('Yearly plans also reset monthly');
  });

  it('counts a post with links and images once within the X total', () => {
    expect(row('x-links').name).toBe('X posts with links or images');
    expect(row('x-links').note).toContain('A post with both counts once.');
    expect(row('x-links').note).toContain('Builtiz hasn’t confirmed image posts on X yet.');
    expect(row('x-links').note).toContain('Included in the X total.');
    expect(PRICING_WORDS.xFirstWeek).not.toMatch(/charges [^.]*images/i);
    const answer = pricingQuestions().find((one) => one.q === 'What happens at a limit?')!.a;
    expect(answer).toContain('X posts with links or images');
    expect(answer).toContain('may still have room for plain text');
  });

  it('keeps the home price and the availability of X posting in sync with Pricing', () => {
    const answer = `Free includes ${PLANS.free.postsPerMonth} posts a month. No card required. Posting on X requires a paid plan, starting at $${PLAN_PRICES_USD.builder.month} a month.`;
    expect(pricingAnswer('open')).toBe(answer);
    expect(pricingAnswer('before')).toBe(`${answer} Paid plans aren’t available yet.`);
    expect(pricingAnswer()).toBe(FEATURES.billing ? answer : `${answer} Paid plans aren’t available yet.`);
  });

  it('is a page of the site: in the bar, the footer and the sitemap', () => {
    expect(SITE_PAGES).toContainEqual({ href: PRICING_HREF, label: 'Pricing', group: 'builtiz' });
    expect(barLinks().map((link) => link.label)).toContain('Pricing');
  });

  it('has structured data with no offers until plans can be paid for', () => {
    const data = JSON.stringify(pricingStructuredData('https://builtiz.com'));
    expect(data).toContain('"https://builtiz.com/pricing"');
    expect(data).toContain('BreadcrumbList');
    expect(data).not.toMatch(/offers|"price"|SoftwareApplication/);
  });
});

describe('supported Free networks', () => {
  it('lists only available destinations that do not require a paid plan', () => {
    expect(freeNetworks()).toBe(networksSentence(liveNetworks().filter((one) => one.network !== 'x').map(({ name }) => name)));
    expect(freeNetworks()).not.toMatch(/\bX\b|Instagram|YouTube/);
  });
});

describe("X's first week", () => {
  it('is stated under "How posting limits work", with the number the check before Schedule uses', async () => {
    const { X_FIRST_WEEK } = await import('@builtiz/connectors/rules');
    // "first week" is the sentence's own word for the days.
    expect(X_FIRST_WEEK.days).toBe(7);
    expect(PRICING_WORDS.xFirstWeek).toBe(`Up to ${X_FIRST_WEEK.postsPerDay} posts a day per account in its first week on Builtiz.`);
  });

  it('names no other count by the day: a plan past its first week has only its month', () => {
    const words = [PRICING_WORDS.xFirstWeek, ...pricingQuestions().map((one) => one.a)].join(' ');
    expect(words.match(/a day/g)).toHaveLength(1);
  });
});
