import type { PublishResult } from './publisher.js';
import { ProviderError } from './billing/provider.js';

export type CheckOutcome = 'posted' | 'failed' | 'on_hold' | 'skipped' | 'absent' | 'found_after_change' | 'pending' | 'resumed';
export type BillingOutcome = 'applied' | 'older' | 'unmatched' | 'refused' | 'ignored' | 'done_before';
export type WorkerJob =
  | { job: 'publish'; outcome: PublishResult }
  | { job: 'check'; outcome: CheckOutcome }
  | { job: 'billing'; outcome: BillingOutcome | 'retry' };

/** Job identifiers and provider replies can be private. Keep only the fixed job and its controlled outcome. */
export function workerJobLine(result: WorkerJob): string {
  return `[worker] ${result.job} finished: ${result.outcome}; private details omitted`;
}

/** Keep an expected provider retry out of error reporting, then let the queue retry the original error. */
export async function privateBillingOutcome(
  run: () => Promise<BillingOutcome>,
): Promise<{ outcome: BillingOutcome; retry?: undefined } | { outcome: 'retry'; retry: ProviderError }> {
  try {
    return { outcome: await run() };
  } catch (error) {
    if (error instanceof ProviderError && error.kind === 'retry') return { outcome: 'retry', retry: error };
    throw error;
  }
}
