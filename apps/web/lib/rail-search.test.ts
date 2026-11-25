import type { SocialAccount } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { railNetworks } from './network-rail';
import { chipStates } from './post-targets';
import { firstFound, nothingMatches, searchHelps, searchRail } from './rail-search';

type Account = Pick<SocialAccount, 'id' | 'network' | 'handle' | 'name' | 'state'>;
const acc = (id: string, network: Account['network'], handle: string, name = ''): Account => ({ id, network, handle, name, state: 'connected' });
const ACCOUNTS = [acc('sky', 'bluesky', 'maker.bsky.social', 'Maker'), acc('sky2', 'bluesky', 'lin.bsky.social', 'Lin'), acc('li', 'linkedin', '', 'Chris Maker')];
const rail = railNetworks(chipStates(ACCOUNTS, ['sky'], []), { text: 'hi', versions: {} });
const choices = [{ id: 'c1', name: 'Launch day', ids: ['sky', 'li'] }];
const kinds = (typed: string) => searchRail(typed, rail, choices).map((item) => (item.kind === 'network' ? `net:${item.network}` : item.kind === 'account' ? `acc:${item.account.id}` : `set:${item.choice.id}`));

describe('search in the rail', () => {
  it('a network whose name starts with the letters first, with its accounts; then saved choices; then other accounts', () => {
    expect(kinds('lin')).toEqual(['net:linkedin', 'acc:li', 'acc:sky2']);
    expect(kinds('maker')).toEqual(['acc:sky', 'acc:li']);
    expect(kinds('launch')).toEqual(['set:c1']);
    expect(kinds('  ')).toEqual([]);
  });

  it('an @ typed first is ignored, and an exact @name is where the keyboard starts', () => {
    const found = searchRail('@lin.bsky.social', rail, choices);
    expect(found.map((item) => item.kind)).toEqual(['account']);
    const many = searchRail('lin', rail, choices);
    expect(firstFound(many, 'lin')).toBe(0);
    expect(nothingMatches(' zz ')).toBe('Nothing matches “zz”.');
  });

  it('the field is shown only when there are 6 or more accounts and saved choices to find', () => {
    expect(searchHelps(rail, choices)).toBe(false);
    expect(searchHelps(rail, [1, 2, 3])).toBe(true);
  });
});
