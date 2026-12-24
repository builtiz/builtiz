import { describe, expect, it } from 'vitest';
import { networkFailureLine } from '../src/networks/private-log.js';

describe('social account failure logs', () => {
  it('keeps only structured safe fields', () => {
    expect(networkFailureLine({ kind: 'key_not_in_use' })).toBe(
      '[social-accounts] a token key could not be used; private details omitted',
    );
    expect(networkFailureLine({ kind: 'connect_refused', problem: 'network_unreachable' })).toBe(
      '[social-accounts] connect refused: network_unreachable; private details omitted',
    );
    expect(networkFailureLine({ kind: 'address_refused', network: 'mastodon', problem: 'address_not_found' })).toBe(
      '[social-accounts] mastodon address refused: address_not_found; private details omitted',
    );
    expect(networkFailureLine({ kind: 'server_unreachable', network: 'mastodon' })).toBe(
      '[social-accounts] mastodon server could not be reached; private details omitted',
    );
    expect(networkFailureLine({ kind: 'renewal_deferred', network: 'linkedin' })).toBe(
      '[renew] a linkedin renewal was put off; private details omitted',
    );
    const marker = 'provider reply for private-user@example.test with private-password';
    const hostile = { kind: 'server_unreachable', network: 'mastodon', detail: marker } as const;
    expect(networkFailureLine(hostile)).not.toContain(marker);
  });
});
