import { describe, expect, it } from 'vitest';
import { billingDiagnostic } from '../src/billing/billing-job.js';

describe('billing reconciliation diagnostics', () => {
  it('uses fixed privacy-safe lines for every provider recovery step', () => {
    const lines = [
      billingDiagnostic('second_subscription_canceled'),
      billingDiagnostic('plan_recovered'),
      billingDiagnostic('plan_read_failed'),
      billingDiagnostic('refund_read_failed'),
      billingDiagnostic('refund_found'),
    ];

    expect(lines).toEqual([
      '[billing] a second subscription was canceled at the provider; refund it by hand',
      '[billing] a stored plan was behind the provider and was brought up to date',
      '[billing] a stored plan could not be read from the provider; it stays as stored',
      '[billing] refunds could not be read or a cancellation was refused; it will be checked again',
      '[billing] an unrecorded refund or chargeback ended a plan at the provider',
    ]);
    expect(lines.join('\n')).not.toMatch(/sub_[a-z0-9]|private|token|https?:\/\//i);
  });
});
