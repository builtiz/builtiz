import { describe, expect, it } from 'vitest';
import { connectors, countText, NETWORKS, notBuiltConnector, overLimit, renewalOf, RULES, textMaxOf, type NetworkRules } from '../src/index.js';
import { addressNetworkConnector, startAddressNetwork } from '../src/testing/index.js';

describe('the rules of the three networks the shared base adds', () => {
  it('every network has its rules in its own folder, collected in one list', () => {
    expect(NETWORKS).toEqual(['bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube', 'tiktok', 'instagram']);
    expect(RULES.x).toMatchObject({ name: 'X', check: 'words', signIn: 'network-page', renewal: 'builtiz', onePerPost: true, checksBeforeSchedule: true, color: null });
    expect(RULES.mastodon).toMatchObject({ name: 'Mastodon', signIn: 'network-page-by-address', renewal: 'builtiz', color: '#6364FF' });
    expect(RULES.threads).toMatchObject({ name: 'Threads', check: 'exact', publishWaitSeconds: 60, color: null });
    expect(RULES.linkedin).toMatchObject({ preview: { fold: 210 }, removeAccessAt: 'https://www.linkedin.com/mypreferences/d/permitted-services' });
    expect(RULES.telegram).toMatchObject({ name: 'Telegram', check: 'none', signIn: 'app-password', renewal: 'builtiz', color: '#2AABEE' });
    // The base's networks were read in late November; Telegram, which came after it, on 8 Dec 2026.
    // YouTube, TikTok and Instagram on 14 Dec 2026.
    for (const network of NETWORKS) expect(RULES[network].readOn).toMatch(network === 'telegram' || network === 'discord' ? /^2026-12-08$/ : network === 'youtube' || network === 'tiktok' || network === 'instagram' ? /^2026-12-14$/ : /^2026-11-2\d$/);
    expect(RULES.tiktok).toMatchObject({ name: 'TikTok', check: 'exact', signIn: 'network-page', renewal: 'builtiz', onePerPost: true, needsMedia: true, imagesOrVideo: true, color: null });
    expect(RULES.discord).toMatchObject({ name: 'Discord', check: 'none', signIn: 'network-page', namedByPerson: true, place: 'channel', color: '#5865F2', readOn: '2026-12-08' });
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

  it('a network not built yet says so, and nothing can reach a network through it', async () => {
    // Named by no network: a network's own pull request never edits this test.
    const all = connectors();
    for (const network of NETWORKS) {
      const connector = all[network];
      expect([true, undefined], network).toContain(connector.notBuilt);
      if (connector.notBuilt) {
        expect(() => connector.newPostKey(), network).toThrow(/is not built yet/);
        await expect(connector.publish({} as never, {}, 'key'), network).rejects.toThrow(/not built/);
      }
    }
    const stub = notBuiltConnector(NETWORKS[0], { ...RULES[NETWORKS[0]], name: 'A made-up network' });
    expect(stub.notBuilt).toBe(true);
    expect(() => stub.newPostKey()).toThrow('A made-up network is not built yet.');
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

describe('what a renewal answers', () => {
  it('bare secrets leave the end date alone; a renewal with a date names it', () => {
    expect(renewalOf({ pass: 'p' })).toEqual({ secrets: { pass: 'p' } });
    // A secret that happens to be called `secrets` is still a string, so it stays a secret.
    expect(renewalOf({ secrets: 'p' })).toEqual({ secrets: { secrets: 'p' } });
    const ends = new Date('2027-02-20T10:00:00Z');
    expect(renewalOf({ secrets: { pass: 'p' }, signInEndsAt: ends })).toEqual({ secrets: { pass: 'p' }, signInEndsAt: ends });
    expect(renewalOf({ secrets: { pass: 'p' }, signInEndsAt: null })).toEqual({ secrets: { pass: 'p' }, signInEndsAt: null });
  });

  it('a renewal whose date is missing or not a real date leaves the end date alone, and keeps its secrets', () => {
    // An untyped caller: no date named is "leave it", never "no end", so a reminder is not dropped by mistake.
    expect(renewalOf({ secrets: { pass: 'p' } } as never)).toEqual({ secrets: { pass: 'p' } });
    // A date made from a missing number: the new pass is still saved, the date left as it was.
    expect(renewalOf({ secrets: { pass: 'p' }, signInEndsAt: new Date(Number.NaN) })).toEqual({ secrets: { pass: 'p' } });
  });
});
