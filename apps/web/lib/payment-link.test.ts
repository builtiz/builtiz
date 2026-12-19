import { describe, expect, it } from 'vitest';
import { paymentLinkTransaction } from './payment-link';

describe('Paddle payment links', () => {
  const transactionId = 'txn_00000000000000000000000001';

  it('accepts one provider transaction ID', () => {
    expect(paymentLinkTransaction(transactionId)).toBe(transactionId);
  });

  it('refuses malformed IDs, other provider objects, and repeated query parameters', () => {
    for (const value of [undefined, [transactionId], [transactionId, transactionId], 'txn_123', 'https://paddle.com', transactionId + '\n', transactionId.replace('txn_', 'pri_')]) {
      expect(paymentLinkTransaction(value)).toBeNull();
    }
  });
});
