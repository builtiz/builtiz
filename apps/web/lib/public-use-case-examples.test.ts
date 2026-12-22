import { describe, expect, it } from 'vitest';
import { RULES, linksOver, overLimit } from '@builtiz/connectors/rules';
import { PUBLIC_USE_CASE_EXAMPLES, localTime, type ExampleAccount, type ExampleNetwork } from './public-use-case-examples';

const ACCOUNT_BY_NETWORK = {
  bluesky: 'profile',
  discord: 'text-or-announcement-channel',
  linkedin: 'personal-profile',
  telegram: 'channel-or-group',
} as const satisfies Record<ExampleNetwork, ExampleAccount>;

const address = /(?:https?:\/\/|www\.)/iu;

describe('public use-case examples', () => {
  it('keeps the three requested pairs and their audience instructions separate', () => {
    expect(PUBLIC_USE_CASE_EXAMPLES.map(({ id }) => id)).toEqual(['photo-walk', 'workshop-time-change', 'transit-map-release']);

    for (const example of PUBLIC_USE_CASE_EXAMPLES) {
      expect(example.versions).toHaveLength(2);
      expect(example.versions[0].network).not.toBe(example.versions[1].network);
      expect(example.versions[0].instruction).not.toBe(example.versions[1].instruction);
      expect(example.versions[0].text).not.toBe(example.versions[1].text);
    }
  });

  it('uses the requested photo-walk audiences and local times', () => {
    const example = PUBLIC_USE_CASE_EXAMPLES[0];
    expect(example.versions.map(({ network, intendedAudience, purpose, publishAt }) => ({ network, intendedAudience, purpose, publishAt }))).toEqual([
      { network: 'linkedin', intendedAudience: 'Public photo-walk guests', purpose: 'public-post', publishAt: { weekday: 'Friday', localTime: '09:00', timeZone: 'account' } },
      { network: 'discord', intendedAudience: 'Private photo-walk crew', purpose: 'audience-note', publishAt: { weekday: 'Friday', localTime: '08:45', timeZone: 'account' } },
    ]);
  });

  it('refuses invalid local clock values before a walkthrough can render them', () => {
    expect(localTime('23:59')).toBe('23:59');
    expect(() => localTime('24:00')).toThrow(RangeError);
    expect(() => localTime('09:60')).toThrow(RangeError);
    expect(() => localTime('9:00')).toThrow(RangeError);
  });

  it('keeps the changed workshop time consistent while giving attendees and mentors different actions', () => {
    const [attendees, mentors] = PUBLIC_USE_CASE_EXAMPLES[1].versions;
    expect(attendees.network).toBe('telegram');
    expect(attendees.text).toContain('starts at 2:30 PM, not 2:00 PM');
    expect(attendees.text).toContain('bring an apron');
    expect(mentors.network).toBe('discord');
    expect(mentors.text).toContain('starts at 2:30 PM');
    expect(mentors.text).toContain('check that each station');
  });

  it('keeps the transit release public and tailored for Bluesky and LinkedIn', () => {
    const versions = PUBLIC_USE_CASE_EXAMPLES[2].versions;
    expect(versions.map(({ network }) => network)).toEqual(['bluesky', 'linkedin']);
    expect(versions.every(({ purpose }) => purpose === 'public-post')).toBe(true);
    expect(versions.map(({ intendedAudience }) => intendedAudience)).toEqual(['Daily riders', 'Transit planners']);
    expect(versions[0].text.length).toBeLessThan(versions[1].text.length);
  });

  it('matches the connected account shapes and current sign-in restrictions', () => {
    for (const { versions } of PUBLIC_USE_CASE_EXAMPLES) {
      for (const version of versions) expect(version.account).toBe(ACCOUNT_BY_NETWORK[version.network]);
    }

    expect(RULES.bluesky.signIn).toBe('app-password');
    expect(RULES.linkedin.signIn).toBe('network-page');
    expect(RULES.telegram.signIn).toBe('app-password');
    expect(RULES.discord).toMatchObject({ signIn: 'network-page', place: 'channel' });
  });

  it('fits the real network rules without links or delivery claims', () => {
    for (const { versions } of PUBLIC_USE_CASE_EXAMPLES) {
      for (const version of versions) {
        expect(overLimit(version.network, version.text), `${version.network} character limit`).toBe(0);
        expect(linksOver(version.network, version.text), `${version.network} link limit`).toBe(0);
        expect(version.text, `${version.network} has no address`).not.toMatch(address);
        expect(version.status).toBe('sample-only');
        expect(version).not.toHaveProperty('postedAt');
        expect(version).not.toHaveProperty('delivery');
      }
    }
  });
});
