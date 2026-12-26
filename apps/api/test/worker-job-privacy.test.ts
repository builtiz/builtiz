import { describe, expect, it } from 'vitest';
import { ProviderError } from '../src/billing/provider.js';
import { privateBillingOutcome, workerJobLine } from '../src/worker-job-privacy.js';

describe('worker job diagnostics', () => {
  it('keeps publish and check identifiers out of fixed lines', () => {
    const lines = [workerJobLine({ job: 'publish', outcome: 'not_sent' }), workerJobLine({ job: 'check', outcome: 'resumed' })];
    expect(lines).toEqual([
      '[worker] publish finished: not_sent; private details omitted',
      '[worker] check finished: resumed; private details omitted',
    ]);
  });

  it('keeps provider retry detail private and preserves the original retry error', async () => {
    const marker = 'https://provider.example.test/retry?token=private-token';
    const retry = new ProviderError('retry', marker);
    const result = await privateBillingOutcome(() => Promise.reject(retry));
    expect(result).toEqual({ outcome: 'retry', retry });
    const line = workerJobLine({ job: 'billing', outcome: result.outcome });
    expect(line).toBe('[worker] billing finished: retry; private details omitted');
    expect(line).not.toContain(marker);
  });

  it('does not hide failures that need ordinary job error reporting', async () => {
    const refused = new ProviderError('refused', 'safe provider refusal');
    await expect(privateBillingOutcome(() => Promise.reject(refused))).rejects.toBe(refused);
  });
});
