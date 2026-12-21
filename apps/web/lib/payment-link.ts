/** Paddle's default payment link carries a single transaction ID. No other query value can choose checkout terms. */
export function paymentLinkTransaction(value: unknown): string | null {
  return typeof value === 'string' && /^txn_[a-z0-9]{26}$/.test(value) ? value : null;
}
