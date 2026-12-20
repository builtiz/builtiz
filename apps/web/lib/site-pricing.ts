/**
 * The words and numbers of the pricing page (builtiz.com/pricing): one table, a column per plan, the free plan first,
 * and a row for each thing that differs (chosen 11 Dec 2026 over the three cards of Register 10 Dec, 13). Every number
 * comes from `PLANS` and `PLAN_PRICES_USD` (lib/site-prices.ts, which re-exports what the API enforces), so the page
 * cannot say a limit or a price the product does not hold; the yearly saving and the months free are worked out,
 * never typed. Prices are in US dollars: each country's price comes from the payment provider, with checkout.
 *
 * The page went up before plans can be paid for (Register 8 Dec 2026, 8). Paid plan actions require open
 * registration and configured live checkout. No founding-member line is drawn; one
 * may join only while `FEATURES.foundingOpen`.
 */
import { X_FIRST_WEEK } from '@builtiz/connectors/rules';
import { checkoutForPurchase, readWebBilling } from './billing-config';
import { CLOSED_WORDS, HOME_WORDS, liveNetworks, networksSentence, phaseFrom } from './site-claims';
import { PLAN_NAMES, PLAN_PRICES_USD, PLANS, type PlanLimits, type PlanName } from './site-prices';

export const PRICING_HREF = '/pricing';

type PaidPlan = Exclude<PlanName, 'free'>;
type Prices = Readonly<Record<PaidPlan, Readonly<{ month: number; year: number }>>>;

/** How often a plan is paid: the two choices above the table. */
export const BILLING_PERIODS = ['month', 'year'] as const;
export type BillingPeriod = (typeof BILLING_PERIODS)[number];

/** One plan's column head: its name, and per period the price as drawn, the words under it and one small line. */
export interface PlanColumn {
  name: PlanName;
  label: string;
  month: { price: string; per: string; alt: string | null };
  year: { price: string; per: string; alt: string | null };
}

/** One cell: the figure, and under it what the figure counts, so no cell needs its row's name to be read. */
export interface PlanCell {
  value: string;
  unit: string;
  /** The plan does not have this at all (X on Free): drawn quieter. */
  none?: boolean;
}

/** One row of the table: what differs between plans, with a cell per plan in the order of `PLAN_NAMES`. */
export interface PlanRow {
  id: 'other' | 'x' | 'x-links' | 'accounts';
  name: string;
  note: string | null;
  cells: PlanCell[];
}

const LABELS: Record<PlanName, string> = { free: 'Free', builder: 'Builder', pro: 'Pro' };
const PAID = PLAN_NAMES.filter((name): name is PaidPlan => name !== 'free');

/** Whole dollars, as the table draws them. */
function dollars(amount: number): string {
  return `$${amount}`;
}

/** What paying yearly saves against 12 monthly payments, in dollars. */
export function yearlySaving(plan: PaidPlan, prices: Prices = PLAN_PRICES_USD): number {
  return prices[plan].month * 12 - prices[plan].year;
}

/**
 * How many of 12 months the yearly price leaves unpaid: a whole number shared by every paid plan, or null, so
 * "2 months free" is said only while it is exactly true of each plan.
 */
export function monthsFree(prices: Prices = PLAN_PRICES_USD): number | null {
  const each = (Object.keys(prices) as PaidPlan[]).map((plan) => 12 - prices[plan].year / prices[plan].month);
  const [first] = each;
  if (first === undefined || first <= 0 || !Number.isInteger(first) || each.some((months) => months !== first)) return null;
  return first;
}

/** The words beside "Yearly", or null when no whole number of months is free. */
export function yearlyLabel(prices: Prices = PLAN_PRICES_USD): string | null {
  const months = monthsFree(prices);
  return months === null ? null : `${months} ${months === 1 ? 'month' : 'months'} free`;
}

/** The table's column heads, the free plan first. */
export function planColumns(): PlanColumn[] {
  return PLAN_NAMES.map((name): PlanColumn => {
    if (name === 'free') {
      const free = { price: dollars(0), per: 'No card', alt: null };
      return { name, label: LABELS[name], month: free, year: free };
    }
    const price = PLAN_PRICES_USD[name];
    return {
      name,
      label: LABELS[name],
      month: { price: dollars(price.month), per: 'a month', alt: `Or ${dollars(price.year)} a year` },
      year: { price: dollars(price.year), per: 'a year', alt: `${dollars(yearlySaving(name))} less than monthly` },
    };
  });
}

/**
 * The table's rows: only what differs between plans. A plan with no X says so in words; a plan whose posts are not
 * counted (`postsPerMonth` null) says "No limit". Links and images share a single allowance within the monthly X total.
 */
export function planRows(): PlanRow[] {
  const cells = (cell: (limits: PlanLimits) => PlanCell) => PLAN_NAMES.map((name) => cell(PLANS[name]));
  const noX: PlanCell = { value: 'No X', unit: 'on Free', none: true };
  return [
    {
      id: 'other',
      name: 'Posts on all networks except X',
      note: 'One update to 3 accounts counts as 3 posts.',
      cells: cells((limits) => (limits.postsPerMonth === null ? { value: 'No limit', unit: 'on posts' } : { value: String(limits.postsPerMonth), unit: 'posts a month' })),
    },
    {
      id: 'accounts',
      name: 'Connected accounts',
      note: null,
      cells: cells((limits) => ({ value: String(limits.socialAccountsPerNetwork), unit: 'on each network' })),
    },
    {
      id: 'x',
      name: 'Posts on X',
      note: 'Shared across your X accounts.',
      cells: cells((limits) => (limits.xPostsPerMonth === 0 ? noX : { value: String(limits.xPostsPerMonth), unit: 'posts a month' })),
    },
    {
      id: 'x-links',
      name: 'X posts with links or images',
      note: 'Included in the X total. A post with both counts once.',
      cells: cells((limits) => (limits.xPostsPerMonth === 0 ? { ...noX, value: 'None' } : { value: String(limits.xLinkPostsPerMonth), unit: `of the ${limits.xPostsPerMonth}` })),
    },
  ];
}

/** "Builder $290, Pro $490": each paid plan with a figure, as the notes under the table list them. */
function eachPaid(figure: (plan: PaidPlan) => string): string {
  return PAID.map((plan) => `${LABELS[plan]} ${figure(plan)}`).join(', ');
}

/**
 * The line under the table on a narrow screen, where a column head has no room for its small line: the other
 * period's prices while Monthly is chosen, and the saving while Yearly is.
 */
export function periodNote(period: BillingPeriod): string {
  if (period === 'month') return `Yearly prices: ${eachPaid((plan) => dollars(PLAN_PRICES_USD[plan].year))}.`;
  const [first, ...rest] = PAID;
  if (!first) return '';
  const others = rest.map((plan) => `, ${LABELS[plan]} ${dollars(yearlySaving(plan))} less`).join('');
  return `One payment a year. ${LABELS[first]} costs ${dollars(yearlySaving(first))} less than monthly${others}.`;
}

/** What a screen reader hears when the period changes: the paid prices, in one sentence. */
export function periodAnnouncement(period: BillingPeriod): string {
  const per = period === 'month' ? 'a month' : 'a year';
  return `${period === 'month' ? 'Monthly' : 'Yearly'}: ${eachPaid((plan) => `${dollars(PLAN_PRICES_USD[plan][period])} ${per}`)}.`;
}

/** `before`: plans are shown and cannot be paid for yet. `open`: they can. */
export function pricingStatus(env: Record<string, string | undefined> = process.env): 'before' | 'open' {
  if (phaseFrom(env.SIGNUPS) !== 'open') return 'before';
  const billing = readWebBilling(env);
  return billing?.mode === 'live' && checkoutForPurchase(billing) ? 'open' : 'before';
}

/** The note under the lead while plans cannot be paid for. `email`: whether "Leave your email" follows, to the form. */
export function pricingNotice({ prelaunch, emailList }: { prelaunch: boolean; emailList: boolean }): { strong: string; rest: string | null; email: boolean } {
  return {
    strong: 'Paid plans aren’t available yet.',
    rest: prelaunch ? CLOSED_WORDS : `Start with Free for up to ${PLANS.free.postsPerMonth} posts a month outside X.`,
    email: prelaunch && emailList,
  };
}

/** Shared wording for pricing, from the comparison through the launch form. */
export const PRICING_WORDS = {
  h1: 'Plans and pricing',
  lead: `Free includes ${PLANS.free.postsPerMonth} posts a month. Paid plans add posting on X, more posts and more accounts per network.`,
  currency: 'Prices in US dollars.',
  tax: 'Plus tax where it applies.',
  yearlyOnce: 'Billed once a year.',
  xTitle: 'How X limits work',
  promise: 'Will my price change?',
  /** The promise's condition, said first under the heading. */
  promiseWhile: 'Your price stays the same for as long as you keep your plan.',
  promiseX: 'X limits can change if X changes its prices. You get 30 days’ notice.',
  /** Decided 11 Dec 2026; the refund policy says the same. */
  promiseYearly: 'If your X limits go down while you pay yearly, you can ask for a refund of the unused months.',
  refund: 'Ask within 14 days of your first payment for a full refund. No reason needed.',
  launchTitle: HOME_WORDS.launchTitle,
  launchLine: CLOSED_WORDS,
} as const;

/** "Free, Builder and Pro": the plans by name, in the table's order, for the pricing page's title. */
export function planNames(): string {
  return networksSentence(PLAN_NAMES.map((name) => LABELS[name]));
}

/** The home page's answer to "What does Builtiz cost?", from the same prices as the table. */
export function pricingAnswer(status = pricingStatus()): string {
  const from = Math.min(...PAID.map((plan) => PLAN_PRICES_USD[plan].month));
  const answer = `Free includes ${PLANS.free.postsPerMonth} posts a month. No card required. Posting on X requires a paid plan, starting at ${dollars(from)} a month.`;
  return status === 'before' ? `${answer} ${pricingNotice({ prelaunch: false, emailList: false }).strong}` : answer;
}

/** Why X is counted apart, in plain words, under the table. */
export function xLimitLines(): string[] {
  return [
    'Posts with links or images share one monthly limit within your X total. A post with both counts once.',
    // The one count by the day a plan has (decided 11 Dec 2026): the check before Schedule reads the same number.
    `In its first week on Builtiz, an X account posts at most ${X_FIRST_WEEK.postsPerDay} times a day.`,
  ];
}

/** The terms say the same in "Paying for Builtiz". */
const RENEWS = 'A plan renews each month or each year until you cancel.';

/** What the terms say happens to scheduled posts when a plan ends (decided 11 Dec 2026), the cancel answer's rule. */
export const PLAN_ENDS = `When a plan ends, your scheduled posts follow Free, and your month on Free starts then. Posts to X, and posts past ${PLANS.free.postsPerMonth} a month on other networks, wait for a plan. Posts sent while you had the plan do not count toward those ${PLANS.free.postsPerMonth}. Choose one before a post's time, and it posts then. Nothing is deleted.`;

/** Only name supported destinations. X requires a paid plan. */
export function freeNetworks(): string {
  return networksSentence(liveNetworks().filter(({ network }) => network !== 'x').map(({ name }) => name));
}

export function pricingQuestions(status = pricingStatus()): { q: string; a: string }[] {
  return [
    { q: 'Is Free a trial?', a: 'No. You can stay on Free as long as you like. No card required.' },
    { q: 'What counts as one post?', a: 'Each account you send to counts separately. One update to 3 accounts counts as 3 posts.' },
    { q: 'When do my limits reset?', a: 'On Free, your month starts when you create your account. On a paid plan, it starts when your plan begins. Yearly plans also reset monthly.' },
    {
      q: 'What happens at a limit?',
      a: 'Builtiz tells you before you schedule and shows when your limit resets. Nothing you scheduled is deleted. At the limit for X posts with links or images, you may still have room for plain text.',
    },
    {
      q: 'What happens when I cancel?',
      a: `You keep your plan until the end of the period you paid for. Then a new month on Free begins. You can still send ${PLANS.free.postsPerMonth} posts a month outside X. Builtiz puts X posts and any posts over the free limit on hold.`,
    },
    {
      q: 'Who takes the payment?',
      a: status === 'open'
        ? `Paddle sells Builtiz plans and handles payments and tax. You pay inside Builtiz after signing in. ${RENEWS}`
        : `When plans start, Paddle sells them and handles payments and tax. You pay inside Builtiz after signing in. ${RENEWS}`,
    },
  ];
}
