/**
 * The words and numbers of the pricing page (builtiz.com/pricing): one table, a column per plan, the free plan first,
 * and a row for each thing that differs (chosen 11 Dec 2026 over the three cards of Register 10 Dec, 13). Every number
 * comes from `PLANS` and `PLAN_PRICES_USD` (lib/site-prices.ts, which re-exports what the API enforces), so the page
 * cannot say a limit or a price the product does not hold; the yearly saving and the months free are worked out,
 * never typed. Prices are in US dollars: each country's price comes from the payment provider, with checkout.
 *
 * The page went up before plans can be paid for (Register 8 Dec 2026, 8): while `FEATURES.billing` is false it sells
 * nothing, has no button on a plan, and says plans start when Builtiz opens. No founding-member line is drawn; one
 * may join only while `FEATURES.foundingOpen`.
 */
import { X_FIRST_WEEK } from '@builtiz/connectors/rules';
import { CLOSED_WORDS, FEATURES, HOME_WORDS, networksSentence } from './site-claims';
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
 * counted (`postsPerMonth` null) says "No limit". Posts with links are a part of the plan's X posts, said in the cell.
 */
export function planRows(): PlanRow[] {
  const cells = (cell: (limits: PlanLimits) => PlanCell) => PLAN_NAMES.map((name) => cell(PLANS[name]));
  const noX: PlanCell = { value: 'No X', unit: 'on Free', none: true };
  return [
    {
      id: 'other',
      name: 'Every network but X',
      // Each person's own month (Register 11 Dec 2026, 8): Free's from the sign-up, a paid plan's by its billing period.
      note: 'A post to 3 networks counts as 3. On Free, your month starts when you create your account.',
      cells: cells((limits) => (limits.postsPerMonth === null ? { value: 'No limit', unit: 'on posts' } : { value: String(limits.postsPerMonth), unit: 'posts a month' })),
    },
    {
      id: 'x',
      name: 'X',
      note: 'Counted across all your X accounts. Your month starts when your plan starts.',
      cells: cells((limits) => (limits.xPostsPerMonth === 0 ? noX : { value: String(limits.xPostsPerMonth), unit: 'posts a month' })),
    },
    {
      id: 'x-links',
      name: 'X posts with links',
      note: 'Part of your X posts.',
      cells: cells((limits) => (limits.xPostsPerMonth === 0 ? { ...noX, value: 'None' } : { value: String(limits.xLinkPostsPerMonth), unit: `of the ${limits.xPostsPerMonth}` })),
    },
    {
      id: 'accounts',
      name: 'Social accounts',
      note: null,
      cells: cells((limits) => ({ value: String(limits.socialAccountsPerNetwork), unit: 'on each network' })),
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
  if (period === 'month') return `Or pay yearly: ${eachPaid((plan) => dollars(PLAN_PRICES_USD[plan].year))}.`;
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
export function pricingStatus(): 'before' | 'open' {
  return FEATURES.billing ? 'open' : 'before';
}

/** The note under the lead while plans cannot be paid for. `email`: whether "Leave your email" follows, to the form. */
export function pricingNotice({ prelaunch, emailList }: { prelaunch: boolean; emailList: boolean }): { strong: string; rest: string; email: boolean } {
  // Once accounts are open, "when Builtiz opens" would be untrue: the note then says only that plans cannot be paid for.
  if (!prelaunch) return { strong: 'Plans cannot be paid for yet.', rest: 'Nothing is charged.', email: false };
  return { strong: 'Plans start when Builtiz opens.', rest: 'Until then nothing is charged.', email: emailList };
}

/** The page's set sentences. The lead's and the refund sentence's links are drawn by the page. */
export const PRICING_WORDS = {
  h1: 'Start free. Pay when you post more.',
  leadBefore: 'Every plan has',
  leadLink: 'every feature',
  leadAfter: 'Plans differ in how much you post, whether you post on X, and how many social accounts you connect.',
  noticeEmail: 'and Builtiz emails you when it opens.',
  currency: 'Prices in US dollars.',
  tax: 'Plus tax where it applies.',
  yearlyOnce: 'Yearly is one payment a year.',
  xTitle: 'Why X has its own limit',
  promise: 'Your price stays the same.',
  /** The promise's condition, said first under the heading. */
  promiseWhile: 'For as long as you keep your plan.',
  promiseX: 'X limits can change if X changes its prices. You get 30 days’ notice.',
  /** Decided 11 Dec 2026; the refund policy says the same. */
  promiseYearly: 'If your X limits go down while you pay yearly, you can ask for a refund of the unused months.',
  refund: 'A full refund within 14 days of your first payment, with no reason needed.',
  launchTitle: HOME_WORDS.launchTitle,
  launchLine: CLOSED_WORDS,
} as const;

/** "Free, Builder and Pro": the plans by name, in the table's order, for the pricing page's title. */
export function planNames(): string {
  return networksSentence(PLAN_NAMES.map((name) => LABELS[name]));
}

/** The home page's answer to "What does Builtiz cost?", from the same prices as the table. */
export function pricingAnswer(): string {
  const from = Math.min(...PAID.map((plan) => PLAN_PRICES_USD[plan].month));
  return `Free to start, with no card. Paid plans add posting on X, from ${dollars(from)} a month.`;
}

/** Why X is counted apart, in plain words, under the table. */
export function xLimitLines(): string[] {
  return [
    'X charges Builtiz for every post, and more for a post with a link. So each paid plan includes a number of X posts a month, counted across all your X accounts.',
    'Builtiz shows how many are left before you schedule. At the limit, your other networks keep posting.',
    // The one count by the day a plan has (decided 11 Dec 2026): the check before Schedule reads the same number.
    `In its first week on Builtiz, an X account posts at most ${X_FIRST_WEEK.postsPerDay} times a day.`,
  ];
}

/** The terms say the same in "Paying for Builtiz". */
const RENEWS = 'A plan renews each month or each year until you cancel.';

/** What the terms say happens to scheduled posts when a plan ends (decided 11 Dec 2026), the cancel answer's rule. */
export const PLAN_ENDS = `When a plan ends, your scheduled posts follow Free, and your month on Free starts then. Posts to X, and posts past ${PLANS.free.postsPerMonth} a month on other networks, wait for a plan. Posts sent while you had the plan do not count toward those ${PLANS.free.postsPerMonth}. Choose one before a post's time, and it posts then. Nothing is deleted.`;

/**
 * The questions, open on the page: an even number, so two columns leave no empty cell. Each answer is what the
 * product does today: when a plan ends, the billing job holds what Free does not cover (apps/api/src/billing/billing-job.ts,
 * `settlePlanPosts`): every X post, and on the other networks the posts past Free's 15 in a month. The refund is said
 * once, in the price promise.
 */
export function pricingQuestions(): { q: string; a: string }[] {
  return [
    { q: 'Is there a trial?', a: 'No. Free stays free for as long as you like, with no card.' },
    { q: 'What counts as one post?', a: 'Each post to each social account. A post sent to 3 networks counts as 3.' },
    {
      q: 'What happens at a limit?',
      a: 'Builtiz says so before you schedule, and says when there is room again. Nothing you scheduled is deleted. On X, a post without a link still posts when only the posts with links are used up.',
    },
    {
      q: 'What happens when I cancel?',
      a: `You keep the plan until the end of the time you paid for, and you pay nothing more. Then you are on Free, and your month on Free starts then. Posts to X wait for a plan. Each month, ${PLANS.free.postsPerMonth} posts on other networks still post, and the rest wait for a plan.`,
    },
    {
      q: 'Who takes the payment?',
      a: FEATURES.billing
        ? `Paddle sells Builtiz plans, and handles the payment and the tax. You pay inside Builtiz, after you sign in. ${RENEWS}`
        : `When plans start, Paddle sells them, and handles the payment and the tax. You pay inside Builtiz, after you sign in. ${RENEWS}`,
    },
    { q: 'Does Builtiz make money any other way?', a: 'No. Builtiz makes money from plans only.' },
  ];
}
