import { describe, expect, it } from 'vitest';
import type { Network } from '@builtiz/connectors/rules';
import { cleanPlanFit, defaultPlanFit, networkPair, restorePlanFit, scenarioPlanFit } from './site-plan-preference';

const eligible: Network[] = ['bluesky', 'mastodon', 'discord', 'linkedin', 'telegram', 'x'];

describe('public pricing preferences', () => {
  it('opens an estimate with just the networks chosen in the demo', () => {
    const fit = restorePlanFit(null, eligible, '?first=x&second=bluesky', '#plan-fit');
    expect(fit.open).toBe(true);
    expect(fit.counts).toEqual({ bluesky: '1', mastodon: '0', discord: '0', linkedin: '0', telegram: '0', x: '1' });
  });

  it('retains all edited counts after reading a policy and returning to the same pair', () => {
    const fit = restorePlanFit(null, eligible, '?first=x&second=bluesky', '#plan-fit');
    const edited = { ...fit, updates: '30', xLinkOrImagePosts: '26', showAllNetworks: true, counts: { ...fit.counts, x: '2' } };
    expect(restorePlanFit(edited, eligible, '?first=bluesky&second=x', '#plan-fit')).toEqual(edited);
  });

  it('keeps the ordinary estimate open or closed when returning without a demo pair', () => {
    const fit = defaultPlanFit(eligible);
    const edited = { ...fit, open: true, updates: '8' };
    expect(restorePlanFit(edited, eligible, '', '')).toEqual(edited);
    expect(restorePlanFit({ ...edited, open: false }, eligible, '', '').open).toBe(false);
  });

  it('changes the estimate when the visitor arrives with a different eligible pair', () => {
    const previous = { ...defaultPlanFit(eligible), updates: '99', showAllNetworks: true };
    const next = restorePlanFit(previous, eligible, '?first=telegram&second=discord', '#plan-fit');
    expect(next.updates).toBe('4');
    expect(next.showAllNetworks).toBeUndefined();
    expect(next.counts).toEqual({ bluesky: '0', mastodon: '0', discord: '1', linkedin: '0', telegram: '1', x: '0' });
  });

  it('ignores unavailable, incomplete and duplicate network choices', () => {
    expect(networkPair('?first=instagram&second=x', eligible)).toBeNull();
    expect(networkPair('?first=x', eligible)).toBeNull();
    expect(networkPair('?first=x&second=x', eligible)).toBeNull();
  });

  it('allows only known network keys and numeric input into stored estimates', () => {
    const fit = cleanPlanFit({
      pair: 'discord,linkedin',
      open: true,
      updates: '30',
      counts: { linkedin: '1', discord: '2', bluesky: '', x: 'username', instagram: '4', email: 'someone@example.com' },
      xLinkOrImagePosts: 'secret text',
      post: 'private content',
    }, eligible);
    expect(fit).toEqual({
      pair: 'discord,linkedin',
      open: true,
      updates: '30',
      counts: { bluesky: '', mastodon: '0', discord: '2', linkedin: '1', telegram: '0', x: '0' },
      xLinkOrImagePosts: '0',
    });
  });
});

describe('named pricing scenarios', () => {
  it('starts with the documented posting counts and X subset for each fictional example', () => {
    expect(scenarioPlanFit(eligible, 'maya')).toMatchObject({ pair: 'bluesky,discord', scenario: 'maya', updates: '4', counts: { bluesky: '1', discord: '1', x: '0' } });
    expect(scenarioPlanFit(eligible, 'arun')).toMatchObject({ pair: 'discord,telegram', scenario: 'arun', updates: '12', counts: { discord: '1', telegram: '1', x: '0' } });
    expect(scenarioPlanFit(eligible, 'lea')).toMatchObject({ pair: 'bluesky,x', scenario: 'lea', updates: '35', xLinkOrImagePosts: '30', counts: { bluesky: '1', x: '1', discord: '0' } });
  });

  it('keeps edits when returning to the same named scenario and changes counts for a different example', () => {
    const fit = restorePlanFit(null, eligible, '?scenario=lea', '#plan-fit');
    const edited = { ...fit, updates: '42', xLinkOrImagePosts: '27' };
    expect(restorePlanFit(edited, eligible, '?scenario=lea', '#plan-fit')).toEqual(edited);
    expect(restorePlanFit(edited, eligible, '?scenario=arun', '#plan-fit')).toEqual(scenarioPlanFit(eligible, 'arun'));
  });

  it('uses a known, available scenario and rejects arbitrary scenario names and query counts', () => {
    expect(scenarioPlanFit(eligible.filter(network => network !== 'x'), 'lea')).toBeNull();
    expect(scenarioPlanFit(eligible, 'anything-else')).toBeNull();
    const fit = restorePlanFit(null, eligible, '?scenario=lea&updates=9999', '#plan-fit');
    expect(fit.updates).toBe('35');
    expect(fit.xLinkOrImagePosts).toBe('30');
  });
});
