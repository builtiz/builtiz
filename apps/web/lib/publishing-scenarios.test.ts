import { describe, expect, it } from 'vitest';
import { countText, RULES } from '@builtiz/connectors/rules';
import { scenarios } from './publishing-scenarios';

describe('public publishing examples', () => {
  it('gives each visitor a distinct, linkable example and two different networks', () => {
    expect(scenarios.map((scenario) => scenario.id)).toEqual(['launch', 'community', 'event', 'newsletter', 'shop-hours', 'disruption']);
    for (const scenario of scenarios) {
      expect(scenario.first.network).not.toBe(scenario.second.network);
      expect(scenario.first.text).not.toBe(scenario.second.text);
      expect(scenario.audienceTip).toBeTruthy();
      expect(scenario.privacyTip).toBeTruthy();
    }
  });

  it('connects specialized jobs to the corresponding tool and identifies the paid example', () => {
    const article = scenarios.find((scenario) => scenario.id === 'newsletter');
    expect(article?.relatedTool?.href).toBe('/tools/social-link-checker');
    expect(article?.requiresPaidPlan).toBe(true);
    expect(article?.second.network).toBe('x');

    const photo = scenarios.find((scenario) => scenario.id === 'shop-hours');
    expect(photo?.relatedTool?.href).toBe('/tools/social-image-checker');
    expect(photo?.imageDescription).toContain('eight in the morning until four in the afternoon');
  });

  it('fits both sample posts within the corresponding default character limit', () => {
    for (const { first, second } of scenarios) {
      for (const post of [first, second]) {
        expect(countText(post.network, post.text)).toBeLessThanOrEqual(RULES[post.network].text.max);
      }
    }
  });
});
