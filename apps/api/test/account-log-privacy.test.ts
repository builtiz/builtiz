import { describe, expect, it, vi } from 'vitest';
import { KeyNotInUseFilter } from '../src/key-not-in-use-filter.js';
import { KeyNotInUse } from '../src/networks/secrets.js';
import { networkFailureLine } from '../src/networks/private-log.js';

describe('social account failure logs', () => {
  it('keeps only structured safe fields', () => {
    expect(networkFailureLine({ kind: 'key_not_in_use' })).toBe(
      '[social-accounts] a token key could not be used; private details omitted',
    );
    expect(networkFailureLine({ kind: 'key_refusal_response' })).toBe(
      '[api] a key refusal could not be answered; private details omitted',
    );
    expect(networkFailureLine({ kind: 'publish_sign_in_unreadable', network: 'linkedin' })).toBe(
      '[publish] a linkedin sign-in could not be read; private details omitted',
    );
    expect(networkFailureLine({ kind: 'connect_refused', problem: 'network_unreachable' })).toBe(
      '[social-accounts] connect refused: network_unreachable; private details omitted',
    );
    expect(networkFailureLine({ kind: 'sign_in_not_finished', network: 'linkedin', problem: 'canceled' })).toBe(
      '[social-accounts] linkedin sign-in not finished: canceled; private details omitted',
    );
    expect(networkFailureLine({ kind: 'return_refused', network: 'linkedin', problem: 'posting_not_allowed' })).toBe(
      '[social-accounts] linkedin connect refused: posting_not_allowed; private details omitted',
    );
    expect(networkFailureLine({ kind: 'return_unfinished', network: 'linkedin' })).toBe(
      '[social-accounts] a linkedin return could not be finished; private details omitted',
    );
    expect(networkFailureLine({ kind: 'address_refused', network: 'mastodon', problem: 'address_not_found' })).toBe(
      '[social-accounts] mastodon address refused: address_not_found; private details omitted',
    );
    expect(networkFailureLine({ kind: 'server_unreachable', network: 'mastodon' })).toBe(
      '[social-accounts] mastodon server could not be reached; private details omitted',
    );
    expect(networkFailureLine({ kind: 'refused_sign_out', network: 'linkedin' })).toBe(
      '[social-accounts] a linkedin sign-in from a refused connect was not ended; private details omitted',
    );
    expect(networkFailureLine({ kind: 'sign_out_failed', network: 'linkedin' })).toBe(
      '[social-accounts] a linkedin sign-in was not ended at the network; private details omitted',
    );
    expect(networkFailureLine({ kind: 'renewal_deferred', network: 'linkedin' })).toBe(
      '[renew] a linkedin renewal was put off; private details omitted',
    );
    expect(networkFailureLine({ kind: 'quiet_renewal_unreadable', network: 'linkedin' })).toBe(
      '[social-accounts] a linkedin quiet renewal could not read the sign-in; private details omitted',
    );
    expect(networkFailureLine({ kind: 'quiet_renewal_failed', network: 'linkedin' })).toBe(
      '[social-accounts] a linkedin quiet renewal failed and will be tried again in 1 day; private details omitted',
    );
    const marker = 'provider reply for private-user@example.test with private-password';
    const hostile = { kind: 'server_unreachable', network: 'mastodon', detail: marker } as const;
    expect(networkFailureLine(hostile)).not.toContain(marker);
  });

  it('drops private detail if the key-refusal response path itself fails', async () => {
    const marker = 'private-key-id private-password';
    const lines: string[] = [];
    const said = vi.spyOn(console, 'error').mockImplementation((...args) => void lines.push(args.map(String).join(' ')));
    const response = { headersSent: true, status: () => { throw new Error(marker); } };
    const host = { switchToHttp: () => ({ getResponse: () => response }) };
    await new KeyNotInUseFilter({} as never).catch(new KeyNotInUse(marker), host as never);
    said.mockRestore();
    expect(lines.join(' ')).toContain('key refusal could not be answered');
    expect(lines.join(' ')).not.toContain(marker);
  });
});
