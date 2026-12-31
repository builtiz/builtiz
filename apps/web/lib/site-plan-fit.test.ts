import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { PlanFit } from '@/components/site/plan-fit';
import { liveNetworks, CLOSED_WORDS } from './site-claims';
import { estimatePosts, planFitLimits, type PlanFitDestination } from './site-plan-fit';
import { PLANS, PLAN_NAMES } from './site-prices';
import { PRICING_WORDS, planColumns } from './site-pricing';

const linkedIn: PlanFitDestination = { network: 'linkedin', name: 'LinkedIn', accounts: 1 };
const discord: PlanFitDestination = { network: 'discord', name: 'Discord', accounts: 1 };
const x: PlanFitDestination = { network: 'x', name: 'X', accounts: 1 };

function cheapestFit(estimate: ReturnType<typeof estimatePosts>) {
  return PLAN_NAMES.find((plan) => planFitLimits(plan, PLANS[plan], estimate).length === 0);
}

describe('public pricing estimates', () => {
  it('counts each delivery and makes the eighth two-network update exceed Free', () => {
    const within = estimatePosts([linkedIn, discord], 7, 0);
    const over = estimatePosts([linkedIn, discord], 8, 0);
    expect(within.otherPosts).toBe(14);
    expect(cheapestFit(within)).toBe('free');
    expect(over.otherPosts).toBe(16);
    expect(cheapestFit(over)).toBe('builder');
    expect(planFitLimits('free', PLANS.free, over)).toEqual(['posts outside X (16 of 15 a month)']);
  });

  it('checks the account count for each network, independently of posting frequency', () => {
    expect(cheapestFit(estimatePosts([linkedIn, { ...discord, accounts: 2 }], 4, 0))).toBe('builder');
    expect(cheapestFit(estimatePosts([linkedIn, { ...discord, accounts: 5 }], 1, 0))).toBe('pro');
    const over = estimatePosts([linkedIn, { ...discord, accounts: 6 }], 1, 0);
    expect(cheapestFit(over)).toBeUndefined();
    expect(planFitLimits('pro', PLANS.pro, over)).toEqual(['Discord accounts (6 of 5)']);
  });

  it('checks both X caps across accounts and excludes X from non-X deliveries', () => {
    const once = estimatePosts([discord, { ...x, accounts: 2 }], 60, 25);
    const extraLink = estimatePosts([discord, { ...x, accounts: 2 }], 60, 26);
    expect(once.otherPosts).toBe(60);
    expect(once.xPosts).toBe(120);
    expect(cheapestFit(once)).toBe('builder');
    expect(cheapestFit(extraLink)).toBe('pro');
    expect(cheapestFit(estimatePosts([x], 151, 20))).toBe('pro');
    expect(cheapestFit(estimatePosts([x], 300, 60))).toBe('pro');
    expect(cheapestFit(estimatePosts([x], 301, 60))).toBeUndefined();
    expect(cheapestFit(estimatePosts([x], 120, 61))).toBeUndefined();
  });

  it('requires a paid plan for X and excludes an unselected network from the estimate', () => {
    expect(planFitLimits('free', PLANS.free, estimatePosts([x], 1, 1))).toEqual(['X posting requires a paid plan']);
    const withoutX = estimatePosts([linkedIn, { ...x, accounts: 0 }], 4, 90);
    expect(withoutX.xLinkOrImagePosts).toBe(0);
    expect(cheapestFit(withoutX)).toBe('free');
  });

  it('gives a usable sample with labeled inputs and closed registration wording', () => {
    const markup = renderToStaticMarkup(createElement(PlanFit, {
      networks: liveNetworks().map(({ network, name }) => ({ network, name })),
      plans: planColumns().map((column) => ({ ...column, limits: PLANS[column.name] })),
      prelaunch: true,
      paidAvailable: false,
      xFirstWeek: PRICING_WORDS.xFirstWeek,
    }));
    expect(markup).toContain('<details');
    expect(markup).toContain('Check which plan fits your posting');
    expect(markup).toContain('Free fits this estimate');
    expect(markup).toContain('4 updates × 2 accounts = 8 posts outside X per month.');
    expect(markup).toContain('Free covers 7 complete updates a month to these 2 accounts.');
    expect(markup).toContain('Add another network');
    expect(markup.indexOf('Free fits this estimate')).toBeLessThan(markup.indexOf('Updates per month'));
    expect(markup).toContain(CLOSED_WORDS);
    expect(markup).toContain('Personal profile');
    expect(markup).toContain('LinkedIn supports your personal profile only.');
    expect(markup).toMatch(/<input[^>]*max="1"[^>]*>/);
    expect(markup).toContain('role="status"');
    expect(markup.match(/<input/g)).toHaveLength(liveNetworks().length + 1);
    expect(markup.match(/<label for=/g)).toHaveLength(liveNetworks().length + 1);
    expect(markup).not.toContain('<a ');
    expect(markup).not.toContain('X posts with links or images');
  });
});
