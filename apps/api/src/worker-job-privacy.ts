import { ProviderError } from './billing/provider.js';

export type WorkerJobKind = 'publish' | 'check' | 'billing';

/** Job identifiers and provider replies can be private. Keep only the fixed job and its controlled outcome. */
export function workerJobLine(job: WorkerJobKind, outcome: string): string {
  return `[worker] ${job} finished: ${outcome}; private details omitted`;
}

/** Keep an expected provider retry out of error reporting, then let the queue retry the original error. */
export async function privateBillingOutcome<T extends string>(
  run: () => Promise<T>,
): Promise<{ outcome: T; retry?: undefined } | { outcome: 'retry'; retry: ProviderError }> {
  try {
    return { outcome: await run() };
  } catch (error) {
    if (error instanceof ProviderError && error.kind === 'retry') return { outcome: 'retry', retry: error };
    throw error;
  }
}
