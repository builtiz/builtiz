import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PricingScenarios } from '../app/(site)/site/pricing/scenarios';
import { CompetitorComparison } from '@/components/site/competitor-comparison';

describe('worked buyer scenarios', () => {
  it('shows worked monthly examples before hydration, with posting and X limits accounted for', () => {
    const markup = renderToStaticMarkup(createElement(PricingScenarios, { paidAvailable: false }));
    expect(markup).toContain('Local event organiser');
    expect(markup).toContain('Community manager');
    expect(markup).toContain('Independent newsletter writer');
    for (const count of [8, 24, 70]) expect(markup).toContain(`>${count}</strong>`);
    expect(markup.match(/Free covers this example/g)).toHaveLength(1);
    expect(markup).toContain('35 outside X · 35 on X');
    expect(markup).toContain('30 X posts contain links.');
    expect(markup).toContain('Pro covers this example');
    expect(markup).toContain('Builder covers this example');
    expect(markup).toContain('This needs a paid plan, which is not available yet.');
    expect(markup).not.toContain('#plan-fit');
  });

  it('removes the paid availability warning when paid plans open', () => {
    const markup = renderToStaticMarkup(createElement(PricingScenarios, { paidAvailable: true }));
    expect(markup).toContain('Builder covers this example');
    expect(markup).not.toContain('This needs a paid plan, which is not available yet.');
  });

  it.each(['buffer', 'postiz'] as const)('offers relevant account and migration checks for %s', (competitor) => {
    const markup = renderToStaticMarkup(createElement(CompetitorComparison, { competitor }));
    expect(markup).toContain('href="#sample"');
    expect(markup).toContain('href="/networks/instagram"');
    expect(markup).toContain('Builtiz is still restricted to its test accounts.');
    expect(markup).toContain('Check the last scheduled date on each account in your old tool.');
    expect(markup).toContain('Choose the next date here, checking for overlap before scheduling.');
    expect(markup).toContain('href="/tour#demo"');
    expect(markup).toContain('href="#comparison-sources"');
    expect(markup).toContain(competitor === 'buffer' ? 'Five shared accounts' : 'Six community accounts');
    expect(markup).not.toContain(competitor === 'buffer' ? 'Six community accounts' : 'Five shared accounts');
  });
});
