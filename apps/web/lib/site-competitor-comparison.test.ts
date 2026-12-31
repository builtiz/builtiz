import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderedText } from './rendered-text.test-helper';
import { ComparisonDirectory, CompetitorComparison } from '@/components/site/competitor-comparison';
import { CLOSED_WORDS, liveNetworkNames } from './site-claims';
import { PLAN_PRICES_USD, PLANS } from './site-prices';

function feature(markup: string, label: string) {
  const row = markup.split('<tbody').slice(1).map(part => part.split('</tbody>')[0]!).find(part => part.includes('>' + label + '<'));
  expect(row, label).toBeDefined();
  return Array.from(row!.matchAll(/<td\b[^>]*>[\s\S]*?<\/td>/g), ([cell]) => renderedText(cell));
}

beforeEach(() => {
  vi.stubEnv('SIGNUPS', 'closed');
  vi.useFakeTimers({ now: new Date('2026-12-30T12:00:00Z') });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('public competitor comparisons', () => {
  it('makes both comparisons and the paired example reachable from the directory without JavaScript', () => {
    const markup = renderToStaticMarkup(createElement(ComparisonDirectory));
    expect(markup).toContain('Compare social media schedulers');
    expect(markup).toContain('href="/compare/postiz"');
    expect(markup).toContain('href="/compare/buffer"');
    expect(markup).toContain('href="/#examples"');
    expect(markup).toContain(CLOSED_WORDS);
    expect(markup).toContain('Nothing will be posted.');
  });

  it.each(['postiz', 'buffer'] as const)('explains %s alongside the current Builtiz availability and limits', (competitor) => {
    const markup = renderToStaticMarkup(createElement(CompetitorComparison, { competitor }));
    expect(markup).toContain(CLOSED_WORDS);
    expect(markup).toContain('Paid plans aren’t available yet.');
    expect(markup).toContain('href="/#examples"');
    expect(markup).toContain('href="/pricing#plan-fit"');
    expect(markup).toContain('href="/networks"');
    expect(markup).toContain('href="/compare"');
    expect(markup).toContain('dateTime="2026-12-30"');
    expect(markup).toContain('30 December 2026');
    expect(markup).toContain('Drafts only');
    expect(markup).toContain('Builtiz cannot check what you agreed to in chat.');
    expect(markup).toContain(`Free includes ${PLANS.free.postsPerMonth} posts a month`);
    for (const name of liveNetworkNames()) expect(markup).toContain(name);
    expect(markup).not.toContain('/settings/plan?');
  });

  it('acknowledges Postiz’s shared capabilities and links to its own product and pricing sources', () => {
    const markup = renderToStaticMarkup(createElement(CompetitorComparison, { competitor: 'postiz' }));
    for (const label of ['LinkedIn profiles', 'Discord', 'Telegram', 'AI assistant connections']) {
      expect(feature(markup, label)).toEqual(['Yes', 'Yes']);
    }
    expect(feature(markup, 'Instagram Business')).toEqual(['No', 'Yes']);
    expect(markup).toContain('href="https://postiz.com/mcp"');
    expect(markup).toContain('href="https://postiz.com/"');
    expect(markup).toContain('href="https://postiz.com/pricing"');
  });

  it('acknowledges Buffer’s assistant connections and uses its own help article for the Discord and Telegram limitations', () => {
    const markup = renderToStaticMarkup(createElement(CompetitorComparison, { competitor: 'buffer' }));
    for (const label of ['Discord', 'Telegram']) expect(feature(markup, label)).toEqual(['Yes', 'No']);
    expect(feature(markup, 'AI assistant connections')).toEqual(['Yes', 'Yes']);
    expect(markup).toContain('href="https://support.buffer.com/articles/connecting-your-channels-to-buffer-HvWLgAJvL9"');
    expect(markup).toContain('href="https://buffer.com/mcp"');
    expect(markup).toContain('href="https://buffer.com/pricing"');
  });

  it('compares like units, flags paid access and offers a filter and a prefilled plan check', () => {
    const markup = renderToStaticMarkup(createElement(ComparisonDirectory));
    expect(feature(markup, 'Free plan or trial')).toEqual([`${PLANS.free.postsPerMonth} posts a month`, '10 at once per account', '7-day trial']);
    expect(feature(markup, 'First paid plan · USD per month')).toEqual([`$${PLAN_PRICES_USD.builder.month} for Builder`, '$6 per account¹', '$29 for Standard']);
    expect(feature(markup, 'X')).toEqual(['Paid only', 'Yes', 'Yes']);
    expect(markup).toContain('aria-controls="features"');
    expect(markup).toContain('Differences only');
    expect(markup).toContain('href="/pricing?first=linkedin&amp;second=discord#plan-fit"');
  });

  it('drops the closed signup notice when registration opens', () => {
    vi.stubEnv('SIGNUPS', 'open');
    const markup = renderToStaticMarkup(createElement(ComparisonDirectory));
    expect(markup).not.toContain(CLOSED_WORDS);
    expect(markup).toContain('Nothing will be posted.');
  });
});
