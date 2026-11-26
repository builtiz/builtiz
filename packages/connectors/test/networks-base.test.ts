import { describe, expect, it } from 'vitest';
import { connectors, countText, NETWORKS, overLimit, RULES, textMaxOf, type NetworkRules } from '../src/index.js';
import { addressNetworkConnector, startAddressNetwork } from '../src/testing/index.js';

describe('the rules of the three networks the shared base adds', () => {
  it('every network has its rules in its own folder, collected in one list', () => {
    expect(NETWORKS).toEqual(['bluesky', 'linkedin', 'x', 'mastodon', 'threads']);
    expect(RULES.x).toMatchObject({ name: 'X', check: 'words', signIn: 'network-page', renewal: 'builtiz', onePerPost: true, checksBeforeSchedule: true, color: null });
    expect(RULES.mastodon).toMatchObject({ name: 'Mastodon', signIn: 'network-page-by-address', renewal: 'builtiz', color: '#6364FF' });
    expect(RULES.threads).toMatchObject({ name: 'Threads', check: 'exact', publishWaitSeconds: 60, color: null });
    expect(RULES.linkedin).toMatchObject({ preview: { fold: 210 }, removeAccessAt: 'https://www.linkedin.com/mypreferences/d/permitted-services' });
    for (const network of NETWORKS) expect(RULES[network].readOn).toMatch(/^2026-11-2\d$/);
  });

  it('an account\'s own limit wins over its network\'s, and an empty one leaves the network\'s', () => {
    expect(textMaxOf('mastodon')).toBe(500);
    expect(textMaxOf('mastodon', null)).toBe(500);
    expect(textMaxOf('mastodon', 1000)).toBe(1000);
    expect(overLimit('mastodon', 'a'.repeat(700))).toBe(200);
    expect(overLimit('mastodon', 'a'.repeat(700), 1000)).toBe(0);
    expect(overLimit('mastodon', 'a'.repeat(1001), 1000)).toBe(1);
  });

  it('a network may count in its own way, with a function written in its folder', () => {
    const rules: NetworkRules = { ...RULES.test, text: { max: 10, count: (text) => text.length * 2 } };
    const before = RULES.test;
    RULES.test = rules;
    try {
      expect(countText('test', 'abc')).toBe(6);
      expect(overLimit('test', 'abcdef')).toBe(2);
    } finally {
      RULES.test = before;
    }
  });

  it('the three are stubs until their own pull requests, and say so', () => {
    const all = connectors();
    expect(all.x.notBuilt).toBe(true);
    expect(all.mastodon.notBuilt).toBe(true);
    expect(all.threads.notBuilt).toBe(true);
    expect(all.bluesky.notBuilt).toBeUndefined();
    expect(all.linkedin.notBuilt).toBeUndefined();
  });
});

describe('the made-up network that signs in by address', () => {
  it('finds a person\'s server from their address, and refuses one it cannot use', async () => {
    const stand = await startAddressNetwork();
    try {
      const connector = addressNetworkConnector({ url: stand.url, network: 'mastodon', rules: RULES.mastodon });
      const base = {
        http: { request: async (request: { url: string; method: string }) => {
          const answer = await fetch(request.url, { method: request.method });
          return { status: answer.status, headers: {}, body: Buffer.from(await answer.arrayBuffer()) };
        } },
        resolveTxt: async () => [],
        now: () => new Date(),
      };
      expect(await connector.findServer!('@maya@big.example', base as never)).toBe(`${stand.url}/s/big.example`);
      expect(await connector.findServer!('maya@big.example', base as never)).toBe(`${stand.url}/s/big.example`);
      await expect(connector.findServer!('maya', base as never)).rejects.toMatchObject({ problem: 'address_shape' });
      await expect(connector.findServer!('@nobody@big.example', base as never)).rejects.toMatchObject({ problem: 'address_not_found' });
    } finally {
      await stand.close();
    }
  });
});
